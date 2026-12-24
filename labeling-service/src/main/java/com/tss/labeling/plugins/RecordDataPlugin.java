package com.tss.labeling.plugins;

import com.fasterxml.jackson.core.JsonPointer;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.util.DefaultIndenter;
import com.fasterxml.jackson.core.util.DefaultPrettyPrinter;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.imports.*;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static com.tss.labeling.common.WorkflowStore.error;

/** 两种平台原生记录插件共享解析器，同时保持独立的输入和结果契约。 */
public class RecordDataPlugin implements TaskPlugin {
    private final Descriptor descriptor;
    private final RecordArchiveParser parser;
    private final WorkflowStore s;
    private final RecordDataAdapter source;
    private final TaskCategoryPlugin category;
    private final String categoryId;
    private final String categoryVersion;
    private final ImportStorage storage;
    private final boolean entityResult;
    private final boolean relationResult;
    private final boolean requireRecordLabel;
    public RecordDataPlugin(Descriptor descriptor,RecordArchiveParser parser,WorkflowStore s,
            RecordDataAdapter source,ImportStorage storage,TaskCategoryRegistry categories,
            String categoryId,String categoryVersion,boolean entityResult,boolean relationResult,
            boolean requireRecordLabel) {
        this.descriptor=descriptor;this.parser=parser;this.s=s;this.source=source;this.storage=storage;
        this.categoryId = categoryId;
        this.categoryVersion = categoryVersion;
        this.category = categoryId == null ? null : categories.resolve(categoryId, categoryVersion);
        this.entityResult = entityResult;
        this.relationResult = relationResult;
        this.requireRecordLabel = requireRecordLabel;
    }
    private boolean structured() { return "STRUCTURED".equals(descriptor.taskType()); }
    public Descriptor descriptor() { return descriptor; }
    public String categoryId() { return categoryId; }
    public String categoryVersion() { return categoryVersion; }
    public ArchiveParser.ParsedArchive parseArchive(UUID batch,UUID project) throws IOException {
        return category == null ? parser.parse(batch,structured(),descriptor.inputFormat())
                : category.parseArchive(batch,descriptor.taskType());
    }
    public JsonNode freezeConfig(JsonNode config) {
        ObjectNode request=s.json.createObjectNode().put("structured",structured());
        JsonNode validation = config == null ? null : config.path("validation");
        request.set("config", validation != null && validation.isObject() ? validation :
                (config == null ? s.json.createObjectNode() : config));
        source.operation("recordsConfig",request);
        return config == null ? s.json.createObjectNode() : config.deepCopy();
    }
    public JsonNode readInput(UUID project,UUID sample,String path) {
        var row=s.one("SELECT metadata::text AS input,content_sha256 FROM sample WHERE id=? AND project_id=?",sample,project);
        var input=(ObjectNode)s.read((String)row.get("input"));
        if(!descriptor.inputFormat().equals(input.path("inputFormat").asText())) throw error(422,"TEMPLATE_MISMATCH","输入契约不匹配");
        input.put("sampleId",sample.toString()).put("inputHash",(String)row.get("content_sha256")).put("schemaId",descriptor.inputSchemaId());
        return input;
    }
    public void validateResult(UUID spec,UUID sample,Set<String> labels,JsonNode result,boolean done) {
        var definition=s.one("SELECT editor_config::text AS config,project_id FROM spec_version WHERE id=?",spec);
        var input=readInput((UUID)definition.get("project_id"),sample,"");
        JsonNode editorConfig = s.read((String)definition.get("config"));
        JsonNode validation = editorConfig.path("validation");
        if (!validation.isObject()) validation = editorConfig;
        JsonNode configuredEntityLabels = editorConfig.path("entityLabels");
        JsonNode entityLabels;
        if (configuredEntityLabels.isArray()) {
            var ids = s.json.createArrayNode();
            for (JsonNode label : configuredEntityLabels) {
                String id = label.isObject() ? label.path("id").asText("") : label.asText("");
                if (!id.isBlank()) ids.add(id);
            }
            entityLabels = ids;
        } else {
            entityLabels = s.json.valueToTree(labels);
        }
        ObjectNode request=s.json.createObjectNode().put("structured",structured()).put("done",done)
                .put("allowStructuredEntities",entityResult)
                .put("allowPathRelations",relationResult)
                .put("allowLegacyNodes",requireRecordLabel)
                .put("requireRecordLabel",requireRecordLabel)
                .put("allowEmpty",editorConfig.path("completion").path("allowEmpty").asBoolean(false))
                .put("resultSchemaVersion",descriptor.resultSchemaId());
        request.set("config",validation);
        request.set("record",input.path("record"));request.set("result",result);request.set("labels",s.json.valueToTree(labels));
        request.set("entityLabels",entityLabels);
        source.operation("recordsValidate",request);
    }
    public Set<String> exportFormats() {
        return structured()?Set.of("structured-csv-zip","structured-jsonl-zip","structured-parquet-zip"):Set.of("documents-jsonl-sidecar-zip");
    }
    public ExportData export(String format,List<Map<String,Object>> rows) {
        if(!exportFormats().contains(format)) throw error(422,"UNSUPPORTED_EXPORT_FORMAT","记录插件不支持该格式");
        var annotations=new StringBuilder();var originals=new StringBuilder();var exported=s.json.createArrayNode();
        var readableEntities = s.json.createArrayNode();
        var fields=new LinkedHashSet<String>();
        var sidecars=new LinkedHashMap<String,byte[]>();
        for(var row:rows) {
            JsonNode input=(JsonNode)row.get("input");
            for(var column:input.path("columns")) fields.add(column.asText());
            input.path("record").fieldNames().forEachRemaining(fields::add);
            if(!structured() && input.has("sourceResourceId")) {
                UUID resource=UUID.fromString(input.path("sourceResourceId").asText());
                String extension=input.path("sourcePath").asText().replaceAll("^.*\\.","").toLowerCase(Locale.ROOT);
                if(!extension.matches("[a-z0-9]{1,10}")) extension="txt";
                String filename="original-"+resource+"."+extension;
                if(!sidecars.containsKey(filename)) {
                    var origin=s.one("SELECT batch_id FROM input_resource WHERE id=? AND batch_id=?",resource,row.get("batchId"));
                    try {
                        var original=storage.sample((UUID)origin.get("batch_id"),resource);
                        if(java.nio.file.Files.size(original)+sidecars.values().stream().mapToLong(bytes->bytes.length).sum()>64L*1024*1024)
                            throw new IOException("原始文档导出超过 64 MiB");
                        sidecars.put(filename,java.nio.file.Files.readAllBytes(original));
                    }
                    catch(IOException ex) { throw new IllegalStateException("原始文档不可读取",ex); }
                }
                ((ObjectNode)input).put("originalArchivePath",filename);
            }
        }
        var names=new LinkedHashMap<String,String>();
        for(String key:List.of("label","annotator","reviewer","updated_at","sampleId","annotations","submittedAt","reviewedAt","exportedAt","specVersionId","resultId","inputHash","exportContractVersion")) {
            String name=key;
            while(fields.contains(name)) name="_"+name;
            names.put(key,name);fields.add(name);
        }
        for(var row:rows) {
            JsonNode input=(JsonNode)row.get("input"),result=(JsonNode)row.get("result");
            var sidecar=s.json.createObjectNode();
            for(String key:List.of("exportContractVersion","sampleId","sourcePath","batchId","inputHash","specVersionId","resultId","reviewRevision","taskType","pluginId","pluginVersion","inputSchemaId","resultSchemaId","annotator","reviewer","updated_at","submittedAt","reviewedAt","exportedAt","modelVersion"))
                sidecar.set(key,s.json.valueToTree(row.get(key)));
            sidecar.set("source",input.deepCopy());sidecar.set("annotations",result);
            if(structured()) {
                var record=(ObjectNode)input.path("record").deepCopy();
                var details=entityDetails(input.path("record"),result.path("entities"),
                        (JsonNode)row.get("entityLabelDefinitions"),(JsonNode)row.get("labelDefinitions"));
                var readableRecord = readableEntities.addObject();
                readableRecord.set("sampleId", sidecar.path("sampleId"));
                readableRecord.set("record", input.path("record"));
                readableRecord.set("entityDetails", details);
                if (result.hasNonNull("labelId")) record.set(names.get("label"),result.path("labelId"));
                for(String key:List.of("annotator","reviewer","updated_at","sampleId","submittedAt","reviewedAt","exportedAt","specVersionId","resultId","inputHash","exportContractVersion")) record.set(names.get(key),s.json.valueToTree(row.get(key)));
                record.set(names.get("annotations"),result);
                exported.add(record);
            }
            annotations.append(s.write(sidecar)).append('\n');originals.append(s.write(input.path("record"))).append('\n');
            if((long)annotations.length()+originals.length()>32L*1024*1024) throw error(422,"EXPORT_SIZE_LIMIT","记录导出内容超过单次大小限制，请缩小成果范围");
        }
        sidecars.put("annotations.jsonl",annotations.toString().getBytes(StandardCharsets.UTF_8));
        if(!structured()) return new ExportData("documents.jsonl",originals.toString().getBytes(StandardCharsets.UTF_8),sidecars);
        sidecars.put("annotation-columns.json",s.write(names).getBytes(StandardCharsets.UTF_8));
        sidecars.put("entity-details.json", readableEntityJson(readableEntities));
        if("structured-parquet-zip".equals(format)) return new ExportData("records.parquet",source.parquet(exported),sidecars);
        if("structured-jsonl-zip".equals(format)) {
            var lines=new StringBuilder();for(var record:exported) lines.append(s.write(record)).append('\n');
            return new ExportData("records.jsonl",lines.toString().getBytes(StandardCharsets.UTF_8),sidecars);
        }
        var csv=new StringBuilder("\uFEFF");csv.append(String.join(",",fields.stream().map(RecordDataPlugin::cell).toList())).append("\r\n");
        for(var record:exported) {
            var line=new StringJoiner(",");
            for(String field:fields) {
                JsonNode value=record.path(field);
                line.add(cell(value.isMissingNode() || value.isNull()?"":value.isTextual()?value.asText():s.write(value)));
            }
            csv.append(line).append("\r\n");
        }
        return new ExportData("records.csv",csv.toString().getBytes(StandardCharsets.UTF_8),sidecars);
    }

    private byte[] readableEntityJson(ArrayNode records) {
        var indent = new DefaultIndenter("  ", "\r\n");
        var printer = new DefaultPrettyPrinter().withObjectIndenter(indent).withArrayIndenter(indent);
        try {
            return s.json.writer(printer).writeValueAsBytes(records);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("无法生成实体明细 JSON", e);
        }
    }

    private ArrayNode entityDetails(JsonNode record, JsonNode entities, JsonNode entityLabels, JsonNode labels) {
        var details = s.json.createArrayNode();
        if (!entities.isArray()) return details;
        for (var entity : entities) {
            var path = entity.path("path").asText("");
            var pointer = path.startsWith("/") ? JsonPointer.compile(path) : JsonPointer.empty();
            String id = entity.path("labelId").asText();
            var detail = details.addObject()
                    .putNull("text")
                    .putNull("sourceColumn")
                    .put("labelName", entityLabelName(entityLabels, labels, id))
                    .put("entityId", entity.path("id").asText())
                    .put("labelId", id);
            if (pointer.matches()) continue;
            detail.put("sourceColumn", pointer.getMatchingProperty());
            JsonNode value = record.at(pointer);
            int start = entity.path("start").asInt(-1);
            int end = entity.path("end").asInt(-1);
            if (value.isTextual() && start >= 0 && end > start && end <= value.textValue().length()) {
                detail.put("text", value.textValue().substring(start, end));
            }
        }
        return details;
    }

    private static String entityLabelName(JsonNode entityLabels, JsonNode labels, String id) {
        if (entityLabels != null && entityLabels.isArray()) {
            for (var label : entityLabels) {
                if (id.equals(label.path("id").asText()) && label.path("name").isTextual()) {
                    return label.path("name").asText();
                }
            }
        }
        return ExportContract.labelName(labels, id);
    }

    private static String cell(String value) {
        return ExportContract.csvCell(value);
    }
}
