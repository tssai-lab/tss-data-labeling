package com.tss.labeling.project;

import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.common.ApiResponse;
import com.tss.labeling.identity.*;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.HttpStatus;
import java.util.UUID;

@RestController
@RequestMapping("/api/labeling/v1")
public class BusinessTemplateController {
    private final BusinessTemplateService templates;
    private final IdentityClient identity;
    private final ActorService actors;
    public BusinessTemplateController(BusinessTemplateService templates, IdentityClient identity, ActorService actors) {
        this.templates=templates; this.identity=identity; this.actors=actors;
    }
    @GetMapping({"/business-templates","/admin/business-templates"})
    public ApiResponse<JsonNode> list(@RequestHeader(value="Authorization",required=false) String auth,
            @RequestParam(required=false) String taskType, HttpServletRequest request) {
        return ApiResponse.success(templates.list(actors.resolve(identity.currentUser(auth)),taskType,
                request.getRequestURI().contains("/admin/")),MeController.requestId(request));
    }
    @PostMapping("/admin/business-templates")
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<JsonNode> create(@RequestHeader(value="Authorization",required=false) String auth,
            @RequestHeader("Idempotency-Key") String key,@RequestBody BusinessTemplateService.Input input,HttpServletRequest request) {
        return ApiResponse.success(templates.save(actors.resolve(identity.currentUser(auth)),null,input,key),MeController.requestId(request));
    }
    @PutMapping("/admin/business-templates/{id}")
    public ApiResponse<JsonNode> update(@RequestHeader(value="Authorization",required=false) String auth,
            @PathVariable UUID id,@RequestHeader("Idempotency-Key") String key,@RequestBody BusinessTemplateService.Input input,HttpServletRequest request) {
        return ApiResponse.success(templates.save(actors.resolve(identity.currentUser(auth)),id,input,key),MeController.requestId(request));
    }
}
