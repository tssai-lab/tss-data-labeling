package com.tss.labeling.review;

import static com.tss.labeling.common.WorkflowStore.error;

import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.identity.ActorService.ActorContext;

import org.springframework.stereotype.Service;

import java.util.*;

/**
 * Exact-answer/CAS validation shared by review, dispatch and finalization. Project must be locked
 * first.
 */
@Service
public class ResultScopeService {
    private final WorkflowStore s;

    public ResultScopeService(WorkflowStore s) {
        this.s = s;
    }

    public record Item(UUID sampleId, UUID resultId, Long baseReviewRevision) {}

    public record Scope(UUID specVersionId, List<Item> items) {}

    public Scope selection(
            ActorContext actor, UUID project, UUID id, String purpose, String action) {
        var row =
                s.one(
                        "SELECT *,expires_at<=CURRENT_TIMESTAMP AS expired FROM result_selection"
                            + " WHERE id=? AND project_id=? AND created_by=?",
                        id,
                        project,
                        actor.actorId());
        if (Boolean.TRUE.equals(row.get("expired")))
            throw error(410, "SELECTION_EXPIRED", "选择范围已过期");
        if (!purpose.equals(row.get("purpose"))
                || !Objects.equals(action, row.get("review_action")))
            throw error(409, "SELECTION_PURPOSE_MISMATCH", "选择用途或审核动作不一致");
        var items =
                s.db.query(
                        "SELECT sample_id,result_id,review_revision FROM result_selection_item"
                            + " WHERE selection_id=? ORDER BY ordinal",
                        (r, n) ->
                                new Item(
                                        r.getObject(1, UUID.class),
                                        r.getObject(2, UUID.class),
                                        r.getLong(3)),
                        id);
        return new Scope((UUID) row.get("spec_version_id"), items);
    }

    public void validate(
            UUID project, UUID spec, List<Item> items, boolean requireResult, boolean idle) {
        s.one("SELECT id FROM spec_version WHERE id=? AND project_id=?", spec, project);
        if (items == null || items.isEmpty() || items.size() > 10000)
            throw error(422, "INVALID_REQUEST", "范围必须包含 1 至 10000 个样本");
        Set<UUID> seen = new HashSet<>();
        var busyClaims = new ArrayList<Map<String, Object>>();
        for (var item : items) {
            if (item == null
                    || item.sampleId() == null
                    || item.baseReviewRevision() == null
                    || item.baseReviewRevision() < 0
                    || !seen.add(item.sampleId()))
                throw error(422, "INVALID_REQUEST", "样本、版本不能为空或重复");
            s.db.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", Object.class,
                    project + ":" + item.sampleId());
            s.one("SELECT id FROM sample WHERE id=? AND project_id=?", item.sampleId(), project);
            Long current =
                    s.db.query(
                            "SELECT revision FROM sample_review WHERE project_id=? AND sample_id=?"
                                + " AND spec_version_id=? FOR UPDATE",
                            r -> r.next() ? r.getLong(1) : 0L,
                            project,
                            item.sampleId(),
                            spec);
            if (!current.equals(item.baseReviewRevision()))
                throw error(409, "REVISION_CONFLICT", "审核版本已变化，请重新预览整个范围");
            if (requireResult && item.resultId() == null)
                throw error(422, "RESULT_SELECTION_REQUIRED", "请明确选择标注结果");
            if (item.resultId() != null) candidate(project, spec, item.sampleId(), item.resultId());
            if (idle) busyClaims.addAll(s.db.queryForList(
                    "SELECT " + BUSY_CLAIM_COLUMNS + " FROM sample_work_claim c"
                            + " JOIN publication_round r ON r.id=c.round_id"
                            + " WHERE c.project_id=? AND c.sample_id=?", project, item.sampleId()));
        }
        if (!busyClaims.isEmpty()) throw error(409, "SAMPLE_BUSY", busyMessage(busyClaims));
    }

    /** Match the outstanding work that keeps a round open, rather than its original mode. */
    public static final String BUSY_CLAIM_COLUMNS = """
            c.sample_id,
            (EXISTS(SELECT 1 FROM assignment a WHERE a.round_id=r.id
                    AND a.status IN ('CLAIMED','IN_PROGRESS'))
             OR EXISTS(SELECT 1 FROM package_slot ps WHERE ps.round_id=r.id
                    AND NOT EXISTS(SELECT 1 FROM assignment a WHERE a.slot_id=ps.id
                                   AND a.status='SUBMITTED'))) AS human_busy,
            EXISTS(SELECT 1 FROM ai_execution e WHERE e.round_id=r.id
                   AND e.status NOT IN ('SUCCEEDED','PARTIAL','FAILED','CANCELLED')) AS ai_busy
            """;

    /** Describe actual blocking work without changing claim or retry behavior. */
    public static String busyMessage(Collection<Map<String, Object>> claims) {
        boolean human = claims.stream().anyMatch(row -> Boolean.TRUE.equals(row.get("human_busy")));
        boolean ai = claims.stream().anyMatch(row -> Boolean.TRUE.equals(row.get("ai_busy")));
        String source = human && ai ? "人工标注和 AI 标注仍在处理中"
                : human ? "人工标注尚未完成（含待领取或待提交的任务）"
                : ai ? "AI 标注仍在处理中"
                : "样本占用尚未释放，处理来源未获取";
        long count = claims.stream().map(row -> row.get("sample_id")).distinct().count();
        return "所选样本中" + count + " 个样本暂不可发布：" + source + "，请先完成或取消对应任务后再发布";
    }

    public void checkReopen(UUID project, UUID spec, Collection<UUID> samples, Boolean reopen) {
        if (!Boolean.FALSE.equals(reopen)) return;
        var accepted =
                s.db.query(
                        "SELECT sample_id FROM sample_review WHERE project_id=?"
                            + " AND status='ACCEPTED'",
                        (r, n) -> r.getObject(1, UUID.class),
                        project);
        if (accepted.stream().anyMatch(samples::contains))
            throw error(409, "ACCEPTED_REQUIRES_REOPEN", "范围含已确认样本，请明确允许重新处理");
    }

    public Map<String, Object> candidate(UUID project, UUID spec, UUID sample, UUID result) {
        var rows =
                s.db.queryForList(
                        "SELECT *,result::text AS content FROM project_result_candidate WHERE"
                            + " project_id=? AND spec_version_id=? AND sample_id=? AND result_id=?",
                        project,
                        spec,
                        sample,
                        result);
        if (rows.isEmpty()) throw error(422, "RESULT_NOT_REVIEWABLE", "答案不属于该项目、规范或样本");
        var row = rows.get(0);
        if (!Boolean.TRUE.equals(row.get("current_version")))
            throw error(409, "RESULT_VERSION_CHANGED", "结果已修订，请重新选择");
        return row;
    }
}
