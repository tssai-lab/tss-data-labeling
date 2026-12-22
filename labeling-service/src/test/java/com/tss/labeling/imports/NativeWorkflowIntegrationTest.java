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
    static final String TIME_SERIES_PLUGIN = "energy-time-series";
    static final String TIME_SERIES_PLUGIN_VERSION = "1.0.0";
    static final String TIME_SERIES_RESULT_FORMAT = "energy-time-series-v1";
    static final String TIME_SERIES_SPEC_VERSION = "energy-time-series-v1";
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
    private Map<String,byte[]> unzip(byte[] archive) throws Exception {
        var files = new LinkedHashMap<String,byte[]>();
        try (var zip = new ZipInputStream(new ByteArrayInputStream(archive))) {
            for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) files.put(entry.getName(), zip.readAllBytes());
        }
        return files;
    }
    JsonNode result(String label) {
        return json.valueToTree(Map.of("schemaVersion", "1.0.0", "notes", "能耗判定依据", "confidence", .8, "windows", List.of(
                Map.of("id", "window-1", "kind", "DAY", "startTime", 1793462400000L, "endTime", 1793548800000L, "labelId", label))));
    }



    @Autowired com.tss.labeling.ai.AiController aiController;
    @Autowired org.springframework.jdbc.core.JdbcTemplate db;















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
        var energy = new ImportIntegrationTest();
        energy.json = json;
        byte[] archive = energy.energyArchive("energy-rework-v1",
                energy.energyRow("one", "ST-one", "1", ""),
                energy.energyRow("two", "ST-two", "2", ""));
        String batch = upload(project, unzip(archive));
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
