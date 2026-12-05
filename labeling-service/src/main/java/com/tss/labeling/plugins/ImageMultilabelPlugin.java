package com.tss.labeling.plugins;

import static com.tss.labeling.common.WorkflowStore.error;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.stereotype.Component;
import java.nio.charset.StandardCharsets;
import java.util.*;

@Component
public class ImageMultilabelPlugin extends ImageClassificationPlugin {
    public ImageMultilabelPlugin(TaskCategoryRegistry categories) { super(categories); }
    @Override public Descriptor descriptor() { return BuiltInPlugins.descriptor("IMAGE_MULTILABEL", "整图多标签分类"); }
    @Override public void validateResult(UUID spec, UUID sample, Set<String> labels, JsonNode result, boolean done) {
        if (result == null || !result.isObject() || result.size() > 1 || (!result.isEmpty() && !result.has("labelIds")))
            throw error(422, "INVALID_RESULT", "多标签结果必须为 labelIds 对象");
        if (!done && result.isEmpty()) return;
        JsonNode selected = result.path("labelIds");
        if (!selected.isArray() || (done && selected.isEmpty()))
            throw error(422, "INVALID_RESULT", "请至少选择一个分类标签");
        Set<String> seen = new HashSet<>();
        for (JsonNode label : selected)
            if (!label.isTextual() || !labels.contains(label.asText()) || !seen.add(label.asText()))
                throw error(422, "INVALID_RESULT", "标签不属于冻结规范或重复");
    }
    @Override public Set<String> exportFormats() {
        var formats = new HashSet<>(GenericTaskExport.formats());
        formats.add("multilabel-csv-zip");
        return Set.copyOf(formats);
    }
    @Override public ExportData export(String format, List<Map<String, Object>> rows) {
        var generic = GenericTaskExport.export(format, rows);
        if (generic != null) return generic;
        if (!"multilabel-csv-zip".equals(format))
            throw error(422, "UNSUPPORTED_EXPORT_FORMAT", "多标签插件不支持该导出格式");
        var csv = new StringBuilder("\uFEFFsampleId,sourcePath,specVersionId,resultId,labelIds,reviewRevision,sourceKind,submissionId,executionId,inputHash,annotator,reviewer,updated_at,modelVersion\r\n");
        for (var row : rows) {
            var fields = new StringJoiner(",");
            for (String field : List.of("sampleId", "sourcePath", "specVersionId", "resultId", "labelIds", "reviewRevision", "sourceKind", "submissionId", "executionId", "inputHash", "annotator", "reviewer", "updated_at", "modelVersion")) {
                Object value = "labelIds".equals(field) ? ((JsonNode) row.get("result")).path("labelIds").toString() : row.get(field);
                String text = value == null ? "" : value.toString();
                if (text.matches("^[\\s]*[=+@-].*")) text = "'" + text;
                fields.add("\"" + text.replace("\"", "\"\"") + "\"");
            }
            csv.append(fields).append("\r\n");
        }
        return new ExportData("results.csv", csv.toString().getBytes(StandardCharsets.UTF_8));
    }
}
