package com.tss.labeling.review;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tss.labeling.common.BusinessException;
import com.tss.labeling.identity.ActorService.ActorContext;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;

@Service
public class ReviewService {

    private static final Set<String> ITEM_ACTIONS = Set.of("ACCEPT", "MODIFY", "REJECT", "CORRECTION", "CANCEL_ACCEPT");
    private static final Set<String> DECISION_ACTIONS = Set.of("ACCEPT", "REJECT", "CORRECTION");

    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final com.tss.labeling.tasks.TaskResultValidator validator;

    public ReviewService(JdbcTemplate db, ObjectMapper json,
            com.tss.labeling.tasks.TaskResultValidator validator) {
        this.db = db;
        this.json = json;
        this.validator = validator;
    }

    /** 需求方或提交者读取当前审核结论；不校验项目开放状态，已提交结果始终可读。 */
    @Transactional
    public JsonNode get(ActorContext actor, UUID submissionId) {
        Map<String, Object> s = reviewable(actor, submissionId);
        return view(submissionId, s);
    }

    /** 需求方逐样本作出接受/修改/退回/待修正；owner 专属，按幂等键去重。 */
    @Transactional
    public JsonNode reviewItems(ActorContext actor, UUID submissionId,
            List<ReviewController.ItemInput> items, String key) {
        Map<String, Object> s = ownerSubmission(actor, submissionId);
        String op = "PUT:/submissions/" + submissionId + "/review/items";
        String requestHash = hash(write(items));
        JsonNode previous = replay(actor.actorId(), op, key, requestHash);
        if (previous != null) {
            return previous;
        }
        if("ARCHIVED".equals(s.get("project_status")))throw error(409,"PROJECT_ARCHIVED","归档项目不可修改结果");
        Set<UUID> superseded = supersededSamples(submissionId);
        Set<UUID> seen = new HashSet<>();
        for (ReviewController.ItemInput item : items) {
            if (!seen.add(item.sampleId())) {
                throw error(422, "INVALID_REQUEST", "审核清单不能含重复样本");
            }
            if (!ITEM_ACTIONS.contains(item.action())) {
                throw error(422, "INVALID_REQUEST", "审核动作无效");
            }
            String previousAction = db.query(
                    "SELECT action FROM review_item WHERE submission_id=? AND sample_id=?",
                    rs -> rs.next() ? rs.getString(1) : null,
                    submissionId, item.sampleId());
            if ("REJECT".equals(previousAction) && !"REJECT".equals(item.action()))
                throw error(409, "RESULT_RETURNED_FOR_REWORK", "该提交已标记重标，不能再确认或修改");
            if (superseded.contains(item.sampleId()))
                throw error(409, "RESULT_SUPERSEDED", "该原提交已由重标结果确认，不能再次核查");
            apply(actor, submissionId, s.get("project_id"), item.sampleId(), item.action(), item.reason(), item.result());
        }
        JsonNode response = view(submissionId, s);
        remember(actor.actorId(), op, key, requestHash, submissionId, response);
        return response;
    }

    /** 需求方对整份提交一次作出接受/退回/待修正；owner 专属。 */
    @Transactional
    public JsonNode decide(ActorContext actor, UUID submissionId,
            ReviewController.DecisionInput input, String key) {
        Map<String, Object> s = ownerSubmission(actor, submissionId);
        String op = "POST:/submissions/" + submissionId + "/review/decide";
        String requestHash = hash(write(input));
        JsonNode previous = replay(actor.actorId(), op, key, requestHash);
        if (previous != null) {
            return previous;
        }
        if("ARCHIVED".equals(s.get("project_status")))throw error(409,"PROJECT_ARCHIVED","归档项目不可修改结果");
        if (!"ACCEPT".equals(input.action()) && (input.reason() == null || input.reason().isBlank()))
            throw error(422, "REVIEW_REASON_REQUIRED", "请填写本次操作原因");
        if (!DECISION_ACTIONS.contains(input.action())) {
            throw error(422, "INVALID_REQUEST", "整份决策仅支持接受/退回/待修正");
        }
        Set<UUID> superseded = supersededSamples(submissionId);
        var rows = db.queryForList(
                        "SELECT sample_id, result::text AS result FROM submission_item WHERE"
                            + " submission_id=? ORDER BY sample_id",
                submissionId);
        for (var row : rows) {
            UUID sampleId = (UUID) row.get("sample_id");
            if (superseded.contains(sampleId))
                throw error(409, "RESULT_SUPERSEDED", "该原提交已由重标结果确认，不能再次核查");
            String before = (String) row.get("result");
            String itemAction = db.query(
                    "SELECT action FROM review_item WHERE submission_id=? AND sample_id=?",
                    rs -> rs.next() ? rs.getString(1) : null,
                    submissionId, sampleId);
            if ("REJECT".equals(itemAction) && !"REJECT".equals(input.action()))
                throw error(409, "RESULT_RETURNED_FOR_REWORK", "该提交已标记重标，不能再确认或修改");
            // 整份接受保留逐项修改后的答案；其他决策覆盖逐项状态。
            if (!("ACCEPT".equals(input.action()) && "MODIFY".equals(itemAction))) {
                upsert(submissionId, sampleId, input.action(), null, null, input.reason(), actor.actorId());
            }
            syncSampleReview(submissionId, sampleId, input.action(), input.reason(), actor.actorId());
            audit(s.get("project_id"), submissionId, actor.actorId(), "REVIEW_DECIDE", sampleId,
                    before, "ACCEPT".equals(input.action()) ? before : null, input.reason(), itemAction == null ? "PENDING" : itemAction, input.action());
        }
        JsonNode response = view(submissionId, s);
        remember(actor.actorId(), op, key, requestHash, submissionId, response);
        return response;
    }

    /** 读取一条提交的审核审计记录，按时间升序分页。 */
    @Transactional
    public JsonNode audit(ActorContext actor, UUID submissionId, int limit, String cursor) {
        reviewable(actor, submissionId);
        if (limit < 1 || limit > 100) {
            throw error(400, "INVALID_REQUEST", "分页大小应为1至100");
        }
        UUID after;
        try {
            after = cursor == null ? null : UUID.fromString(cursor);
        } catch (IllegalArgumentException ex) {
            throw error(400, "INVALID_CURSOR", "分页游标无效");
        }
        if (after != null && db.queryForList("SELECT id FROM review_audit WHERE submission_id=? AND id=?", submissionId, after).isEmpty())
            throw error(400, "INVALID_CURSOR", "分页游标不属于当前提交");
        var rows = db.queryForList(
                        """
SELECT ra.id AS "auditId", ra.actor_id AS "actorId", ra.action, ra.sample_id AS "sampleId",
  COALESCE(ra.actor_name,a.display_name) AS "actorName", ra.before_action AS "beforeAction", ra.after_action AS "afterAction",
  sa.source_path AS "sourcePath",sa.metadata->>'displayName' AS "displayName",
  before_result::text AS "beforeResult", after_result::text AS "afterResult", reason,
  ra.created_at::text AS "createdAt"
FROM review_audit ra LEFT JOIN actor a ON a.id=ra.actor_id LEFT JOIN sample sa ON sa.id=ra.sample_id
WHERE ra.submission_id=? AND (?::uuid IS NULL OR (ra.created_at,ra.id) >
  (SELECT created_at,id FROM review_audit WHERE submission_id=? AND id=?))
ORDER BY ra.created_at ASC,ra.id ASC LIMIT ?
""", submissionId, after, submissionId, after, limit + 1);
        boolean more = rows.size() > limit;
        var items = more ? rows.subList(0, limit) : rows;
        for (var item : items) {
            if (item.get("beforeResult") != null) {
                item.put("beforeResult", read((String) item.get("beforeResult")));
            }
            if (item.get("afterResult") != null) {
                item.put("afterResult", read((String) item.get("afterResult")));
            }
        }
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("items", items);
        response.put("nextCursor", more ? items.get(items.size() - 1).get("auditId").toString() : null);
        return json.valueToTree(response);
    }

    private void apply(ActorContext actor, UUID submissionId, Object projectId,
            UUID sampleId, String action, String reason, JsonNode result) {
        Map<String, Object> row = one(
                        "SELECT result_format, result::text AS result FROM submission_item WHERE"
                                + " submission_id=? AND sample_id=?",
                submissionId, sampleId);
        var prior = db.queryForList("SELECT action,result::text AS result FROM review_item WHERE submission_id=? AND sample_id=?", submissionId, sampleId);
        String beforeAction = prior.isEmpty() ? "PENDING" : (String) prior.get(0).get("action");
        String before = !prior.isEmpty() && "MODIFY".equals(beforeAction)
                ? (String) prior.get(0).get("result") : (String) row.get("result");
        if (Set.of("MODIFY", "REJECT", "CORRECTION", "CANCEL_ACCEPT").contains(action)
                && (reason == null || reason.isBlank()))
            throw error(422, "REVIEW_REASON_REQUIRED", "修订、标记待修正或取消确认时必须填写本次操作原因");
        if ("CANCEL_ACCEPT".equals(action)) {
            cancelAcceptance(actor, submissionId, (UUID) projectId, sampleId, reason);
            upsert(submissionId, sampleId, "PENDING", null, null, reason, actor.actorId());
            audit(projectId, submissionId, actor.actorId(), "CANCEL_ACCEPT", sampleId, before,
                    (String) row.get("result"), reason, beforeAction, "PENDING");
            return;
        }
        String format = null;
        String after = null;
        if ("MODIFY".equals(action)) {
            format = validateModified(submissionId, sampleId, result);
            after = write(result);
        }
        upsert(submissionId, sampleId, action, format, after, reason, actor.actorId());
        syncSampleReview(submissionId, sampleId, action, reason, actor.actorId());
        // 接受不改动答案，审计里用冻结答案作为 after，便于追溯“按原样接受”。
        String auditAfter = "ACCEPT".equals(action) ? before : after;
        audit(projectId, submissionId, actor.actorId(), "REVIEW_ITEM", sampleId, before, auditAfter, reason, beforeAction, action);
    }

    /** 取消的必须是当前采用的这一份提交，不能借其他答案撤销确认。 */
    private void cancelAcceptance(ActorContext actor, UUID submission, UUID project, UUID sample, String reason) {
        db.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", Object.class, project + ":" + sample);
        var accepted = db.queryForList("SELECT * FROM sample_review WHERE project_id=? AND sample_id=? AND status='ACCEPTED' FOR UPDATE", project, sample);
        if (accepted.isEmpty() || !submission.equals(accepted.get(0).get("submission_id")))
            throw error(409, "ACCEPTED_RESULT_CHANGED", "当前确认结果已变化，请刷新后操作");
        var previous = accepted.get(0);
        db.update("UPDATE sample_review SET status='PENDING',source_kind=NULL,submission_id=NULL,execution_id=NULL,result_id=NULL,reviewed_by=?,reason=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE project_id=? AND sample_id=? AND status='ACCEPTED'", actor.actorId(), reason, project, sample);
        long revision = ((Number) previous.get("revision")).longValue();
        db.update("INSERT INTO review_event(id,project_id,sample_id,spec_version_id,actor_id,action,source_kind,submission_id,reason,before_revision,after_revision) VALUES (?,?,?,?,?,'SUBMISSION_CANCEL_ACCEPT','HUMAN',?,?,?,?)", UUID.randomUUID(), project, sample, previous.get("spec_version_id"), actor.actorId(), submission, reason, revision, revision + 1);
    }

    /** 修改结果按提交绑定的冻结规范校验，支持已注册的图片与能耗格式。 */
    private String validateModified(UUID submissionId, UUID sampleId, JsonNode result) {
        UUID spec =
                (UUID) one("SELECT spec_version_id FROM submission WHERE id=?", submissionId).get("spec_version_id");
        validator.validate (spec, sampleId, null,result, true);
        return validator.format( spec);
    }

    private void upsert(UUID submissionId, UUID sampleId, String action,
            String resultFormat, String resultJson, String reason, UUID actorId) {
        db.update(
                """
INSERT INTO review_item(submission_id, sample_id, action, result_format, result, reason, reviewed_by)
VALUES (?, ?, ?, ?, ?::jsonb, ?, ?)
ON CONFLICT (submission_id, sample_id) DO UPDATE SET
  action = EXCLUDED.action,
  result_format = EXCLUDED.result_format,
  result = EXCLUDED.result,
  reason = EXCLUDED.reason,
  reviewed_by = EXCLUDED.reviewed_by,
  reviewed_at = CURRENT_TIMESTAMP
""", submissionId, sampleId, action, resultFormat, resultJson, reason, actorId);
    }

    private void audit(Object projectId, UUID submissionId, UUID actorId, String action,
            UUID sampleId, String before, String after, String reason, String beforeAction, String afterAction) {
        db.update(
                """
INSERT INTO review_audit(id, project_id, submission_id, actor_id, action, sample_id, before_result, after_result, reason, before_action, after_action, actor_name)
VALUES (?, ?, ?, ?, ?, ?, ?::jsonb, ?::jsonb, ?, ?, ?, (SELECT display_name FROM actor WHERE id=?))
""", UUID.randomUUID(), projectId, submissionId, actorId, action, sampleId, before, after, reason, beforeAction, afterAction, actorId);
    }

    /** 将提交审核同步为最终成果使用的逐样本审核状态。 */
    private void syncSampleReview(UUID submissionId, UUID sampleId, String action, String reason, UUID actorId) {
        Map<String,Object> submission = one(
                        """
                        SELECT project_id, spec_version_id FROM submission WHERE id=?
                        """, submissionId);
        UUID projectId = (UUID) submission.get("project_id");
        UUID specVersionId = (UUID) submission.get("spec_version_id");
        db.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", Object.class,
                projectId + ":" + sampleId);
        one("SELECT id FROM sample WHERE id=? AND project_id=?", sampleId, projectId);

        boolean accepted = "ACCEPT".equals(action) || "MODIFY".equals(action);
        String status = accepted ? "ACCEPTED" : "NEEDS_REVISION";
        String sourceKind = accepted ? "HUMAN" : null;
        UUID sourceSubmissionId = accepted ? submissionId : null;
        Long oldRevision = db.query(
                        """
                        SELECT revision FROM sample_review
                        WHERE project_id=? AND sample_id=? AND spec_version_id=? FOR UPDATE
                        """, rs -> rs.next() ? rs.getLong(1) : 0L, projectId, sampleId, specVersionId);
        long beforeRevision = oldRevision == null ? 0L : oldRevision;
        Map<String, Object> acceptedReview = db.query(
                "SELECT submission_id, source_kind FROM sample_review WHERE project_id=?"
                        + " AND sample_id=? AND status='ACCEPTED' FOR UPDATE",
                rs -> {
                    if (!rs.next()) return Map.of();
                    Map<String, Object> row = new HashMap<>();
                    row.put("submission_id", rs.getObject("submission_id", UUID.class));
                    row.put("source_kind", rs.getString("source_kind"));
                    return row;
                }, projectId, sampleId);
        boolean currentAccepted = !acceptedReview.isEmpty();
        UUID currentSubmission = (UUID) acceptedReview.get("submission_id");
        boolean sameAcceptedSubmission = currentAccepted
                && "HUMAN".equals(acceptedReview.get("source_kind"))
                && submissionId.equals(currentSubmission);
        // 同一提交先逐样本修改、再整包确认属于同一个结果，不应被当成第二份确认。
        boolean continuingSameAcceptedSubmission = sameAcceptedSubmission
                && Set.of("ACCEPT", "MODIFY").contains(action);
        if (accepted && currentAccepted && !continuingSameAcceptedSubmission)
            throw error(409, "SAMPLE_ALREADY_ACCEPTED", "该样本已有已确认结果；如需更换，请先标记待修正");
        if (!accepted && currentAccepted && !sameAcceptedSubmission)
            throw error(409, "SAMPLE_ALREADY_ACCEPTED", "该样本已采用其他结果，请到已确认结果处取消确认后再操作");
        boolean acceptedByAnotherSubmission = currentAccepted && !submissionId.equals(currentSubmission);
        long afterRevision = acceptedByAnotherSubmission ? beforeRevision : beforeRevision + 1;

        if (!accepted)
            db.update(
                    "UPDATE sample_review SET status='NEEDS_REVISION', source_kind=NULL,"
                            + " submission_id=NULL, execution_id=NULL, result_id=NULL,"
                            + " revision=revision+1, updated_at=CURRENT_TIMESTAMP"
                            + " WHERE project_id=? AND sample_id=? AND status='ACCEPTED'"
                            + " AND spec_version_id<>?",
                    projectId, sampleId, specVersionId);

        if (!acceptedByAnotherSubmission) db.update(
                """
INSERT INTO sample_review(project_id,sample_id,spec_version_id,status,source_kind,submission_id,
  execution_id,reviewed_by,reason,revision)
VALUES (?,?,?,?,?,?,NULL,?,?,?)
ON CONFLICT (project_id,sample_id,spec_version_id) DO UPDATE SET
  status=EXCLUDED.status, result_id=NULL, source_kind=EXCLUDED.source_kind,
  submission_id=EXCLUDED.submission_id, execution_id=NULL,
  reviewed_by=EXCLUDED.reviewed_by, reason=EXCLUDED.reason,
  revision=sample_review.revision+1, updated_at=CURRENT_TIMESTAMP
""", projectId, sampleId, specVersionId, status, sourceKind, sourceSubmissionId,
                actorId, reason, afterRevision);
        db.update("""
                INSERT INTO review_event(id,project_id,sample_id,spec_version_id,actor_id,action,
                  source_kind,submission_id,execution_id,reason,before_revision,after_revision)
                VALUES (?,?,?,?,?,?,?,?,NULL,?,?,?)
                """, UUID.randomUUID(), projectId, sampleId, specVersionId, actorId,
                "SUBMISSION_" + action, "HUMAN", submissionId, reason, beforeRevision, afterRevision);
    }

    /** 汇总审核条目并推导整体状态：未审/全部接受/全部退回/全部待修正/部分。 */
    private JsonNode view(UUID submissionId, Map<String, Object> s) {
        long total = db.query("SELECT count(*) FROM submission_item WHERE submission_id=?",
                rs -> rs.next() ? rs.getLong(1) : 0L, submissionId);
        Map<String, Object> counts = one(
                        """
                        SELECT count(*) FILTER (WHERE action<>'PENDING') AS reviewed,
                          count(*) FILTER (WHERE action IN ('ACCEPT','MODIFY')) AS accepted,
                          count(*) FILTER (WHERE action = 'REJECT') AS rejected,
                          count(*) FILTER (WHERE action = 'CORRECTION') AS correction
                        FROM review_item WHERE submission_id=?
                        """, submissionId);
        int reviewed = ((Number) counts.get("reviewed")).intValue();
        int accepted = ((Number) counts.get("accepted")).intValue();
        int rejected = ((Number) counts.get("rejected")).intValue();
        int correction = ((Number) counts.get("correction")).intValue();
        String status;
        if (reviewed == 0) {
            status = "OPEN";
        } else if (reviewed == total && accepted == total) {
            status = "ACCEPTED";
        } else if (reviewed == total && rejected == total) {
            status = "REJECTED";
        } else if (reviewed == total && correction == total) {
            status = "CORRECTION";
        } else {
            status = "PARTIAL";
        }
        var items = db.queryForList(
                        """
SELECT si.sample_id AS "sampleId", ri.action, ri.result_format AS "resultFormat",
  ri.result::text AS result, ri.reason, ri.reviewed_by AS "reviewedBy",
  ri.reviewed_at::text AS "reviewedAt", reviewer.display_name AS "reviewedByName",
  EXISTS(SELECT 1 FROM sample_review sr WHERE sr.project_id=sub.project_id
    AND sr.sample_id=si.sample_id AND sr.status='ACCEPTED') AS "sampleAccepted",
  EXISTS(SELECT 1 FROM sample_review sr WHERE sr.project_id=sub.project_id
    AND sr.sample_id=si.sample_id AND sr.status='ACCEPTED' AND sr.source_kind='HUMAN'
    AND sr.submission_id=si.submission_id) AS "acceptedByThisSubmission"
FROM submission_item si
JOIN submission sub ON sub.id=si.submission_id
LEFT JOIN review_item ri ON ri.submission_id=si.submission_id AND ri.sample_id=si.sample_id
LEFT JOIN actor reviewer ON reviewer.id=ri.reviewed_by
WHERE si.submission_id=? ORDER BY si.sample_id
""", submissionId);
        Set<UUID> superseded = supersededSamples(submissionId);
        for (var item : items) {
            item.put("superseded", superseded.contains((UUID) item.get("sampleId")));
            if (item.get("result") != null) {
                item.put("result", read((String) item.get("result")));
            }
        }
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("submissionId", submissionId);
        response.put("projectId", s.get("project_id"));
        response.put("status", status);
        response.put("sampleCount", total);
        response.put("items", items);
        return json.valueToTree(response);
    }

    /** 找出已被后续重标提交并确认的旧样本答案。 */
    private Set<UUID> supersededSamples(UUID submissionId) {
        var rows = db.queryForList(
                """
                WITH RECURSIVE descendants(sample_id, submission_id) AS (
                  SELECT old_item.sample_id, child_submission.id
                  FROM submission_item old_item
                  JOIN round_item item ON item.sample_id=old_item.sample_id
                    AND item.reference_result_id=?
                  JOIN assignment child_assignment ON child_assignment.round_id=item.round_id
                    AND child_assignment.status='SUBMITTED'
                  JOIN submission child_submission ON child_submission.assignment_id=child_assignment.id
                  WHERE old_item.submission_id=?
                  UNION
                  SELECT prior.sample_id, child_submission.id
                  FROM descendants prior
                  JOIN round_item item ON item.sample_id=prior.sample_id
                    AND item.reference_result_id=prior.submission_id
                  JOIN assignment child_assignment ON child_assignment.round_id=item.round_id
                    AND child_assignment.status='SUBMITTED'
                  JOIN submission child_submission ON child_submission.assignment_id=child_assignment.id
                )
                SELECT DISTINCT d.sample_id AS "sampleId"
                FROM descendants d
                JOIN sample_review e ON e.submission_id=d.submission_id AND e.sample_id=d.sample_id
                WHERE e.status='ACCEPTED'
                """, submissionId, submissionId);
        Set<UUID> sampleIds = new HashSet<>();
        for (var row : rows) sampleIds.add((UUID) row.get("sampleId"));
        return sampleIds;
    }

    /** owner 或提交者均可查看审核结论。 */
    private Map<String, Object> reviewable(ActorContext actor, UUID submissionId) {
        enabled(actor.actorId());
        return one("""
                SELECT s.* FROM submission s JOIN project p ON p.id = s.project_id
                WHERE s.id = ? AND (s.submitted_by = ? OR p.owner_actor_id = ?)
                """, submissionId, actor.actorId(), actor.actorId());
    }

    /** 仅 owner 可执行审核；不泄露非本人项目是否存在。 */
    private Map<String, Object> ownerSubmission(ActorContext actor, UUID submissionId) {
        enabled(actor.actorId());
        var submission=one(
                """
                SELECT s.*,p.status AS project_status FROM submission s JOIN project p ON p.id = s.project_id
                WHERE s.id = ? AND p.owner_actor_id = ? AND p.deleted_at IS NULL FOR UPDATE OF p
                """, submissionId, actor.actorId());

        return submission;
    }

    private void enabled(UUID actor) {
        if (!"ENABLED".equals(one("SELECT status FROM actor WHERE id=? FOR SHARE", actor).get("status"))) {
            throw error(403, "LABELING_DISABLED", "标注账号已停用");
        }
    }

    private Map<String, Object> one(String sql, Object... args) {
        var rows = db.queryForList(sql, args);
        if (rows.isEmpty()) {
            throw error(404, "RESOURCE_NOT_FOUND", "请求资源不存在");
        }
        return rows.get(0);
    }

    private JsonNode replay(UUID actor, String op, String key, String requestHash) {
        if (key == null || key.isBlank() || key.length() > 200) {
            throw error(400, "INVALID_REQUEST", "需要有效的幂等键");
        }
        db.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", Object.class,
                actor + ":" + op + ":" + key);
        return db.query(
                "SELECT request_hash, response_body::text FROM idempotency_record WHERE actor_id=?"
                    + " AND operation=? AND idempotency_key=?",
                rs -> {
                    if (!rs.next()) {
                        return null;
                    }
                    if (!requestHash.equals(rs.getString(1))) {
                        throw error(409, "IDEMPOTENCY_CONFLICT", "同一幂等键请求内容不同");
                    }
                    return read(rs.getString(2));
                }, actor, op, key);
    }

    private void remember(UUID actor, String op, String key, String requestHash, UUID id, JsonNode response) {
        db.update(
                """
INSERT INTO idempotency_record(actor_id, operation, idempotency_key, request_hash, resource_id, response_body)
VALUES (?, ?, ?, ?, ?, ?::jsonb)
""", actor, op, key, requestHash, id, write(response));
    }

    private JsonNode read(String value) {
        try {
            return json.readTree(value);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private String write(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private String hash(String value) {
        try {
            return HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static BusinessException error(int status, String code, String message) {
        return new BusinessException(HttpStatus.valueOf(status), code, message);
    }
}
