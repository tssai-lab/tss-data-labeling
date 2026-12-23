package com.tss.labeling.plugins;

import static com.tss.labeling.common.WorkflowStore.error;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.util.DefaultIndenter;
import com.fasterxml.jackson.core.util.DefaultPrettyPrinter;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectWriter;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.tss.labeling.imports.ArchiveParser;
import org.springframework.stereotype.Component;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.*;

@Component
public class ImageClassificationPlugin implements TaskPlugin {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final ObjectWriter PRETTY_JSON = JSON.writer(
            new DefaultPrettyPrinter()
                    .withObjectIndenter(new DefaultIndenter("  ", "\r\n"))
                    .withArrayIndenter(new DefaultIndenter("  ", "\r\n")));
    private final TaskCategoryPlugin image;
    public ImageClassificationPlugin(TaskCategoryRegistry categories) { this.image = categories.resolve("image", "1.0.0"); }
    public Descriptor descriptor() { return BuiltInPlugins.descriptor("IMAGE_CLASSIFICATION", "整图单标签分类"); }
    public String categoryId() { return "image"; }
    public String categoryVersion() { return "1.0.0"; }
    public ArchiveParser.ParsedArchive parseArchive(UUID batch, UUID project) throws IOException {
        return image.parseArchive(batch, descriptor().taskType());
    }
    public JsonNode readInput(UUID project, UUID sample, String path) {
        return image.readInput(project, sample, path);
    }
    public void validateResult(UUID spec, UUID sample, Set<String> labels, JsonNode result, boolean done) {
        if (result == null || !result.isObject() || result.size() > 1 || (!result.isEmpty() && !result.has("labelId")))
            throw error(422,"INVALID_RESULT","分类结果必须为 labelId 对象");
        if (!done && result.isEmpty()) return;
        if (!result.path("labelId").isTextual() || !labels.contains(result.path("labelId").asText()))
            throw error(422,"INVALID_RESULT","标签不属于冻结规范");
    }
    public Set<String> exportFormats() {
        var formats = new HashSet<>(GenericTaskExport.formats());
        formats.add("classification-csv-zip");
        return Set.copyOf(formats);
    }
    public ExportData export(String format, List<Map<String,Object>> rows) {
        // TODO: 平台公共 GenericTaskExport 补齐 UTF-8 BOM、中文 label 列与 Windows CRLF 换行后，可移除此处覆盖并回退委托。
        if (GenericTaskExport.formats().contains(format)) return exportGenericForImage(format, rows);
        if (!exportFormats().contains(format)) throw error(422,"UNSUPPORTED_EXPORT_FORMAT","图片插件不支持该导出格式");
        var csv = new StringBuilder("\uFEFFsampleId,sourcePath,specVersionId,resultId,labelId,label,reviewRevision,sourceKind,submissionId,executionId,inputHash,annotator,reviewer,updated_at,modelVersion,submittedAt,reviewedAt,exportedAt\r\n");
        for (var row : rows) {
            var line = new StringJoiner(",");
            for (String field : List.of("sampleId","sourcePath","specVersionId","resultId","labelId","label","reviewRevision","sourceKind","submissionId","executionId","inputHash","annotator","reviewer","updated_at","modelVersion","submittedAt","reviewedAt","exportedAt")) {
                Object value = "labelId".equals(field) ? resolveLabelId(row) : row.get(field);
                line.add(ExportContract.csvCell(value));
            }
            csv.append(line).append("\r\n");
        }
        return new ExportData("results.csv",csv.toString().getBytes(StandardCharsets.UTF_8));
    }

    private ExportData exportGenericForImage(String format, List<Map<String, Object>> rows) {
        try {
            if ("JSONL".equals(format)) {
                var lines = new StringBuilder();
                for (var row : rows) lines.append(JSON.writeValueAsString(row)).append("\r\n");
                return new ExportData("results.jsonl", lines.toString().getBytes(StandardCharsets.UTF_8));
            }
            if ("JSON".equals(format)) {
                return new ExportData("tasks.json", PRETTY_JSON.writeValueAsBytes(Map.of("tasks", rows)));
            }
            if ("JSON_MIN".equals(format)) {
                var tasks = rows.stream().map(ImageClassificationPlugin::minimalTask).toList();
                return new ExportData("tasks.min.json", PRETTY_JSON.writeValueAsBytes(Map.of("tasks", tasks)));
            }
            var csv = new StringBuilder("\uFEFFsampleId,sourcePath,specVersionId,resultId,labelId,label,result,reviewRevision,sourceKind,inputHash,annotator,reviewer,updated_at,modelVersion,submittedAt,reviewedAt,exportedAt\r\n");
            for (var row : rows) {
                var line = new StringJoiner(",");
                for (String key : List.of("sampleId", "sourcePath", "specVersionId", "resultId", "labelId", "label", "result", "reviewRevision", "sourceKind", "inputHash", "annotator", "reviewer", "updated_at", "modelVersion", "submittedAt", "reviewedAt", "exportedAt")) {
                    Object value = "labelId".equals(key) ? resolveLabelId(row) : row.get(key);
                    line.add(ExportContract.csvCell(value));
                }
                csv.append(line).append("\r\n");
            }
            return new ExportData("tasks.csv", csv.toString().getBytes(StandardCharsets.UTF_8));
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("图像标注结果序列化失败", exception);
        }
    }

    private static ObjectNode minimalTask(Map<String, Object> row) {
        var task = JSON.createObjectNode();
        for (String key : List.of("sampleId", "sourcePath", "specVersionId", "resultId", "labelId", "label", "result", "sourceKind", "annotator", "reviewer", "updated_at", "modelVersion", "submittedAt", "reviewedAt", "exportedAt")) {
            Object value = "labelId".equals(key) ? resolveLabelId(row) : row.get(key);
            if (value != null && !"".equals(value)) task.set(key, JSON.valueToTree(value));
        }
        return task;
    }

    private static Object resolveLabelId(Map<String, Object> row) {
        Object existing = row.get("labelId");
        if (existing != null) return existing;
        Object result = row.get("result");
        if (result instanceof JsonNode node && node.has("labelId")) return node.path("labelId").asText();
        return null;
    }
}
