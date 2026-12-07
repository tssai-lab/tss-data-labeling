package com.tss.labeling.project;

import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.identity.ActorService.ActorContext;
import com.tss.labeling.plugins.TaskPluginRegistry;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.*;
import static com.tss.labeling.common.WorkflowStore.error;

@Service
public class BusinessTemplateService {
    private final WorkflowStore store;
    private final TaskPluginRegistry plugins;
    public BusinessTemplateService(WorkflowStore store, TaskPluginRegistry plugins) {
        this.store = store; this.plugins = plugins;
    }
    public record Input(String name, String taskType, String templateId, String templateVersion,
                        JsonNode configuration, Boolean enabled, Long baseRevision) {}

    @Transactional
    public JsonNode list(ActorContext actor, String taskType, boolean admin) {
        store.enabled(actor);
        if (admin) requireAdmin(actor);
        return store.json.valueToTree(store.db.queryForList("""
            SELECT id,name,task_type AS "taskType",template_id AS "templateId",
              template_version AS "templateVersion",configuration,revision,enabled
            FROM business_template WHERE (? OR enabled) AND (CAST(? AS text) IS NULL OR task_type=?)
            ORDER BY name,id
            """, admin, taskType, taskType).stream().map(row -> {
                row.put("configuration", store.read(row.get("configuration").toString()));
                return row;
            }).toList());
    }

    @Transactional
    public JsonNode save(ActorContext actor, UUID id, Input input, String key) {
        store.enabled(actor); requireAdmin(actor);
        String operation = id == null ? "POST:/admin/business-templates" : "PUT:/admin/business-templates/" + id;
        JsonNode previous = store.replay(actor, operation, key, input);
        if (previous != null) return previous;
        if (input.name() == null || input.name().isBlank() || input.name().trim().length() > 160
                || input.configuration() == null || !input.configuration().isObject() || input.enabled() == null)
            throw error(422,"INVALID_REQUEST","请填写模板名称、配置和启用状态");
        var plugin = plugins.forCreation(input.taskType(),input.templateId(),input.templateVersion());
        var config = input.configuration();
        labels(config.path("labels"));
        if ("semi-structured-relation-annotation".equals(input.templateId())
                || "structured-entity-extraction".equals(input.templateId())) labels(config.path("entityLabels"));
        if (!config.path("instructions").isTextual() || config.path("instructions").asText().length() > 20000)
            throw error(422,"INVALID_REQUEST","标注说明必须是文本且不超过20000字");
        var editor = store.json.createObjectNode();
        editor.put("configVersion",1);
        editor.set("completion",config.path("completion").isObject() ? config.path("completion") : store.json.createObjectNode().put("allowEmpty",false));
        editor.set("entityLabels",config.path("entityLabels").isArray() ? config.path("entityLabels") : config.path("labels"));
        plugin.freezeConfig(editor);
        UUID target = id == null ? UUID.randomUUID() : id;
        if (id == null) {
            store.db.update("""
                INSERT INTO business_template(id,name,task_type,template_id,template_version,configuration,enabled,created_by)
                VALUES (?,?,?,?,?,?::jsonb,?,?)
                """,target,input.name().trim(),input.taskType(),input.templateId(),input.templateVersion(),config.toString(),input.enabled(),actor.actorId());
        } else {
            var existing = store.one("SELECT * FROM business_template WHERE id=? FOR UPDATE",id);
            if (input.baseRevision() == null || ((Number)existing.get("revision")).longValue() != input.baseRevision())
                throw error(409,"REVISION_CONFLICT","模板已被修改，请重新打开后编辑");
            if (!existing.get("task_type").equals(input.taskType()) || !existing.get("template_id").equals(input.templateId())
                    || !existing.get("template_version").equals(input.templateVersion()))
                throw error(422,"TEMPLATE_MISMATCH","编辑不能改变模板绑定，请复制为新模板");
            store.db.update("""
                UPDATE business_template SET name=?,configuration=?::jsonb,enabled=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=?
                """,input.name().trim(),config.toString(),input.enabled(),id);
        }
        return store.remember(actor,operation,key,input,target,Map.of("id",target));
    }
    private void requireAdmin(ActorContext actor) {
        if (!actor.labelingAdmin()) throw error(403,"ADMIN_REQUIRED","仅标注平台管理员可维护共享模板");
    }
    private void labels(JsonNode values) {
        if (!values.isArray() || values.isEmpty() || values.size() > 200)
            throw error(422,"INVALID_REQUEST","请设置1至200个标签");
        Set<String> ids = new HashSet<>(), names = new HashSet<>();
        for (var label : values) {
            String id = label.path("id").asText(), name = label.path("name").asText().trim();
            if (id.isBlank() || name.isBlank() || id.length()>160 || name.length()>160 || !ids.add(id) || !names.add(name))
                throw error(422,"INVALID_REQUEST","标签名称和ID不能为空或重复");
        }
    }
}
