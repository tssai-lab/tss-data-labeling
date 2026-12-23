package com.tss.labeling.tasks;
import static com.tss.labeling.common.WorkflowStore.error;
import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.plugins.TaskPluginRegistry;
import org.springframework.stereotype.Component;
import java.util.*;

@Component
public class TaskResultValidator {
    private static final String RETIRED_SCHEMA_VERSION = "label-studio-v1";
    private final WorkflowStore s;
    private final TaskPluginRegistry plugins;
    public TaskResultValidator(WorkflowStore s, TaskPluginRegistry plugins) {
        this.s = s; this.plugins = plugins;
    }
    private Map<String,Object> spec(UUID id) {
        return s.one("SELECT task_type,schema_version,template_id,template_version,input_schema_id,result_schema_id,schema_digest,editor_config::text AS editor_config,labels::text AS labels FROM spec_version WHERE id=?", id);
    }
    public String format(UUID id) {
        var row = spec(id);
        if (RETIRED_SCHEMA_VERSION.equals(row.get("schema_version")))
            throw error(410,"LEGACY_SPEC_UNAVAILABLE","该历史标注规范已停用，请使用平台原生标注方式");
        var plugin = plugins.frozen(row);
        return plugin.descriptor().resultFormat();
    }
    public void validate(UUID id, UUID sample, String format, JsonNode result, boolean done) {
        validate(id, sample, format, result, done, false);
    }
    public void validateModel(UUID id, UUID sample, String format, JsonNode result, boolean done) {
        validate(id, sample, format, result, done, true);
    }
    private void validate(UUID id, UUID sample, String format, JsonNode result, boolean done, boolean modelResult) {
        var row = spec(id);
        if (RETIRED_SCHEMA_VERSION.equals(row.get("schema_version")))
            throw error(410,"LEGACY_SPEC_UNAVAILABLE","该历史标注规范已停用，请使用平台原生标注方式");
        var plugin = plugins.writable(plugins.frozen(row));
        String expected = plugin.descriptor().resultFormat();
        if (format != null && !expected.equals(format)) throw error(422,"UNSUPPORTED_FORMAT","结果格式与冻结规范不一致");
        Set<String> labels = new HashSet<>();
        for (var label : s.read((String)row.get("labels"))) labels.add(label.path("id").asText());
        boolean image = Set.of("IMAGE_CLASSIFICATION", "IMAGE_MULTILABEL").contains(row.get("task_type"));
        boolean allowEmpty = s.read((String)row.get("editor_config")).path("completion").path("allowEmpty").asBoolean(false);
        if (image && done && allowEmpty && result != null && result.isObject() && result.isEmpty()) return;
        if (modelResult) plugin.validateModelResult(id, sample, labels, result, done);
        else plugin.validateResult(id, sample, labels, result, done);
    }
}
