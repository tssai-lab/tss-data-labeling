package com.tss.labeling.imports;

import com.fasterxml.jackson.databind.*;
import com.tss.labeling.review.ExportWorker;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.*;
import org.springframework.test.web.servlet.MockMvc;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.zip.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
@EnabledIfSystemProperty(named="record.test.python",matches=".+")
class RecordWorkflowIntegrationTest {
    @DynamicPropertySource static void properties(DynamicPropertyRegistry p) {
        ImportIntegrationTest.properties(p);
        p.add("labeling.record-data.python",()->System.getProperty("record.test.python"));
    }
    @Autowired MockMvc mvc; @Autowired ObjectMapper json; @Autowired ImportWorker imports; @Autowired ExportWorker exports;
    @Autowired org.springframework.jdbc.core.JdbcTemplate db;
    static final String API="/api/labeling/v1";
    JsonNode postApi(String path,Object body,int expected) throws Exception {
        return postApi(path, body, expected, "owner");
    }
    JsonNode postApi(String path,Object body,int expected,String user) throws Exception {
        var response=mvc.perform(post(API+path).header("Authorization","Bearer "+user).header("Idempotency-Key",UUID.randomUUID().toString()).contentType("application/json").content(json.writeValueAsBytes(body))).andReturn().getResponse();
        assertEquals(expected,response.getStatus(),response.getContentAsString());return json.readTree(response.getContentAsString()).path("data");
    }
    JsonNode getApi(String path) throws Exception {
        return json.readTree(mvc.perform(get(API+path).header("Authorization","Bearer owner")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).path("data");
    }
    String upload(String project,String filename,String content) throws Exception {
        return upload(project, filename, content.getBytes(StandardCharsets.UTF_8));
    }
    String upload(String project,String filename,byte[] source) throws Exception {
        byte[] bytes=ImportIntegrationTest.zip(Map.of(filename,source));
        return uploadArchive(project,bytes,"READY");
    }
    String uploadArchive(String project,byte[] bytes,String expectedStatus) throws Exception {
        String batch=postApi("/projects/"+project+"/imports",Map.of("filename","records.zip","sizeBytes",bytes.length,"sha256",ImportIntegrationTest.sha(bytes)),201).path("batchId").asText();
        for(int offset=0;offset<bytes.length;offset+=256) {
            byte[] chunk=Arrays.copyOfRange(bytes,offset,Math.min(offset+256,bytes.length));
            mvc.perform(put(API+"/imports/"+batch+"/chunks?offset="+offset).header("Authorization","Bearer owner").header("X-Chunk-SHA256",ImportIntegrationTest.sha(chunk)).contentType("application/octet-stream").content(chunk)).andExpect(status().isOk());
        }
        mvc.perform(post(API+"/imports/"+batch+"/complete").header("Authorization","Bearer owner").header("Idempotency-Key",UUID.randomUUID().toString())).andExpect(status().isAccepted());imports.runOnce();
        assertEquals(expectedStatus,getApi("/imports/"+batch).path("status").asText());return batch;
    }
    @Test void sharedTemplatesRequireAdminAndUseRevisionChecks() throws Exception {
        var me=getApi("/me"); UUID owner=UUID.fromString(me.path("actorId").asText());
        var body=json.valueToTree(Map.of("name","shared-test","taskType","STRUCTURED","templateId","structured-range-annotation","templateVersion","1.0.0","enabled",true,"configuration",Map.of("labels",List.of(Map.of("id","ok","name","valid")),"instructions","Check fields","completion",Map.of("allowEmpty",false))));
        postApi("/admin/business-templates",body,403);
        db.update("INSERT INTO actor_role_grant(actor_id,role_code) VALUES (?,'LABELING_ADMIN') ON CONFLICT DO NOTHING",owner);
        try {
            String id=postApi("/admin/business-templates",body,201).path("id").asText();
            assertTrue(getApi("/business-templates?taskType=STRUCTURED").toString().contains(id));
            ((com.fasterxml.jackson.databind.node.ObjectNode)body).put("baseRevision",1).put("enabled",false);
            var update=put(API+"/admin/business-templates/"+id).header("Authorization","Bearer owner").header("Idempotency-Key",UUID.randomUUID().toString()).contentType("application/json").content(json.writeValueAsBytes(body));
            mvc.perform(update).andExpect(status().isOk());
            mvc.perform(put(API+"/admin/business-templates/"+id).header("Authorization","Bearer owner").header("Idempotency-Key",UUID.randomUUID().toString()).contentType("application/json").content(json.writeValueAsBytes(body))).andExpect(status().isConflict());
            assertFalse(getApi("/business-templates?taskType=STRUCTURED").toString().contains(id));
            assertTrue(getApi("/admin/business-templates?taskType=STRUCTURED").toString().contains(id));
        } finally { db.update("DELETE FROM actor_role_grant WHERE actor_id=?",owner); }
    }

    void verifyRework(String project,String spec,String sample,String submission,boolean human,boolean withAi) throws Exception {
        var rows=getApi("/projects/"+project+"/results?specVersionId="+spec).path("items");
        JsonNode row=rows.get(0); long revision=row.path("reviewRevision").asLong();
        var reference=Map.of("kind",human?"HUMAN_SUBMISSION":"RESULT_CANDIDATE","id",human?submission:row.path("resultId").asText());
        var scopeBody=Map.of("specVersionId",spec,"purpose","PUBLISH","intent","REWORK","items",List.of(Map.of("sampleId",sample,"reviewRevision",revision,"reference",reference)));
        String selection=postApi("/projects/"+project+"/result-selections",scopeBody,201).path("selectionId").asText();
        var body=new LinkedHashMap<String,Object>(Map.of("specVersionId",spec,"selectionId",selection,"intent","REWORK","human",human,"packageSize",1,"annotatorsPerSample",1,"reopenAccepted",true));
        if(withAi) {
            UUID actor=UUID.randomUUID(),agent=UUID.randomUUID();
            db.update("INSERT INTO actor(id,kind,display_name) VALUES (?,'MODEL','reference-test')",actor);
            db.update("INSERT INTO ai_agent_config(id,actor_id,task_type,display_name,model_version,supports_reference,worker_key_hash) SELECT ?,?,task_type,'reference-test','1',false,? FROM project WHERE id=?",agent,actor,UUID.randomUUID().toString().replace("-","").repeat(2),UUID.fromString(project));
            body.put("agentIds",List.of(agent));
            postApi("/projects/"+project+"/publication-groups",body,422);
            UUID supported=UUID.randomUUID();
            db.update("INSERT INTO ai_agent_config(id,actor_id,task_type,display_name,model_version,supports_reference,worker_key_hash) SELECT ?,?,task_type,'reference-supported','1',true,? FROM project WHERE id=?",supported,actor,UUID.randomUUID().toString().replace("-","").repeat(2),UUID.fromString(project));
            body.put("agentIds",List.of(supported));
        }
        var mismatch=new LinkedHashMap<>(body);mismatch.put("intent","PUBLISH");
        postApi("/projects/"+project+"/publication-groups",mismatch,409);
        String key=UUID.randomUUID().toString();
        var request=post(API+"/projects/"+project+"/publication-groups").header("Authorization","Bearer owner").header("Idempotency-Key",key).contentType("application/json").content(json.writeValueAsBytes(body));
        var response=mvc.perform(request).andExpect(status().isCreated()).andReturn().getResponse();
        var group=json.readTree(response.getContentAsString()).path("data");
        assertEquals("REWORK",group.path("intent").asText());
        assertEquals(response.getContentAsString().contains("publicationGroupId"),true);
        var replay=mvc.perform(post(API+"/projects/"+project+"/publication-groups").header("Authorization","Bearer owner").header("Idempotency-Key",key).contentType("application/json").content(json.writeValueAsBytes(body))).andExpect(status().isCreated()).andReturn().getResponse();
        assertEquals(group.path("publicationGroupId"),json.readTree(replay.getContentAsString()).path("data").path("publicationGroupId"));
        if(human) {
            String pkg=group.path("humanPlan").path("packages").get(0).path("packageId").asText();
            String assignment=postApi("/packages/"+pkg+"/claims",Map.of(),201).path("assignmentId").asText();
            assertTrue(getApi("/assignments/"+assignment+"/items").path("items").get(0).path("referenceResult").path("result").isObject());
        }
        if(withAi) {
            UUID execution=UUID.fromString(group.path("executions").get(0).path("executionId").asText());
            var ref=db.queryForMap("SELECT ri.reference_result_id,ri.reference_candidate_id FROM ai_execution e JOIN round_item ri ON ri.round_id=e.round_id WHERE e.id=?",execution);
            assertNotNull(ref.get(human?"reference_result_id":"reference_candidate_id"));
        }
    }

    @Test void structuredRowCellValidationReviewAndAllExports() throws Exception { workflow(true); }
    @Test void rangeLabelsPreviewPackageBoundariesAndExports() throws Exception {
        String project=postApi("/projects",Map.of("name","范围标注验收","taskType","STRUCTURED","templateId","structured-range-annotation","templateVersion","1.0.0"),201).path("projectId").asText();
        StringBuilder csv=new StringBuilder("id,amount,note\n");
        for(int i=0;i<103;i++) csv.append(i).append(",71.75,\n");
        upload(project,"orders.csv",csv.toString());
        var samples=getApi("/projects/"+project+"/input-samples?limit=100").path("items");
        String sample=samples.get(0).path("sampleId").asText(),other=samples.get(1).path("sampleId").asText();
        var input=getApi("/projects/"+project+"/samples/"+sample+"/data");
        String preview="/projects/"+project+"/record-preview?sourceResourceId="+input.path("sourceResourceId").asText();
        var page=getApi(preview);
        assertEquals(100,page.path("rows").size());assertEquals(103,page.path("totalRows").asInt());
        assertEquals(2,page.path("rows").get(0).path("sourceRow").asInt());
        assertEquals("id",page.path("columns").get(0).asText());
        assertEquals(3,getApi(preview+"&cursor=100").path("rows").size());
        mvc.perform(get(API+preview).header("Authorization","Bearer outsider")).andExpect(status().isNotFound());
        mvc.perform(get(API+preview+"&limit=101").header("Authorization","Bearer owner")).andExpect(status().isBadRequest());
        String spec=postApi("/projects/"+project+"/spec-versions",Map.of("taskType","STRUCTURED","templateId","structured-range-annotation","templateVersion","1.0.0","schemaVersion","structured-range-result-v1","labels",List.of(Map.of("id","ok","name","有效")),"editorConfig",Map.of("completion",Map.of("allowEmpty",false))),201).path("specVersionId").asText();
        var plan=postApi("/projects/"+project+"/package-plans",Map.of("samples",List.of(Map.of("sampleId",sample),Map.of("sampleId",other)),"specVersionId",spec,"packageSize",1,"annotatorsPerSample",1),201);
        var published=postApi("/package-plans/"+plan.path("planId").asText()+"/publish",Map.of("selectionHash",plan.path("selectionHash").asText()),200);
        String pkg=published.path("packages").get(0).path("packageId").asText();
        String assignment=postApi("/packages/"+pkg+"/claims",Map.of(),201).path("assignmentId").asText();
        var assigned=getApi("/assignments/"+assignment+"/record-preview?sourceResourceId="+input.path("sourceResourceId").asText());
        assertEquals(1,assigned.path("rows").size());
        String assignedSample=assigned.path("rows").get(0).path("sampleId").asText();
        String outside=assignedSample.equals(sample)?other:sample;
        mvc.perform(get(API+"/assignments/"+assignment+"/samples/"+outside+"/data").header("Authorization","Bearer owner")).andExpect(status().isNotFound());
        var result=Map.of("schemaVersion","structured-range-result@1.0.0","marks",List.of(Map.of("id","row","scope","row","paths",List.of(),"labelId","ok"),Map.of("id","cells","scope","cells","paths",List.of("/amount","/note"),"labelId","ok")));
        var body=Map.of("baseRevision",0,"explicitDone",true,"resultFormat","structured-range-result-v1","result",result);
        mvc.perform(put(API+"/assignments/"+assignment+"/drafts/"+assignedSample).header("Authorization","Bearer owner").contentType("application/json").content(json.writeValueAsBytes(body))).andExpect(status().isOk());
        assertEquals(2,getApi("/assignments/"+assignment+"/drafts/"+assignedSample).path("result").path("marks").size());
        String submission=postApi("/assignments/"+assignment+"/submissions",Map.of("items",List.of(Map.of("sampleId",assignedSample,"revision",1))),201).path("submissionId").asText();
        postApi("/submissions/"+submission+"/review/decide",Map.of("action","ACCEPT"),200);
        String snapshot=postApi("/projects/"+project+"/final-snapshots",Map.of("name","范围成果","specVersionId",spec,"sampleIds",List.of(assignedSample)),201).path("finalSnapshotId").asText();
        for(String format:List.of("structured-csv-zip","structured-jsonl-zip","structured-parquet-zip")) {
            String export=postApi("/projects/"+project+"/exports",Map.of("format",format,"includeOriginals",false,"finalSnapshotIds",List.of(snapshot)),202).path("exportId").asText();
            exports.runOnce();assertEquals("SUCCEEDED",getApi("/exports/"+export).path("status").asText());
        }
        verifyRework(project,spec,assignedSample,submission,true,true);
    }
    @Test void sourceViewPreservesCurrentJsonlRecordAndChecksOwner() throws Exception {
        String project=postApi("/projects",Map.of("name","原文片段","taskType","SEMI_STRUCTURED"),201).path("projectId").asText();
        upload(project,"orders.jsonl","{\"buyer\":\"first-only\"}\n{ \"buyer\" : \"second-only\\u4e2d😀\" }\n");
        var samples=getApi("/projects/"+project+"/input-samples").path("items");
        for(JsonNode sample:samples) {
            String id=sample.path("sampleId").asText();
            var input=getApi("/projects/"+project+"/samples/"+id+"/data");
            String path="/projects/"+project+"/samples/"+id+"/source-view";
            var view=getApi(path);
            assertEquals(input.path("inputHash"),view.path("inputHash"));
            assertTrue(view.path("fields").size()>0);
            boolean second=input.path("sourceRow").asInt()==2;
            assertTrue(view.path("raw").asText().contains(second?"second-only":"first-only"));
            assertFalse(view.path("raw").asText().contains(second?"first-only":"second-only"));
            mvc.perform(get(API+path).header("Authorization","Bearer outsider")).andExpect(status().isNotFound());
        }
    }
    @Test void onlineEntityWorkerReadsParsedRecordAndWritesReviewableCandidate() throws Exception {
        String template = "structured-entity-extraction";
        String project = postApi("/projects", Map.of("name", "AI 实体抽取", "taskType", "STRUCTURED",
                "templateId", template, "templateVersion", "1.0.0"), 201).path("projectId").asText();
        String base = "/projects/" + project;
        upload(project, "records.csv", "id,description\nREC-001,😀周予清\n");
        String sample = getApi(base + "/input-samples").at("/items/0/sampleId").asText();
        var labels = List.of(Map.of("id", "person", "name", "人物"));
        String guidelines = "只在 description 字段中标注人物。";
        String spec = postApi(base + "/spec-versions", Map.of("taskType", "STRUCTURED",
                "schemaVersion", "structured-entity-result-v1", "labels", labels, "instructions", guidelines,
                "editorConfig", Map.of("entityLabels", labels, "validation", Map.of())), 201).path("specVersionId").asText();
        String admin = "structured-ai-admin";
        mvc.perform(get(API + "/me").header("Authorization", "Bearer " + admin)).andExpect(status().isOk());
        db.update("INSERT INTO actor_role_grant(actor_id,role_code) SELECT id,'LABELING_ADMIN' FROM actor WHERE identity_user_id=? ON CONFLICT DO NOTHING", admin);
        String credential = UUID.randomUUID().toString();
        String agent = postApi("/admin/agents", Map.of("taskType", "STRUCTURED", "displayName", "Entity Worker",
                "modelVersion", "1", "workerKey", credential,
                "capabilities", Map.of("onlineTemplates", List.of(template + "@1.0.0"))), 201, admin).path("agentId").asText();
        assertFalse(getApi("/agents?taskType=STRUCTURED").findValuesAsText("agentId").contains(agent));
        String connection = postApi("/admin/model-connections", Map.of("protocol", "openai-chat", "model", "entity-fixture",
                "endpoint", "https://models.example.test/v1/chat/completions"), 201, admin).path("connectionId").asText();
        String selection = postApi(base + "/result-selections", Map.of("purpose", "PUBLISH", "specVersionId", spec,
                "items", List.of(Map.of("sampleId", sample, "reviewRevision", 0))), 201).path("selectionId").asText();
        String execution = postApi(base + "/publication-groups", Map.of("specVersionId", spec, "selectionId", selection,
                "human", false, "reopenAccepted", false, "connectionIds", List.of(connection)), 201)
                .at("/executions/0/executionId").asText();
        String workerBase = "/internal/labeling/v1/executions";
        var claim = json.readTree(mvc.perform(post(workerBase + "/claim?onlineModels=true")
                .header("X-Worker-Key", credential)).andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        assertEquals(execution, claim.path("executionId").asText());
        assertEquals(guidelines, claim.path("specInstructions").asText());
        long generation = claim.path("generation").asLong();
        String workerExecution = workerBase + "/" + execution;
        mvc.perform(get(workerExecution + "/samples/" + sample + "/data?generation=" + generation)
                .header("X-Worker-Key", credential)).andExpect(status().isOk())
                .andExpect(jsonPath("$.record.description").value("😀周予清"));
        var entity = Map.of("id", "prediction-0", "path", "/description", "start", 2, "end", 5, "labelId", "person");
        var result = Map.of("schemaVersion", "structured-entity-result@1.0.0", "entities", List.of(entity), "relations", List.of());
        mvc.perform(put(workerExecution + "/outputs/" + sample).header("X-Worker-Key", credential)
                .contentType("application/json").content(json.writeValueAsBytes(Map.of("generation", generation, "status", "SUCCEEDED", "result", result))))
                .andExpect(status().isOk());
        mvc.perform(post(workerExecution + "/finish").header("X-Worker-Key", credential)
                .header("Idempotency-Key", UUID.randomUUID().toString()).contentType("application/json")
                .content(json.writeValueAsBytes(Map.of("generation", generation)))).andExpect(status().isOk());
        var candidate = getApi("/ai-executions/" + execution + "/results").at("/items/0");
        assertTrue(candidate.path("reviewable").asBoolean());
        assertEquals(json.valueToTree(result), candidate.path("result"));
        postApi(base + "/sample-reviews", Map.of("items", List.of(Map.of("sampleId", sample, "specVersionId", spec,
                "action", "ACCEPT", "sourceKind", "AI", "executionId", execution))), 200);
        assertEquals("ACCEPTED", getApi(base + "/sample-reviews").at("/items/0/status").asText());
    }
    @Test void documentNodeEntitiesRelationsAndSidecarRoundTrip() throws Exception { workflow(false); }
    @Test void realStructuredAndSemiStructuredFormatsCompleteFullWorkflow() throws Exception {
        String root = System.getProperty("labeling.acceptance.dataset-root");
        org.junit.jupiter.api.Assumptions.assumeTrue(root != null && !root.isBlank(),
                "Set labeling.acceptance.dataset-root to the local acceptance dataset directory");
        Path directory = Path.of(root);
        for (var source : List.of(
                new Source(true, directory.resolve("05-结构化-CSV.zip"), "inspection.csv"),
                new Source(true, directory.resolve("07-结构化-Parquet.zip"), "inspection.parquet"),
                new Source(true, directory.resolve("08-结构化-XLSX.zip"), "inspection.xlsx"),
                new Source(false, directory.resolve("09-半结构化-JSON-JSONL-XML-YAML.zip"), "records.json"),
                new Source(false, directory.resolve("09-半结构化-JSON-JSONL-XML-YAML.zip"), "records.jsonl"),
                new Source(false, directory.resolve("09-半结构化-JSON-JSONL-XML-YAML.zip"), "inspection.xml"),
                new Source(false, directory.resolve("09-半结构化-JSON-JSONL-XML-YAML.zip"), "handover.yaml"))) {
            workflow(source.structured(), source.filename(), entry(source.archive(), source.filename()));
        }
    }

    private record Source(boolean structured, Path archive, String filename) {}

    private static byte[] entry(Path archivePath, String name) throws IOException {
        try (var zip = new ZipInputStream(Files.newInputStream(archivePath), StandardCharsets.UTF_8)) {
            for (var item = zip.getNextEntry(); item != null; item = zip.getNextEntry()) {
                if (name.equals(item.getName())) return zip.readAllBytes();
            }
        }
        throw new FileNotFoundException(name + " in " + archivePath);
    }
    @Test void invalidRowsAreReportedWithTheirSourceWhileValidPrimaryKeysSurvive() throws Exception {
        for(boolean table:List.of(true,false)) {
            String type=table?"STRUCTURED":"SEMI_STRUCTURED";
            String project=postApi("/projects",Map.of("name","错误行验证","taskType",type),201).path("projectId").asText();
            String batch=upload(project,table?"rows.csv":"records.jsonl",table?"id,amount\n001,0\n2,多余,列\n":"{\"id\":\"001\"}\nnot-json\n");
            var imported=getApi("/imports/"+batch);
            assertEquals(1,imported.path("validSampleCount").asInt());assertEquals(1,imported.path("errorCount").asInt());
            assertTrue(imported.path("errors").toString().contains("#row-"));
        }
    }
    @Test void xlsxBlankSheetsAndFormattingDoNotBlockFullWorkflowOrOriginalExports() throws Exception {
        workflow(true,"books/data.xlsx",xlsxFixture(true,false));
    }
    @Test void xlsxBadSheetsAndRowsKeepDetailedErrorsAndValidRecords() throws Exception {
        String project=postApi("/projects",Map.of("name","XLSX工作表隔离","taskType","STRUCTURED"),201).path("projectId").asText();
        String batch=uploadArchive(project,ImportIntegrationTest.zip(Map.of("books/data.xlsx",xlsxFixture(true,true))),"READY");
        var report=getApi("/imports/"+batch);
        assertEquals(1,report.path("validSampleCount").asInt(),report.toString());
        assertEquals(2,report.path("errorCount").asInt(),report.toString());
        String details=report.path("errors").toString();
        assertTrue(details.contains("books/data.xlsx#sheet-有效数据#row-3"),details);
        assertTrue(details.contains("books/data.xlsx#sheet-重复列#row-1"),details);
        assertTrue(details.contains("INVALID_RECORD_HEADER"),details);
        assertTrue(details.contains("工作表「有效数据」，第 3 行，B 列"),details);
        assertFalse(details.contains("Sheet2"),details);
        String sample=getApi("/projects/"+project+"/input-samples").path("items").get(0).path("sampleId").asText();
        var input=getApi("/projects/"+project+"/samples/"+sample+"/data");
        assertEquals("001",input.at("/record/id").asText());
        assertEquals(0,input.at("/record/amount").asInt());
        assertFalse(input.at("/record/enabled").asBoolean());
        assertEquals("有效数据",input.path("sheet").asText());
    }
    @Test void emptyOrMisnamedXlsxUploadsHaveActionableFileErrors() throws Exception {
        var files=Map.of("empty.xlsx",xlsxFixture(false,false),
                "wrong.xlsx","id,amount\n001,0\n".getBytes(StandardCharsets.UTF_8));
        for(var file:files.entrySet()) {
            String project=postApi("/projects",Map.of("name","XLSX文件错误","taskType","STRUCTURED"),201).path("projectId").asText();
            String batch=uploadArchive(project,ImportIntegrationTest.zip(Map.of(file.getKey(),file.getValue())),"FAILED");
            var report=getApi("/imports/"+batch);
            assertEquals(0,report.path("validSampleCount").asInt());
            assertEquals(1,report.path("errorCount").asInt());
            var error=report.path("errors").get(0);
            assertEquals(file.getKey().equals("empty.xlsx")?"EMPTY_RECORD_FILE":"FILE_FORMAT_MISMATCH",error.path("code").asText());
            assertEquals(file.getKey(),error.path("sourcePath").asText());
        }
    }
    @Test void malformedXlsxDoesNotDiscardAnotherValidArchiveEntry() throws Exception {
        String project=postApi("/projects",Map.of("name","混合归档隔离","taskType","STRUCTURED"),201).path("projectId").asText();
        String batch=uploadArchive(project,ImportIntegrationTest.zip(Map.of(
                "valid.csv","id,amount\n001,0\n".getBytes(StandardCharsets.UTF_8),
                "broken.xlsx","PK\003\004broken".getBytes(StandardCharsets.UTF_8))),"READY");
        var report=getApi("/imports/"+batch);
        assertEquals(1,report.path("validSampleCount").asInt());
        assertEquals(1,report.path("errorCount").asInt());
        assertEquals("INVALID_XLSX",report.path("errors").get(0).path("code").asText());
        assertEquals("broken.xlsx",report.path("errors").get(0).path("sourcePath").asText());
    }
    private static byte[] xlsxFixture(boolean populated,boolean withErrors) throws Exception {
        String empty="""
                <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
                <row r="20"><c r="G20" s="0" t="n"/></row></sheetData></worksheet>
                """;
        String data="""
                <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
                <dimension ref="A1:XFD1048576"/><sheetData>
                <row r="1"><c r="A1" t="inlineStr"><is><t>id</t></is></c><c r="B1" t="inlineStr"><is><t>amount</t></is></c><c r="C1" t="inlineStr"><is><t>enabled</t></is></c><c r="G1" s="0" t="n"/></row>
                <row r="2"><c r="A2" t="inlineStr"><is><t>001</t></is></c><c r="B2" t="n"><v>0</v></c><c r="C2" t="b"><v>0</v></c></row>
                %s</sheetData></worksheet>
                """.formatted(withErrors?"<row r=\"3\"><c r=\"B3\"><f>1+1</f><v>2</v></c></row>":"");
        String duplicate="""
                <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
                <row r="1"><c r="A1" t="inlineStr"><is><t>id</t></is></c><c r="B1" t="inlineStr"><is><t>id</t></is></c></row>
                </sheetData></worksheet>
                """;
        Map<String,byte[]> parts=new LinkedHashMap<>();
        parts.put("[Content_Types].xml",("""
                <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
                <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
                <Default Extension="xml" ContentType="application/xml"/>
                <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
                <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
                <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
                <Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
                </Types>
                """).getBytes(StandardCharsets.UTF_8));
        parts.put("xl/workbook.xml",("""
                <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
                <sheets><sheet name="有效数据" sheetId="1" r:id="rId1"/><sheet name="Sheet2" sheetId="2" r:id="rId2"/><sheet name="重复列" sheetId="3" r:id="rId3"/></sheets></workbook>
                """).getBytes(StandardCharsets.UTF_8));
        parts.put("xl/_rels/workbook.xml.rels",("""
                <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
                <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
                <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
                <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
                </Relationships>
                """).getBytes(StandardCharsets.UTF_8));
        parts.put("xl/worksheets/sheet1.xml",(populated?data:empty).getBytes(StandardCharsets.UTF_8));
        parts.put("xl/worksheets/sheet2.xml",empty.getBytes(StandardCharsets.UTF_8));
        parts.put("xl/worksheets/sheet3.xml",(withErrors?duplicate:empty).getBytes(StandardCharsets.UTF_8));
        return ImportIntegrationTest.zip(parts);
    }
    void workflow(boolean table) throws Exception {
        String filename = table ? "data.csv" : "data.json";
        String raw = "{ \"id\": \"001\", \"a/b\": \"甲😀乙\", \"label\": \"原值\" }";
        workflow(table, filename, (table ? "id,a/b,label\n001,甲😀乙,原值\n" : raw).getBytes(StandardCharsets.UTF_8));
    }

    void workflow(boolean table, String filename, byte[] source) throws Exception {
        String type=table?"STRUCTURED":"SEMI_STRUCTURED";
        String id=table?"structured-entity-extraction":"semi-structured-relation-annotation";
        String format=table?"structured-entity-result-v1":"semi-structured-relation-result-v1";
        String resultSchema=table?"structured-entity-result@1.0.0":"semi-structured-relation-result@1.0.0";
        var catalog=getApi("/task-templates");
        assertTrue(catalog.toString().contains(id));
        String project=postApi("/projects",Map.of("name","记录验证","taskType",type,"templateId",id,"templateVersion","1.0.0"),201).path("projectId").asText();
        upload(project, filename, source);
        String sample=getApi("/projects/"+project+"/input-samples").path("items").get(0).path("sampleId").asText();
        var input=getApi("/projects/"+project+"/samples/"+sample+"/data");
        assertTrue(input.path("record").isObject());
        mvc.perform(get(API+"/projects/"+project+"/samples/"+sample+"/data").header("Authorization","Bearer outsider")).andExpect(status().isNotFound());
        Map<String,Object> definition=new LinkedHashMap<>(Map.of("taskType",type,"schemaVersion",format,"labels",List.of(Map.of("id","ok","name","已复核")),"editorConfig",Map.of("schema",Map.of("type","object"))));
        String spec=postApi("/projects/"+project+"/spec-versions",definition,201).path("specVersionId").asText();
        definition.put("editorConfig",Map.of("schema",Map.of("$ref","https://example.invalid/remote")));
        postApi("/projects/"+project+"/spec-versions",definition,422);
        assertEquals(0,getApi("/projects/"+project+"/samples/"+sample+"/record-validation?specVersionId="+spec).path("issues").size());
        var plan=postApi("/projects/"+project+"/package-plans",Map.of("samples",List.of(Map.of("sampleId",sample)),"specVersionId",spec,"packageSize",10,"annotatorsPerSample",1),201);
        var publication=postApi("/package-plans/"+plan.path("planId").asText()+"/publish",Map.of("selectionHash",plan.path("selectionHash").asText()),200);
        String pkg=publication.path("packages").get(0).path("packageId").asText();
        String assignment=postApi("/packages/"+pkg+"/claims",Map.of(),201).path("assignmentId").asText();
        String dataPath="/assignments/"+assignment+"/samples/"+sample+"/data",draftPath="/assignments/"+assignment+"/drafts/"+sample;
        getApi(dataPath);getApi("/assignments/"+assignment+"/samples/"+sample+"/record-validation");
        mvc.perform(get(API+dataPath).header("Authorization","Bearer outsider")).andExpect(status().isNotFound());
        var result=json.createObjectNode().put("schemaVersion",resultSchema).put("labelId","ok");
        List<String> textPaths = firstTextPaths(input.path("record"), "", table ? 1 : 2);
        var entities = new ArrayList<Map<String,Object>>();
        for (int i=0;i<textPaths.size();i++) entities.add(Map.of("id","e"+(i+1),"path",textPaths.get(i),"start",0,"end",1,"labelId","ok"));
        result.set("entities",json.valueToTree(entities.subList(0, table ? 1 : 2)));
        if(!table) result.set("relations",json.valueToTree(List.of(Map.of("from","e1","to","e2","labelId","ok"))));
        var body=new LinkedHashMap<String,Object>(Map.of("baseRevision",0,"explicitDone",true,"inputHash",input.path("inputHash").asText(),"resultFormat",format,"result",result));
        var invalid=result.deepCopy();invalid.set("entities",json.valueToTree(List.of(Map.of("id","e1","path","/absent","start",0,"end",1,"labelId","ok"))));
        body.put("result",invalid);
        mvc.perform(put(API+draftPath).header("Authorization","Bearer owner").contentType("application/json").content(json.writeValueAsBytes(body))).andExpect(status().isUnprocessableEntity());
        body.put("result",result);
        mvc.perform(put(API+draftPath).header("Authorization","Bearer owner").contentType("application/json").content(json.writeValueAsBytes(body))).andExpect(status().isOk());
        mvc.perform(put(API+draftPath).header("Authorization","Bearer owner").contentType("application/json").content(json.writeValueAsBytes(body))).andExpect(status().isConflict());
        String submission=postApi("/assignments/"+assignment+"/submissions",Map.of("items",List.of(Map.of("sampleId",sample,"revision",1))),201).path("submissionId").asText();
        postApi("/submissions/"+submission+"/review/decide",Map.of("action","ACCEPT"),200);
        String snapshot=postApi("/projects/"+project+"/final-snapshots",Map.of("name","记录成果","specVersionId",spec,"sampleIds",List.of(sample)),201).path("finalSnapshotId").asText();
        for(String exportFormat:table?List.of("structured-csv-zip","structured-jsonl-zip","structured-parquet-zip"):List.of("documents-jsonl-sidecar-zip")) {
            String export=postApi("/projects/"+project+"/exports",Map.of("format",exportFormat,"includeOriginals",true,"finalSnapshotIds",List.of(snapshot)),202).path("exportId").asText();
            exports.runOnce();assertEquals("SUCCEEDED",getApi("/exports/"+export).path("status").asText());
            byte[] archive=mvc.perform(get(API+"/exports/"+export+"/download").header("Authorization","Bearer owner")).andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
            Map<String,byte[]> files=new HashMap<>();try(var zip=new ZipInputStream(new ByteArrayInputStream(archive),StandardCharsets.UTF_8)) { for(var entry=zip.getNextEntry();entry!=null;entry=zip.getNextEntry())files.put(entry.getName(),zip.readAllBytes()); }
            var sidecar=json.readTree(new String(files.get("annotations.jsonl"),StandardCharsets.UTF_8));
            assertEquals(sample,sidecar.path("sampleId").asText());assertEquals(result,sidecar.path("annotations"));
            assertFalse(sidecar.path("reviewer").isNull());assertFalse(sidecar.path("annotator").isNull());
            assertEquals("1.0.0",sidecar.path("exportContractVersion").asText());
            assertFalse(sidecar.path("submittedAt").isNull());assertFalse(sidecar.path("reviewedAt").isNull());
            var manifest=json.readTree(files.get("manifest.json"));
            assertEquals(1,manifest.path("pluginVersions").size());
            assertEquals(1,manifest.path("dataVersions").size());
            for(var original:manifest.path("originalFiles")) assertArrayEquals(source,files.get(original.path("path").asText()));
            assertTrue(json.readTree(files.get("manifest.json")).path("files").toString().contains("annotations.jsonl"));
            if(!table) { String exportedDocument=new String(files.get("documents.jsonl"),StandardCharsets.UTF_8);
                assertTrue(exportedDocument.contains(json.writeValueAsString(input.path("record"))));
                assertEquals(input.path("raw").asText(),sidecar.at("/source/raw").asText());
                assertArrayEquals(source,files.get(sidecar.at("/source/originalArchivePath").asText())); }
            else { var columns=json.readTree(files.get("annotation-columns.json"));String labelColumn=columns.path("label").asText();assertFalse(labelColumn.isBlank());
                if(exportFormat.contains("jsonl")) { var exported=json.readTree(files.get("records.jsonl"));assertEquals("ok",exported.path(labelColumn).asText());String firstField=input.path("record").fieldNames().next();assertEquals(input.at("/record").path(firstField),exported.path(firstField)); }
                if(exportFormat.contains("csv")) assertTrue(new String(files.get("records.csv"),StandardCharsets.UTF_8).contains(labelColumn));
                if(exportFormat.contains("parquet")) assertArrayEquals("PAR1".getBytes(StandardCharsets.UTF_8),Arrays.copyOf(files.get("records.parquet"),4));
            }
        }
        if(filename.equals("data.csv") || filename.equals("data.json")) verifyRework(project,spec,sample,submission,table,!table);
    }

    private static List<String> firstTextPaths(JsonNode value, String path, int limit) {
        var found = new ArrayList<String>();
        collectTextPaths(value, path, limit, found);
        if (found.size() < limit) throw new IllegalStateException("真实记录缺少可标注文本");
        return found.subList(0, limit);
    }

    private static void collectTextPaths(JsonNode value, String path, int limit, List<String> found) {
        if (found.size() >= limit) return;
        if (value.isTextual() && !value.asText().isEmpty()) { found.add(path); return; }
        if (value.isObject()) value.fields().forEachRemaining(field -> collectTextPaths(field.getValue(),
                path + "/" + field.getKey().replace("~", "~0").replace("/", "~1"), limit, found));
        else if (value.isArray()) for (int i=0;i<value.size() && found.size()<limit;i++)
            collectTextPaths(value.get(i), path + "/" + i, limit, found);
    }
}
