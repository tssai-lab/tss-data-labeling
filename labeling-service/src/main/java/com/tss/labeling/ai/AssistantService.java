package com.tss.labeling.ai;

import static com.tss.labeling.common.WorkflowStore.error;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.tss.labeling.common.BusinessException;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.identity.ActorService.ActorContext;
import com.tss.labeling.imports.ImportService.SampleFile;
import com.tss.labeling.tasks.TaskInputService;
import com.tss.labeling.tasks.TaskResultValidator;
import com.tss.labeling.tasks.TaskService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

@Service
public class AssistantService {
    private static final Set<String> SUPPORTED = Set.of(
            "image-classification@1.0.0", "energy-time-series@1.0.0",
            "structured-entity-extraction@1.0.0", "semi-structured-relation-annotation@1.0.0");
    private static final int MAX_PENDING = 32;
    private static final int MAX_PER_ACTOR = 4;
    private static final int WAIT_SECONDS = 50;

    private final WorkflowStore store;
    private final AiService ai;
    private final OnlineModelConnections connections;
    private final OnlineModelCredentials credentials;
    private final TaskInputService inputs;
    private final TaskService tasks;
    private final TaskResultValidator validator;
    private final String defaultConnectionId;

    // Requests and answers live only until the result is delivered or expires.
    private final Map<UUID, Job> pending = new LinkedHashMap<>();

    public AssistantService(WorkflowStore store, AiService ai, OnlineModelConnections connections,
                            OnlineModelCredentials credentials, TaskInputService inputs, TaskService tasks,
                            TaskResultValidator validator,
                            @Value("${LABELING_ASSISTANT_MODEL_CONNECTION_ID:}") String defaultConnectionId) {
        this.store = store;
        this.ai = ai;
        this.connections = connections;
        this.credentials = credentials;
        this.inputs = inputs;
        this.tasks = tasks;
        this.validator = validator;
        this.defaultConnectionId = defaultConnectionId.trim();
    }

    record Request(ActorContext actor, UUID assignment, UUID sample, UUID spec, UUID connectionId,
                   String question, String key) {}

    private static final class Job {
        final UUID id = UUID.randomUUID();
        final Request request;
        final UUID worker;
        final ObjectNode settings;
        final ObjectNode model;
        final long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(WAIT_SECONDS);
        final CompletableFuture<JsonNode> response = new CompletableFuture<>();
        boolean claimed;

        Job(Request request, UUID worker, ObjectNode settings, ObjectNode model) {
            this.request = request;
            this.worker = worker;
            this.settings = settings;
            this.model = model;
        }
    }

    CompletableFuture<JsonNode> submit(Request request) {
        var spec = requireAssignment(request);
        if (request.key().isBlank() || request.key().length() > 200)
            throw error(400, "INVALID_REQUEST", "需要有效幂等键");
        String template = (String) spec.get("template_id");
        String version = (String) spec.get("template_version");
        if (!SUPPORTED.contains(template + "@" + version))
            throw error(422, "ASSISTANT_TEMPLATE_UNSUPPORTED", "当前标注模板暂不支持助手");
        UUID connectionId = request.connectionId() != null ? request.connectionId() : defaultModelConnectionId();
        var selection = connections.select(connectionId, (String) spec.get("task_type"), template, version);
        var model = (ObjectNode) selection.configuration().deepCopy();
        if ((request.connectionId() != null || request.question() != null)
                && !"openai-chat".equals(model.path("protocol").asText()))
            throw error(422, "ASSISTANT_CHAT_UNSUPPORTED", "请选择支持问答的 OpenAI 兼容模型连接");

        var settings = store.json.createObjectNode();
        settings.put("templateId", template);
        settings.put("templateVersion", version);
        settings.put("specInstructions", (String) spec.get("spec_instructions"));
        settings.put("instructions", (String) spec.get("round_instructions"));
        settings.set("labels", store.read((String) spec.get("labels")));
        settings.set("editorConfig", store.read((String) spec.get("editor_config")));
        settings.put("question", request.question());
        return enqueue(request, selection.workerId(), settings, model);
    }

    private UUID defaultModelConnectionId() {
        try {
            return UUID.fromString(defaultConnectionId);
        } catch (IllegalArgumentException invalid) {
            throw error(503, "ASSISTANT_MODEL_NOT_CONFIGURED", "标注助手尚未配置有效的模型连接");
        }
    }

    private CompletableFuture<JsonNode> enqueue(Request request, UUID worker, ObjectNode settings, ObjectNode model) {
        synchronized (pending) {
            int actorPending = 0;
            for (Job job : pending.values()) {
                if (!job.request.actor().actorId().equals(request.actor().actorId())) continue;
                actorPending++;
                if (!job.request.key().equals(request.key())) continue;
                if (!job.request.equals(request))
                    throw error(409, "IDEMPOTENCY_CONFLICT", "同一幂等键对应了不同助手请求");
                return job.response;
            }
            if (pending.size() >= MAX_PENDING || actorPending >= MAX_PER_ACTOR)
                throw error(429, "ASSISTANT_BUSY", "助手请求较多，请稍后重试");
            Job job = new Job(request, worker, settings, model);
            pending.put(job.id, job);
            job.response.orTimeout(WAIT_SECONDS, TimeUnit.SECONDS).whenComplete((result, failure) -> {
                synchronized (pending) {
                    pending.remove(job.id);
                }
            });
            return job.response;
        }
    }

    JsonNode claim(String workerKey) {
        UUID worker = ai.workerId(workerKey);
        synchronized (pending) {
            for (Job job : pending.values()) {
                if (job.claimed || job.response.isDone() || !job.worker.equals(worker)) continue;
                long remainingMs = TimeUnit.NANOSECONDS.toMillis(job.deadline - System.nanoTime());
                if (remainingMs <= 0) continue;
                job.claimed = true;
                var payload = job.settings.deepCopy();
                var model = job.model.deepCopy();
                if (model.remove("encryptedApiKey") != null) model.put("managedCredential", true);
                payload.put("jobId", job.id.toString());
                payload.put("remainingMs", remainingMs);
                payload.set("onlineModel", model);
                return payload;
            }
        }
        return null;
    }

    JsonNode credential(String workerKey, UUID id) {
        Job job = claimedJob(workerKey, id);
        requireAssignment(job.request);
        if (!job.model.hasNonNull("encryptedApiKey"))
            throw error(404, "RESOURCE_NOT_FOUND", "助手请求未配置托管凭据");
        return store.json.createObjectNode().put("apiKey", credentials.decrypt(job.model));
    }

    JsonNode data(String workerKey, UUID id) {
        Request request = claimedJob(workerKey, id).request;
        requireAssignment(request);
        JsonNode data = inputs.assignment(request.actor(), request.assignment(), request.sample());
        if ("image".equals(data.path("inputFormat").asText()) && data instanceof ObjectNode image)
            image.put("url", "/internal/labeling/v1/assistant-jobs/" + id + "/file");
        return data;
    }

    SampleFile file(String workerKey, UUID id) {
        Request request = claimedJob(workerKey, id).request;
        requireAssignment(request);
        return tasks.file(request.actor(), request.assignment(), request.sample());
    }

    void complete(String workerKey, UUID id, JsonNode output) {
        Job job = claimedJob(workerKey, id);
        Request request = job.request;
        try {
            requireAssignment(request);
            if (output.hasNonNull("errorCode")) {
                String code = output.path("errorCode").asText();
                if (request.question() == null && Set.of("MODEL_OUTPUT_EMPTY_WINDOWS",
                        "MODEL_OUTPUT_EMPTY_ENTITIES", "MODEL_OUTPUT_EMPTY_RELATIONS").contains(code)) {
                    job.response.complete(store.json.createObjectNode().putNull("result"));
                    return;
                }
                if (EnergyFailureDiagnostic.CODES.contains(code)) {
                    var data = inputs.assignment(request.actor(), request.assignment(), request.sample());
                    throw error(422, code, EnergyFailureDiagnostic.capture(data).message(code));
                }
                throw modelError(code);
            }
            if (request.question() != null) {
                String answer = output.path("answer").isTextual() ? output.path("answer").asText().strip() : "";
                if (answer.isEmpty() || answer.length() > 8_000)
                    throw error(502, "ASSISTANT_INVALID_ANSWER", "模型未返回有效的回答");
                job.response.complete(store.json.createObjectNode().put("answer", answer));
                return;
            }
            JsonNode result = output.path("result");
            if (!result.isObject()) throw error(502, "ASSISTANT_INVALID_RESULT", "模型未返回有效的标注建议");
            validator.validateModel(request.spec(), request.sample(), null, result, true);
            job.response.complete(store.json.createObjectNode().set("result", result));
        } catch (BusinessException failure) {
            job.response.completeExceptionally(failure);
        } catch (RuntimeException failure) {
            job.response.completeExceptionally(error(503, "ASSISTANT_RESULT_UNAVAILABLE", "助手结果暂时无法校验"));
            throw failure;
        }
    }

    private Job claimedJob(String workerKey, UUID id) {
        UUID worker = ai.workerId(workerKey);
        synchronized (pending) {
            Job job = pending.get(id);
            if (job != null && job.claimed && !job.response.isDone() && worker.equals(job.worker))
                return job;
        }
        throw error(404, "ASSISTANT_JOB_NOT_FOUND", "助手请求不存在或已结束");
    }

    private Map<String, Object> requireAssignment(Request request) {
        store.enabled(request.actor());
        var row = store.one("""
                SELECT v.id AS spec_id, v.task_type, v.template_id, v.template_version,
                       v.instructions AS spec_instructions, r.instructions AS round_instructions,
                       v.labels::text AS labels, v.editor_config::text AS editor_config,
                       a.status AS assignment_status, r.status AS round_status, p.status AS project_status
                FROM assignment a
                JOIN package_item i ON i.package_id=a.package_id AND i.sample_id=?
                JOIN publication_round r ON r.id=a.round_id
                JOIN round_item ri ON ri.round_id=r.id AND ri.sample_id=i.sample_id
                JOIN project p ON p.id=r.project_id
                JOIN spec_version v ON v.id=r.spec_version_id
                WHERE a.id=? AND a.actor_id=? AND p.deleted_at IS NULL
                """, request.sample(), request.assignment(), request.actor().actorId());
        if (!Set.of("CLAIMED", "IN_PROGRESS").contains(row.get("assignment_status"))
                || !"OPEN".equals(row.get("round_status")) || !"OPEN".equals(row.get("project_status")))
            throw error(409, "ASSIGNMENT_CLOSED", "当前任务不可继续标注");
        if (!request.spec().equals(row.get("spec_id")))
            throw error(409, "SPEC_MISMATCH", "标注规范已变化，请重新打开样本");
        return row;
    }

    private static BusinessException modelError(String code) {
        if (code.startsWith("MODEL_ENERGY_") && !AiService.describeWorkerError(code).equals(AiService.describeWorkerError("UNKNOWN")))
            return error(422, code, AiService.describeWorkerError(code));
        return switch (code) {
            case "MODEL_TIMEOUT" -> error(504, "MODEL_TIMEOUT", "模型响应超时，请重试");
            case "MODEL_RATE_LIMITED" -> error(429, "MODEL_RATE_LIMITED", "模型请求较多，请稍后重试");
            case "MODEL_AUTH_FAILED", "MODEL_CREDENTIAL_UNAVAILABLE", "MODEL_CREDENTIAL_MISSING" ->
                    error(503, "ASSISTANT_MODEL_UNAVAILABLE", "模型凭据不可用，请联系管理员");
            case "MODEL_INPUT_INVALID" -> error(422, "MODEL_INPUT_INVALID", "当前样本无法发送给模型");
            default -> error(502, "ASSISTANT_MODEL_FAILED", AiService.describeWorkerError(code));
        };
    }
}
