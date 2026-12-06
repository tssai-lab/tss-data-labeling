package com.tss.labeling.tasks;

import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.common.ApiResponse;
import com.tss.labeling.identity.*;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;
import java.util.UUID;

@RestController
@RequestMapping("/api/labeling/v1")
public class RecordViewController {
    private final RecordViewService views; private final IdentityClient identity; private final ActorService actors;
    public RecordViewController(RecordViewService views, IdentityClient identity, ActorService actors) {
        this.views=views;this.identity=identity;this.actors=actors;
    }
    private ActorService.ActorContext actor(String auth){return actors.resolve(identity.currentUser(auth));}
    private ApiResponse<JsonNode> out(JsonNode value,HttpServletRequest req){return ApiResponse.success(value,MeController.requestId(req));}

    @GetMapping("/projects/{project}/record-preview")
    public ApiResponse<JsonNode> ownerPreview(@RequestHeader(value="Authorization",required=false)String auth,
            @PathVariable UUID project,@RequestParam UUID sourceResourceId,@RequestParam(required=false)String sheet,
            @RequestParam(defaultValue="100")int limit,@RequestParam(defaultValue="0")int cursor,HttpServletRequest req) {
        return out(views.preview(actor(auth),project,null,sourceResourceId,sheet,limit,cursor),req);
    }
    @GetMapping("/assignments/{assignment}/record-preview")
    public ApiResponse<JsonNode> assignmentPreview(@RequestHeader(value="Authorization",required=false)String auth,
            @PathVariable UUID assignment,@RequestParam UUID sourceResourceId,@RequestParam(required=false)String sheet,
            @RequestParam(defaultValue="100")int limit,@RequestParam(defaultValue="0")int cursor,HttpServletRequest req) {
        return out(views.preview(actor(auth),null,assignment,sourceResourceId,sheet,limit,cursor),req);
    }
    @GetMapping("/projects/{project}/samples/{sample}/source-view")
    public ApiResponse<JsonNode> ownerSource(@RequestHeader(value="Authorization",required=false)String auth,
            @PathVariable UUID project,@PathVariable UUID sample,HttpServletRequest req) {
        return out(views.source(actor(auth),project,null,sample),req);
    }
    @GetMapping("/assignments/{assignment}/samples/{sample}/source-view")
    public ApiResponse<JsonNode> assignmentSource(@RequestHeader(value="Authorization",required=false)String auth,
            @PathVariable UUID assignment,@PathVariable UUID sample,HttpServletRequest req) {
        return out(views.source(actor(auth),null,assignment,sample),req);
    }
}
