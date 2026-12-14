package com.tss.labeling.ai;

import static com.tss.labeling.common.WorkflowStore.error;

import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.common.ApiResponse;
import com.tss.labeling.identity.ActorService;
import com.tss.labeling.identity.IdentityClient;
import com.tss.labeling.identity.MeController;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.request.async.DeferredResult;

import java.util.UUID;
import java.util.concurrent.TimeoutException;

@RestController
public class AssistantController {
    private static final String PUBLIC = "/api/labeling/v1/assignments/{assignmentId}/samples/{sampleId}/assistant";
    private static final String INTERNAL = "/internal/labeling/v1/assistant-jobs";

    private final AssistantService assistant;
    private final IdentityClient identity;
    private final ActorService actors;

    public AssistantController(AssistantService assistant, IdentityClient identity, ActorService actors) {
        this.assistant = assistant;
        this.identity = identity;
        this.actors = actors;
    }

    @PostMapping(PUBLIC + "/suggestions")
    public DeferredResult<ApiResponse<JsonNode>> suggestions(
            @RequestHeader(value = "Authorization", required = false) String auth,
            @RequestHeader("Idempotency-Key") String key, @PathVariable UUID assignmentId,
            @PathVariable UUID sampleId, @Valid @RequestBody SuggestionRequest body,
            HttpServletRequest request) {
        return submit(auth, key, assignmentId, sampleId, body.specVersionId(), body.connectionId(), null, request);
    }

    @PostMapping(PUBLIC + "/questions")
    public DeferredResult<ApiResponse<JsonNode>> questions(
            @RequestHeader(value = "Authorization", required = false) String auth,
            @RequestHeader("Idempotency-Key") String key, @PathVariable UUID assignmentId,
            @PathVariable UUID sampleId, @Valid @RequestBody QuestionRequest body,
            HttpServletRequest request) {
        return submit(auth, key, assignmentId, sampleId, body.specVersionId(), body.connectionId(),
                body.question().strip(), request);
    }

    private DeferredResult<ApiResponse<JsonNode>> submit(
            String auth, String key, UUID assignment, UUID sample, UUID spec, UUID connectionId,
            String question, HttpServletRequest request) {
        var actor = actors.resolve(identity.currentUser(auth));
        var response = assistant.submit(new AssistantService.Request(actor, assignment, sample, spec, connectionId, question, key));
        var result = new DeferredResult<ApiResponse<JsonNode>>(55_000L);
        String requestId = MeController.requestId(request);
        response.whenComplete((data, failure) -> {
            if (failure == null) result.setResult(ApiResponse.success(data, requestId));
            else if (failure instanceof TimeoutException)
                result.setErrorResult(error(504, "ASSISTANT_TIMEOUT", "助手响应超时，请重试"));
            else result.setErrorResult(failure);
        });
        return result;
    }

    @PostMapping(INTERNAL + "/claim")
    public ResponseEntity<JsonNode> claim(
            @RequestHeader(value = "X-Worker-Key", required = false) String workerKey) {
        JsonNode job = assistant.claim(workerKey);
        return job == null ? ResponseEntity.noContent().build()
                : ResponseEntity.ok().header("Cache-Control", "private, no-store").body(job);
    }

    @GetMapping(INTERNAL + "/{id}/credential")
    public ResponseEntity<JsonNode> credential(
            @RequestHeader(value = "X-Worker-Key", required = false) String workerKey, @PathVariable UUID id) {
        return ResponseEntity.ok().header("Cache-Control", "private, no-store")
                .body(assistant.credential(workerKey, id));
    }

    @GetMapping(INTERNAL + "/{id}/data")
    public ResponseEntity<JsonNode> data(
            @RequestHeader(value = "X-Worker-Key", required = false) String workerKey, @PathVariable UUID id) {
        return ResponseEntity.ok().header("Cache-Control", "private, no-store").body(assistant.data(workerKey, id));
    }

    @GetMapping(INTERNAL + "/{id}/file")
    public ResponseEntity<Resource> file(
            @RequestHeader(value = "X-Worker-Key", required = false) String workerKey, @PathVariable UUID id) {
        var file = assistant.file(workerKey, id);
        return ResponseEntity.ok().header("Cache-Control", "private, no-store")
                .contentType(MediaType.parseMediaType(file.mediaType())).contentLength(file.sizeBytes())
                .body(file.resource());
    }

    @PutMapping(INTERNAL + "/{id}/output")
    public ResponseEntity<Void> output(
            @RequestHeader(value = "X-Worker-Key", required = false) String workerKey, @PathVariable UUID id,
            @RequestBody JsonNode body) {
        assistant.complete(workerKey, id, body);
        return ResponseEntity.noContent().build();
    }

    public record SuggestionRequest(@NotNull UUID specVersionId, UUID connectionId) {}
    public record QuestionRequest(@NotNull UUID specVersionId, UUID connectionId,
                                  @NotBlank @Size(max = 500) String question) {}
}
