package com.tss.labeling.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.common.ApiResponse;
import com.tss.labeling.common.BusinessException;
import com.tss.labeling.identity.ActorService;
import com.tss.labeling.identity.IdentityClient;
import com.tss.labeling.identity.MeController;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/labeling/v1")
public class AiController {

    private final AiService ai;
    private final IdentityClient identity;
    private final ActorService actors;
    private final OnlineModelConnections onlineModels;

    @Value("${LABELING_PRELABEL_QWEN_IMAGE_AGENT_ID:}")
    private String qwenImageAgentId;

    @Value("${LABELING_PRELABEL_YOLO_PCB_AGENT_ID:}")
    private String yoloPcbAgentId;

    @Value("${LABELING_PRELABEL_QWEN_TIMESERIES_AGENT_ID:}")
    private String qwenTimeseriesAgentId;

    @Value("${LABELING_MODEL_CREDENTIAL_HTTP_ORIGIN:}")
    private String credentialHttpOrigin = "";

    public AiController(AiService ai, IdentityClient identity, ActorService actors, OnlineModelConnections onlineModels) {
        this.ai = ai;
        this.identity = identity;
        this.actors = actors;
        this.onlineModels = onlineModels;
    }

    private ActorService.ActorContext actor(String auth) {
        return actors.resolve(identity.currentUser(auth));
    }

    private ApiResponse<JsonNode> response(JsonNode value, HttpServletRequest req) {
        return ApiResponse.success(value, MeController.requestId(req));
    }

    @GetMapping("/agents")
    public ApiResponse<JsonNode> agents(@RequestHeader(value = "Authorization", required = false) String auth,
            @RequestParam(defaultValue = "") String taskType, HttpServletRequest req) {
        return response(ai.agents(actor(auth), taskType), req);
    }

    @GetMapping("/model-connections")
    public ApiResponse<JsonNode> modelConnections(@RequestHeader(value = "Authorization", required = false) String auth,
            @RequestParam(required = false) String taskType,
            @RequestParam(required = false) String templateId,
            @RequestParam(required = false) String templateVersion, HttpServletRequest req) {
        return response(onlineModels.list(actor(auth), taskType, templateId, templateVersion), req);
    }

    @GetMapping("/admin/model-connections/credential-entry")
    public ResponseEntity<ApiResponse<Map<String, Boolean>>> credentialEntry(
            @RequestHeader(value = "Authorization", required = false) String auth, HttpServletRequest req) {
        onlineModels.admin(actor(auth));
        return ResponseEntity.ok().header("Cache-Control", "private, no-store")
                .body(ApiResponse.success(Map.of("allowHttp", allowHttpCredentialRequest(req)),
                        MeController.requestId(req)));
    }

    @PostMapping("/admin/model-connections")
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<JsonNode> createModelConnection(@RequestHeader(value = "Authorization", required = false) String auth,
            @RequestHeader("Idempotency-Key") String key, @RequestBody OnlineModelConnections.Input body,
            HttpServletRequest req) {
        if (body.apiKey() != null) requireCredentialTransport(req);
        return response(onlineModels.create(actor(auth), body, key), req);
    }

    @PostMapping("/admin/model-connections/{id}/credential")
    public ApiResponse<JsonNode> replaceModelCredential(
            @RequestHeader(value = "Authorization", required = false) String auth,
            @PathVariable UUID id, @RequestHeader("Idempotency-Key") String key,
            @RequestBody OnlineModelConnections.CredentialInput body, HttpServletRequest req) {
        requireCredentialTransport(req);
        return response(onlineModels.replaceCredential(actor(auth), id, body, key), req);
    }

    boolean allowHttpCredentialRequest(HttpServletRequest req) {
        if (!"http".equals(req.getScheme()) || credentialHttpOrigin.isBlank()) return false;
        int port = req.getServerPort();
        String origin = "http://" + req.getServerName() + (port == 80 ? "" : ":" + port);
        if (!credentialHttpOrigin.equals(origin)) return false;
        return "GET".equals(req.getMethod()) || origin.equals(req.getHeader("Origin"));
    }

    private void requireCredentialTransport(HttpServletRequest req) {
        var loopback = List.of("localhost", "127.0.0.1", "::1", "[::1]", "0:0:0:0:0:0:0:1");
        if (!req.isSecure() && !allowHttpCredentialRequest(req)
                && !(loopback.contains(req.getRemoteAddr()) && loopback.contains(req.getServerName())))
            throw com.tss.labeling.common.WorkflowStore.error(422, "MODEL_CREDENTIAL_HTTPS_REQUIRED", "请通过 HTTPS 配置 API Key");
    }

    @DeleteMapping("/admin/model-connections/{id}")
    public ApiResponse<java.util.Map<String, Boolean>> disableModelConnection(
            @RequestHeader(value = "Authorization", required = false) String auth,
            @PathVariable UUID id, HttpServletRequest req) {
        onlineModels.disable(actor(auth), id);
        return ApiResponse.success(java.util.Map.of("disabled", true), MeController.requestId(req));
    }

    @PostMapping("/admin/agents")
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<JsonNode> registerAgent(@RequestHeader(value = "Authorization", required = false) String auth,
            @RequestHeader("Idempotency-Key") String key, @Valid @RequestBody RegisterRequest body, HttpServletRequest req) {
        return response(ai.registerAgent(actor(auth),
                new AiService.RegisterInput(body.taskType(), body.displayName(), body.modelVersion(), body.capabilities(),
                        body.supportedLabels(), body.supportsReference(), body.confidenceDescription(), body.workerKey()), key), req);
    }

    @PostMapping("/projects/{projectId}/ai-executions")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public ApiResponse<JsonNode> create(@RequestHeader(value = "Authorization", required = false) String auth,
            @PathVariable UUID projectId, @RequestHeader("Idempotency-Key") String key,
            @Valid @RequestBody CreateRequest body, HttpServletRequest req) {
        return response(ai.createExecution(actor(auth), projectId,
                new AiService.CreateInput(body.specVersionId(), body.agentId(), body.samples(), body.instructions(),
                                body.selectionId(),
                                body.referenceMode(),
                                body.reopenAccepted(),
                                body.roundId()), key), req);
    }

    @PostMapping("/projects/{projectId}/prelabel-runs")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public ApiResponse<JsonNode> createPrelabelRun(
            @RequestHeader(value = "Authorization", required = false) String auth,
            @PathVariable UUID projectId,
            @RequestHeader("Idempotency-Key") String key,
            @Valid @RequestBody PrelabelRequest body,
            HttpServletRequest req) {
        var owner = actor(auth);
        String configuredId = switch (body.modelId()) {
            case "qwen-image" -> qwenImageAgentId;
            case "yolo-pcb" -> yoloPcbAgentId;
            case "qwen-timeseries" -> qwenTimeseriesAgentId;
            default -> throw new BusinessException(HttpStatus.BAD_REQUEST, "UNKNOWN_PRELABEL_MODEL", "未知预标注模型");
        };
        if (configuredId.isBlank()) {
            throw new BusinessException(HttpStatus.SERVICE_UNAVAILABLE, "PRELABEL_MODEL_NOT_CONFIGURED", "预标注模型尚未配置");
        }
        UUID agentId;
        try {
            agentId = UUID.fromString(configuredId);
        } catch (IllegalArgumentException invalidConfiguration) {
            throw new BusinessException(HttpStatus.SERVICE_UNAVAILABLE, "INVALID_PRELABEL_MODEL_CONFIG", "预标注模型配置无效");
        }
        return response(ai.createExecution(owner, projectId,
                new AiService.CreateInput(body.specVersionId(), agentId, body.samples(), body.instructions(),
                        body.selectionId(), "NONE", body.reopenAccepted()), key), req);
    }

    public record PrelabelRequest(
            @NotNull UUID specVersionId,
            @NotNull String modelId,
            @Size(max = 10000) List<AiService.SelectionSample> samples,
            @Size(max = 500) String instructions,
            UUID selectionId,
            Boolean reopenAccepted) {}

    @GetMapping("/ai-executions/{executionId}")
    public ApiResponse<JsonNode> execution(@RequestHeader(value = "Authorization", required = false) String auth,
            @PathVariable UUID executionId, HttpServletRequest req) {
        return response(ai.execution(actor(auth), executionId), req);
    }

    @GetMapping("/ai-executions/{executionId}/results")
    public ApiResponse<JsonNode> results(@RequestHeader(value = "Authorization", required = false) String auth,
            @PathVariable UUID executionId, @RequestParam(defaultValue = "20") int limit,
            @RequestParam(required = false) String cursor, HttpServletRequest req) {
        return response(ai.results(actor(auth), executionId, limit, cursor), req);
    }

    @PostMapping("/ai-executions/{executionId}/cancel")
    public ApiResponse<JsonNode> cancel(@RequestHeader(value = "Authorization", required = false) String auth,
            @PathVariable UUID executionId, @RequestHeader("Idempotency-Key") String key,
            @Valid @RequestBody CancelRequest body, HttpServletRequest req) {
        return response(ai.cancel(actor(auth), executionId, body.baseRevision(), body.reason(), key), req);
    }

    @PostMapping("/rounds/{roundId}/confidence-policies")
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<JsonNode> confidencePolicy(@RequestHeader(value = "Authorization", required = false) String auth,
            @PathVariable UUID roundId, @RequestHeader("Idempotency-Key") String key,
            @Valid @RequestBody ConfidenceRequest body, HttpServletRequest req) {
        return response(ai.confidencePolicy(actor(auth), roundId,
                new AiService.ConfidenceInput(body.snapshotId(), body.lowerThreshold(), body.upperThreshold()), key), req);
    }

    @GetMapping("/rounds/{roundId}/confidence-policies")
    public ApiResponse<JsonNode> confidencePolicies(@RequestHeader(value = "Authorization", required = false) String auth,
            @PathVariable UUID roundId, HttpServletRequest req) {
        return response(ai.confidencePolicies(actor(auth), roundId), req);
    }

    @PostMapping("/ai-executions/{executionId}/retries")
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<JsonNode> retry(
            @RequestHeader(value = "Authorization", required = false) String auth,
            @PathVariable UUID executionId,
            @RequestHeader("Idempotency-Key") String key,
            @RequestBody AiService.RetryInput body,
            HttpServletRequest req) {
        return response(ai.retry(actor(auth), executionId, body, key), req);
    }

    public record CreateRequest(@NotNull UUID specVersionId, @NotNull UUID agentId, @Size(max = 10000) List<AiService.SelectionSample> samples, @Size(max = 500) String instructions,
            UUID selectionId,
            String referenceMode,
            Boolean reopenAccepted,
            UUID roundId) {}

    public record CancelRequest(@NotNull @Min(1) Long baseRevision, @Size(max = 1000) String reason) {}

    public record RegisterRequest(@NotNull String taskType, @NotNull String displayName, @NotNull String modelVersion,
            JsonNode capabilities, JsonNode supportedLabels, boolean supportsReference,
            String confidenceDescription, @NotNull String workerKey) {}

    public record ConfidenceRequest(@NotNull UUID snapshotId, @NotNull Double lowerThreshold, @NotNull Double upperThreshold) {}
}
