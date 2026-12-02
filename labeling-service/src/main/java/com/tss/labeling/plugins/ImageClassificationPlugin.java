package com.tss.labeling.plugins;

import static com.tss.labeling.common.WorkflowStore.error;
import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.imports.ArchiveParser;
import org.springframework.stereotype.Component;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.*;

@Component
public class ImageClassificationPlugin implements TaskPlugin {
    private final TaskCategoryPlugin image;
    public ImageClassificationPlugin(TaskCategoryRegistry categories) { this.image = categories.resolve("image", "1.0.0"); }
    public Descriptor descriptor() { return BuiltInPlugins.descriptor("IMAGE_CLASSIFICATION", "整图单标签分类"); }
    public String categoryId() { return "image"; }
    public String categoryVersion() { return "1.0.0"; }
    public ArchiveParser.ParsedArchive parseArchive(UUID batch, UUID project) throws IOException {
        var parsed = image.parseArchive(batch, descriptor().taskType());
        return new ArchiveParser.ParsedArchive(List.of(), parsed.samples(), parsed.errors(), parsed.errorCount());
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
        var generic = GenericTaskExport.export(format, rows);
        if (generic != null) return generic;
        if (!exportFormats().contains(format)) throw error(422,"UNSUPPORTED_EXPORT_FORMAT","图片插件不支持该导出格式");
        var csv = new StringBuilder("\uFEFFsampleId,sourcePath,specVersionId,resultId,labelId,reviewRevision,sourceKind,submissionId,executionId,inputHash\r\n");
        for (var row : rows) {
            var line = new StringJoiner(",");
            for (String field : List.of("sampleId","sourcePath","specVersionId","resultId","labelId","reviewRevision","sourceKind","submissionId","executionId","inputHash")) {
                Object value = "labelId".equals(field) ? ((JsonNode)row.get("result")).path("labelId").asText() : row.get(field);
                String text = value == null ? "" : value.toString();
                if (text.matches("^[\\s]*[=+@-].*")) text = "'" + text;
                line.add("\"" + text.replace("\"","\"\"") + "\"");
            }
            csv.append(line).append("\r\n");
        }
        return new ExportData("results.csv",csv.toString().getBytes(StandardCharsets.UTF_8));
    }
}
