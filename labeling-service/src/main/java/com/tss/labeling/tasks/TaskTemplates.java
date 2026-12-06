package com.tss.labeling.tasks;

import static com.tss.labeling.common.WorkflowStore.error;

import com.tss.labeling.common.WorkflowStore;

import java.util.*;

/** Trusted built-in registry; template bindings are never executable client configuration. */
public final class TaskTemplates {
    private TaskTemplates() {}

    public static Map<String, Object> forType(String type) {
        String id, input, result, inputSchema, resultSchema, editor;
        switch (type) {
            case "STRUCTURED", "SEMI_STRUCTURED" -> {
                boolean structured = "STRUCTURED".equals(type);
                id = structured ? "structured-entity-extraction" : "semi-structured-relation-annotation";
                input = structured ? "structured-record-input-v1" : "semi-structured-document-input-v1";
                result = structured ? "structured-entity-result-v1" : "semi-structured-relation-result-v1";
                inputSchema = structured ? "structured-record-input@1.0.0" : "semi-structured-document-input@1.0.0";
                resultSchema = structured ? "structured-entity-result@1.0.0" : "semi-structured-relation-result@1.0.0";
                editor = structured ? "structured-entity-extraction-editor" : "semi-structured-relation-annotation-editor";
            }
            case "IMAGE_CLASSIFICATION" -> {
                id = "image-classification";
                input = "image";
                result = "image-classification-v1";
                inputSchema = "image-classification-input@1.0.0";
                resultSchema = "image-classification-result@1.0.0";
                editor = "image-classification-editor";
            }
            case "IMAGE_MULTILABEL" -> {
                id = "image-multilabel";
                input = "image";
                result = "image-multilabel-v1";
                inputSchema = "image-classification-input@1.0.0";
                resultSchema = "image-multilabel-result@1.0.0";
                editor = "image-multilabel-editor";
            }
            case "TIME_SERIES" -> {
                id = "time-series-window";
                input = "time-series-window-input-v2";
                result = "time-series-window-v2";
                inputSchema = "time-series-window-input@2.0.0";
                resultSchema = "time-series-window-result@2.0.0";
                editor = "time-series-window-editor";
            }
            default -> throw error(422, "TEMPLATE_UNSUPPORTED", "未注册该任务类型的模板");
        }
        Map<String, Object> t = new LinkedHashMap<>();
        t.put("templateId", id);
        t.put("templateVersion", "TIME_SERIES".equals(type) ? "2.0.0" : "1.0.0");
        t.put("taskType", type);
        t.put("inputFormat", input);
        t.put("resultFormat", result);
        t.put("inputSchemaId", inputSchema);
        t.put("resultSchemaId", resultSchema);
        t.put("editorKey", editor);
        t.put("enabled", true);
        return t;
    }

    public static void validate(String type, String id, String version) {
        var t = forType(type);
        if ((id != null && !id.equals(t.get("templateId")))
                || (version != null && !version.equals(t.get("templateVersion"))))
            throw error(422, "TEMPLATE_MISMATCH", "模板与任务类型或注册版本不匹配");
    }

    public static String digest(String type) {
        return WorkflowStore.digest(
                forType(type).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }
}
