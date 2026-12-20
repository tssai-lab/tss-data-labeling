package com.tss.labeling.usage;

import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.common.ApiResponse;
import com.tss.labeling.identity.ActorService;
import com.tss.labeling.identity.IdentityClient;
import com.tss.labeling.identity.MeController;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static com.tss.labeling.common.WorkflowStore.error;

@RestController
@RequestMapping("/api/labeling/v1")
public class SampleQuotaController {
    private final IdentityClient identity;
    private final ActorService actors;
    private final SampleQuotaService quotas;

    public SampleQuotaController(IdentityClient identity, ActorService actors, SampleQuotaService quotas) {
        this.identity = identity;
        this.actors = actors;
        this.quotas = quotas;
    }

    @GetMapping("/me/sample-quotas")
    public ApiResponse<List<SampleQuotaService.QuotaView>> mine(
            @RequestHeader(value = "Authorization", required = false) String authorization, HttpServletRequest request) {
        var actor = actors.resolve(identity.currentUser(authorization));
        return ApiResponse.success(quotas.list(actor.actorId()), MeController.requestId(request));
    }

    @PutMapping("/admin/users/{actorId}/sample-quotas")
    public ApiResponse<List<SampleQuotaService.QuotaView>> configure(
            @RequestHeader(value = "Authorization", required = false) String authorization,
            @PathVariable String actorId, @RequestBody ConfigureQuota body, HttpServletRequest request) {
        var caller = actors.resolve(identity.currentUser(authorization));
        UUID target;
        try { target = UUID.fromString(actorId); }
        catch (IllegalArgumentException exception) { throw error(400, "INVALID_REQUEST", "标注账号编号无效"); }
        var limits = new java.util.LinkedHashMap<String, Long>();
        if (body.limits() == null) throw error(422, "INVALID_SAMPLE_QUOTA", "请填写四个大类的额度");
        for (var entry : body.limits().entrySet()) {
            JsonNode value = entry.getValue();
            if (value == null || !value.isIntegralNumber() || !value.canConvertToLong())
                throw error(422, "INVALID_SAMPLE_QUOTA", "样本额度必须是非负整数");
            limits.put(entry.getKey(), value.longValue());
        }
        return ApiResponse.success(quotas.configure(caller, target, limits, body.reason()), MeController.requestId(request));
    }

    public record ConfigureQuota(Map<String, JsonNode> limits, String reason) {}
}
