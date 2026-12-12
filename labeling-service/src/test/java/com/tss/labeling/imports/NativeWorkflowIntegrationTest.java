package com.tss.labeling.imports;

import com.fasterxml.jackson.databind.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.test.context.*;
import org.springframework.test.web.servlet.MockMvc;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.io.*;
import java.util.zip.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
class NativeWorkflowIntegrationTest {
    @DynamicPropertySource static void properties(DynamicPropertyRegistry properties){
        ImportIntegrationTest.properties(properties);
        properties.add("labeling.exports.worker-enabled",()->false);
    }
    @Autowired MockMvc mvc;@Autowired ObjectMapper json;@Autowired ImportWorker imports;
    @Autowired com.tss.labeling.review.ExportWorker exportWorker;
    static final String API="/api/labeling/v1";
    static final String TIME_SERIES_PLUGIN = "time-series-window";
    static final String TIME_SERIES_PLUGIN_VERSION = "2.0.0";
    static final String TIME_SERIES_RESULT_FORMAT = "time-series-window-v2";
    static final String TIME_SERIES_SPEC_VERSION = "time-series-window-v2";
    JsonNode postApi(String user,String path,Object body,int status) throws Exception {
        var response=mvc.perform(post(API+path).header("Authorization","Bearer "+user).header("Idempotency-Key",UUID.randomUUID().toString())
                .contentType("application/json").content(json.writeValueAsString(body))).andReturn().getResponse();
        assertEquals(status,response.getStatus(),response.getContentAsString());
        String content=response.getContentAsString();
        return json.readTree(content).path("data");
    }
    JsonNode getApi(String user,String path) throws Exception {
        return json.readTree(mvc.perform(get(API+path).header("Authorization","Bearer "+user)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString()).path("data");
    }
    String upload(String project,Map<String,byte[]> files) throws Exception {
        return upload(project,files,false);
    }
    String upload(String project,Map<String,byte[]> files,boolean preview) throws Exception {
        byte[] bytes=ImportIntegrationTest.zip(files);
        String batch=postApi("owner","/projects/"+project+"/imports",Map.of("filename","inputs.zip","sizeBytes",bytes.length,"sha256",ImportIntegrationTest.sha(bytes),"previewBeforeImport",preview),201).path("batchId").asText();
        for(int offset=0;offset<bytes.length;offset+=256) {
            byte[] part=Arrays.copyOfRange(bytes,offset,Math.min(offset+256,bytes.length));
            mvc.perform(put(API+"/imports/"+batch+"/chunks").queryParam("offset",Integer.toString(offset))
                    .header("Authorization","Bearer owner").header("X-Chunk-SHA256",ImportIntegrationTest.sha(part)).contentType("application/octet-stream").content(part))
                    .andExpect(status().isOk());
        }
        mvc.perform(post(API+"/imports/"+batch+"/complete").header("Authorization","Bearer owner").header("Idempotency-Key",UUID.randomUUID().toString()))
                .andExpect(status().isAccepted());
        imports.runOnce();assertEquals("READY",getApi("owner","/imports/"+batch).path("status").asText());return batch;
    }
    JsonNode result(String label) {
        return json.valueToTree(Map.of("schemaVersion", "2.0.0", "windows", List.of(
                Map.of("id", "window-1", "startTime", 1000L, "endTime", 2500L, "labelId", label))));
    }

    @Test void nativeTaskJsonUsesClaimReviewFinalizationAndPluginExports() throws Exception {
        String project=postApi("owner","/projects",Map.of("name","时序窗口闭环","taskType","TIME_SERIES",
                "templateId",TIME_SERIES_PLUGIN,"templateVersion",TIME_SERIES_PLUGIN_VERSION),201).path("projectId").asText();
        String batch=upload(project,Map.of("tasks.json",json.writeValueAsBytes(List.of(
                Map.of("series",Map.of("time",List.of(1000,2500),"value",List.of(-3,0)),"station","站点甲"))),
                "unused.csv","t,a,b\n0,1,2\n".getBytes(StandardCharsets.UTF_8)));
        assertEquals(1,getApi("owner","/imports/"+batch).path("validSampleCount").asInt());
        assertEquals(1,getApi("owner","/imports/"+batch).path("resourceCount").asInt());
        String sample=getApi("owner","/projects/"+project+"/input-samples").path("items").get(0).path("sampleId").asText();
        String spec=postApi("owner","/projects/"+project+"/spec-versions",Map.of("taskType","TIME_SERIES","schemaVersion",TIME_SERIES_SPEC_VERSION,
                "labels",List.of(Map.of("id","normal","name","正常"),Map.of("id","abnormal","name","异常"))),201).path("specVersionId").asText();
        JsonNode task=getApi("owner","/projects/"+project+"/samples/"+sample+"/data");
        assertEquals(-3,task.at("/series/value/0").asInt());
        JsonNode plan=postApi("owner","/projects/"+project+"/package-plans",Map.of("samples",List.of(Map.of("sampleId",sample)),"specVersionId",spec,"packageSize",10,"annotatorsPerSample",1),201);
        JsonNode published=postApi("owner","/package-plans/"+plan.path("planId").asText()+"/publish",Map.of("selectionHash",plan.path("selectionHash").asText()),200);
        String pkg=published.path("packages").get(0).path("packageId").asText();
        // The requester can annotate too: no role-based exclusion.
        String assignment=postApi("owner","/packages/"+pkg+"/claims",Map.of(),201).path("assignmentId").asText();
        getApi("owner","/assignments/"+assignment+"/samples/"+sample+"/data");
        mvc.perform(get(API+"/assignments/"+assignment+"/samples/"+sample+"/data").header("Authorization","Bearer outsider"))
                .andExpect(status().isNotFound());
        String draftPath="/assignments/"+assignment+"/drafts/"+sample;
        mvc.perform(put(API+draftPath).header("Authorization","Bearer owner").contentType("application/json")
                .content(json.writeValueAsString(Map.of("baseRevision",0,"explicitDone",true,"resultFormat",TIME_SERIES_RESULT_FORMAT,"result",result("不存在")))))
                .andExpect(status().isUnprocessableEntity());
        mvc.perform(put(API+draftPath).header("Authorization","Bearer owner").contentType("application/json")
                .content(json.writeValueAsString(Map.of("baseRevision",0,"explicitDone",true,"resultFormat",TIME_SERIES_RESULT_FORMAT,"result",result("abnormal")))))
                .andExpect(status().isOk());
        mvc.perform(put(API+draftPath).header("Authorization","Bearer owner").contentType("application/json")
                .content(json.writeValueAsString(Map.of("baseRevision",0,"explicitDone",true,"resultFormat",TIME_SERIES_RESULT_FORMAT,"result",result("normal")))))
                .andExpect(status().isConflict());
        String submission=postApi("owner","/assignments/"+assignment+"/submissions",Map.of("items",List.of(Map.of("sampleId",sample,"revision",1))),201).path("submissionId").asText();
        // Review revisions preserve the original immutable submission.
        mvc.perform(put(API+"/submissions/"+submission+"/review/items").header("Authorization","Bearer owner")
                .header("Idempotency-Key",UUID.randomUUID().toString()).contentType("application/json")
                .content(json.writeValueAsString(Map.of("items",List.of(Map.of("sampleId",sample,"action","MODIFY","reason","修订窗口分类","result",result("normal")))))))
                .andExpect(status().isOk());
        postApi("owner","/submissions/"+submission+"/review/decide",Map.of("action","ACCEPT"),200);
        String snapshot=postApi("owner","/projects/"+project+"/final-snapshots",Map.of("name","已确认成果","specVersionId",spec,"sampleIds",List.of(sample)),201).path("finalSnapshotId").asText();
        assertEquals(1,getApi("owner","/projects/"+project+"/final-snapshots").path("items").get(0).path("sampleCount").asInt());
        long revision=getApi("owner","/projects/"+project).path("revision").asLong();
        postApi("owner","/projects/"+project+"/complete",Map.of("baseRevision",revision,"finalSnapshotId",snapshot),200);
        postApi("owner","/projects/"+project+"/spec-versions",Map.of("taskType","TIME_SERIES","schemaVersion",TIME_SERIES_SPEC_VERSION,
                "labels",List.of(Map.of("id","normal","name","正常"))),404);
        String export=postApi("owner","/projects/"+project+"/exports",Map.of("format","time-series-window-jsonl-zip",
                "finalSnapshotIds",List.of(snapshot)),202).path("exportId").asText();
        exportWorker.runOnce();
        assertEquals("SUCCEEDED",getApi("owner","/exports/"+export).path("status").asText());
        byte[] archive=mvc.perform(get(API+"/exports/"+export+"/download").header("Authorization","Bearer owner"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        Map<String,byte[]> files=new HashMap<>();
        try(var zip=new ZipInputStream(new ByteArrayInputStream(archive),StandardCharsets.UTF_8)) {
            for(var entry=zip.getNextEntry();entry!=null;entry=zip.getNextEntry())files.put(entry.getName(),zip.readAllBytes());
        }
        assertTrue(files.containsKey("results.jsonl"));
        JsonNode exported=json.readTree(files.get("results.jsonl"));
        assertEquals("normal",exported.at("/result/windows/0/labelId").asText());
        assertEquals(1,json.readTree(files.get("manifest.json")).path("sampleCount").asInt());
    }

    @Autowired com.tss.labeling.ai.AiController aiController;
    @Autowired org.springframework.jdbc.core.JdbcTemplate db;

    @Test void fixedModelWorkerCanReadNativeInputsAndPersistCandidates() throws Exception {
        verifyPrelabel("TIME_SERIES", "qwen-timeseries", "qwenTimeseriesAgentId",
                Map.of(),
                Map.of("series", Map.of("time", List.of(0, 1, 2), "value", List.of(1, 9, 1))), Map.of(),
                Map.of("schemaVersion", "2.0.0", "windows", List.of(
                        Map.of("id", "window-1", "startTime", 0, "endTime", 2, "labelId", "spike"))), null);
    }

    private void verifyPrelabel(String taskType, String modelId, String field, Map<String, Object> editorConfig,
            Map<String, Object> data, Map<String, byte[]> resources, Map<String, Object> candidate,
            byte[] expectedImage) throws Exception {
        String project = postApi("owner", "/projects", Map.of("name", modelId, "taskType", taskType,
                "templateId", TIME_SERIES_PLUGIN, "templateVersion", TIME_SERIES_PLUGIN_VERSION), 201)
                .path("projectId").asText();
        var files = new HashMap<>(resources);
        if (expectedImage == null) {
            files.put("tasks.json", json.writeValueAsBytes(List.of(data)));
        }
        String batch = upload(project, files);
        if (expectedImage != null) {
            postApi("owner", "/projects/" + project + "/imports/" + batch + "/tasks",
                    Map.of("tasks", List.of(data)), 200);
        }
        JsonNode listedSample = getApi("owner", "/projects/" + project + "/input-samples").at("/items/0");
        String sample = listedSample.path("sampleId").asText();
        if (expectedImage != null) {
            assertEquals("pcb.png", listedSample.at("/metadata/displayName").asText());
            // Older mapped samples have the filename only in the stored task input.
            try (var connection = ImportIntegrationTest.PG.getPostgresDatabase().getConnection();
                    var update = connection.prepareStatement(
                            "UPDATE labeling.sample SET metadata=metadata-'displayName' WHERE id=?")) {
                update.setObject(1, UUID.fromString(sample));
                assertEquals(1, update.executeUpdate());
            }
            assertEquals("pcb.png", getApi("owner", "/projects/" + project + "/input-samples")
                    .at("/items/0/metadata/displayName").asText());
            assertEquals("pcb.png", getApi("owner", "/projects/" + project + "/samples/" + sample
                    + "/data").path("metadata").path("displayName").asText());
        }
        String specPath = "/projects/" + project + "/spec-versions";
        var specBody = new HashMap<String, Object>(Map.of("taskType", taskType, "schemaVersion", TIME_SERIES_SPEC_VERSION,
                "labels", List.of(Map.of("id", "spike", "name", "Spike")),
                "instructions", "项目判断标准", "editorConfig", editorConfig));
        String spec = postApi("owner", specPath, specBody, 201)
                .path("specVersionId").asText();
        String credential = UUID.randomUUID().toString();
        String adminUser = "native-prelabel-admin";
        getApi(adminUser, "/me");
        db.update("""
                INSERT INTO actor_role_grant(actor_id,role_code)
                SELECT id, 'LABELING_ADMIN' FROM actor WHERE identity_user_id=?
                ON CONFLICT DO NOTHING
                """, adminUser);
        String agent = postApi(adminUser, "/admin/agents",
                Map.of("taskType", taskType, "displayName", modelId, "modelVersion", "fixture",
                        "workerKey", credential), 201).path("agentId").asText();
        Object previous = org.springframework.test.util.ReflectionTestUtils.getField(aiController, field);
        org.springframework.test.util.ReflectionTestUtils.setField(aiController, field, agent);
        String execution;
        try {
            execution = postApi("owner", "/projects/" + project + "/prelabel-runs",
                    Map.of("modelId", modelId, "specVersionId", spec, "instructions", "fixture guide",
                            "samples", List.of(Map.of("sampleId", sample))), 202).path("executionId").asText();
        } finally {
            org.springframework.test.util.ReflectionTestUtils.setField(aiController, field, previous);
        }
        specBody.put("instructions", "新版本说明");
        postApi("owner", specPath, specBody, 201);
        String root = "/internal/labeling/v1/executions";
        var claim = json.readTree(mvc.perform(post(root + "/claim").header("X-Worker-Key", credential))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertEquals(execution, claim.path("executionId").asText());
        assertEquals(json.valueToTree(editorConfig), claim.path("editorConfig"));
        assertEquals("项目判断标准", claim.path("specInstructions").asText());
        assertEquals("fixture guide", claim.path("instructions").asText());
        long generation = claim.path("generation").asLong();
        String path = root + "/" + execution;
        String samplePath = path + "/samples/" + sample;
        var input = json.readTree(mvc.perform(get(samplePath + "/data").header("X-Worker-Key", credential)
                .queryParam("generation", Long.toString(generation))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString());
        assertEquals(json.valueToTree(data.get("series")), input.path("series"));
        if (expectedImage != null) {
            String resource = input.at("/resources/0/resourceId").asText();
            var image = mvc.perform(get(samplePath + "/resources/" + resource).header("X-Worker-Key", credential)
                    .queryParam("generation", Long.toString(generation))).andExpect(status().isOk())
                    .andReturn().getResponse().getContentAsByteArray();
            assertArrayEquals(expectedImage, image);
            mvc.perform(get(samplePath + "/resources/" + UUID.randomUUID()).header("X-Worker-Key", credential)
                    .queryParam("generation", Long.toString(generation))).andExpect(status().isNotFound());
        }
        mvc.perform(put(path + "/outputs/" + sample).header("X-Worker-Key", credential)
                .contentType("application/json").content(json.writeValueAsString(Map.of("generation", generation,
                        "status", "SUCCEEDED", "result", candidate))))
                .andExpect(status().isOk());
        mvc.perform(post(path + "/finish").header("X-Worker-Key", credential)
                .header("Idempotency-Key", UUID.randomUUID().toString()).contentType("application/json")
                .content(json.writeValueAsString(Map.of("generation", generation)))).andExpect(status().isOk());
        assertEquals("SUCCEEDED", getApi("owner", "/ai-executions/" + execution).path("status").asText());
        var output = getApi("owner", "/ai-executions/" + execution + "/results").at("/items/0");
        assertTrue(output.path("reviewable").asBoolean());
        assertEquals(json.valueToTree(candidate), output.path("result"));
    }

    @Test void csvIsAResourceUntilNativeWindowTasksArePrepared() throws Exception {
        String project=postApi("owner","/projects",Map.of("name","资源与任务分离","taskType","TIME_SERIES",
                "templateId",TIME_SERIES_PLUGIN,"templateVersion",TIME_SERIES_PLUGIN_VERSION),201).path("projectId").asText();
        String batch=upload(project,Map.of("daily.csv","t,a,b\n0,1,2\n1,3,4\n".getBytes(StandardCharsets.UTF_8)));
        assertEquals(0,getApi("owner","/projects/"+project+"/input-samples").path("items").size());
        JsonNode resource=getApi("owner","/projects/"+project+"/input-resources").path("items").get(0);
        assertEquals("t",resource.at("/metadata/columns/0").asText());
        postApi("owner","/projects/"+project+"/imports/"+batch+"/tasks",Map.of("tasks",List.of(Map.of(
                "series",Map.of("time",List.of(0,1000),"value",List.of(1,3)),"station","daily.csv"))),200);
        String sample=getApi("owner","/projects/"+project+"/input-samples").path("items").get(0).path("sampleId").asText();
        String spec=postApi("owner","/projects/"+project+"/spec-versions",Map.of("taskType","TIME_SERIES","schemaVersion",TIME_SERIES_SPEC_VERSION,
                "labels",List.of(Map.of("id","normal","name","正常"))),201).path("specVersionId").asText();
        JsonNode input=getApi("owner","/projects/"+project+"/samples/"+sample+"/data");
        assertEquals(2,input.at("/series/time").size());
        assertEquals(3,input.at("/series/value/1").asInt());
        assertEquals(spec,getApi("owner","/projects/"+project).at("/specVersions/0/specVersionId").asText());
    }

    @Test void csvMappingGroupsRowsWithoutInventingEnergyFieldsAndDeduplicatesRetries() throws Exception {
        String project=postApi("owner","/projects",Map.of("name","通用字段映射","taskType","TIME_SERIES"),201).path("projectId").asText();
        upload(project,Map.of("observations.csv","machine,day,t,temperature\nA,2026-11-01,1,-3\nB,2026-11-01,0,0\nA,2026-11-01,0,\nB,2026-11-01,1,4\n".getBytes(StandardCharsets.UTF_8)));
        String resource=getApi("owner","/projects/"+project+"/input-resources").path("items").get(0).path("resourceId").asText();
        var mapping=Map.of("timeColumn","t","channelColumns",List.of("temperature"),"groupColumns",List.of("machine","day"),"timeType","number","timeUnit","s","units",Map.of("temperature","°C"),"fieldName","measurements");
        JsonNode first=postApi("owner","/projects/"+project+"/input-resources/"+resource+"/task-mapping",mapping,200);
        assertEquals(2,first.path("createdTaskCount").asInt());
        assertEquals(2,first.path("mappedTaskCount").asInt());
        JsonNode second=postApi("owner","/projects/"+project+"/input-resources/"+resource+"/task-mapping",mapping,200);
        assertEquals(0,second.path("createdTaskCount").asInt());
        JsonNode samples=getApi("owner","/projects/"+project+"/input-samples").path("items");
        assertEquals(2,samples.size());
        boolean sawMissing=false;
        for(JsonNode sample:samples) {
            JsonNode task=getApi("owner","/projects/"+project+"/samples/"+sample.path("sampleId").asText()+"/data");
            assertEquals(0,task.at("/series/time/0").asInt());
            if(task.path("machine").asText().equals("A")) {
                assertTrue(task.at("/series/value/0").isNull());
                assertEquals(-3,task.at("/series/value/1").asInt());sawMissing=true;
            }
        }
        assertTrue(sawMissing);
    }

    @Test void csvPreviewPersistsConfigurationAndCurveIdsWithoutCreatingSamples() throws Exception {
        String project=postApi("owner","/projects",Map.of("name","CSV 配置恢复","taskType","TIME_SERIES",
                "templateId",TIME_SERIES_PLUGIN,"templateVersion",TIME_SERIES_PLUGIN_VERSION),201).path("projectId").asText();
        String batch=upload(project,Map.of("readings.csv","station,t,value\nA,0,\nA,1000,-3\nB,0,0\nB,1000,4\n".getBytes(StandardCharsets.UTF_8)),true);
        String resource=getApi("owner","/projects/"+project+"/input-resources").path("items").get(0).path("resourceId").asText();
        var mapping=Map.of("timeColumn","t","channelColumns",List.of("value"),"groupColumns",List.of("station"),
                "timeType","number","timeUnit","ms","timezone","UTC","units",Map.of("value","kW"),"mode","timeseries");
        String path="/projects/"+project+"/input-resources/"+resource+"/task-mapping";
        JsonNode first=postApi("owner",path,mapping,200);
        assertEquals(0,first.path("createdTaskCount").asInt());
        assertEquals(2,first.path("previewTaskCount").asInt());
        assertEquals(2,first.path("previewResourceIds").size());
        assertEquals(0,getApi("owner","/projects/"+project+"/input-samples").path("items").size());
        JsonNode saved=null;
        for(JsonNode row:getApi("owner","/projects/"+project+"/input-resources").path("items")) {
            if(resource.equals(row.path("resourceId").asText())) saved=row.path("metadata").path("csvMapping");
        }
        assertNotNull(saved);
        assertEquals("t",saved.path("config").path("timeColumn").asText());
        assertEquals("UTC",saved.path("config").path("timezone").asText());
        assertEquals(first.path("previewResourceIds"),saved.path("previewResourceIds"));
        JsonNode repeated=postApi("owner",path,mapping,200);
        assertEquals(0,repeated.path("previewTaskCount").asInt());
        assertEquals(first.path("previewResourceIds"),repeated.path("previewResourceIds"));
        postApi("owner",path,Map.of("timeColumn","missing","channelColumns",List.of("value"),"timeType","number"),422);
        for(JsonNode row:getApi("owner","/projects/"+project+"/input-resources").path("items")) {
            if(resource.equals(row.path("resourceId").asText())) assertEquals(saved,row.path("metadata").path("csvMapping"));
        }
        mvc.perform(get(API+"/projects/"+project+"/input-resources").header("Authorization","Bearer other"))
                .andExpect(status().isNotFound());
        JsonNode selected=postApi("owner","/projects/"+project+"/imports/"+batch+"/tasks",
                Map.of("tasks",List.of(Map.of("inputResourceId",first.path("previewResourceIds").get(0).asText()))),200);
        assertEquals(1,selected.path("createdTaskCount").asInt());
        assertEquals(1,getApi("owner","/projects/"+project+"/input-samples").path("items").size());
    }

    @Test void csvMappingRejectsDuplicateTimeEvenWhenTheFirstValueIsMissing() throws Exception {
        String project=postApi("owner","/projects",Map.of("name","CSV 重复时间","taskType","TIME_SERIES",
                "templateId",TIME_SERIES_PLUGIN,"templateVersion",TIME_SERIES_PLUGIN_VERSION),201).path("projectId").asText();
        upload(project,Map.of("readings.csv","t,value\n0,\n0,1\n1000,2\n".getBytes(StandardCharsets.UTF_8)),true);
        String resource=getApi("owner","/projects/"+project+"/input-resources").path("items").get(0).path("resourceId").asText();
        mvc.perform(post(API+"/projects/"+project+"/input-resources/"+resource+"/task-mapping")
                .header("Authorization","Bearer owner").header("Idempotency-Key",UUID.randomUUID().toString())
                .contentType("application/json").content(json.writeValueAsString(Map.of("timeColumn","t",
                        "channelColumns",List.of("value"),"timeType","number"))))
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.error.code").value("DUPLICATE_TIME"));
    }

    @Test void nativeTimeSeriesInputAndDraftReplacementDoNotCountResourcesAsSamples() throws Exception {
        String project=postApi("owner","/projects",Map.of("name","项目摘要","taskType","TIME_SERIES",
                "templateId",TIME_SERIES_PLUGIN,"templateVersion",TIME_SERIES_PLUGIN_VERSION),201).path("projectId").asText();
        var series=Map.of("time",List.of(1000,2500),"value",List.of(-2,3));
        upload(project,Map.of("tasks.json",json.writeValueAsBytes(List.of(Map.of("series",series,"extra","one"),Map.of("series",series))),"sidecar.csv","x,y\n1,2\n".getBytes(StandardCharsets.UTF_8)));
        JsonNode samples=getApi("owner","/projects/"+project+"/input-samples").path("items");
        assertEquals(2,samples.size());
        JsonNode nativeInput=getApi("owner","/projects/"+project+"/samples/"+samples.get(0).path("sampleId").asText()+"/data");
        assertEquals(2,nativeInput.at("/series/time").size());
        assertEquals(3,nativeInput.at("/series/value/1").asInt());
        assertEquals(1,getApi("owner","/projects/"+project+"/input-resources").path("items").size());
        String spec=postApi("owner","/projects/"+project+"/spec-versions",Map.of("taskType","TIME_SERIES","schemaVersion",TIME_SERIES_SPEC_VERSION,
                "labels",List.of(Map.of("id","normal","name","正常"),Map.of("id","abnormal","name","异常"))),201).path("specVersionId").asText();
        String sample=samples.get(0).path("sampleId").asText();
        JsonNode plan=postApi("owner","/projects/"+project+"/package-plans",Map.of("specVersionId",spec,"samples",List.of(Map.of("sampleId",sample)),"packageSize",1),201);
        JsonNode published=postApi("owner","/package-plans/"+plan.path("planId").asText()+"/publish",Map.of("selectionHash",plan.path("selectionHash").asText()),200);
        String assignment=postApi("owner","/packages/"+published.at("/packages/0/packageId").asText()+"/claims",Map.of(),201).path("assignmentId").asText();
        for(int revision=0;revision<2;revision++)mvc.perform(put(API+"/assignments/"+assignment+"/drafts/"+sample).header("Authorization","Bearer owner").contentType("application/json")
                .content(json.writeValueAsString(Map.of("baseRevision",revision,"explicitDone",true,"resultFormat",TIME_SERIES_RESULT_FORMAT,"result",result(revision==0?"normal":"abnormal"))))).andExpect(status().isOk());
        JsonNode assignmentItems=getApi("owner","/assignments/"+assignment+"/items");
        assertEquals(2,assignmentItems.at("/items/0/draftRevision").asInt());
        postApi("owner","/assignments/"+assignment+"/submissions",Map.of("items",List.of(Map.of("sampleId",sample,"revision",2))),201);
    }

    private record Done(String sample,String spec,String assignment,String submission){}
    private Done annotateOne(String project,String sample,String spec,String reference) throws Exception {
        var selection=new LinkedHashMap<String,Object>();selection.put("sampleId",sample);if(reference!=null)selection.put("referenceResultId",reference);
        JsonNode plan=postApi("owner","/projects/"+project+"/package-plans",Map.of("specVersionId",spec,"samples",List.of(selection),"packageSize",1),201);
        JsonNode published=postApi("owner","/package-plans/"+plan.path("planId").asText()+"/publish",Map.of("selectionHash",plan.path("selectionHash").asText()),200);
        String assignment=postApi("owner","/packages/"+published.at("/packages/0/packageId").asText()+"/claims",Map.of(),201).path("assignmentId").asText();
        if(reference!=null){JsonNode item=getApi("owner","/assignments/"+assignment+"/items").at("/items/0");assertFalse(item.path("explicitDone").asBoolean());assertTrue(item.path("referenceResult").isObject());}
        mvc.perform(put(API+"/assignments/"+assignment+"/drafts/"+sample).header("Authorization","Bearer owner").contentType("application/json")
                .content(json.writeValueAsString(Map.of("baseRevision",0,"explicitDone",true,"resultFormat",TIME_SERIES_RESULT_FORMAT,"result",result("normal"))))).andExpect(status().isOk());
        String submission=postApi("owner","/assignments/"+assignment+"/submissions",Map.of("items",List.of(Map.of("sampleId",sample,"revision",1))),201).path("submissionId").asText();
        postApi("owner","/submissions/"+submission+"/review/decide",Map.of("action","ACCEPT"),200);
        return new Done(sample,spec,assignment,submission);
    }

    @Test void partialReworkKeepsHistoryAndMultiSpecOutcomeSnapshots() throws Exception {
        String project=postApi("owner","/projects",Map.of("name","跨规范成果","taskType","TIME_SERIES",
                "templateId",TIME_SERIES_PLUGIN,"templateVersion",TIME_SERIES_PLUGIN_VERSION),201).path("projectId").asText();
        var series=Map.of("time",List.of(1000,2500),"value",List.of(-2,3));
        upload(project,Map.of("tasks.json",json.writeValueAsBytes(List.of(Map.of("series",series,"name","one"),Map.of("series",series,"name","two")))));
        JsonNode samples=getApi("owner","/projects/"+project+"/input-samples").path("items");
        String first=samples.get(0).path("sampleId").asText(),second=samples.get(1).path("sampleId").asText();
        var labels=List.of(Map.of("id","normal","name","正常"),Map.of("id","abnormal","name","异常"));
        String spec1=postApi("owner","/projects/"+project+"/spec-versions",Map.of("taskType","TIME_SERIES","schemaVersion",TIME_SERIES_SPEC_VERSION,"labels",labels),201).path("specVersionId").asText();
        Done old=annotateOne(project,first,spec1,null);JsonNode historical=getApi("owner","/submissions/"+old.submission());
        String spec2=postApi("owner","/projects/"+project+"/spec-versions",Map.of("taskType","TIME_SERIES","schemaVersion",TIME_SERIES_SPEC_VERSION,"labels",labels,"instructions","第二版"),201).path("specVersionId").asText();
        postApi("owner","/submissions/"+old.submission()+"/review/decide",Map.of("action","CORRECTION","reason","验证重标后仅保留一个已确认结果"),200);
        Done revised=annotateOne(project,first,spec2,old.submission());Done other=annotateOne(project,second,spec1,null);
        JsonNode correctedOld=getApi("owner","/submissions/"+old.submission());
        assertEquals(historical.path("contentHash"),correctedOld.path("contentHash"));
        assertEquals(historical.path("items"),correctedOld.path("items"));
        assertEquals("CORRECTION",correctedOld.path("reviewStatus").asText());
        assertEquals(1,getApi("owner","/assignments/"+revised.assignment()+"/items").path("items").size());
        JsonNode page=getApi("owner","/projects/"+project+"/sample-reviews?limit=1");int count=page.path("items").size();
        while(!page.path("nextCursor").isNull()){page=getApi("owner","/projects/"+project+"/sample-reviews?limit=1&cursor="+page.path("nextCursor").asText());count+=page.path("items").size();}
        assertEquals(3,count);
        var selections=List.of(Map.of("sampleId",first,"specVersionId",spec2),Map.of("sampleId",second,"specVersionId",spec1));
        postApi("owner","/projects/"+project+"/final-snapshots",Map.of("name","重复","selections",List.of(selections.get(0),selections.get(0))),422);
        JsonNode snapshot=postApi("owner","/projects/"+project+"/final-snapshots",Map.of("name","汇总成果","selections",selections),201);
        assertTrue(snapshot.path("specVersionId").isNull());assertEquals(2,snapshot.path("specVersionIds").size());
        String snapshotId=snapshot.path("finalSnapshotId").asText();
        assertEquals(2,snapshot.path("sampleCount").asInt());
        assertEquals(Set.of(spec1,spec2),new HashSet<>(Arrays.asList(json.treeToValue(snapshot.path("specVersionIds"),String[].class))));
        long revision=getApi("owner","/projects/"+project).path("revision").asLong();
        postApi("owner","/projects/"+project+"/complete",Map.of("baseRevision",revision,"finalSnapshotId",snapshotId),200);
    }

}
