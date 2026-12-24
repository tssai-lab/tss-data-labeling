package com.tss.labeling.tasks;

import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.ai.AiService;
import com.tss.labeling.ai.OnlineModelConnections;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.identity.ActorService.ActorContext;
import com.tss.labeling.review.ResultScopeService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.*;

@Service
public class PublicationGroupService {
    private final WorkflowStore store;
    private final ResultScopeService scopes;
    private final TaskService tasks;
    private final AiService ai;
    private final OnlineModelConnections onlineModels;
    private final com.tss.labeling.review.PublicationReferences references;

    public PublicationGroupService(WorkflowStore store, ResultScopeService scopes, TaskService tasks, AiService ai,
                                   OnlineModelConnections onlineModels, com.tss.labeling.review.PublicationReferences references) {
        this.store = store; this.scopes = scopes; this.tasks = tasks; this.ai = ai;
        this.onlineModels = onlineModels; this.references=references;
    }

    public record Input(UUID specVersionId, UUID selectionId, Boolean human, Integer packageSize,
                        Integer annotatorsPerSample, List<UUID> agentIds, Boolean reopenAccepted,
                        String instructions, @JsonInclude(JsonInclude.Include.NON_NULL) List<UUID> connectionIds, String intent,
                        @JsonInclude(JsonInclude.Include.NON_NULL) String aiReferenceMode) {
        public Input { if(intent==null) intent="PUBLISH"; }
        public Input(UUID specVersionId, UUID selectionId, Boolean human, Integer packageSize,
                     Integer annotatorsPerSample, List<UUID> agentIds, Boolean reopenAccepted,
                     String instructions, List<UUID> connectionIds, String intent) {
            this(specVersionId, selectionId, human, packageSize, annotatorsPerSample, agentIds,
                    reopenAccepted, instructions, connectionIds, intent, null);
        }
        public Input(UUID specVersionId, UUID selectionId, Boolean human, Integer packageSize,
                     Integer annotatorsPerSample,List<UUID> agentIds,Boolean reopenAccepted,String instructions,List<UUID> connectionIds) {
            this(specVersionId,selectionId,human,packageSize,annotatorsPerSample,agentIds,reopenAccepted,instructions,connectionIds,"PUBLISH");
        }
    }

    @Transactional
    public JsonNode publish(ActorContext actor, UUID project, Input input, String key) {
        var p = store.owner(actor, project, true);
        if (!List.of("DRAFT", "OPEN").contains(p.get("status")))
            throw WorkflowStore.error(409, "PROJECT_CLOSED", "项目当前不可发布");
        if (input.specVersionId() == null || input.selectionId() == null || input.reopenAccepted() == null)
            throw WorkflowStore.error(400, "INVALID_REQUEST", "需要规范、固定范围和重开选项");
        var agents = input.agentIds() == null ? List.<UUID>of() : input.agentIds();
        var connections = input.connectionIds() == null ? List.<UUID>of() : input.connectionIds();
        int modelCount = agents.size() + connections.size();
        if ((!Boolean.TRUE.equals(input.human()) && modelCount == 0) || modelCount > 10
                || agents.stream().anyMatch(Objects::isNull) || new HashSet<>(agents).size() != agents.size()
                || connections.stream().anyMatch(Objects::isNull) || new HashSet<>(connections).size() != connections.size())
            throw WorkflowStore.error(422, "INVALID_REQUEST", "请选择人工或不超过十个不同的模型");
        if (input.aiReferenceMode() != null && !Set.of("NONE", "SELECTED").contains(input.aiReferenceMode()))
            throw WorkflowStore.error(422, "INVALID_REQUEST", "AI 参考模式必须为 NONE 或 SELECTED");
        if (input.instructions() != null && input.instructions().length() > 500)
            throw WorkflowStore.error(422, "INVALID_REQUEST", "任务说明不能超过500字");
        String op = "POST:/projects/" + project + "/publication-groups";
        JsonNode previous = store.replay(actor, op, key, input);
        if (previous != null) return previous;
        var scope = scopes.selection(actor, project, input.selectionId(), "PUBLISH", null);
        if (!scope.specVersionId().equals(input.specVersionId()))
            throw WorkflowStore.error(409, "SPEC_MISMATCH", "范围规范不一致");
        scopes.validate(project, input.specVersionId(), scope.items(), false, true);
        var refs=references.validate(project,input.specVersionId(),input.selectionId(),input.intent());
        var chosen = new LinkedHashMap<UUID, OnlineModelConnections.Selection>();
        for (UUID agent : agents) chosen.put(agent, new OnlineModelConnections.Selection(agent, null));
        if (!connections.isEmpty()) {
            var spec = store.one("SELECT task_type, template_id, template_version FROM spec_version WHERE id=? AND project_id=?",
                    input.specVersionId(), project);
            for (UUID connection : connections) {
                chosen.put(connection, onlineModels.select(connection, (String) spec.get("task_type"),
                        (String) spec.get("template_id"), (String) spec.get("template_version")));
            }
        }
        var ids = scope.items().stream().map(ResultScopeService.Item::sampleId).toList();
        scopes.checkReopen(project, input.specVersionId(), ids, input.reopenAccepted());
        var reworkReasons = "REWORK".equals(input.intent()) && !chosen.isEmpty()
                ? references.reworkReasons(input.selectionId(), input.specVersionId()) : Map.<UUID,String>of();
        UUID group = UUID.randomUUID();
        store.db.update("INSERT INTO publication_group(id,project_id,spec_version_id,selection_id,created_by,intent) VALUES (?,?,?,?,?,?)",
                group, project, input.specVersionId(), input.selectionId(), actor.actorId(), input.intent());
        JsonNode plan = null;
        if (Boolean.TRUE.equals(input.human())) {
            var samples = ids.stream().map(id -> new TaskService.SelectionSample(id, refs.containsKey(id) && "HUMAN_SUBMISSION".equals(refs.get(id).kind()) ? refs.get(id).id() : null, refs.containsKey(id) && "RESULT_CANDIDATE".equals(refs.get(id).kind()) ? refs.get(id).id() : null)).toList();
            var created = tasks.createPlan(actor, project, new TaskService.PlanInput(null, input.specVersionId(),
                    input.packageSize(), input.annotatorsPerSample(), samples, input.instructions(), null, null, input.reopenAccepted()), "group-plan-" + group);
            plan = tasks.publishForGroup(actor, UUID.fromString(created.path("planId").asText()), created.path("selectionHash").asText(), "group-publish-" + group, group);
        }
        // Older callers keep their reference behavior. New rework requests can
        // explicitly ask AI to infer again without changing human references.
        var aiRefs = "NONE".equals(input.aiReferenceMode())
                ? Map.<UUID, com.tss.labeling.review.PublicationReferences.Reference>of() : refs;
        var executions = new ArrayList<JsonNode>();
        for (var choice : chosen.entrySet()) {
            UUID agent = choice.getValue().workerId();
            var samples = ids.stream().map(id -> new AiService.SelectionSample(id, aiRefs.containsKey(id) && "HUMAN_SUBMISSION".equals(aiRefs.get(id).kind()) ? aiRefs.get(id).id() : null, aiRefs.containsKey(id) && "RESULT_CANDIDATE".equals(aiRefs.get(id).kind()) ? aiRefs.get(id).id() : null)).toList();
            var execution = ai.createExecutionForGroup(actor, project,
                    new AiService.CreateInput(input.specVersionId(), agent, samples, input.instructions(), null, "NONE", input.reopenAccepted()),
                    "group-ai-" + group + "-" + choice.getKey(), group, choice.getValue().configuration(), reworkReasons);
            store.db.update("INSERT INTO publication_group_execution(publication_group_id,execution_id,agent_id) VALUES (?,?,?)", group, UUID.fromString(execution.path("executionId").asText()), agent);
            ((com.fasterxml.jackson.databind.node.ObjectNode) execution).put("agentConfigId", agent.toString());
            executions.add(execution);
        }
        Map<String,Object> receipt = new LinkedHashMap<>();
        receipt.put("intent",input.intent()); receipt.put("publicationGroupId", group); receipt.put("selectionId", input.selectionId());
        receipt.put("specVersionId", input.specVersionId()); receipt.put("sampleCount", ids.size());
        receipt.putAll(store.db.queryForMap("SELECT g.created_at::text AS \"createdAt\", a.display_name AS \"createdByName\" FROM publication_group g LEFT JOIN actor a ON a.id=g.created_by WHERE g.id=?", group));
        receipt.put("humanPlan", plan); receipt.put("humanStatus", plan == null ? null : "待领取"); receipt.put("executions", executions);
        return store.remember(actor, op, key, input, group, receipt);
    }

    @Transactional
    public JsonNode get(ActorContext actor, UUID project, UUID group) {
        store.owner(actor, project, false);
        var row = store.one("SELECT g.*, a.display_name AS creator_name FROM publication_group g LEFT JOIN actor a ON a.id=g.created_by WHERE g.id=? AND g.project_id=?", group, project);
        var plans = store.db.queryForList("SELECT DISTINCT tp.plan_id FROM publication_round r JOIN task_package tp ON tp.id=r.package_id WHERE r.publication_group_id=?", UUID.class, group);
        var executions = store.db.queryForList("SELECT e.id, ge.agent_id FROM ai_execution e JOIN publication_group_execution ge ON ge.execution_id=e.id WHERE ge.publication_group_id=? ORDER BY e.created_at,e.id", group);
        Map<String,Object> result = new LinkedHashMap<>();
        result.put("intent",row.get("intent")); result.put("publicationGroupId", group); result.put("selectionId", row.get("selection_id"));
        result.put("specVersionId", row.get("spec_version_id"));
        result.put("createdAt", Objects.toString(row.get("created_at"), null));
        result.put("createdByName", row.get("creator_name"));
        var sampleIds = store.db.queryForList("SELECT sample_id FROM result_selection_item WHERE selection_id=? ORDER BY ordinal", UUID.class, row.get("selection_id"));
        result.put("sampleIds", sampleIds); result.put("sampleCount", sampleIds.size());
        result.put("humanPlan", plans.isEmpty() ? null : tasks.getPlan(actor, plans.get(0)));
        if (!plans.isEmpty()) {
            var counts = store.db.queryForMap("""
                SELECT COUNT(*) AS total,
                  COUNT(*) FILTER (WHERE r.status='CANCELLED') AS cancelled,
                  COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM assignment a WHERE a.slot_id=s.id AND a.status IN ('CLAIMED','IN_PROGRESS','SUBMITTED'))) AS started,
                  COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM assignment a WHERE a.slot_id=s.id AND a.status='SUBMITTED')) AS submitted
                FROM package_slot s JOIN publication_round r ON r.id=s.round_id WHERE r.publication_group_id=?
                """, group);
            long total = ((Number)counts.get("total")).longValue(), started = ((Number)counts.get("started")).longValue(), submitted = ((Number)counts.get("submitted")).longValue(), cancelled = ((Number)counts.get("cancelled")).longValue();
            result.put("humanStatus", total > 0 && cancelled == total ? "已取消" : total > 0 && submitted == total ? "已提交" : total > 0 && submitted + cancelled == total ? "已结束" : started > 0 || cancelled > 0 ? "进行中" : "待领取");
        } else result.put("humanStatus", null);
        result.put("executions", executions.stream().map(item -> { var value = (com.fasterxml.jackson.databind.node.ObjectNode) ai.execution(actor, (UUID) item.get("id")); value.put("agentConfigId", item.get("agent_id").toString()); return value; }).toList());
        return store.json.valueToTree(result);
    }

    @Transactional
    public JsonNode list(ActorContext actor, UUID project) {
        store.owner(actor, project, false);
        return store.json.valueToTree(store.db.queryForList("SELECT id AS \"publicationGroupId\", spec_version_id AS \"specVersionId\", created_at::text AS \"createdAt\" FROM publication_group WHERE project_id=? ORDER BY created_at DESC,id DESC LIMIT 20", project));
    }
}
