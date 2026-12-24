package com.tss.labeling.ai;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tss.labeling.common.BusinessException;
import com.tss.labeling.identity.ActorService.ActorContext;
import com.tss.labeling.imports.ImportService.SampleFile;
import com.tss.labeling.imports.ImportStorage;
import com.tss.labeling.imports.NativeTaskService;
import com.tss.labeling.review.OutcomeService;
import jakarta.validation.constraints.NotNull;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.*;
import java.util.stream.Collectors;

@Service
public class AiService {
    private static final String RETIRED_SCHEMA_VERSION = "label-studio-v1";

    private static final Set<String> TERMINAL = Set.of("SUCCEEDED", "PARTIAL", "FAILED", "CANCELLED");
    private static final String GENERIC_AI_ERROR = "AI 处理失败，请根据错误码排查或联系管理员。";

    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final com.tss.labeling.tasks.TaskResultValidator validator;
    private final ImportStorage storage;
    private final OutcomeService outcomes;
    private final com.tss.labeling.review.ReferenceService references;
    private final com.tss.labeling.review.ResultScopeService scopes;
    private final com.tss.labeling.plugins.TaskPluginRegistry plugins;
    private final com.tss.labeling.annotators.AnnotatorProviderRegistry annotators;
    private final com.tss.labeling.usage.UsageEventRecorder usageEvents;
    private final int maxSamples;
    private final NativeTaskService nativeTasks;
    private final OnlineModelCredentials onlineCredentials;

    @Value("${labeling.ai.worker-lease-seconds:120}")
    private int workerLeaseSeconds = 120;

    private Set<UUID> onlineOnlyAgentIds = Set.of();

    @Value("${LABELING_ONLINE_ONLY_AGENT_IDS:}")
    void configureOnlineOnlyAgents(String ids) {
        onlineOnlyAgentIds = Arrays.stream(ids.split(","))
                .map(String::trim)
                .filter(id -> !id.isEmpty())
                .map(UUID::fromString)
                .collect(Collectors.toUnmodifiableSet());
    }

    public AiService(JdbcTemplate db, ObjectMapper json, ImportStorage storage, OutcomeService outcomes,
            com.tss.labeling.tasks.TaskResultValidator validator,
            com.tss.labeling.review.ResultScopeService scopes,
            com.tss.labeling.review.ReferenceService references,
            com.tss.labeling.plugins.TaskPluginRegistry plugins,
            com.tss.labeling.annotators.AnnotatorProviderRegistry annotators,
            com.tss.labeling.usage.UsageEventRecorder usageEvents,
            NativeTaskService nativeTasks, OnlineModelCredentials onlineCredentials,
            @Value("${labeling.tasks.max-samples:10000}") int maxSamples) {
        this.db = db;
        this.json = json;
        this.validator = validator; this.plugins = plugins; this.annotators = annotators;
        this.usageEvents = usageEvents;
        this.storage = storage;
        this.outcomes = outcomes;
        this.scopes = scopes;
        this.references = references;
        this.maxSamples = maxSamples;
        this.nativeTasks = nativeTasks;
        this.onlineCredentials = onlineCredentials;
    }

    // ---------- 公开接口（需求方） ----------

    @Transactional
    public JsonNode agents(ActorContext actor, String taskType) {
        enabled(actor.actorId());
        var rows = db.queryForList(
                        """
SELECT id AS "agentId", display_name AS "displayName", task_type AS "taskType",
  model_version AS "modelVersion", supports_reference AS "supportsReference",
  confidence_description AS "confidenceDescription", capabilities::text AS "capabilitiesJson", enabled
FROM ai_agent_config WHERE enabled=TRUE AND (? = '' OR task_type = ?) ORDER BY display_name
""", taskType, taskType).stream()
                .filter(row -> !onlineOnlyAgentIds.contains(row.get("agentId")))
                .filter(row -> !isOnlineRecordWorker(read((String) row.get("capabilitiesJson"))))
                .toList();
        rows.forEach(row -> {
            JsonNode capabilities = read((String) row.remove("capabilitiesJson"));
            row.put("providerId", "ai-agent-worker");
            row.put("providerVersion", annotators.forExecutionMode("AI_AGENT").descriptor().version());
            row.put("annotatorType", capabilities.path("annotatorType").asText("MODEL"));
            row.put("capabilities", capabilities);
        });
        return json.valueToTree(rows);
    }

    @Transactional
    public JsonNode registerAgent(ActorContext actor, RegisterInput input, String key) {
        enabled(actor.actorId());
        if (!actor.labelingAdmin()) throw error(403,"FORBIDDEN","仅标注管理员可注册 Agent");
        JsonNode capabilities = input.capabilities() == null ? json.createObjectNode() : input.capabilities();
        JsonNode supportedLabels = input.supportedLabels() == null ? json.createArrayNode() : input.supportedLabels();
        if (!capabilities.isObject() || !supportedLabels.isArray())
            throw error(422,"INVALID_AGENT_CONFIG","capabilities 必须是对象，supportedLabels 必须是数组");
        if (capabilities.has("onlineTemplates")) {
            var templates = capabilities.get("onlineTemplates");
            if (!templates.isArray())
                throw error(422, "INVALID_AGENT_CONFIG", "onlineTemplates 必须是模板版本数组");
            for (JsonNode template : templates) {
                String[] binding = template.asText("").split("@", -1);
                if (!template.isTextual() || binding.length != 2 || binding[0].isBlank() || binding[1].isBlank())
                    throw error(422, "INVALID_AGENT_CONFIG", "在线模板能力必须使用 templateId@templateVersion");
                plugins.resolve(input.taskType(), binding[0], binding[1]);
            }
        }
        String op = "POST:/admin/agents", hash = hash(write(input));
        JsonNode previous = replay(actor.actorId(), op, key, hash);
        if (previous != null) return previous;
        if (input.workerKey() == null
                || input.workerKey().isBlank()
                || input.workerKey().length() > 1000
                || input.displayName() == null
                || input.displayName().isBlank()
                || input.displayName().length() > 200
                || input.modelVersion() == null
                || input.modelVersion().isBlank()
                || input.modelVersion().length() > 120)
            throw error(422, "INVALID_AGENT_CONFIG", "Agent 名称、版本和工作端凭据无效");
        db.queryForObject(
                "SELECT pg_advisory_xact_lock(hashtextextended(?,0))",
                Object.class,
                "worker-key:" + hash(input.workerKey()));
        if (Boolean.TRUE.equals(
                db.queryForObject(
                        "SELECT EXISTS(SELECT 1 FROM ai_agent_config WHERE worker_key_hash=?)",
                        Boolean.class,
                        hash(input.workerKey()))))
            throw error(409, "WORKER_KEY_CONFLICT", "工作端凭据已注册");
        UUID actorId = UUID.randomUUID();
        db.update(
                "INSERT INTO actor(id, kind, identity_user_id, display_name) VALUES (?, 'MODEL',"
                    + " NULL, ?)", actorId, input.displayName());
        UUID agentId = UUID.randomUUID();
        db.update(
                """
INSERT INTO ai_agent_config(id, actor_id, task_type, display_name, model_version, capabilities,
  supported_labels, supports_reference, confidence_description, worker_key_hash)
VALUES (?,?,?,?,?,?::jsonb,?::jsonb,?,?,?)
""", agentId, actorId, input.taskType(), input.displayName(), input.modelVersion(),
                write(capabilities), write(supportedLabels), input.supportsReference(),
                input.confidenceDescription(), hash(input.workerKey()));
        JsonNode response = json.valueToTree(Map.of("agentId", agentId, "actorId", actorId));
        remember(actor.actorId(), op, key, hash, agentId, response);
        return response;
    }

    @Transactional
    public JsonNode confidencePolicy(ActorContext actor, UUID roundId, ConfidenceInput input, String key) {
        enabled(actor.actorId());
        Map<String,Object> r = one(
                        "SELECT r.*, p.owner_actor_id FROM publication_round r JOIN project p ON"
                                + " p.id=r.project_id WHERE r.id=? FOR UPDATE", roundId);
        if (!actor.actorId().equals(r.get("owner_actor_id"))) throw error(404,"RESOURCE_NOT_FOUND","轮次不存在");
        if (!(annotators.executionMode("ai-agent-worker").equals(r.get("mode"))
                || "MIXED".equals(r.get("mode")))) throw error(422,"INVALID_EXECUTION_MODE","仅含 AI 执行的轮次可设置置信度分档");
        Map<String,Object> e = one(
                "SELECT e.* FROM ai_execution e JOIN ai_result_snapshot s ON s.execution_id=e.id"
                        + " WHERE e.round_id=? AND s.id=?",
                roundId, input.snapshotId());
        if (!TERMINAL.contains(e.get("status"))) throw error(409,"AI_RESULTS_NOT_READY","执行尚未终结");
        Map<String,Object> snap = one("SELECT * FROM ai_result_snapshot WHERE execution_id=?", e.get("id"));
        if (input.lowerThreshold() == null || input.upperThreshold() == null
                || !(input.lowerThreshold() >= 0 && input.lowerThreshold() < input.upperThreshold() && input.upperThreshold() <= 1))
            throw error(422,"INVALID_THRESHOLDS","阈值需满足 0≤L<H≤1");
        String op = "POST:/rounds/" + roundId + "/confidence-policies", hash = hash(write(input));
        JsonNode previous = replay(actor.actorId(), op, key, hash);
        if (previous != null) return previous;
        UUID id = UUID.randomUUID();
        db.update(
                """
INSERT INTO confidence_policy(id,project_id,round_id,execution_id,snapshot_id,model_version,lower_threshold,upper_threshold,created_by)
VALUES (?,?,?,?,?,?,?,?,?)
""", id, r.get("project_id"), roundId, e.get("id"), snap.get("id"), e.get("model_version"),
                input.lowerThreshold(), input.upperThreshold(), actor.actorId());
        JsonNode response = json.valueToTree(Map.of("policyId", id, "roundId", roundId, "executionId", e.get("id"),
                "snapshotId", snap.get("id"), "modelVersion", e.get("model_version"),
                "lowerThreshold", input.lowerThreshold(), "upperThreshold", input.upperThreshold(), "revision", 1));
        remember(actor.actorId(), op, key, hash, id, response);
        return response;
    }

    @Transactional
    public JsonNode confidencePolicies(ActorContext actor, UUID roundId) {
        enabled(actor.actorId());
        Map<String,Object> r = one(
                        "SELECT r.*, p.owner_actor_id FROM publication_round r JOIN project p ON"
                                + " p.id=r.project_id WHERE r.id=?", roundId);
        if (!actor.actorId().equals(r.get("owner_actor_id"))) throw error(404,"RESOURCE_NOT_FOUND","轮次不存在");
        return json.valueToTree(db.queryForList(
                        """
SELECT id AS "policyId", execution_id AS "executionId", snapshot_id AS "snapshotId", model_version AS "modelVersion",
  lower_threshold AS "lowerThreshold", upper_threshold AS "upperThreshold", revision, created_at::text AS "createdAt"
FROM confidence_policy WHERE round_id=? ORDER BY created_at DESC
""", roundId));
    }

    @Transactional
    public JsonNode createExecution(ActorContext actor, UUID project, CreateInput input, String key) {
        return createExecutionForGroup(actor, project, input, key, null);
    }

    @Transactional
    public JsonNode createExecutionForGroup(ActorContext actor, UUID project, CreateInput input, String key, UUID groupId) {
        return createExecutionForGroup(actor, project, input, key, groupId, null, Map.of());
    }

    @Transactional
    public JsonNode createExecutionForGroup(ActorContext actor, UUID project, CreateInput input, String key, UUID groupId,
                                           JsonNode onlineModel, Map<UUID,String> reworkReasons) {
        enabled(actor.actorId());
        Map<String,Object> p = project(project, true);
        owner(actor, p);
        writable(p);
        String op = "POST:/projects/" + project + "/ai-executions";
        Object request = onlineModel == null ? input : List.of(input, onlineModel);
        String hash = hash(write(reworkReasons.isEmpty() ? request : List.of(request, reworkReasons)));
        JsonNode previous = replay(actor.actorId(), op, key, hash);
        if (previous != null) return previous;
        if (onlineModel == null && onlineOnlyAgentIds.contains(input.agentId()))
            throw error(422, "LOCAL_MODEL_DISABLED", "本地推理已停用，请选择在线模型后发布");
        Map<String,Object> spec = one("SELECT * FROM spec_version WHERE id=? AND project_id=?", input.specVersionId(), project);
        if (!Objects.equals(spec.get("task_type"), p.get("task_type"))) throw error(409,"SPEC_MISMATCH","规范任务类型不匹配");
        var agentRows = db.queryForList("SELECT * FROM ai_agent_config WHERE id=? AND enabled=TRUE", input.agentId());
        if (agentRows.isEmpty()) throw error(422,"AGENT_UNAVAILABLE","所选模型不存在或已停用，请刷新模型列表后重新选择");
        Map<String,Object> agent = agentRows.get(0);
        if (!spec.get("task_type").equals(agent.get("task_type"))) throw error(422,"AGENT_INCOMPATIBLE","Agent 不支持该项目任务类型");
        if (onlineModel == null && isOnlineRecordWorker(read(agent.get("capabilities").toString())))
            throw error(422, "LOCAL_MODEL_DISABLED", "请为当前标注任务选择在线模型后发布");
        UUID roundId = input.roundId();
        Map<String, Object> attachedRound = null;
        if (roundId == null && ((input.samples() == null) == (input.selectionId() == null)))
            throw error(422, "INVALID_REQUEST", "samples 与 selectionId 必须二选一");
        if (input.referenceMode() != null
                && !Set.of("NONE", "SELECTED").contains(input.referenceMode()))
            throw error(422, "INVALID_REFERENCE_MODE", "referenceMode 仅支持 NONE 或 SELECTED");
        if (roundId == null && "SELECTED".equals(input.referenceMode()) && input.selectionId() == null)
            throw error(422, "INVALID_REFERENCE_MODE", "SELECTED 参考模式需要 selectionId");
        List<SelectionSample> selected = input.samples();
        if (roundId != null) {
            attachedRound = one(
                    "SELECT * FROM publication_round WHERE id=? AND project_id=? FOR UPDATE",
                    roundId, project);
            if (!input.specVersionId().equals(attachedRound.get("spec_version_id")))
                throw error(409, "SPEC_MISMATCH", "执行单元必须使用轮次绑定的标注规范");
            if (!Set.of("AI_AGENT", "HUMAN_POOL", "MIXED").contains(attachedRound.get("mode")))
                throw error(409, "INVALID_ROUND_MODE", "该轮次不支持 AI 执行");
            if (!"OPEN".equals(attachedRound.get("status"))
                    && !("AI_AGENT".equals(attachedRound.get("mode"))
                            && "CLOSED".equals(attachedRound.get("status"))))
                throw error(409, "ROUND_CLOSED", "只能向开放轮次添加 AI 执行");
            selected = db.query(
                    "SELECT sample_id,reference_result_id,reference_candidate_id FROM round_item"
                            + " WHERE round_id=? ORDER BY ordinal",
                    (rs, row) -> new SelectionSample(
                            rs.getObject("sample_id", UUID.class),
                            rs.getObject("reference_result_id", UUID.class),
                            rs.getObject("reference_candidate_id", UUID.class)),
                    roundId);
        } else if (input.selectionId() != null) {
            var scope = scopes.selection(actor, project, input.selectionId(), "PUBLISH", null);
            if (!scope.specVersionId().equals(input.specVersionId()))
                throw error(409, "SPEC_MISMATCH", "范围规范不一致");
            scopes.validate(project, input.specVersionId(), scope.items(), false, true);
            selected =
                    scope.items().stream()
                            .map(
                                    i ->
                                            new SelectionSample(
                                                    i.sampleId(),
                                                    null,
                                                    "SELECTED".equals(input.referenceMode())
                                                            ? i.resultId()
                                                            : null))
                            .toList();
        }
        List<Map<String,Object>> samples = selectionSamples(project, input.specVersionId(), selected);
        if (!Boolean.TRUE.equals(agent.get("supports_reference")) && !OnlineModelConnections.supportsReference(onlineModel)
                && samples.stream()
                        .anyMatch(
                                x ->
                                        x.get("referenceResultId") != null
                                                || x.get("referenceCandidateId") != null))
            throw error(422, "REFERENCE_UNSUPPORTED", "Agent 不支持参考答案");
        List<UUID> sampleIds = new ArrayList<>();
        for (var s : samples) sampleIds.add((UUID) s.get("id"));
        var provider = annotators.forExecutionMode("AI_AGENT").descriptor();
        String aiMode = provider.executionMode();
        if (roundId == null)
            scopes.checkReopen(project, input.specVersionId(), sampleIds, input.reopenAccepted());
        boolean newRound = roundId == null;
        if (roundId == null) {
            checkClaimConflict(project, sampleIds, groupId, null);
            int roundNo = db.queryForObject(
                            "SELECT COALESCE(MAX(round_no),0)+1 FROM publication_round WHERE"
                                + " project_id=?", Integer.class, project);
            roundId = UUID.randomUUID();
            db.update(
                    """
INSERT INTO publication_round(id,project_id,spec_version_id,package_id,round_no,mode,instructions,status,publication_group_id)
VALUES (?,?,?,NULL,?,?,?,'OPEN',?)
""", roundId, project, input.specVersionId(), roundNo, aiMode, input.instructions(), groupId);
            int ordinal = 1;
            for (var sample : samples) {
                UUID sampleId = (UUID) sample.get("id");
                db.update(
                        "INSERT INTO"
                            + " round_item(round_id,project_id,spec_version_id,sample_id,ordinal,reference_result_id,reference_candidate_id,rework_reason)"
                            + " VALUES (?,?,?,?,?,?,?,?)",
                        roundId, project, input.specVersionId(), sampleId, ordinal++, sample.get("referenceResultId"),
                        sample.get("referenceCandidateId"), reworkReasons.get(sampleId));
                db.update("INSERT INTO sample_work_claim(project_id,sample_id,round_id) VALUES (?,?,?)", project, sampleId, roundId);
            }
        } else {
            Map<String, Object> round = attachedRound == null
                    ? one("SELECT * FROM publication_round WHERE id=? AND project_id=? FOR UPDATE", roundId, project)
                    : attachedRound;
            boolean reopenRound = "CLOSED".equals(round.get("status"));
            if (!(aiMode.equals(round.get("mode"))
                            || "HUMAN_POOL".equals(round.get("mode"))
                            || "MIXED".equals(round.get("mode")))
                    || (!"OPEN".equals(round.get("status")) && !reopenRound))
                throw error(409, "ROUND_CLOSED", "只能向开放轮次增加标注员执行单元");
            if (reopenRound && !aiMode.equals(round.get("mode")))
                throw error(409, "ROUND_CLOSED", "已完成的混合轮次不能重新打开");
            int existingExecutions = db.queryForObject(
                    "SELECT count(*) FROM ai_execution WHERE round_id=?", Integer.class, roundId);
            if (existingExecutions >= 10)
                throw error(422, "ANNOTATOR_LIMIT_REACHED", "每轮最多配置 10 个 AI 标注员");
            if (Boolean.TRUE.equals(db.queryForObject(
                    "SELECT EXISTS(SELECT 1 FROM ai_execution WHERE round_id=? AND agent_actor_id=?)",
                    Boolean.class, roundId, agent.get("actor_id"))))
                throw error(409, "ANNOTATOR_ALREADY_ADDED", "该 Agent 已在本轮执行");
            checkClaimConflict(project, sampleIds, (UUID) round.get("publication_group_id"), roundId);
            if (reopenRound) {
                db.update("UPDATE publication_round SET status='OPEN',revision=revision+1 WHERE id=?", roundId);
                for (UUID sampleId : sampleIds)
                    db.update("INSERT INTO sample_work_claim(project_id,sample_id,round_id) VALUES (?,?,?)",
                            project, sampleId, roundId);
            } else if ("HUMAN_POOL".equals(round.get("mode"))) {
                db.update("UPDATE publication_round SET mode='MIXED',revision=revision+1 WHERE id=?", roundId);
            }
        }
        UUID executionId = UUID.randomUUID();
        db.update(
                """
INSERT INTO ai_execution(id,round_id,project_id,spec_version_id,agent_actor_id,model_version,status,pending_count,
  annotator_provider_id,annotator_provider_version,annotator_type,online_model)
VALUES (?,?,?,?,?,?,'QUEUED',?,?,?,?,?::jsonb)
""", executionId, roundId, project, input.specVersionId(), agent.get("actor_id"),
                onlineModel == null ? agent.get("model_version") : onlineModel.path("model").asText(),
                samples.size(), provider.id(), provider.version(),
                read(Objects.toString(agent.get("capabilities"), "{}")).path("annotatorType").asText(provider.annotatorType()),
                onlineModel == null ? null : write(onlineModel));
        for (var s : samples)
            db.update(
                    "INSERT INTO ai_item_output(execution_id,round_id,sample_id,status) VALUES"
                            + " (?,?,?,'PENDING')", executionId, roundId, s.get("id"));
        if (newRound)
            outcomes.resetAcceptedForRepublish(project, input.specVersionId(), sampleIds, actor.actorId());
        db.update(
                "UPDATE project SET status='OPEN',revision=revision+1,updated_at=CURRENT_TIMESTAMP"
                    + " WHERE id=?",
                project);
        JsonNode response = execView(executionId);
        remember(actor.actorId(), op, key, hash, executionId, response);
        return response;
    }

    @Transactional
    public JsonNode execution(ActorContext actor, UUID id) {
        owner(actor, id);
        return execView(id);
    }

    @Transactional
    public JsonNode results(ActorContext actor, UUID id, int limit, String cursor) {
        owner(actor, id);
        Map<String,Object> execution = one("SELECT status FROM ai_execution WHERE id=?", id);
        if (limit < 1 || limit > 100) throw error(400,"INVALID_REQUEST","分页大小应为1至100");
        UUID after = cursor(cursor);
        boolean terminal = TERMINAL.contains(execution.get("status"));
        UUID snapshotId = terminal ? (UUID) db.queryForObject(
                "SELECT id FROM ai_result_snapshot WHERE execution_id=?", UUID.class, id) : null;
        var rows = db.queryForList(
                        """
SELECT o.sample_id AS "sampleId",
  CASE WHEN ? THEN si.outcome ELSE o.status END AS status,
  CASE WHEN ? THEN si.result::text ELSE o.result::text END AS result,
  CASE WHEN ? THEN si.confidence ELSE o.confidence END AS confidence,
  CASE WHEN ? THEN si.error_code ELSE o.error_code END AS "errorCode",
  CASE WHEN ? THEN si.error_message ELSE o.error_message END AS "storedError",
  o.attempt_count AS "attemptCount", si.result_id AS "resultId",
  replacement.execution_id AS "reworkExecutionId", replacement.review_status AS "reworkStatus",
  replacement.rework_reason AS "reworkReason"
FROM ai_item_output o
LEFT JOIN ai_result_snapshot_item si ON si.snapshot_id=? AND si.execution_id=o.execution_id AND si.sample_id=o.sample_id
LEFT JOIN LATERAL (
    WITH RECURSIVE lineage AS (
      SELECT si.result_id, NULL::uuid AS execution_id, NULL::uuid AS project_id,
        NULL::uuid AS spec_version_id, NULL::text AS rework_reason,
        NULL::text AS execution_status, NULL::text AS output_status,
        NULL::timestamptz AS published_at, NULL::uuid AS group_id,
        NULL::timestamptz AS execution_created_at, ARRAY[o.execution_id] AS visited
      WHERE si.outcome='SUCCEEDED' AND si.result_id IS NOT NULL
      UNION ALL
      SELECT child_result.result_id, child.id, g.project_id, g.spec_version_id,
        CASE WHEN parent.execution_id IS NULL THEN ri.rework_reason ELSE parent.rework_reason END,
        child.status::text, child_output.status::text, g.created_at, g.id, child.created_at,
        array_append(parent.visited, child.id)
      FROM lineage parent
      JOIN result_selection_item scope_item ON scope_item.sample_id=o.sample_id
        AND scope_item.reference_json->>'kind'='RESULT_CANDIDATE'
        AND scope_item.reference_json->>'id'=parent.result_id::text
      JOIN publication_group g ON g.selection_id=scope_item.selection_id
        AND g.project_id=scope_item.project_id AND g.intent='REWORK'
      JOIN publication_group_execution ge ON ge.publication_group_id=g.id
      JOIN ai_execution child ON child.id=ge.execution_id
      JOIN ai_item_output child_output ON child_output.execution_id=child.id AND child_output.sample_id=o.sample_id
      JOIN round_item ri ON ri.round_id=child.round_id AND ri.sample_id=o.sample_id
      LEFT JOIN ai_result_snapshot child_snapshot ON child_snapshot.execution_id=child.id
      LEFT JOIN ai_result_snapshot_item child_result ON child_result.snapshot_id=child_snapshot.id
        AND child_result.sample_id=o.sample_id AND child_result.outcome='SUCCEEDED'
      WHERE NOT child.id=ANY(parent.visited)
    )
    SELECT execution_id, rework_reason, review_status
    FROM (
      SELECT child.execution_id, child.rework_reason, child.published_at, child.group_id,
        child.execution_created_at,
        CASE WHEN child.output_status='SUCCEEDED' THEN 0
             WHEN child.execution_status IN ('QUEUED','RUNNING') THEN 1 ELSE 2 END AS execution_priority,
        CASE
          WHEN review.status='ACCEPTED' AND (review.execution_id=child.execution_id OR EXISTS (
            SELECT 1 FROM review_event edit
            WHERE edit.result_id=review.result_id AND edit.action='MODIFY' AND edit.source_kind='AI'
              AND edit.project_id=child.project_id AND edit.sample_id=o.sample_id
              AND edit.spec_version_id=child.spec_version_id AND edit.execution_id=child.execution_id
          )) THEN 'SUPERSEDED'
          WHEN child.output_status='SUCCEEDED' THEN 'PUBLISHED'
          WHEN child.execution_status='CANCELLED' THEN 'CANCELLED'
          WHEN child.execution_status IN ('FAILED','PARTIAL') AND child.output_status='FAILED' THEN 'FAILED'
          ELSE 'PUBLISHED'
        END AS review_status
      FROM lineage child
      LEFT JOIN sample_review review ON review.project_id=child.project_id
        AND review.spec_version_id=child.spec_version_id AND review.sample_id=o.sample_id
      WHERE child.execution_id IS NOT NULL
    ) candidates
    ORDER BY (review_status='SUPERSEDED') DESC, published_at DESC, group_id DESC,
      execution_priority, execution_created_at DESC, execution_id DESC
    LIMIT 1
) replacement ON TRUE
WHERE o.execution_id=? AND o.sample_id>? ORDER BY o.sample_id LIMIT ?
""", terminal, terminal, terminal, terminal, terminal, snapshotId, id, after, limit + 1);
        boolean more = rows.size() > limit;
        var items = more ? rows.subList(0, limit) : rows;
        for (var item : items) {
            if (item.get("result") != null) item.put("result", read((String) item.get("result")));
            item.put("snapshotId", snapshotId);
            item.put("resultId", terminal && "SUCCEEDED".equals(item.get("status")) ? item.get("resultId") : null);
            item.put("provisional", !terminal);
            item.put("reviewable", terminal && "SUCCEEDED".equals(item.get("status")));
            Object reworkExecutionId = item.remove("reworkExecutionId");
            Object reworkStatus = item.remove("reworkStatus");
            Object reworkReason = item.remove("reworkReason");
            if (reworkExecutionId != null) {
                var rework = new LinkedHashMap<String,Object>();
                rework.put("executionId", reworkExecutionId);
                rework.put("status", reworkStatus);
                rework.put("reason", reworkReason);
                item.put("rework", rework);
            }
            Object storedError = item.remove("storedError");
            if ("FAILED".equals(item.get("status"))) {
                ProviderError provider = readProviderError(storedError);
                var energy = EnergyFailureDiagnostic.read(json, storedError);
                String energyMessage = energy == null ? null : energy.message(Objects.toString(item.get("errorCode"), ""));
                item.put("errorMessage", energyMessage != null ? energyMessage : provider == null
                        ? describeWorkerError(Objects.toString(item.get("errorCode"), ""))
                        : describeProviderError(provider));
                if (provider != null) item.put("providerError", provider);
            }
        }
        Map<String,Object> response = new LinkedHashMap<>();
        response.put("snapshotId", snapshotId);
        response.put("provisional", !terminal);
        response.put("items", items);
        response.put("nextCursor", more ? items.get(items.size() - 1).get("sampleId").toString() : null);
        return json.valueToTree(response);
    }

    @Transactional
    public JsonNode cancel(ActorContext actor, UUID id, long baseRevision, String reason, String key) {
        enabled(actor.actorId());
        Map<String,Object> e = one(
                        "SELECT e.*, p.owner_actor_id FROM ai_execution e JOIN project p ON"
                            + " p.id=e.project_id WHERE e.id=? FOR UPDATE", id);
        owner(actor, e);
        String op = "POST:/ai-executions/" + id + "/cancel", hash = hash(baseRevision + ":" + reason);
        JsonNode previous = replay(actor.actorId(), op, key, hash);
        if (previous != null) return previous;
        if (((Number) e.get("revision")).longValue() != baseRevision)
            throw error(409,"REVISION_CONFLICT","执行状态已变化，请重新读取");
        if (TERMINAL.contains(e.get("status"))) throw error(409,"EXECUTION_CLOSED","执行已结束");
        db.update("UPDATE ai_execution SET generation=generation+1 WHERE id=?", id);
        db.update(
                "UPDATE ai_item_output SET status='CANCELLED' WHERE execution_id=? AND"
                    + " status='PENDING'", id);
        finalizeSnapshot(id, "CANCELLED");
        JsonNode response = execView(id);
        remember(actor.actorId(), op, key, hash, id, response);
        return response;
    }

    // ---------- 内部工作端接口（D 调用） ----------

    @Transactional
    public JsonNode claim(String workerKey, boolean onlineModels, boolean managedCredentials) {
        int leaseSeconds = validatedWorkerLeaseSeconds();
        Map<String,Object> agent = agent(workerKey);
        List<Map<String,Object>> rows = db.queryForList(
                        """
SELECT id FROM ai_execution
WHERE agent_actor_id=? AND (status='QUEUED' OR (status='RUNNING' AND lease_until < CURRENT_TIMESTAMP))
  AND (online_model IS NULL OR (? AND (? OR NOT jsonb_exists(online_model, 'encryptedApiKey'))))
ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED
""", agent.get("actor_id"), onlineModels, managedCredentials);
        if (rows.isEmpty()) return null;
        UUID id = (UUID) rows.get(0).get("id");
        db.update(
                """
UPDATE ai_execution SET status='RUNNING', generation=generation+1, revision=revision+1, lease_owner=?,
  lease_until=CURRENT_TIMESTAMP + (? * INTERVAL '1 second'), started_at=COALESCE(started_at,CURRENT_TIMESTAMP)
WHERE id=?
""", agent.get("actor_id"), leaseSeconds, id);
        db.update("UPDATE ai_item_output SET processing_stage=0 WHERE execution_id=?"
                + " AND status='PENDING' AND processing_stage>0", id);
        return claimView(id);
    }

    @Transactional(readOnly = true)
    public JsonNode modelCredential(String workerKey, UUID id, long generation) {
        Map<String,Object> worker = agent(workerKey);
        Map<String,Object> execution = one("SELECT * FROM ai_execution WHERE id=?", id);
        checkLease(worker, execution, generation);
        Object online = execution.get("online_model");
        JsonNode config = online == null ? json.nullNode() : read(online.toString());
        if (!config.hasNonNull("encryptedApiKey")) throw error(404, "RESOURCE_NOT_FOUND", "执行未配置托管凭据");
        return json.createObjectNode().put("apiKey", onlineCredentials.decrypt(config));
    }

    @Transactional
    public JsonNode heartbeat(String workerKey, UUID id, long generation) {
        int leaseSeconds = validatedWorkerLeaseSeconds();
        Map<String,Object> agent = agent(workerKey);
        Map<String,Object> e = one("SELECT * FROM ai_execution WHERE id=? FOR UPDATE", id);
        checkLease(agent, e, generation);
        db.update(
                "UPDATE ai_execution SET lease_until=CURRENT_TIMESTAMP + (? * INTERVAL '1 second')"
                    + " WHERE id=?", leaseSeconds, id);
        Map<String,Object> updated = one("SELECT lease_until::text AS \"leaseUntil\" FROM ai_execution WHERE id=?", id);
        return json.valueToTree(Map.of("executionId", id, "generation", generation, "leaseUntil", updated.get("leaseUntil")));
    }

    private int validatedWorkerLeaseSeconds() {
        if (workerLeaseSeconds < 10 || workerLeaseSeconds > 3600)
            throw new IllegalStateException("labeling.ai.worker-lease-seconds 必须在 10 到 3600 秒之间");
        return workerLeaseSeconds;
    }

    @Transactional
    public JsonNode items(String workerKey, UUID id, long generation, int limit, String cursor) {
        Map<String,Object> agent = agent(workerKey);
        Map<String,Object> e = one("SELECT * FROM ai_execution WHERE id=? FOR SHARE", id);
        checkLease(agent, e, generation);
        Map<String,Object> spec = one("SELECT * FROM spec_version WHERE id=?", e.get("spec_version_id"));
        String inputFormat = plugins.frozen(spec).descriptor().inputFormat();
        if (limit < 1 || limit > 100) throw error(400,"INVALID_REQUEST","分页大小应为1至100");
        UUID after = cursor(cursor);
        var rows = db.queryForList(
                        """
SELECT ri.sample_id AS "sampleId", s.source_path AS "sourcePath", s.media_type AS "mediaType",
  o.status AS "outputStatus", ri.reference_candidate_id AS "referenceCandidateId",ri.reference_result_id AS "referenceResultId",
  ri.rework_reason AS "reworkReason"
FROM round_item ri JOIN sample s ON s.id=ri.sample_id
LEFT JOIN ai_item_output o ON o.execution_id=? AND o.sample_id=ri.sample_id
WHERE ri.round_id=? AND ri.sample_id>? ORDER BY ri.sample_id LIMIT ?
""", id, e.get("round_id"), after, limit + 1);
        boolean more = rows.size() > limit;
        var items = more ? rows.subList(0, limit) : rows;
        for (var row : items) {
            boolean structured = "application/json".equals(row.get("mediaType"));
            row.put("fileUrl",
                    structured
                            ? null
                            : "/internal/labeling/v1/executions/" + id + "/samples/" + row.get("sampleId") + "/file");
            row.put(
                    "dataUrl",
                    structured
                            ? "/internal/labeling/v1/executions/"
                                    + id
                                    + "/samples/"
                                    + row.get("sampleId")
                                    + "/data"
                            : null);
            row.put("inputFormat", inputFormat);
            Object candidate = row.remove("referenceCandidateId");
            if (candidate != null) {
                row.put(
                        "referenceResult",
                        references.candidate(
                                (UUID) e.get("project_id"),
                                (UUID) e.get("spec_version_id"),
                                (UUID) row.get("sampleId"),
                                (UUID) candidate));
                row.remove("referenceResultId");
                continue;
            }
            Object ref = row.remove("referenceResultId");
            if (ref != null) {
                row.put("referenceResult", db.query(
                                """
SELECT result_format, result::text AS result FROM submission_item WHERE submission_id=? AND sample_id=?
""", rs -> rs.next()
                            ? Map.of("resultFormat", rs.getString(1), "result", read(rs.getString(2)), "sourceKind", "HUMAN")
                            : null, (UUID) ref, (UUID) row.get("sampleId")));
            } else {
                row.put("referenceResult", null);
            }
        }
        Map<String,Object> response = new LinkedHashMap<>();
        response.put("items", items);
        response.put("nextCursor", more ? items.get(items.size() - 1).get("sampleId").toString() : null);
        return json.valueToTree(response);
    }

    @Transactional
    public SampleFile file(String workerKey, UUID id, UUID sampleId, long generation) {
        Map<String,Object> agent = agent(workerKey);
        Map<String,Object> e = one("SELECT * FROM ai_execution WHERE id=? FOR SHARE", id);
        checkLease(agent, e, generation);
        Map<String,Object> row = one(
                        """
SELECT s.batch_id, s.media_type, s.metadata->>'sizeBytes' AS size FROM sample s
JOIN round_item ri ON ri.sample_id=s.id WHERE ri.round_id=? AND s.id=?
""", e.get("round_id"), sampleId);
        if ("application/json".equals(row.get("media_type")))
            throw error(422, "STRUCTURED_INPUT_REQUIRED", "请使用按样本授权的 data 接口");
        try {
            return storage.display((UUID) row.get("batch_id"), sampleId, (String) row.get("media_type"),
                    Long.parseLong((String) row.get("size")));
        } catch (java.io.IOException exception) {
            throw error(503, "STORAGE_UNAVAILABLE", "图片存储不可用");
        }
    }

    @Transactional
    public JsonNode data(String workerKey, UUID id, UUID sampleId, long generation) {
        var agent = agent(workerKey);
        var execution = one("SELECT * FROM ai_execution WHERE id=? FOR SHARE", id);
        checkLease(agent, execution, generation);
        one(
                "SELECT sample_id FROM round_item WHERE round_id=? AND sample_id=?",
                execution.get("round_id"),
                sampleId);
        if (RETIRED_SCHEMA_VERSION.equals(validator.format((UUID) execution.get("spec_version_id")))) {
            return nativeTasks.inputWithResources((UUID) execution.get("project_id"), sampleId);
        }
        var spec=one("SELECT * FROM spec_version WHERE id=?",execution.get("spec_version_id"));
        return plugins.frozen(spec).readInput((UUID)execution.get("project_id"),sampleId,
                "/internal/labeling/v1/executions/"+id+"/samples/"+sampleId+"?generation="+generation);
    }

    @Transactional
    public SampleFile resource(String workerKey, UUID executionId, UUID sampleId, long generation, UUID resourceId) {
        return nativeTasks.inputResource(data(workerKey, executionId, sampleId, generation), resourceId);
    }

    public enum SampleStage {
        SAMPLE_READ(1), INFERENCE_STARTED(2), INFERENCE_COMPLETED(3);

        private final int level;

        SampleStage(int level) {
            this.level = level;
        }
    }

    @Transactional
    public void recordProgress(String workerKey, UUID id, UUID sampleId, long generation, SampleStage stage) {
        Map<String,Object> agent = agent(workerKey);
        Map<String,Object> execution = one("SELECT * FROM ai_execution WHERE id=? FOR UPDATE", id);
        checkLease(agent, execution, generation);
        if (stage == null) throw error(422,"INVALID_REQUEST","缺少样本处理阶段");
        Map<String,Object> sample = one(
                "SELECT status, processing_stage FROM ai_item_output WHERE execution_id=? AND sample_id=?",
                id, sampleId);
        int current = ((Number) sample.get("processing_stage")).intValue();
        if (stage.level <= current) return;
        if (!"PENDING".equals(sample.get("status")) || stage.level != current + 1)
            throw error(409,"SAMPLE_PROGRESS_CONFLICT","样本阶段已终结或顺序不正确");
        db.update("UPDATE ai_item_output SET processing_stage=? WHERE execution_id=? AND sample_id=?",
                stage.level, id, sampleId);
    }

    @Transactional
    public JsonNode output(String workerKey, UUID id, UUID sampleId, long generation, OutputInput input) {
        Map<String,Object> agent = agent(workerKey);
        Map<String,Object> e = one("SELECT * FROM ai_execution WHERE id=? FOR UPDATE", id);
        checkLease(agent, e, generation);
        one("SELECT sample_id FROM round_item WHERE round_id=? AND sample_id=?", e.get("round_id"), sampleId);
        if (input == null) throw error(422,"INVALID_REQUEST","输出内容不能为空");

        String failureMessage = null;
        if ("SUCCEEDED".equals(input.status())) {
            if (input.errorCode() != null || input.errorMessage() != null || input.providerError() != null)
                throw error(422,"INVALID_REQUEST","成功结果不能包含错误信息");
            validator.validateModel(
                    (UUID)e.get("spec_version_id"), sampleId, null, input.result(), true);
            Double confidence = input.confidence();
            if (confidence != null && (!Double.isFinite(confidence) || confidence < 0 || confidence > 1))
                throw error(422,"INVALID_CONFIDENCE","置信度必须是 [0,1] 内的有限数值");
        } else if ("FAILED".equals(input.status())) {
            if (input.result() != null || input.confidence() != null)
                throw error(422,"INVALID_REQUEST","失败结果不能包含标注内容或置信度");
            validateFailureFields(input.errorCode(), input.errorMessage());
        } else {
            throw error(422,"INVALID_REQUEST","输出状态仅支持 SUCCEEDED 或 FAILED");
        }

        Map<String,Object> current = one(
                        """
SELECT status, result::text AS result, confidence, error_code, error_message
FROM ai_item_output WHERE execution_id=? AND sample_id=?
""", id, sampleId);
        if ("FAILED".equals(input.status())) {
            // 重复上报沿用首次固定的诊断，不因文件临时不可读或数据状态变化改写原因。
            failureMessage = !"PENDING".equals(current.get("status"))
                    && EnergyFailureDiagnostic.CODES.contains(input.errorCode())
                    && Objects.equals(input.errorCode(), current.get("error_code"))
                    ? Objects.toString(current.get("error_message"), null) : storeSampleFailure(e, sampleId, input);
        }
        if (!"PENDING".equals(current.get("status"))) {
            Double currentConfidence = current.get("confidence") == null
                    ? null : ((Number) current.get("confidence")).doubleValue();
            boolean same = input.status().equals(current.get("status"))
                    && Objects.equals(input.result(), current.get("result") == null ? null : read((String) current.get("result")))
                    && Objects.equals(input.confidence(), currentConfidence)
                    && Objects.equals(input.errorCode(), current.get("error_code"))
                    && Objects.equals(failureMessage, current.get("error_message"));
            if (same) return json.valueToTree(Map.of("sampleId", sampleId, "outputStatus", input.status()));
            throw error(409,"OUTPUT_CONFLICT","该样本已有不同的终结结果，不能覆盖");
        }

        if ("SUCCEEDED".equals(input.status())) {
            db.update(
                    """
UPDATE ai_item_output SET status='SUCCEEDED', result=?::jsonb, confidence=?, generation=?,
  attempt_count=attempt_count+1, error_code=NULL, error_message=NULL
WHERE execution_id=? AND sample_id=? AND status='PENDING'
""", write(input.result()), input.confidence(), generation, id, sampleId);
            int updated = db.update(
                            "UPDATE ai_execution SET success_count=success_count+1,"
                                + " pending_count=pending_count-1, revision=revision+1 WHERE id=?"
                                + " AND pending_count>0", id);
            if (updated != 1) throw error(409,"OUTPUT_CONFLICT","AI执行计数已变化，请重新读取");
        } else {
            db.update(
                    """
UPDATE ai_item_output SET status='FAILED', error_code=?, error_message=?, generation=?,
  attempt_count=attempt_count+1, result=NULL, confidence=NULL
WHERE execution_id=? AND sample_id=? AND status='PENDING'
""", input.errorCode(), failureMessage, generation, id, sampleId);
            int updated = db.update(
                            "UPDATE ai_execution SET failed_count=failed_count+1,"
                                + " pending_count=pending_count-1, revision=revision+1 WHERE id=?"
                                + " AND pending_count>0", id);
            if (updated != 1) throw error(409,"OUTPUT_CONFLICT","AI执行计数已变化，请重新读取");
        }
        return json.valueToTree(Map.of("sampleId", sampleId, "outputStatus", input.status()));
    }

    @Transactional
    public JsonNode finish(String workerKey, UUID id, long generation, String key) {
        Map<String,Object> agent = agent(workerKey);
        Map<String,Object> e = one("SELECT * FROM ai_execution WHERE id=? FOR UPDATE", id);
        checkAgent(agent, e);
        UUID agentId = (UUID) agent.get("actor_id");
        String op = "POST:/executions/" + id + "/finish", hash = hash(generation + ":finish");
        JsonNode previous = replay(agentId, op, key, hash);
        if (previous != null) return previous;
        checkLease(agent, e, generation);
        if (Boolean.TRUE.equals(db.queryForObject(
                        "SELECT EXISTS(SELECT 1 FROM ai_item_output WHERE execution_id=? AND"
                            + " status='PENDING')", Boolean.class, id)))
            throw error(409,"EXECUTION_INCOMPLETE","仍有待处理样本");
        String status = computedStatus(id);
        finalizeSnapshot(id, status);
        JsonNode response = execView(id);
        remember(agentId, op, key, hash, id, response);
        return response;
    }

    @Transactional
    public JsonNode fail(String workerKey, UUID id, long generation, String errorCode, String errorMessage, String key) {
        validateFailureFields(errorCode, errorMessage);
        Map<String,Object> agent = agent(workerKey);
        Map<String,Object> e = one("SELECT * FROM ai_execution WHERE id=? FOR UPDATE", id);
        checkAgent(agent, e);
        UUID agentId = (UUID) agent.get("actor_id");
        String op = "POST:/executions/" + id + "/fail", hash = hash(write(new Object[] {generation, errorCode, errorMessage}));
        JsonNode previous = replay(agentId, op, key, hash);
        if (previous != null) return previous;
        checkLease(agent, e, generation);
        db.update(
                "UPDATE ai_item_output SET status='FAILED', error_code=?, error_message=? WHERE"
                        + " execution_id=? AND status='PENDING'", errorCode, GENERIC_AI_ERROR, id);
        String status = computedStatus(id);
        finalizeSnapshot(id, status);
        JsonNode response = execView(id);
        remember(agentId, op, key, hash, id, response);
        return response;
    }

    // ---------- 内部辅助 ----------

    UUID workerId(String workerKey) {
        return (UUID) agent(workerKey).get("id");
    }

    private Map<String,Object> agent(String workerKey) {
        if (workerKey == null || workerKey.isBlank()) throw error(401,"UNAUTHENTICATED","缺少工作端凭据");
        var rows = db.queryForList("SELECT * FROM ai_agent_config WHERE worker_key_hash=? AND enabled=TRUE", hash(workerKey));
        if (rows.isEmpty()) throw error(401,"UNAUTHENTICATED","工作端凭据无效");
        return rows.get(0);
    }

    private void checkLease(Map<String,Object> agent, Map<String,Object> e, long generation) {
        checkAgent(agent, e);
        if (!"RUNNING".equals(e.get("status"))) throw error(409,"EXECUTION_LEASE_LOST","执行不在运行中");
        if (((Number) e.get("generation")).longValue() != generation) throw error(409,"EXECUTION_LEASE_LOST","generation 已失效");
        java.sql.Timestamp until = (java.sql.Timestamp) e.get("lease_until");
        if (until == null || until.toInstant().isBefore(Instant.now())) throw error(409,"EXECUTION_LEASE_LOST","租约已过期");
    }

    private void checkAgent(Map<String,Object> agent, Map<String,Object> e) {
        if (!agent.get("actor_id").equals(e.get("agent_actor_id"))) throw error(403,"FORBIDDEN","无权访问该执行");
    }

    private void validateFailureFields(String errorCode, String errorMessage) {
        if (errorCode == null || errorCode.isBlank() || errorCode.length() > 120)
            throw error(422,"INVALID_REQUEST","失败结果必须包含不超过120个字符的错误码");
        if (errorMessage != null && errorMessage.length() > 2000)
            throw error(422,"INVALID_REQUEST","错误信息不能超过2000个字符");
    }

    private String storeProviderError(ProviderError provider) {
        ProviderError safe = safeProviderError(provider);
        return safe == null ? GENERIC_AI_ERROR : write(safe);
    }

    private String storeSampleFailure(Map<String, Object> execution, UUID sample, OutputInput input) {
        if (EnergyFailureDiagnostic.CODES.contains(input.errorCode())) {
            var spec = one("SELECT * FROM spec_version WHERE id=?", execution.get("spec_version_id"));
            if ("energy-time-series".equals(spec.get("template_id"))) {
                try {
                    var data = plugins.frozen(spec).readInput((UUID) execution.get("project_id"), sample, "");
                    return write(EnergyFailureDiagnostic.capture(data));
                } catch (RuntimeException unavailable) {
                    // 样本文件已不可读时保留错误码，不能编造历史数量或存储原始异常正文。
                    return GENERIC_AI_ERROR;
                }
            }
        }
        return storeProviderError(execution.get("online_model") == null ? null : input.providerError());
    }

    private String freezeStoredFailure(Object stored) {
        var energy = EnergyFailureDiagnostic.read(json, stored);
        return energy == null ? storeProviderError(readProviderError(stored)) : write(energy);
    }

    private ProviderError readProviderError(Object stored) {
        if (!(stored instanceof String text) || text.length() > 256 || !text.startsWith("{")) return null;
        try {
            return safeProviderError(json.readValue(text, ProviderError.class));
        } catch (com.fasterxml.jackson.core.JsonProcessingException ignored) {
            return null;
        }
    }

    private static ProviderError safeProviderError(ProviderError provider) {
        if (provider == null || provider.httpStatus() == null
                || provider.httpStatus() < 300 || provider.httpStatus() > 599) return null;
        return new ProviderError(provider.httpStatus(),
                safeProviderToken(provider.code(), "[A-Za-z][A-Za-z0-9_.:-]{0,63}"),
                safeProviderToken(provider.requestId(), "[A-Za-z0-9][A-Za-z0-9_-]{7,95}"));
    }

    private static String safeProviderToken(String value, String pattern) {
        if (value == null || !value.matches(pattern)) return null;
        String lowercase = value.toLowerCase(Locale.ROOT);
        return lowercase.startsWith("sk-") || lowercase.startsWith("bearer") ? null : value;
    }

    private static boolean isOnlineRecordWorker(JsonNode capabilities) {
        for (JsonNode binding : capabilities.path("onlineTemplates")) {
            if (Set.of("structured-entity-extraction@1.0.0", "semi-structured-relation-annotation@1.0.0")
                    .contains(binding.asText())) return true;
        }
        return false;
    }

    static String describeWorkerError(String code) {
        return switch (code) {
            case "MODEL_TIMEOUT" -> "模型服务响应超时，请稍后重试；本次未保存标注结果。";
            case "MODEL_RATE_LIMITED" -> "模型服务限制了请求频率或配额（限流），请检查配额并降低并发后重试。";
            case "MODEL_AUTH_FAILED" -> "模型服务拒绝了身份验证或访问权限，请检查模型凭据和授权。";
            case "MODEL_CREDENTIAL_MISSING", "MODEL_CREDENTIAL_UNAVAILABLE" -> "模型凭据未配置或暂时不可读取，请联系管理员检查配置。";
            case "MODEL_CONFIGURATION_INVALID" -> "模型配置不完整或与当前标注方式不匹配，请检查模型配置。";
            case "MODEL_ENDPOINT_NOT_ALLOWED" -> "模型服务地址不符合允许的访问配置，请联系管理员核对地址。";
            case "MODEL_PROTOCOL_UNSUPPORTED" -> "当前Worker不支持该模型的调用协议。";
            case "TEMPLATE_UNSUPPORTED" -> "当前Worker未实现这份冻结标注方式的算法，请检查插件版本和Worker部署版本。";
            case "MODEL_INFERENCE_FAILED" -> "Worker处理样本时发生内部错误，此记录未保存更细的原因；请联系管理员核对Worker日志，不能据此判断为模型回答错误。";
            case "MODEL_UNAVAILABLE" -> "模型服务暂时不可达或返回服务端错误，请检查服务状态和网络后重试。";
            case "MODEL_REQUEST_REJECTED" -> "模型服务拒绝了请求；如未保存服务商错误详情，请核对模型配置后重试。";
            case "MODEL_INPUT_INVALID" -> "样本输入字段缺失或格式无效，当前样本未能发送给模型。";
            case "MODEL_RESULT_INCOMPATIBLE" -> "模型结果未通过当前冻结标注规范的服务端校验，没有保存为有效候选。";
            case "MODEL_ENERGY_HISTORY_INSUFFICIENT" -> "尚未调用模型：前30天历史不足，且未生成其他整日候选；此记录未保存具体历史天数。请查看样本的历史覆盖信息。";
            case "MODEL_ENERGY_ZERO_BASELINE" -> "尚未调用模型：前30天历史日能耗中位数为0，当前高／低负荷比例规则无法使用，且没有其他整日候选。";
            case "MODEL_ENERGY_BASELINE_INVALID" -> "尚未调用模型：历史日值中位数或小时分位数缺失／无效，未形成整日候选。";
            case "MODEL_ENERGY_LABELS_UNCONFIGURED" -> "尚未调用模型：数值规则已经命中，但冻结标注规范缺少或重复定义了对应标签，无法生成整日候选。请检查标签配置。";
            case "MODEL_ENERGY_SERIES_MISSING" -> "尚未调用模型：样本缺少能耗时间轴或数值列表，请检查导入内容。";
            case "MODEL_ENERGY_POINT_COUNT_INVALID" -> "尚未调用模型：时间轴或数值列表不是24个小时槽位，请检查缺少或多出的小时记录。";
            case "MODEL_ENERGY_TIME_AXIS_INVALID" -> "尚未调用模型：时间戳不是连续且递增的24个整小时，请检查重复、乱序或间隔错误。";
            case "MODEL_ENERGY_VALUE_INVALID" -> "尚未调用模型：能耗列表包含非数值或无效数值；缺测应保存为null，不能使用字符串或无穷值。";
            case "MODEL_ENERGY_RULES_INVALID" -> "尚未调用模型：冻结规范的能耗参考比例无效或高低阈值顺序错误，请修正配置后重新发布。";
            case "MODEL_ENERGY_LABEL_CONFIG_INVALID" -> "尚未调用模型：冻结规范的标签列表为空或标签定义格式无效，请检查标签配置。";
            case "MODEL_ENERGY_DAILY_TOTAL_INVALID" -> "尚未调用模型：当日总能耗未提供或无效，高／低负荷缺少当日总量依据，且未生成其他整日候选。请检查日表。";
            case "MODEL_OUTPUT_INVALID_ENERGY_DAY" -> "模型返回的整日候选编号未知或指向了异常点／区间；不选择整日标签时应返回null。";
            case "MODEL_OUTPUT_EMPTY_ENERGY_SELECTION" -> "模型未选择任何整日、异常点或区间候选，请人工核查或重新执行。";
            case "MODEL_OUTPUT_INVALID_ENERGY_EVENTS" -> "模型返回的异常点／区间候选列表格式错误，或引用了不存在的候选。";
            case "MODEL_OUTPUT_DUPLICATE_ENERGY_EVENTS" -> "模型重复选择了同一个异常点／区间候选，结果未通过校验。";
            case "MODEL_OUTPUT_INVALID_ENERGY_NOTES" -> "模型未返回有效判定说明，或说明超过4000字符，结果未通过校验。";
            case "MODEL_RESPONSE_INVALID_JSON" -> "模型服务返回的响应无法解析为 JSON。";
            case "MODEL_RESPONSE_NO_ANSWER" -> "模型响应没有可读取的答案正文。";
            case "MODEL_OUTPUT_INVALID_JSON" -> "模型的答案正文无法解析为 JSON。";
            case "MODEL_OUTPUT_NOT_OBJECT" -> "模型的答案应为 JSON 对象。";
            case "MODEL_OUTPUT_MISSING_LABEL_ID" -> "模型的答案缺少分类标签字段 labelId。";
            case "MODEL_OUTPUT_MISSING_FIELDS" -> "模型的答案缺少当前标注格式要求的字段。";
            case "MODEL_OUTPUT_UNEXPECTED_FIELDS" -> "模型的答案包含当前标注格式未允许的字段。";
            case "MODEL_OUTPUT_INVALID_CONFIDENCE" -> "模型返回的置信度无效；数值须在0到1之间，并遵循当前标注方式的必填要求。";
            case "MODEL_INSUFFICIENT_ENERGY_EVIDENCE" -> "未生成可用整日候选。此历史记录未区分历史不足、零基线或标签配置问题，不能确定具体原因；请打开样本核对参考数据。";
            case "MODEL_OUTPUT_INVALID_ENERGY_RESULT" -> "AI未返回有效的整日标签、异常点/区间、说明或置信度。";
            case "MODEL_OUTPUT_INVALID_WINDOWS" -> "模型返回的时序窗口结构无效。";
            case "MODEL_OUTPUT_EMPTY_WINDOWS" -> "模型未返回时间窗口，当前规范要求至少标注一个窗口。";
            case "MODEL_OUTPUT_INVALID_WINDOW_BOUNDS" -> "模型返回的窗口端点不在样本时间轴上，或起点未早于终点。";
            case "MODEL_OUTPUT_WINDOW_INDEX_TYPE" -> "模型返回的窗口端点不是整数采样点编号。";
            case "MODEL_OUTPUT_WINDOW_INDEX_RANGE" -> "模型返回的窗口端点编号超出了样本时间轴范围。";
            case "MODEL_OUTPUT_WINDOW_INDEX_ORDER" -> "模型返回的窗口起点必须早于终点，不能相同或倒序。";
            case "MODEL_OUTPUT_INVALID_ENTITIES" -> "模型返回的实体结构无效或包含重复标注。";
            case "MODEL_OUTPUT_EMPTY_ENTITIES" -> "模型未返回实体，当前规范要求至少标注一个实体。";
            case "MODEL_OUTPUT_INVALID_RELATIONS" -> "模型返回的关系结构无效。";
            case "MODEL_OUTPUT_INVALID_RELATION_ENDPOINT" -> "模型返回的关系端点无效，请检查引用的原文字段或实体。";
            case "MODEL_OUTPUT_EMPTY_RELATIONS" -> "模型未返回关系，当前规范要求至少标注一个关系。";
            case "MODEL_OUTPUT_ENTITY_NOT_FOUND" -> "模型返回的实体文本、字段或出现次序与样本原文不一致。";
            case "MODEL_LABEL_UNMAPPED" -> "模型返回的标签不在本轮标注规范的候选标签中。";
            case "MODEL_OUTPUT_TOO_LARGE" -> "模型服务返回的响应超过 1 MiB 大小限制。";
            case "MODEL_OUTPUT_TRUNCATED" -> "模型因达到输出长度限制而截断了答案。";
            case "MODEL_OUTPUT_INVALID" -> "模型响应未通过格式校验，此记录没有保存具体失败原因。";
            default -> GENERIC_AI_ERROR;
        };
    }

    private static String describeProviderError(ProviderError error) {
        String message = switch (Objects.toString(error.code(), "")) {
            case "Arrearage", "AccountArrearage" -> "在线模型服务欠费，请检查账户余额。";
            case "InvalidApiKey", "IncorrectApiKey" -> "在线模型服务拒绝了 API Key，请检查凭据。";
            case "InvalidParameter" -> "在线模型服务拒绝了请求参数。";
            default -> switch (error.httpStatus()) {
                case 401 -> "在线模型服务拒绝了身份验证，请检查凭据。";
                case 403 -> "在线模型服务拒绝了访问，请检查模型授权。";
                case 404 -> "在线模型服务未找到请求的资源，请核对模型及服务地址。";
                case 429 -> "在线模型服务触发限流或配额限制，请检查额度并降低并发。";
                default -> error.httpStatus() >= 500 ? "在线模型服务返回服务端错误，请稍后重试。" : "在线模型服务拒绝了请求。";
            };
        };
        return message + " HTTP " + error.httpStatus() + (error.code() == null ? "" : " · " + error.code())
                + (error.requestId() == null ? "" : " · 请求编号 " + error.requestId());
    }

    private List<Map<String,Object>> selectionSamples(UUID project, UUID spec, List<SelectionSample> input) {
        if (input == null || input.isEmpty()) throw error(422,"INVALID_REQUEST","样本范围不能为空");
        if (input.size() > maxSamples) throw error(422,"SAMPLE_LIMIT","样本范围超过同步执行上限");
        Map<UUID,UUID> refs = new LinkedHashMap<>();
        Map<UUID, UUID> candidates = new LinkedHashMap<>();
        for (var s : input) {
            if (s.sampleId() == null) throw error(422,"INVALID_REQUEST","样本ID不能为空");
            if (refs.containsKey(s.sampleId())) throw error(422,"INVALID_REQUEST","样本范围不能含重复样本");
            if (s.referenceResultId() != null && s.referenceCandidateId() != null)
                throw error(422, "INVALID_REFERENCE", "不能混用旧提交参考与新答案参考");
            refs.put(s.sampleId(), s.referenceResultId());
            candidates.put(s.sampleId(), s.referenceCandidateId());
        }
        List<UUID> ids = new ArrayList<>(refs.keySet());
        Collections.sort(ids);
        List<Map<String,Object>> rows = new ArrayList<>();
        for (UUID id : ids) {
            one("SELECT id FROM sample WHERE id=? AND project_id=?", id, project);
            if (refs.get(id) != null) {
                Boolean ok = db.queryForObject(
                                """
SELECT EXISTS(SELECT 1 FROM submission_item si JOIN submission s ON s.id=si.submission_id
WHERE si.submission_id=? AND si.sample_id=? AND s.project_id=? AND s.spec_version_id=?)
""", Boolean.class, refs.get(id), id, project,
                                spec);
                if (!Boolean.TRUE.equals(ok)) throw error(422,"INVALID_REFERENCE","参考结果不属于该样本或项目");
            }
            Map<String,Object> row = new LinkedHashMap<>();
            row.put("id", id);
            if (candidates.get(id) != null)
                references.candidate(project, spec, id, candidates.get(id));
            row.put("referenceResultId", refs.get(id));
            row.put("referenceCandidateId", candidates.get(id));
            rows.add(row);
        }
        return rows;
    }

    private void checkClaimConflict(UUID project, List<UUID> sampleIds, UUID groupId) {
        checkClaimConflict(project, sampleIds, groupId, null);
    }
    private void checkClaimConflict(UUID project, List<UUID> sampleIds, UUID groupId, UUID exceptRoundId) {
        Set<UUID> wanted = new HashSet<>(sampleIds);
        var claimed = db.queryForList(
                        "SELECT " + com.tss.labeling.review.ResultScopeService.BUSY_CLAIM_COLUMNS + """
 FROM sample_work_claim c JOIN publication_round r ON r.id=c.round_id
WHERE r.status='OPEN' AND c.project_id=?
  AND (?::uuid IS NULL OR r.publication_group_id IS DISTINCT FROM ?::uuid)
  AND (?::uuid IS NULL OR r.id<>?::uuid)
""", project, groupId, groupId, exceptRoundId, exceptRoundId);
        var conflicts = claimed.stream().filter(row -> wanted.contains((UUID) row.get("sample_id"))).toList();
        if (!conflicts.isEmpty()) throw error(409, "SAMPLE_BUSY",
                com.tss.labeling.review.ResultScopeService.busyMessage(conflicts));
    }

    private String computedStatus(UUID id) {
        long success = count(id, "SUCCEEDED"), failed = count(id, "FAILED"), total = db.query(
                "SELECT count(*) FROM ai_item_output WHERE execution_id=?", rs -> rs.next() ? rs.getLong(1) : 0L, id);
        if (success == total) return "SUCCEEDED";
        if (success > 0) return "PARTIAL";
        if (failed > 0) return "FAILED";
        return "FAILED";
    }

    private long count(UUID id, String status) {
        return db.query("SELECT count(*) FROM ai_item_output WHERE execution_id=? AND status=?", rs -> rs.next() ? rs.getLong(1) : 0L, id, status);
    }

    private void finalizeSnapshot(UUID id, String status) {
        Map<String,Object> e = one("SELECT * FROM ai_execution WHERE id=?", id);
        var rows = db.queryForList(
                        "SELECT sample_id, status AS outcome, result::text AS result, confidence,"
                            + " error_code, error_message FROM ai_item_output WHERE execution_id=?"
                            + " ORDER BY sample_id", id);
        long success = 0, failed = 0, cancelled = 0;
        for (var r : rows) {
            String s = (String) r.get("outcome");
            if ("SUCCEEDED".equals(s)) success++;
            else if ("FAILED".equals(s)) failed++;
            else if ("CANCELLED".equals(s)) cancelled++;
        }
        String inputHash = hash(write(db.queryForList(
                                        "SELECT sample_id FROM round_item WHERE round_id=? ORDER BY"
                                            + " sample_id", e.get("round_id"))));
        UUID snap = UUID.randomUUID();
        db.update(
                "INSERT INTO"
                    + " ai_result_snapshot(id,execution_id,model_version,input_hash,success_count,failed_count)"
                    + " VALUES (?,?,?,?,?,?)",
                snap, id, e.get("model_version"), inputHash, success, failed);
        for (var r : rows) {
            UUID resultId = "SUCCEEDED".equals(r.get("outcome")) ? UUID.randomUUID() : null;
            String errorMessage = "FAILED".equals(r.get("outcome"))
                    ? freezeStoredFailure(r.get("error_message")) : null;
            db.update(
                    "INSERT INTO"
                        + " ai_result_snapshot_item(snapshot_id,execution_id,sample_id,outcome,result,confidence,error_code,result_id,error_message)"
                        + " VALUES (?,?,?,?,?::jsonb,?,?,?,?)",
                    snap, id, r.get("sample_id"), r.get("outcome"), r.get("result"), r.get("confidence"), r.get("error_code"), resultId, errorMessage);
        }
        db.update(
                "UPDATE ai_execution SET status=?, success_count=?, failed_count=?,"
                    + " pending_count=0, cancelled_count=?, revision=revision+1,"
                    + " ended_at=CURRENT_TIMESTAMP WHERE id=?",
                status, success, failed, cancelled, id);
        Map<String, Object> dimensions = Map.of(
                "modelVersion", e.get("model_version"),
                "executionStatus", status,
                "successCount", success,
                "failedCount", failed,
                "cancelledCount", cancelled);
        usageEvents.record(
                "ai-execution:" + id + ":finished",
                (UUID) e.get("project_id"),
                (UUID) e.get("agent_actor_id"),
                "ai.execution.finished",
                1,
                "execution",
                "AI_EXECUTION",
                id,
                (String) e.get("annotator_provider_id"),
                (String) e.get("annotator_provider_version"),
                (String) e.get("annotator_type"),
                dimensions);
        usageEvents.record(
                "ai-execution:" + id + ":succeeded",
                (UUID) e.get("project_id"),
                (UUID) e.get("agent_actor_id"),
                "ai.samples.succeeded",
                success,
                "sample",
                "AI_EXECUTION",
                id,
                (String) e.get("annotator_provider_id"),
                (String) e.get("annotator_provider_version"),
                (String) e.get("annotator_type"),
                dimensions);
        usageEvents.record(
                "ai-execution:" + id + ":failed",
                (UUID) e.get("project_id"),
                (UUID) e.get("agent_actor_id"),
                "ai.samples.failed",
                failed,
                "sample",
                "AI_EXECUTION",
                id,
                (String) e.get("annotator_provider_id"),
                (String) e.get("annotator_provider_version"),
                (String) e.get("annotator_type"),
                dimensions);
        usageEvents.record(
                "ai-execution:" + id + ":cancelled",
                (UUID) e.get("project_id"),
                (UUID) e.get("agent_actor_id"),
                "ai.samples.cancelled",
                cancelled,
                "sample",
                "AI_EXECUTION",
                id,
                (String) e.get("annotator_provider_id"),
                (String) e.get("annotator_provider_version"),
                (String) e.get("annotator_type"),
                dimensions);
        boolean unfinished = Boolean.TRUE.equals(db.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM ai_execution WHERE round_id=? AND status NOT IN"
                        + " ('SUCCEEDED','PARTIAL','FAILED','CANCELLED'))",
                Boolean.class, e.get("round_id")));
        boolean humanActive = Boolean.TRUE.equals(db.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM assignment WHERE round_id=? AND status IN ('CLAIMED','IN_PROGRESS'))",
                Boolean.class, e.get("round_id")));
        boolean humanClaimable = Boolean.TRUE.equals(db.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM package_slot s WHERE s.round_id=? AND NOT EXISTS"
                        + " (SELECT 1 FROM assignment a WHERE a.slot_id=s.id AND a.status='SUBMITTED'))",
                Boolean.class, e.get("round_id")));
        if (!unfinished && !humanActive && !humanClaimable) {
            boolean hasNonCancelled = Boolean.TRUE.equals(db.queryForObject(
                    "SELECT EXISTS(SELECT 1 FROM ai_execution WHERE round_id=? AND status<>'CANCELLED')",
                    Boolean.class, e.get("round_id")));
            db.update("UPDATE publication_round SET status=?, revision=revision+1 WHERE id=?",
                    hasNonCancelled ? "CLOSED" : "CANCELLED", e.get("round_id"));
            db.update("DELETE FROM sample_work_claim WHERE round_id=?", e.get("round_id"));
        }
    }

    private JsonNode execView(UUID id) {
        Map<String,Object> e = one(
                """
                SELECT e.*, a.id AS agent_config_id, a.display_name AS agent_display_name,
                       stages.sample_read, stages.inference_running, stages.inference_completed
                FROM ai_execution e
                LEFT JOIN ai_agent_config a ON a.actor_id=e.agent_actor_id
                    AND (a.model_version=e.model_version OR e.online_model IS NOT NULL)
                CROSS JOIN LATERAL (
                    SELECT count(*) FILTER (WHERE processing_stage>=1) AS sample_read,
                           count(*) FILTER (WHERE processing_stage=2 AND status='PENDING'
                               AND e.status='RUNNING' AND e.lease_until>CURRENT_TIMESTAMP) AS inference_running,
                           count(*) FILTER (WHERE processing_stage=3) AS inference_completed
                    FROM ai_item_output WHERE execution_id=e.id
                ) stages
                WHERE e.id=?
                """,
                id);
        long sampleCount = db.query("SELECT count(*) FROM round_item WHERE round_id=?", rs -> rs.next() ? rs.getLong(1) : 0L, e.get("round_id"));
        boolean terminal = TERMINAL.contains(e.get("status"));
        UUID snapshotId = terminal ? (UUID) db.queryForObject(
                "SELECT id FROM ai_result_snapshot WHERE execution_id=?", UUID.class, id) : null;
        var errors = db.queryForList(
                        """
                        SELECT COALESCE(error_code, 'UNKNOWN') AS "errorCode", count(*) AS count
                        FROM ai_item_output WHERE execution_id=? AND status='FAILED'
                        GROUP BY error_code ORDER BY error_code NULLS LAST
                        """, id);
        Map<String,Object> out = new LinkedHashMap<>();
        out.put("executionId", id);
        out.put("roundId", e.get("round_id"));
        out.put("projectId", e.get("project_id"));
        out.put("specVersionId", e.get("spec_version_id"));
        out.put("agentId", e.get("agent_config_id"));
        out.put("agentActorId", e.get("agent_actor_id"));
        out.put("agentDisplayName", e.get("agent_display_name"));
        if (e.get("online_model") != null) {
            JsonNode connection = read(e.get("online_model").toString());
            out.put("connectionId", connection.path("connectionId").asText());
            out.put("agentDisplayName", connection.path("model").asText());
            if ("openai-chat".equals(connection.path("protocol").asText()))
                out.put("confidenceDescription", "整条样本的模型自评分数，未经准确率校准。");
        }
        out.put("modelVersion", e.get("model_version"));
        out.put("annotatorProviderId", e.get("annotator_provider_id"));
        out.put("annotatorProviderVersion", e.get("annotator_provider_version"));
        out.put("annotatorType", e.get("annotator_type"));
        out.put("status", e.get("status"));
        out.put("revision", e.get("revision"));
        out.put("generation", e.get("generation"));
        out.put("sampleCount", sampleCount);
        out.put("successCount", e.get("success_count"));
        out.put("failedCount", e.get("failed_count"));
        out.put("pendingCount", e.get("pending_count"));
        out.put("cancelledCount", e.get("cancelled_count"));
        out.put("resultSnapshotId", snapshotId);
        out.put("stageProgress", Map.of(
                "sampleReadCount", e.get("sample_read"),
                "inferenceRunningCount", e.get("inference_running"),
                "inferenceCompletedCount", e.get("inference_completed"),
                "candidateCount", e.get("success_count"),
                "resultsSummarized", snapshotId != null));
        out.put("errorSummary", Map.of("failedCount", e.get("failed_count"), "byCode", errors));
        out.put("retryOfExecutionId", e.get("retry_of_execution_id"));
        out.put("createdAt", e.get("created_at"));
        return json.valueToTree(out);
    }

    private JsonNode claimView(UUID id) {
        Map<String,Object> e = one(
                        "SELECT e.*, sv.labels::text AS labels FROM ai_execution e JOIN"
                            + " spec_version sv ON sv.id=e.spec_version_id WHERE e.id=?", id);
        Map<String,Object> agent = one(
                        "SELECT supports_reference, confidence_description FROM ai_agent_config"
                            + " WHERE actor_id=?", e.get("agent_actor_id"));
        Map<String,Object> out = new LinkedHashMap<>();
        out.put("executionId", id);
        out.put("generation", e.get("generation"));
        out.put("sampleProgressVersion", 1);
        out.put("annotatorProviderId", e.get("annotator_provider_id"));
        out.put("annotatorProviderVersion", e.get("annotator_provider_version"));
        out.put("annotatorType", e.get("annotator_type"));
        out.put("leaseUntil", e.get("lease_until"));
        out.put("specVersionId", e.get("spec_version_id"));
        out.put("labels", read((String) e.get("labels")));
        var spec =
                one(
                        "SELECT"
                            + " task_type,template_id,template_version,input_schema_id,result_schema_id,instructions,editor_config::text AS editor_config"
                            + " FROM spec_version WHERE id=?",
                        e.get("spec_version_id"));
        out.put("templateId", spec.get("template_id"));
        out.put("templateVersion", spec.get("template_version"));
        out.put("inputSchemaId", spec.get("input_schema_id"));
        out.put("resultSchemaId", spec.get("result_schema_id"));
        out.put("resultFormat", validator.format((UUID) e.get("spec_version_id")));
        out.put("editorConfig", read((String) spec.get("editor_config")));
        out.put("specInstructions", spec.get("instructions"));
        var config = e.get("online_model") == null ? null
                : (com.fasterxml.jackson.databind.node.ObjectNode) read(e.get("online_model").toString());
        if (config != null) {
            if (config.remove("encryptedApiKey") != null) config.put("managedCredential", true);
            out.put("onlineModel", config);
        }
        out.put("instructions", one("SELECT instructions FROM publication_round WHERE id=?", e.get("round_id")).get("instructions"));
        out.put("modelVersion", e.get("model_version"));
        out.put("supportsReference", Boolean.TRUE.equals(agent.get("supports_reference"))
                || OnlineModelConnections.supportsReference(config));
        out.put("confidenceDescription", agent.get("confidence_description"));
        return json.valueToTree(out);
    }

    private void owner(ActorContext actor, UUID id) {
        enabled(actor.actorId());
        Map<String,Object> e = one(
                        "SELECT e.*, p.owner_actor_id FROM ai_execution e JOIN project p ON"
                            + " p.id=e.project_id WHERE e.id=?", id);
        owner(actor, e);
    }

    private void owner(ActorContext actor, Map<String,Object> e) {
        if (!actor.actorId().equals(e.get("owner_actor_id"))) throw error(404,"RESOURCE_NOT_FOUND","资源不存在");
    }

    private void writable(Map<String,Object> project) {
        if (!List.of("DRAFT", "OPEN").contains(project.get("status")))
            throw error(409,"PROJECT_CLOSED","项目当前不可发布 AI 执行");
    }

    private Map<String,Object> project(UUID id, boolean exclusive) {
        return one(
                "SELECT * FROM project WHERE deleted_at IS NULL AND id=? FOR " + (exclusive ? "UPDATE" : "SHARE"), id);
    }

    private void enabled(UUID actor) {
        if (!"ENABLED".equals(one("SELECT status FROM actor WHERE id=? FOR SHARE", actor).get("status")))
            throw error(403,"LABELING_DISABLED","标注账号已停用");
    }

    private UUID cursor(String cursor) {
        try { return cursor == null ? new UUID(0,0) : UUID.fromString(cursor); }
        catch (IllegalArgumentException ex) { throw error(400,"INVALID_CURSOR","分页游标无效"); }
    }

    private Map<String,Object> one(String sql, Object... args) {
        var rows = db.queryForList(sql, args);
        if (rows.isEmpty()) throw error(404,"RESOURCE_NOT_FOUND","资源不存在");
        return rows.get(0);
    }

    private JsonNode replay(UUID actor, String op, String key, String requestHash) {
        if (key == null || key.isBlank() || key.length() > 200) throw error(400,"INVALID_REQUEST","需要有效的幂等键");
        db.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", Object.class, actor + ":" + op + ":" + key);
        return db.query(
                "SELECT request_hash, response_body::text FROM idempotency_record WHERE actor_id=?"
                    + " AND operation=? AND idempotency_key=?",
                rs -> {
                    if (!rs.next()) return null;
                    if (!requestHash.equals(rs.getString(1))) throw error(409,"IDEMPOTENCY_CONFLICT","同一幂等键请求内容不同");
                    return read(rs.getString(2));
                }, actor, op, key);
    }

    private void remember(UUID actor, String op, String key, String requestHash, UUID id, JsonNode response) {
        db.update(
                "INSERT INTO"
                    + " idempotency_record(actor_id,operation,idempotency_key,request_hash,resource_id,response_body)"
                    + " VALUES (?,?,?,?,?,?::jsonb)",
                actor, op, key, requestHash, id, write(response));
    }

    private JsonNode read(String value) {
        try { return json.readTree(value); }
        catch (JsonProcessingException ex) { throw new IllegalStateException(ex); }
    }

    private String write(Object value) {
        try { return json.writeValueAsString(value); }
        catch (JsonProcessingException ex) { throw new IllegalStateException(ex); }
    }

    private String hash(String value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))); }
        catch (java.security.NoSuchAlgorithmException ex) { throw new IllegalStateException(ex); }
    }

    private static BusinessException error(int status, String code, String message) {
        return new BusinessException(HttpStatus.valueOf(status), code, message);
    }

    public record CreateInput(UUID specVersionId, UUID agentId, List<SelectionSample> samples, String instructions,
            UUID selectionId,
            String referenceMode,
            Boolean reopenAccepted,
            UUID roundId) {
        public CreateInput(UUID specVersionId, UUID agentId, List<SelectionSample> samples, String instructions,
                UUID selectionId, String referenceMode, Boolean reopenAccepted) {
            this(specVersionId, agentId, samples, instructions, selectionId, referenceMode, reopenAccepted, null);
        }

        public CreateInput(
                UUID specVersionId,
                UUID agentId,
                List<SelectionSample> samples,
                String instructions) {
            this(specVersionId, agentId, samples, instructions, null, null, null, null);
        }
    }

    public record RetryInput(Long baseRevision, List<UUID> sampleIds, String instructions) {}

    @Transactional
    public JsonNode retry(ActorContext actor, UUID id, RetryInput input, String key) {
        enabled(actor.actorId());
        owner(actor, id);
        Map<String, Object> original = one("SELECT * FROM ai_execution WHERE id=?", id);
        var p = project((UUID) original.get("project_id"), true);
        owner(actor, p);
        writable(p);
        String op = "POST:/ai-executions/" + id + "/retries", requestHash = hash(write(input));
        JsonNode previous = replay(actor.actorId(), op, key, requestHash);
        if (previous != null) return previous;
        if (!TERMINAL.contains(original.get("status")))
            throw error(409, "AI_RESULTS_NOT_READY", "只有终态执行可以重试");
        if (input.baseRevision() == null
                || ((Number) original.get("revision")).longValue() != input.baseRevision())
            throw error(409, "REVISION_CONFLICT", "执行版本已变化");
        var retryable =
                db.query(
                        "SELECT sample_id FROM ai_item_output WHERE execution_id=? AND"
                            + " status<>'SUCCEEDED' ORDER BY sample_id",
                        (rs, n) -> rs.getObject(1, UUID.class),
                        id);
        List<UUID> chosen = input.sampleIds() == null ? retryable : input.sampleIds();
        if (chosen.isEmpty()
                || new HashSet<>(chosen).size() != chosen.size()
                || !retryable.containsAll(chosen))
            throw error(422, "INVALID_RETRY_SCOPE", "只能重试原执行中失败或未完成的非重复样本");
        UUID agentId =
                (UUID)
                        one(
                                        "SELECT id FROM ai_agent_config WHERE actor_id=? AND"
                                            + " (model_version=? OR ?) AND enabled=TRUE ORDER BY id LIMIT"
                                            + " 1",
                                        original.get("agent_actor_id"),
                                        original.get("model_version"), original.get("online_model") != null)
                                .get("id");
        List<SelectionSample> retrySamples = new ArrayList<>();
        Map<UUID,String> reworkReasons = new LinkedHashMap<>();
        for (UUID sample : chosen) {
            var ref =
                    one(
                            "SELECT reference_result_id,reference_candidate_id,rework_reason FROM round_item"
                                + " WHERE round_id=? AND sample_id=?",
                            original.get("round_id"),
                            sample);
            retrySamples.add(
                    new SelectionSample(
                            sample,
                            (UUID) ref.get("reference_result_id"),
                            (UUID) ref.get("reference_candidate_id")));
            if (ref.get("rework_reason") instanceof String reason) reworkReasons.put(sample, reason);
        }
        String instructions =
                input.instructions() == null
                        ? (String)
                                one(
                                                "SELECT instructions FROM publication_round WHERE"
                                                    + " id=?",
                                                original.get("round_id"))
                                        .get("instructions")
                        : input.instructions();
        UUID publicationGroup = (UUID) one("SELECT publication_group_id FROM publication_round WHERE id=?", original.get("round_id")).get("publication_group_id");
        JsonNode created =
                createExecutionForGroup(
                        actor,
                        (UUID) original.get("project_id"),
                        new CreateInput(
                                (UUID) original.get("spec_version_id"),
                                agentId,
                                retrySamples,
                                instructions, null, null, false),
                        "retry-" + hash(id + ":" + key), publicationGroup,
                        original.get("online_model") == null ? null : read(original.get("online_model").toString()),
                        reworkReasons);
        UUID child = UUID.fromString(created.path("executionId").asText());
        db.update("UPDATE ai_execution SET retry_of_execution_id=? WHERE id=?", id, child);
        if (publicationGroup != null) db.update("INSERT INTO publication_group_execution(publication_group_id,execution_id,agent_id) VALUES (?,?,?)", publicationGroup, child, agentId);
        JsonNode response = execView(child);
        remember(actor.actorId(), op, key, requestHash, child, response);
        return response;}
    public record SelectionSample(@NotNull UUID sampleId, UUID referenceResultId, UUID referenceCandidateId) {
        public SelectionSample(UUID sampleId, UUID referenceResultId) {
            this(sampleId, referenceResultId, null);
        }}
    public record ProviderError(Integer httpStatus, String code, String requestId) {}
    public record OutputInput(String status, JsonNode result, Double confidence, String errorCode, String errorMessage,
                              ProviderError providerError) {}
    public record RegisterInput(@NotNull String taskType, @NotNull String displayName, @NotNull String modelVersion,
            JsonNode capabilities, JsonNode supportedLabels, boolean supportsReference, String confidenceDescription, @NotNull String workerKey) {}
    public record ConfidenceInput(@NotNull UUID snapshotId, @NotNull Double lowerThreshold, @NotNull Double upperThreshold) {}
}
