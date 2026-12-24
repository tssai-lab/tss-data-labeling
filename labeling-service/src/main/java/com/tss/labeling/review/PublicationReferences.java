package com.tss.labeling.review;

import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.plugins.TaskPluginRegistry;
import org.springframework.stereotype.Service;
import java.util.*;
import static com.tss.labeling.common.WorkflowStore.error;

/** Reference identity and content are checked when freezing and again at publication. */
@Service
public class PublicationReferences {
    private final WorkflowStore store;
    private final ResultScopeService scopes;
    private final TaskPluginRegistry plugins;
    public PublicationReferences(WorkflowStore store, ResultScopeService scopes, TaskPluginRegistry plugins) {
        this.store=store; this.scopes=scopes; this.plugins=plugins;
    }
    public record Reference(String kind, UUID id) {}
    public JsonNode freeze(UUID project, UUID spec, UUID sample, Reference reference) {
        if (reference == null || reference.id()==null) throw error(422,"INVALID_REFERENCE","重标样本需要上一轮参考结果");
        JsonNode content;
        if ("RESULT_CANDIDATE".equals(reference.kind())) {
            content=store.read((String)scopes.candidate(project,spec,sample,reference.id()).get("content"));
        } else if ("HUMAN_SUBMISSION".equals(reference.kind())) {
            var row=store.one("""
                SELECT si.result::text AS content,si.result_format,s.spec_version_id
                FROM submission_item si JOIN submission s ON s.id=si.submission_id
                WHERE si.submission_id=? AND si.sample_id=? AND s.project_id=?
                """,reference.id(),sample,project);
            var target=store.one("SELECT * FROM spec_version WHERE id=? AND project_id=?",spec,project);
            if (!spec.equals(row.get("spec_version_id"))
                    || !plugins.frozen(target).descriptor().resultFormat().equals(row.get("result_format")))
                throw error(422,"INVALID_REFERENCE","参考提交与冻结规范不一致");
            content=store.read((String)row.get("content"));
        } else throw error(422,"INVALID_REFERENCE","未知参考结果类型");
        return store.json.createObjectNode().put("kind",reference.kind()).put("id",reference.id().toString())
                .put("contentHash",store.hash(content));
    }
    public Map<UUID,Reference> validate(UUID project, UUID spec, UUID selection, String intent) {
        if (!Set.of("PUBLISH","REWORK").contains(intent)) throw error(422,"INVALID_REQUEST","未知发布用途");
        var scope=store.one("SELECT intent FROM result_selection WHERE id=? AND project_id=?",selection,project);
        if (!intent.equals(scope.get("intent"))) throw error(409,"SELECTION_PURPOSE_MISMATCH","发布用途与固定范围不一致");
        Map<UUID,Reference> refs=new LinkedHashMap<>();
        for(var row:store.db.queryForList("SELECT sample_id,reference_json::text AS reference FROM result_selection_item WHERE selection_id=? ORDER BY ordinal",selection)) {
            if ("PUBLISH".equals(intent)) {
                if(row.get("reference")!=null) throw error(422,"INVALID_REFERENCE","普通发布不能携带重标参考");
                continue;
            }
            if(row.get("reference")==null) throw error(422,"INVALID_REFERENCE","重标样本缺少参考");
            var frozen=store.read((String)row.get("reference"));
            var ref=new Reference(frozen.path("kind").asText(),UUID.fromString(frozen.path("id").asText()));
            UUID sample=(UUID)row.get("sample_id");
            if(!frozen.equals(freeze(project,spec,sample,ref))) throw error(409,"RESULT_VERSION_CHANGED","参考结果已修改，请重新确认发布");
            refs.put(sample,ref);
        }
        return refs;
    }

    public Map<UUID,String> reworkReasons(UUID selection, UUID spec) {
        return store.db.query("""
            SELECT i.sample_id, reason.feedback
            FROM result_selection_item i
            JOIN LATERAL (
                SELECT e.reason AS feedback
                FROM project_result_candidate c
                JOIN sample_review r ON r.project_id=c.project_id AND r.sample_id=c.sample_id
                    AND r.spec_version_id=c.spec_version_id
                JOIN review_event e ON e.project_id=r.project_id AND e.sample_id=r.sample_id
                    AND e.spec_version_id=r.spec_version_id AND e.after_revision=r.revision
                    AND e.execution_id=c.execution_id AND e.source_kind='AI' AND e.action='NEEDS_REVISION'
                WHERE i.reference_json->>'kind'='RESULT_CANDIDATE'
                    AND c.result_id=(i.reference_json->>'id')::uuid AND c.project_id=i.project_id
                    AND c.sample_id=i.sample_id AND c.spec_version_id=?
                    AND r.status='NEEDS_REVISION' AND r.revision=i.review_revision
                UNION ALL
                SELECT ri.reason
                FROM review_item ri JOIN submission s ON s.id=ri.submission_id
                WHERE i.reference_json->>'kind'='HUMAN_SUBMISSION'
                    AND ri.submission_id=(i.reference_json->>'id')::uuid AND ri.sample_id=i.sample_id
                    AND s.project_id=i.project_id AND s.spec_version_id=? AND ri.action='REJECT'
            ) reason ON TRUE
            WHERE i.selection_id=? AND reason.feedback IS NOT NULL
            """, rs -> {
            Map<UUID,String> reasons = new LinkedHashMap<>();
            while (rs.next()) {
                String reason = rs.getString("feedback");
                if (!reason.isBlank()) reasons.put(rs.getObject("sample_id", UUID.class), reason);
            }
            return reasons;
        }, spec, spec, selection);
    }
}
