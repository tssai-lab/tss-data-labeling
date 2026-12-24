package com.tss.labeling.plugins;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.*;
import java.util.regex.Pattern;

/** 四类插件的交付公共字段；插件结果版本与交付契约版本分别维护。 */
public final class ExportContract {
    public static final String VERSION = "1.0.0";
    private static final Pattern CSV_FORMULA_PREFIX = Pattern.compile("^\\s*[=+@-]");
    private static final Pattern CSV_NUMBER = Pattern.compile("[+-]?(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:[eE][+-]?[0-9]+)?");

    private ExportContract() {}

    public static String timestamp(Object value) {
        if (value == null) return null;
        if (value instanceof java.sql.Timestamp time) return time.toInstant().toString();
        if (value instanceof OffsetDateTime time) return time.toInstant().toString();
        if (value instanceof Instant time) return time.toString();
        try {
            return OffsetDateTime.parse(value.toString().replace(' ', 'T')).toInstant().toString();
        } catch (DateTimeParseException ignored) {
            // 旧记录未带时区时不推断时间，兼容字段仍保留原值。
            return null;
        }
    }

    public static void enrich(Map<String, Object> row, Map<String, Object> specification, Object exportedAt) {
        row.put("exportContractVersion", VERSION);
        for (String key : List.of("taskType", "inputSchemaId", "resultSchemaId")) row.put(key, specification.get(key));
        row.put("pluginId", specification.get("templateId"));
        row.put("pluginVersion", specification.get("templateVersion"));
        row.put("labelDefinitions", specification.get("labels"));
        if ("STRUCTURED".equals(specification.get("taskType"))
                && specification.get("editorConfig") instanceof JsonNode settings) {
            row.put("entityLabelDefinitions", settings.path("entityLabels"));
        }
        row.put("annotations", row.get("result"));
        row.put("submittedAt", timestamp(row.get("submittedAt")));
        row.put("reviewedAt", timestamp(row.get("updated_at")));
        row.put("exportedAt", timestamp(exportedAt));
        JsonNode result = (JsonNode) row.get("result");
        JsonNode labels = (JsonNode) specification.get("labels");
        if (result.has("labelId")) {
            row.put("labelId", result.path("labelId").asText());
            row.put("label", labelName(labels, result.path("labelId").asText()));
        }
        if (result.path("labelIds").isArray()) {
            var names = new ArrayList<String>();
            result.path("labelIds").forEach(label -> names.add(labelName(labels, label.asText())));
            row.put("labels", names);
        }
    }

    public static String labelName(JsonNode definitions, String id) {
        if (definitions != null) for (var label : definitions)
            if (id.equals(label.path("id").asText())) return label.path("name").asText(id);
        return id;
    }

    public static String csvCell(Object value) {
        String text = value == null ? "" : value.toString();
        // 完整的十进制数（含科学计数法）保留原文，其余公式前缀仍需防护。
        if (CSV_FORMULA_PREFIX.matcher(text).find() && !CSV_NUMBER.matcher(text.strip()).matches()) text = "'" + text;
        return "\"" + text.replace("\"", "\"\"") + "\"";
    }
}
