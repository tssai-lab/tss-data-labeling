package com.tss.labeling.tasks;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.identity.ActorService.ActorContext;
import com.tss.labeling.imports.ImportStorage;
import com.tss.labeling.imports.RecordDataAdapter;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.*;
import static com.tss.labeling.common.WorkflowStore.error;

/** Bounded views of immutable records; assignment reads are scoped to package membership. */
@Service
public class RecordViewService {
    private final WorkflowStore s;
    private final TaskInputService inputs;
    private final RecordDataAdapter adapter;
    private final ImportStorage storage;
    public RecordViewService(WorkflowStore s, TaskInputService inputs, RecordDataAdapter adapter, ImportStorage storage) {
        this.s=s; this.inputs=inputs; this.adapter=adapter; this.storage=storage;
    }

    private Map<String,Object> assignment(ActorContext actor, UUID assignment) {
        s.enabled(actor);
        var row=s.one("""
            SELECT r.project_id,a.package_id,a.status,p.status AS project_status FROM assignment a
            JOIN publication_round r ON r.id=a.round_id JOIN project p ON p.id=r.project_id
            WHERE a.id=? AND a.actor_id=? AND p.deleted_at IS NULL
            """, assignment,actor.actorId());
        if(!Set.of("CLAIMED","IN_PROGRESS","SUBMITTED").contains(row.get("status")))
            throw error(409,"ASSIGNMENT_CLOSED","领取已结束");
        if(!"SUBMITTED".equals(row.get("status")) && !"OPEN".equals(row.get("project_status")))
            throw error(409,"PROJECT_CLOSED","项目当前不可标注");
        return row;
    }

    @Transactional
    public JsonNode preview(ActorContext actor, UUID project, UUID assignment, UUID resource, String sheet, int limit, int cursor) {
        if(limit<1 || limit>100 || cursor<0) throw error(400,"INVALID_REQUEST","每页应为 1 至 100 行，游标不能为负数");
        UUID packageId=null;
        if(assignment!=null) {
            var scope=assignment(actor,assignment);project=(UUID)scope.get("project_id");packageId=(UUID)scope.get("package_id");
        } else s.owner(actor,project,false);
        var parameters=new ArrayList<Object>();parameters.add(project);parameters.add(resource.toString());
        String where="s.project_id=? AND s.metadata->>'sourceResourceId'=? AND b.status='READY'";
        if(packageId!=null) {where+=" AND EXISTS(SELECT 1 FROM package_item i WHERE i.package_id=? AND i.sample_id=s.id)";parameters.add(packageId);}
        String from=" FROM sample s JOIN import_batch b ON b.id=s.batch_id WHERE "+where;
        var sheets=s.json.createArrayNode();
        for(var value:s.db.queryForList("SELECT DISTINCT s.metadata->>'sheet' AS sheet"+from+" ORDER BY sheet",parameters.toArray())) {
            if(value.get("sheet")!=null) sheets.add(value.get("sheet").toString());
        }
        if(sheet!=null) {from+=" AND s.metadata->>'sheet'=?";parameters.add(sheet);}
        long total=s.db.queryForObject("SELECT count(*)"+from,Long.class,parameters.toArray());
        if(total==0) throw error(404,"RESOURCE_NOT_FOUND","没有可访问的表格样本");
        parameters.add(limit+1);parameters.add(cursor);
        var rows=s.db.queryForList("SELECT s.id,s.metadata::text AS metadata,s.content_sha256"+from+
                " ORDER BY s.metadata->>'sheet' NULLS FIRST,(s.metadata->>'sourceRow')::bigint,s.id LIMIT ? OFFSET ?",parameters.toArray());
        boolean more=rows.size()>limit;
        if(more) rows=rows.subList(0,limit);
        var result=s.json.createObjectNode();var values=result.putArray("rows");
        for(var row:rows) {
            JsonNode metadata=s.read((String)row.get("metadata"));
            if(!"structured-record-input-v1".equals(metadata.path("inputFormat").asText()))
                throw error(422,"TEMPLATE_MISMATCH","当前来源不是结构化表格");
            var value=values.addObject();value.put("sampleId",row.get("id").toString());
            value.put("inputHash",(String)row.get("content_sha256"));
            value.set("sourceRow",metadata.path("sourceRow"));value.set("sheet",metadata.path("sheet"));
            value.set("record",metadata.path("record"));
            if(!result.has("columns")) {
                result.set("columns",metadata.path("columns"));result.set("sourceName",metadata.path("sourcePath"));
                String name=metadata.path("sourcePath").asText();result.put("format",name.substring(name.lastIndexOf('.')+1).toUpperCase(Locale.ROOT));
            }
        }
        result.set("sheets",sheets);result.put("totalRows",total);
        if(more) result.put("nextCursor",cursor+rows.size());else result.putNull("nextCursor");
        return result;
    }

    @Transactional
    public JsonNode source(ActorContext actor, UUID project, UUID assignment, UUID sample) {
        JsonNode input;
        if(assignment!=null) {
            var scope=assignment(actor,assignment);
            s.one("SELECT sample_id FROM package_item WHERE package_id=? AND sample_id=?",scope.get("package_id"),sample);
            project=(UUID)scope.get("project_id");input=inputs.assignment(actor,assignment,sample);
        } else input=inputs.owner(actor,project,sample);
        if(!"semi-structured-document-input-v1".equals(input.path("inputFormat").asText()))
            throw error(422,"TEMPLATE_MISMATCH","当前样本不是半结构化文档");
        UUID resource=UUID.fromString(input.path("sourceResourceId").asText());
        var origin=s.one("""
            SELECT r.batch_id FROM input_resource r JOIN sample s ON s.batch_id=r.batch_id
            WHERE r.id=? AND r.project_id=? AND s.id=? AND s.project_id=r.project_id
            """,resource,project,sample);
        try {
            var file=storage.sample((UUID)origin.get("batch_id"),resource);
            if(!ImportStorage.sha256(file).equals(input.path("sourceHash").asText()))
                throw error(409,"INPUT_HASH_MISMATCH","原始文件摘要已变化");
            var result=(ObjectNode)adapter.sourceView(file,input.path("sourcePath").asText(),input.path("sourceRow").asLong());
            result.set("inputHash",input.path("inputHash"));return result;
        } catch(java.io.IOException exception) {throw error(503,"STORAGE_UNAVAILABLE","原始文档不可读取");}
    }
}
