package com.tss.labeling.ai;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.identity.ActorService.ActorContext;
import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import static com.tss.labeling.common.WorkflowStore.error;

@Service
public class OnlineModelConnections {
    private final WorkflowStore store;
    private final OnlineModelCredentials credentials;

    @Value("${LABELING_ONLINE_IMAGE_AGENT_ID:}")
    private String imageWorker;

    @Value("${LABELING_ONLINE_TIMESERIES_AGENT_ID:}")
    private String seriesWorker;

    public OnlineModelConnections(WorkflowStore store, OnlineModelCredentials credentials) {
        this.store = store;
        this.credentials = credentials;
    }

    public record Input(String displayName, String protocol, String endpoint, String model,
                        String apiKeyEnv, Boolean enableThinking,
                        @JsonInclude(JsonInclude.Include.NON_NULL) String apiKey) {}

    public record CredentialInput(String apiKey) {}

    public record Selection(UUID workerId, JsonNode configuration) {}

    @Transactional
    public JsonNode create(ActorContext actor, Input input, String key) {
        admin(actor);
        var operation = "POST:/admin/model-connections";
        JsonNode previous = store.replay(actor, operation, key, input);
        if (previous != null) return previous;
        if (input == null || input.model() == null || input.model().isBlank()
                || input.model().length() > 120 || input.protocol() == null
                || !List.of("openai-chat", "prediction-v1").contains(input.protocol())
                || (input.apiKeyEnv() != null && input.apiKey() != null)
                || (input.apiKeyEnv() != null && !input.apiKeyEnv().matches("DASHSCOPE_API_KEY|LABELING_MODEL_API_KEY_[A-Z0-9_]+")))
            throw error(422, "INVALID_MODEL_CONNECTION", "模型连接配置无效");
        URI endpoint;
        try {
            endpoint = URI.create(input.endpoint());
        } catch (IllegalArgumentException | NullPointerException invalid) {
            throw error(422, "INVALID_MODEL_ENDPOINT", "模型接口需要有效的 HTTPS 地址");
        }
        if (!"https".equals(endpoint.getScheme()) || endpoint.getHost() == null
                || endpoint.getUserInfo() != null || endpoint.getQuery() != null || endpoint.getFragment() != null)
            throw error(422, "INVALID_MODEL_ENDPOINT", "模型接口需要有效的 HTTPS 地址");
        UUID id = UUID.randomUUID();
        ObjectNode config = store.json.createObjectNode().put("protocol", input.protocol())
                .put("endpoint", input.endpoint()).put("model", input.model())
                .put("apiKeyEnv", input.apiKeyEnv()).put("enableThinking", input.enableThinking());
        config.put("connectionId", id.toString());
        if (input.apiKey() != null) saveCredential(id, config, input.apiKey());
        store.db.update("INSERT INTO online_model_connection(id,configuration) VALUES (?,?::jsonb)", id, config.toString());
        return store.remember(actor, operation, key, input, id, summary(config));
    }

    @Transactional
    public JsonNode replaceCredential(ActorContext actor, UUID id, CredentialInput input, String key) {
        admin(actor);
        var operation = "POST:/admin/model-connections/" + id + "/credential";
        JsonNode previous = store.replay(actor, operation, key, input);
        if (previous != null) return previous;
        var rows = store.db.queryForList(
                "SELECT configuration::text FROM online_model_connection WHERE id=? AND enabled FOR UPDATE", String.class, id);
        if (rows.isEmpty()) throw error(404, "RESOURCE_NOT_FOUND", "模型连接不存在或已停用");
        ObjectNode config = (ObjectNode) store.read(rows.get(0));
        saveCredential(id, config, input.apiKey());
        store.db.update("UPDATE online_model_connection SET configuration=?::jsonb WHERE id=?", config.toString(), id);
        return store.remember(actor, operation, key, input, id, summary(config));
    }

    private void saveCredential(UUID id, ObjectNode config, String apiKey) {
        config.put("encryptedApiKey", credentials.testAndEncrypt(id, config, apiKey));
        config.remove("apiKeyEnv");
    }

    @Transactional
    public JsonNode list(ActorContext actor) {
        return list(actor,null);
    }

    @Transactional
    public JsonNode list(ActorContext actor, String taskType) {
        return list(actor,taskType,null,null);
    }

    @Transactional
    public JsonNode list(ActorContext actor, String taskType, String templateId, String templateVersion) {
        store.enabled(actor);
        var result = store.json.createArrayNode();
        String worker = workerFor(taskType);
        boolean supportsReference = templateId != null && templateVersion != null
                ? !capableWorkers(taskType,templateId,templateVersion,true).isEmpty()
                : !worker.isBlank() && Boolean.TRUE.equals(store.db.queryForObject(
                    "SELECT EXISTS(SELECT 1 FROM ai_agent_config WHERE id=CAST(? AS uuid) AND task_type=? AND enabled AND supports_reference)",Boolean.class,worker,taskType));
        store.db.query("SELECT configuration::text FROM online_model_connection WHERE enabled ORDER BY created_at,id",
                (org.springframework.jdbc.core.RowCallbackHandler) rs -> {
                    var value=(ObjectNode)summary(store.read(rs.getString(1)));
                    value.put("supportsReference",supportsReference);
                    result.add(value);
                });
        return result;
    }

    @Transactional
    public void disable(ActorContext actor, UUID id) {
        admin(actor);
        if (store.db.update("UPDATE online_model_connection SET enabled=FALSE WHERE id=?", id) == 0)
            throw error(404, "RESOURCE_NOT_FOUND", "模型连接不存在");
    }

    public Selection select(UUID id, String taskType, String templateId, String templateVersion) {
        return select(id,taskType,templateId,templateVersion,false);
    }

    public Selection select(UUID id, String taskType, String templateId, String templateVersion, boolean requireReference) {
        var rows = store.db.queryForList(
                "SELECT configuration::text AS configuration FROM online_model_connection WHERE id=? AND enabled FOR SHARE", id);
        if (rows.isEmpty()) throw error(422, "MODEL_CONNECTION_UNAVAILABLE", "模型连接不存在或已停用");
        var capable=capableWorkers(taskType,templateId,templateVersion,requireReference);
        if (capable.isEmpty())
            throw error(422, requireReference ? "REFERENCE_UNSUPPORTED" : "ONLINE_WORKER_UNAVAILABLE",
                    requireReference ? "没有支持当前插件及参考结果的在线 Worker" : "没有已启用且支持当前标注插件版本的在线 Worker");
        return new Selection((UUID)capable.get(0).get("id"),store.read((String)rows.get(0).get("configuration")));
    }

    private List<Map<String,Object>> capableWorkers(String taskType, String templateId, String templateVersion, boolean requireReference) {
        var capable=store.db.queryForList("""
                SELECT a.id
                FROM ai_agent_config a
                WHERE a.enabled AND a.task_type = ? AND (NOT ? OR a.supports_reference)
                  AND jsonb_typeof(a.capabilities->'onlineTemplates') = 'array'
                  AND jsonb_exists(a.capabilities->'onlineTemplates', ?)
                ORDER BY (SELECT count(*) FROM ai_execution e
                          WHERE e.agent_actor_id = a.actor_id AND e.status IN ('QUEUED','RUNNING')), a.id
                LIMIT 1
                """,taskType,requireReference,templateId+"@"+templateVersion);
        if (capable.isEmpty()) {
            String legacy=workerFor(taskType);
            if(!legacy.isBlank()) capable=store.db.queryForList("""
                    SELECT id FROM ai_agent_config
                    WHERE id=? AND enabled AND task_type=? AND (NOT ? OR supports_reference)
                      AND NOT jsonb_exists(capabilities,'onlineTemplates')
                    """,UUID.fromString(legacy),taskType,requireReference);
        }
        return capable;
    }

    private String workerFor(String taskType) {
        if(taskType==null) return "";
        return switch (taskType) {
            case "IMAGE_CLASSIFICATION" -> imageWorker;
            case "TIMESERIES_ANNOTATION", "TIME_SERIES" -> seriesWorker;
            default -> "";
        };
    }

    void admin(ActorContext actor) {
        store.enabled(actor);
        if (!actor.labelingAdmin()) throw error(403, "FORBIDDEN", "仅标注管理员可管理模型连接");
    }

    private JsonNode summary(JsonNode config) {
        return store.json.createObjectNode().put("connectionId", config.path("connectionId").asText())
                .put("displayName", config.path("model").asText())
                .put("modelVersion", config.path("model").asText())
                .put("credentialSource", config.hasNonNull("encryptedApiKey") ? "MANAGED"
                        : config.hasNonNull("apiKeyEnv") ? "WORKER_ENV" : "NONE");
    }
}
