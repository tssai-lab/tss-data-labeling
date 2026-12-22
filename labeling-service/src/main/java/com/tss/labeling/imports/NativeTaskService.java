package com.tss.labeling.imports;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.tss.labeling.identity.ActorService.ActorContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import static com.tss.labeling.tasks.TaskService.error;

@Service
public class NativeTaskService {
    private static final String RETIRED_SCHEMA_VERSION = "label-studio-v1";
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final ImportService imports;
    private final ImportStorage storage;
    private final NativeInputParser parser;
    private final ImageDataReader images;
    private final com.tss.labeling.usage.SampleQuotaService quotas;
    public NativeTaskService(JdbcTemplate db,ObjectMapper json,ImportService imports,ImportStorage storage,NativeInputParser parser,ImageDataReader images,com.tss.labeling.usage.SampleQuotaService quotas) {
        this.db=db;this.json=json;this.imports=imports;this.storage=storage;
        this.parser=parser;this.images=images;this.quotas=quotas;
    }

    private void requireActiveSpec(String schemaVersion) {
        if(RETIRED_SCHEMA_VERSION.equals(schemaVersion))
            throw error(410,"LEGACY_SPEC_UNAVAILABLE","该历史标注规范已停用，请使用平台原生标注方式");
    }

    @Transactional
    public JsonNode list(ActorContext actor,UUID project,int limit,String cursor) {
        owner(actor,project);
        if(limit<1 || limit>100) throw error(400,"INVALID_REQUEST","分页大小应为 1 至 100");
        UUID after;
        try { after=cursor==null?new UUID(0,0):UUID.fromString(cursor); }
        catch(IllegalArgumentException exc) { throw error(400,"INVALID_CURSOR","分页游标无效"); }
        var rows=db.queryForList("""
                SELECT s.id AS "sampleId",s.batch_id AS "batchId",s.source_path AS "sourcePath",
                s.content_sha256 AS "contentSha256",s.media_type AS "mediaType",s.metadata::text AS metadata
                FROM sample s JOIN import_batch b ON b.id=s.batch_id
                WHERE s.project_id=? AND b.status='READY' AND s.id>? ORDER BY s.id LIMIT ?
                """,project,after,limit+1);
        boolean more=rows.size()>limit; if(more) rows.remove(rows.size()-1);
        for (var row : rows) {
            var metadata = (ObjectNode) read((String) row.get("metadata"));
            String source = (String) row.get("sourcePath");
            if (source.startsWith("mapped-") && metadata.path("displayName").asText("").isBlank()) {
                UUID sample = (UUID) row.get("sampleId");
                String name = "";
                try {
                    Path stored = storage.sample((UUID) row.get("batchId"), sample);
                    name = parser.singleSourceFileName(json.readTree(stored.toFile()));
                } catch (IOException ignored) {
                    // Keep other samples accessible when one historical payload is unavailable.
                }
                metadata.put("displayName", name.isBlank() ? "样本 " + sample.toString().substring(0, 8) : name);
            }
            row.put("metadata", metadata);
        }
        var out=json.createObjectNode();out.set("items",json.valueToTree(rows));
        if(more) out.put("nextCursor",rows.get(rows.size()-1).get("sampleId").toString());else out.putNull("nextCursor");
        return out;
    }

    @Transactional
    public JsonNode ownerTask(ActorContext actor,UUID project,UUID sample,UUID spec) {
        ownerDataAccess(actor,project);
        var version=one("SELECT schema_version FROM spec_version WHERE id=? AND project_id=?",spec,project);
        requireActiveSpec((String)version.get("schema_version"));
        return context(project,sample,"/projects/"+project+"/samples/"+sample+"/native-resources/", "?specVersionId="+spec);
    }

    @Transactional
    public JsonNode assignmentTask(ActorContext actor,UUID assignment,UUID sample) {
        assignmentDataAccess(actor,assignment,sample);
        var version=one("""
                SELECT p.project_id,sv.schema_version FROM assignment a
                JOIN task_package t ON t.id=a.package_id JOIN package_plan p ON p.id=t.plan_id
                JOIN spec_version sv ON sv.id=p.spec_version_id WHERE a.id=?
                """,assignment);
        requireActiveSpec((String)version.get("schema_version"));
        return context((UUID)version.get("project_id"),sample,
                "/assignments/"+assignment+"/samples/"+sample+"/native-resources/", "");
    }

    /** 图片分类工作台通过 data 接口读取原始图片或 JSON 任务引用的图片。 */
    @Transactional
    public JsonNode assignmentImageInput(ActorContext actor,UUID assignment,UUID sample,String schemaId) {
        assignmentDataAccess(actor,assignment,sample);
        var row=one("SELECT project_id,media_type FROM sample WHERE id=?",sample);
        UUID project=(UUID)row.get("project_id");
        String route="/assignments/"+assignment+"/samples/"+sample;
        if(!"application/json".equals(row.get("media_type")))
            return images.sampleInput(project,sample,route,schemaId);

        JsonNode context=assignmentTask(actor,assignment,sample);
        List<JsonNode> imageResources=new ArrayList<>();
        for(JsonNode resource:context.path("resources"))
            if(resource.path("mediaType").asText("").startsWith("image/")) imageResources.add(resource);
        if(imageResources.size()!=1)
            throw error(422,"INPUT_SHAPE_INVALID","图片分类样本必须且只能引用一张图片");
        JsonNode resource=imageResources.get(0);
        UUID resourceId;
        try { resourceId=UUID.fromString(resource.path("resourceId").asText()); }
        catch(IllegalArgumentException exception) { throw error(422,"INPUT_SHAPE_INVALID","图片资源引用无效"); }
        var input=json.createObjectNode().put("sampleId",sample.toString()).put("inputFormat","image")
                .put("schemaId",schemaId).put("url",resource.path("url").asText())
                .put("mediaType",resource.path("mediaType").asText());
        input.set("metadata",images.resourceMetadata(resourceId));
        return input;
    }

    @Transactional
    public JsonNode referenceTask(ActorContext actor,UUID assignment,UUID sample){
        assignmentDataAccess(actor,assignment,sample);
        var version=one("""
            SELECT s.project_id,sv.schema_version FROM assignment a
            JOIN round_item r ON r.round_id=a.round_id AND r.sample_id=?
            JOIN submission s ON s.id=r.reference_result_id JOIN submission_item si ON si.submission_id=s.id AND si.sample_id=r.sample_id
            JOIN spec_version sv ON sv.id=s.spec_version_id WHERE a.id=?
            """,sample,assignment);
        requireActiveSpec((String)version.get("schema_version"));
        return context((UUID)version.get("project_id"),sample,
                "/assignments/"+assignment+"/samples/"+sample+"/reference/native-resources/", "");
    }

    @Transactional
    public ImportService.SampleFile referenceResource(ActorContext actor,UUID assignment,UUID sample,UUID resource){
        JsonNode context=referenceTask(actor,assignment,sample);boolean allowed=false;
        for(JsonNode item:context.path("resources"))if(resource.toString().equals(item.path("resourceId").asText()))allowed=true;
        if(!allowed)throw error(404,"RESOURCE_NOT_FOUND","参考资源不存在");
        var row=media(resource);try{
            return storage.display((UUID)row.get("batch_id"),resource,(String)row.get("media_type"),Long.parseLong((String)row.get("size")));
        }catch(IOException exc){throw error(503,"STORAGE_UNAVAILABLE","参考资源暂不可读取");}
    }

    @Transactional
    public ImportService.SampleFile resource(ActorContext actor,UUID scope,UUID sample,UUID resource,UUID spec,boolean assignment) {
        JsonNode context=assignment?assignmentTask(actor,scope,sample):ownerTask(actor,scope,sample,spec);
        return inputResource(context, resource);
    }

    /** The supplied context must come from the authorized sample. */
    public ImportService.SampleFile inputResource(JsonNode context, UUID resource) {
        boolean permitted=false;
        for(JsonNode item:context.path("resources")) if(resource.toString().equals(item.path("resourceId").asText())) permitted=true;
        if(!permitted) throw error(404,"RESOURCE_NOT_FOUND","输入资源不存在");
        var row=media(resource);
        try {
            return storage.display((UUID)row.get("batch_id"),resource,(String)row.get("media_type"),Long.parseLong((String)row.get("size")));
        } catch(IOException exc) { throw error(503,"STORAGE_UNAVAILABLE","样本存储不可用"); }
    }

    /** Used by authorized final snapshot export; no owner/assignment URLs enter stored data. */
    public JsonNode rawData(UUID sample) {
        return rawTask(sample).path("data");
    }

    public JsonNode rawTask(UUID sample) {
        var row=one("SELECT batch_id,media_type FROM sample WHERE id=?",sample);
        if(!"application/json".equals(row.get("media_type"))) return json.createObjectNode().set("data",json.createObjectNode());
        try { return json.readTree(storage.sample((UUID)row.get("batch_id"),sample).toFile()); }
        catch(IOException exc) { throw error(503,"STORAGE_UNAVAILABLE","任务输入不可读取"); }
    }

    @Transactional
    public JsonNode ownerInput(ActorContext actor,UUID project,UUID sample) {
        ownerDataAccess(actor,project);
        return inputWithResources(project, sample);
    }

    /** Caller must authorize the project and sample before reading. */
    public JsonNode inputWithResources(UUID project, UUID sample) {
        var row=one("SELECT * FROM sample WHERE id=? AND project_id=?",sample,project);
        ObjectNode task=(ObjectNode)rawTask(sample).deepCopy();task.put("id",sample.toString());
        JsonNode data=task.path("data");
        var resources=json.createArrayNode();
        collectResources(data,"",(UUID)row.get("batch_id"),(String)row.get("source_path"),project,resources);
        var out=json.createObjectNode();out.set("task",task);
        out.set("resources",resources);out.put("sourcePath",(String)row.get("source_path"));
        out.put("displayName", displayName(row, task, sample));
        return out;
    }

    private String displayName(Map<String, Object> row, JsonNode task, UUID sample) {
        String configured = read(row.get("metadata").toString()).path("displayName").asText("");
        if (!configured.isBlank()) return configured;
        String source = (String) row.get("source_path");
        if (!source.startsWith("mapped-")) return source;
        String fileName = parser.singleSourceFileName(task);
        return fileName.isBlank() ? "样本 " + sample.toString().substring(0, 8) : fileName;
    }

    private void collectResources(JsonNode node,String field,UUID batch,String source,UUID project,com.fasterxml.jackson.databind.node.ArrayNode resources) {
        if(node.isObject()) {
            var keys=node.fieldNames();while(keys.hasNext()){String key=keys.next();collectResources(node.get(key),field.isEmpty()?key:field+"."+key,batch,source,project,resources);}
        } else if(node.isArray()) {
            for(int i=0;i<node.size();i++)collectResources(node.get(i),field+"."+i,batch,source,project,resources);
        } else if(node.isTextual() && (ImageFormats.isReference(node.asText()) || node.asText().toLowerCase(Locale.ROOT).matches(".*\\.(csv|json)$"))) {
            String value=node.asText();
            if(value.contains(":") || value.startsWith("/") || value.contains("\\"))return;
            String path=source.split("#task-",2)[0];Path base=Path.of(path).getParent();
            Path resolved=(base==null?Path.of(value):base.resolve(value)).normalize();
            if(resolved.startsWith(".."))return;
            var rows=db.queryForList("SELECT id,media_type FROM input_resource WHERE batch_id=? AND source_path=?",batch,resolved.toString().replace('\\','/'));
            if(!rows.isEmpty()) {
                var resource=rows.get(0);
                resources.addObject().put("field",field).put("resourceId",resource.get("id").toString()).put("mediaType",(String)resource.get("media_type"))
                        .put("url","/api/labeling/v1/projects/"+project+"/input-resources/"+resource.get("id")+"/file");
            }
        }
    }

    private JsonNode context(UUID project, UUID sample, String resourceRoute, String query) {
        JsonNode context = inputWithResources(project, sample);
        ObjectNode task = (ObjectNode) context.path("task");
        var resources = context.path("resources");
        for (JsonNode item : resources) {
            String url = "/api/labeling/v1" + resourceRoute + item.path("resourceId").asText() + query;
            ((ObjectNode) item).put("url", url);
            set((ObjectNode) task.path("data"), item.path("field").asText(), json.getNodeFactory().textNode(url));
        }
        return context;
    }

    public void validateForPublication(UUID project,UUID spec,List<UUID> samples) {
        var version=one("SELECT schema_version FROM spec_version WHERE id=? AND project_id=?",spec,project);
        requireActiveSpec((String)version.get("schema_version"));
    }

    @Transactional
    public JsonNode resources(ActorContext actor,UUID project,int limit,String cursor) {
        owner(actor,project);
        if(limit<1 || limit>100) throw error(400,"INVALID_REQUEST","分页大小应为 1 至 100");
        UUID after;
        try {after=cursor==null?new UUID(0,0):UUID.fromString(cursor);}catch(IllegalArgumentException exc){throw error(400,"INVALID_CURSOR","分页游标无效");}
        var rows=db.queryForList("""
                SELECT r.id AS "resourceId",r.batch_id AS "batchId",r.source_path AS "sourcePath",r.media_type AS "mediaType",
                r.content_sha256 AS "contentSha256",r.metadata::text AS metadata
                FROM input_resource r JOIN import_batch b ON b.id=r.batch_id
                WHERE r.project_id=? AND r.id>? AND b.status='READY' ORDER BY r.id LIMIT ?
                """,project,after,limit+1);
        boolean more=rows.size()>limit;if(more)rows.remove(rows.size()-1);
        for(var row:rows)row.put("metadata",read((String)row.get("metadata")));
        var out=json.createObjectNode();out.set("items",json.valueToTree(rows));
        if(more)out.put("nextCursor",rows.get(rows.size()-1).get("resourceId").toString());else out.putNull("nextCursor");
        return out;
    }

    @Transactional
    public JsonNode deleteInputResource(ActorContext actor, UUID project, UUID resource) {
        owner(actor, project);
        String projectStatus = (String) one(
                "SELECT status FROM project WHERE id=? FOR UPDATE", project).get("status");
        if (!List.of("DRAFT", "OPEN").contains(projectStatus))
            throw error(409, "PROJECT_CLOSED", "项目当前只读，不能删除导入文件");

        var resourceRow = one(
                "SELECT batch_id FROM input_resource WHERE id=? AND project_id=? FOR UPDATE",
                resource, project);
        UUID batch = (UUID) resourceRow.get("batch_id");
        String batchStatus = (String) one(
                "SELECT status FROM import_batch WHERE id=? AND project_id=? FOR UPDATE",
                batch, project).get("status");
        if (!"READY".equals(batchStatus))
            throw error(409, "IMPORT_NOT_READY", "只有已解析完成的导入文件可以删除");
        if (!db.queryForList("SELECT id FROM sample WHERE batch_id=? LIMIT 1", batch).isEmpty())
            throw error(409, "RESOURCE_BATCH_IN_USE", "该批次已生成样本，不能删除其中的导入文件");

        db.update("DELETE FROM input_resource WHERE id=? AND project_id=?", resource, project);
        db.update("UPDATE import_batch SET resource_count=(SELECT count(*) FROM input_resource WHERE batch_id=?) WHERE id=?",
                batch, batch);
        org.springframework.transaction.support.TransactionSynchronizationManager
                .registerSynchronization(new org.springframework.transaction.support.TransactionSynchronization() {
                    @Override
                    public void afterCommit() {
                        try {
                            storage.deleteResourceFiles(batch, resource);
                        } catch (IOException ignored) {
                            // 数据库记录已删除；清理失败只会留下不可见的缓存文件。
                        }
                    }
                });
        return json.createObjectNode().put("deleted", true).put("resourceId", resource.toString());
    }

    @Transactional
    public ImportService.SampleFile ownerInputResource(ActorContext actor,UUID project,UUID resource) {
        owner(actor,project);
        one("SELECT id FROM input_resource WHERE id=? AND project_id=?",resource,project);
        var row=media(resource);
        try {
            return storage.display((UUID)row.get("batch_id"),resource,(String)row.get("media_type"),Long.parseLong((String)row.get("size")));
        }catch(IOException exc){throw error(503,"STORAGE_UNAVAILABLE","输入资源不可读取");}
    }

    @Transactional
    public JsonNode prepare(ActorContext actor,UUID project,UUID batch,JsonNode tasks,String key) {
        return prepare(actor, project, batch, tasks, key, false);
    }

    @Transactional
    public JsonNode previewTasks(ActorContext actor,UUID project,UUID batch,JsonNode tasks,String key) {
        return prepare(actor, project, batch, tasks, key, true);
    }

    @Transactional
    public JsonNode timeSeriesPreview(ActorContext actor, UUID project, UUID resource) {
        var file = ownerInputResource(actor, project, resource);
        var row = one("SELECT metadata::text AS metadata FROM input_resource WHERE id=? AND project_id=?", resource, project);
        if (!"energy-time-series-input-v1".equals(read((String) row.get("metadata")).path("inputFormat").asText()))
            throw error(422, "INVALID_MAPPING_INPUT", "请选择已解析的时序曲线");
        try (var input = file.resource().getInputStream()) {
            return json.readTree(input);
        } catch (IOException exception) {
            throw error(503, "STORAGE_UNAVAILABLE", "时序预览暂不可读取");
        }
    }

    private JsonNode prepare(ActorContext actor,UUID project,UUID batch,JsonNode tasks,String key,boolean previewOnly) {
        owner(actor,project);
        String state=(String)one("SELECT status FROM project WHERE id=? FOR UPDATE",project).get("status");
        if(!List.of("DRAFT","OPEN").contains(state))throw error(409,"PROJECT_CLOSED","项目当前只读");
        one("SELECT id FROM import_batch WHERE id=? AND project_id=? AND status='READY' FOR UPDATE",batch,project);
        if(key==null || key.isBlank() || key.length()>200)throw error(400,"INVALID_REQUEST","需要有效的幂等键");
        var projectBinding = one("SELECT task_type,template_id,template_version FROM project WHERE id=?", project);
        boolean energyStationDay = "energy-time-series".equals(projectBinding.get("template_id"))
                && "1.0.0".equals(projectBinding.get("template_version"));
        int taskLimit = energyStationDay ? 100000 : 10000;
        if (energyStationDay && previewOnly) throw error(422,"INVALID_TASKS","能耗历史统计只由数据集导入生成，不能提交自定义曲线预览");
        if(tasks==null || !tasks.isArray() || tasks.isEmpty() || tasks.size()>taskLimit)
            throw error(422,"INVALID_TASKS","请提供 1 至 " + taskLimit + " 个平台任务");
        String op="POST:/imports/"+batch+(previewOnly ? "/preview-tasks" : "/tasks");
        String encoded;
        try{encoded=json.writeValueAsString(tasks);}catch(IOException exc){throw new IllegalStateException(exc);}
        String hash=ImportService.digest(encoded.getBytes(StandardCharsets.UTF_8));
        var replays=db.queryForList("SELECT request_hash,response_body::text AS body FROM idempotency_record WHERE actor_id=? AND operation=? AND idempotency_key=?",actor.actorId(),op,key);
        if(!replays.isEmpty()) {
            if(!hash.equals(replays.get(0).get("request_hash")))throw error(409,"IDEMPOTENCY_CONFLICT","同一幂等键请求内容不同");
            return read((String)replays.get(0).get("body"));
        }
        boolean image = List.of("image-classification", "image-multilabel").contains(projectBinding.get("template_id"));
        String recordInputFormat = switch ((String) projectBinding.get("task_type")) {
            case "STRUCTURED" -> "structured-record-input-v1";
            case "SEMI_STRUCTURED" -> "semi-structured-document-input-v1";
            default -> null;
        };
        String selectedInputFormat = recordInputFormat;
        if (previewOnly) throw error(422,"INVALID_MAPPING_INPUT","当前插件不支持自定义曲线预览生成");
        int created=0;
        var previewResourceIds=json.createArrayNode();
        if (energyStationDay) {
            created = generateEnergySamples(project, batch, tasks);
        } else for(JsonNode task:tasks) {
            if (!task.isObject()) throw error(422,"INVALID_TASKS","每个任务必须是 JSON 对象");
            if (selectedInputFormat != null && task.has("inputResourceId")) {
                if (previewOnly || task.size() != 1) throw error(422,"INVALID_TASKS","请仅提供待选记录或曲线编号");
                UUID resourceId;
                try { resourceId = UUID.fromString(task.path("inputResourceId").asText()); }
                catch (IllegalArgumentException exception) { throw error(422,"INVALID_TASKS","待选记录或曲线编号无效"); }
                var resource = one("""
                        SELECT * FROM input_resource WHERE id=? AND project_id=? AND batch_id=?
                        AND media_type='application/json' AND metadata->>'inputFormat'=?
                        """, resourceId, project, batch, selectedInputFormat);
                JsonNode metadata = read(resource.get("metadata").toString());
                if (!metadata.has("record")) throw error(422,"INVALID_TASKS","待选记录缺少解析内容");
                UUID source;
                try { source = UUID.fromString(metadata.path("sourceResourceId").asText()); }
                catch (IllegalArgumentException exception) { throw error(422,"INVALID_TASKS","待选记录缺少原文件来源"); }
                one("SELECT id FROM input_resource WHERE id=? AND project_id=? AND batch_id=? AND metadata->>'inputFormat'='original-record-file-v1'",
                        source, project, batch);
                created += db.update("""
                        INSERT INTO sample(id,project_id,batch_id,source_path,storage_key,content_sha256,media_type,metadata)
                        VALUES (?,?,?,?,?,?,?,?::jsonb) ON CONFLICT DO NOTHING
                        """, resourceId, project, batch, resource.get("source_path"), resource.get("storage_key"),
                        resource.get("content_sha256"), resource.get("media_type"), resource.get("metadata").toString());
                continue;
            }
            if (recordInputFormat != null) throw error(422,"INVALID_TASKS","请先解析文件，再按 inputResourceId 选择记录生成样本");
            if (!task.path("data").isObject()) {
                throw error(422,"INVALID_TASKS","平台任务需要 data 对象");
            }
            if (image) {
                String source = task.path("data").path("image").asText();
                var resource = one("SELECT * FROM input_resource WHERE project_id=? AND batch_id=? AND source_path=? AND media_type LIKE 'image/%'", project, batch, source);
                created += db.update("""
INSERT INTO sample(id,project_id,batch_id,source_path,storage_key,content_sha256,media_type,metadata)
VALUES (?,?,?,?,?,?,?,?::jsonb) ON CONFLICT(batch_id,source_path) DO NOTHING
""", resource.get("id"), project, batch, source, resource.get("storage_key"), resource.get("content_sha256"), resource.get("media_type"), resource.get("metadata").toString());
                continue;
            }
            String taskHash;
            try{taskHash=ImportService.digest(json.writeValueAsBytes(task));}catch(IOException exc){throw new IllegalStateException(exc);}
            String source="mapped-"+taskHash;
            UUID id=UUID.nameUUIDFromBytes((batch+"\n"+source).getBytes(StandardCharsets.UTF_8));
            if (previewOnly) previewResourceIds.add(id.toString());
            try {
                Path path=storage.sampleDirectory(batch).resolve(id+".bin");
                parser.writeTask(path,task);
                created+=db.update("""
                        INSERT INTO %s(id,project_id,batch_id,source_path,storage_key,content_sha256,media_type,metadata)
                        VALUES (?,?,?,?,?,?,'application/json',?::jsonb) ON CONFLICT(batch_id,source_path) DO NOTHING
                        """.formatted(previewOnly ? "input_resource" : "sample"),id,project,batch,source,batch+"/samples/"+id+".bin",ImportStorage.sha256(path),
                        json.writeValueAsString(parser.metadata(task,Files.size(path))));
            }catch(IOException exc){throw error(503,"STORAGE_UNAVAILABLE","任务输入保存失败");}
        }
        if (!previewOnly) quotas.consume(project, created);
        db.update("UPDATE import_batch SET valid_sample_count=(SELECT count(*) FROM sample WHERE batch_id=?) WHERE id=?",batch,batch);
        if (previewOnly) db.update("UPDATE import_batch SET resource_count=(SELECT count(*) FROM input_resource WHERE batch_id=?) WHERE id=?",batch,batch);
        var out=json.createObjectNode().put("batchId",batch.toString()).put("createdTaskCount",previewOnly ? 0 : created).put("mappedTaskCount",tasks.size());
        if (previewOnly) {
            out.put("previewTaskCount", created);
            out.set("previewResourceIds", previewResourceIds);
        }
        db.update("INSERT INTO idempotency_record(actor_id,operation,idempotency_key,request_hash,resource_id,response_body) VALUES (?,?,?,?,?,?::jsonb)",
                actor.actorId(),op,key,hash,batch,out.toString());
        return out;
    }

    private int generateEnergySamples(UUID project, UUID batch, JsonNode tasks) {
        var ids = new LinkedHashSet<UUID>();
        for (JsonNode task : tasks) {
            if (!task.isObject() || task.size() != 1 || !task.path("inputResourceId").isTextual())
                throw error(422,"INVALID_TASKS","能耗样本须从已解析的站点日记录选择");
            try { ids.add(UUID.fromString(task.path("inputResourceId").asText())); }
            catch (IllegalArgumentException failure) { throw error(422,"INVALID_TASKS","站点日记录编号无效"); }
        }
        String encoded;
        try { encoded = json.writeValueAsString(ids.stream().map(UUID::toString).toList()); }
        catch (IOException failure) { throw new IllegalStateException(failure); }
        String scope = " FROM input_resource WHERE project_id=? AND batch_id=? AND media_type='application/json'"
                + " AND metadata->>'inputFormat'='energy-time-series-input-v1' AND metadata->>'energyInputVersion'='1.0.0'"
                + " AND id IN (SELECT value::uuid FROM jsonb_array_elements_text(?::jsonb))";
        Long found = db.queryForObject("SELECT count(*)" + scope, Long.class, project, batch, encoded);
        if (found == null || found != ids.size()) throw error(422,"INVALID_TASKS","部分站点日记录不属于当前导入，或尚未通过能耗解析校验");
        // 大范围选择使用同一事务批量写入，仍由调用方原子扣减额度及保存幂等回执。
        return db.update("INSERT INTO sample(id,project_id,batch_id,source_path,storage_key,content_sha256,media_type,metadata)"
                + " SELECT id,project_id,batch_id,source_path,storage_key,content_sha256,media_type,metadata" + scope
                + " ON CONFLICT DO NOTHING", project, batch, encoded);
    }

    private Map<String,Object> media(UUID resource) {
        return one("""
                SELECT batch_id,media_type,metadata->>'sizeBytes' AS size,metadata::text AS metadata FROM input_resource WHERE id=?
                UNION ALL SELECT batch_id,media_type,metadata->>'sizeBytes' AS size,metadata::text AS metadata FROM sample WHERE id=?
                """,resource,resource);
    }

    private void owner(ActorContext actor,UUID project) {
        if(!"ENABLED".equals(one("SELECT status FROM actor WHERE id=? FOR SHARE",actor.actorId()).get("status"))) throw error(403,"LABELING_DISABLED","当前账号已停用");
        one("SELECT id FROM project WHERE id=? AND owner_actor_id=?",project,actor.actorId());
    }
    private void ownerDataAccess(ActorContext actor,UUID project) {
        owner(actor,project);
        if("PAUSED".equals(one("SELECT status FROM project WHERE id=?",project).get("status")))
            throw error(409,"PROJECT_PAUSED","项目已暂停");
    }
    private void assignmentDataAccess(ActorContext actor,UUID assignment,UUID sample) {
        if(!"ENABLED".equals(one("SELECT status FROM actor WHERE id=? FOR SHARE",actor.actorId()).get("status")))
            throw error(403,"LABELING_DISABLED","当前账号已停用");
        var row=one("""
                SELECT a.status AS assignment_status,p.status AS project_status
                FROM assignment a
                JOIN publication_round r ON r.id=a.round_id
                JOIN round_item i ON i.round_id=r.id AND i.sample_id=?
                JOIN project p ON p.id=r.project_id
                WHERE a.id=? AND a.actor_id=? AND p.deleted_at IS NULL
                """,sample,assignment,actor.actorId());
        String assignmentStatus=(String)row.get("assignment_status");
        if(!Set.of("CLAIMED","IN_PROGRESS","SUBMITTED").contains(assignmentStatus))
            throw error(409,"ASSIGNMENT_CLOSED","领取已结束");
        if(!"SUBMITTED".equals(assignmentStatus)&&!"OPEN".equals(row.get("project_status")))
            throw error(409,"PROJECT_CLOSED","项目当前不可标注");
    }
    private static void set(ObjectNode root,String field,JsonNode value) {
        if(root.has(field)){root.set(field,value);return;}
        String[] keys=field.replaceAll("\\[(\\d+)\\]", ".$1").split("\\.");JsonNode node=root;
        for(int i=0;i<keys.length-1;i++) {
            if(node.isArray())node=node.get(Integer.parseInt(keys[i]));
            else {
                if(!node.path(keys[i]).isContainerNode())((ObjectNode)node).putObject(keys[i]);
                node=node.get(keys[i]);
            }
        }
        if(node.isArray())((com.fasterxml.jackson.databind.node.ArrayNode)node).set(Integer.parseInt(keys[keys.length-1]),value);
        else ((ObjectNode)node).set(keys[keys.length-1],value);
    }
    private Map<String,Object> one(String sql,Object... args) {var rows=db.queryForList(sql,args);if(rows.isEmpty())throw error(404,"RESOURCE_NOT_FOUND","请求资源不存在");return rows.get(0);}
    private JsonNode read(String value) {try{return json.readTree(value);}catch(IOException exc){throw new IllegalStateException(exc);}}
}
