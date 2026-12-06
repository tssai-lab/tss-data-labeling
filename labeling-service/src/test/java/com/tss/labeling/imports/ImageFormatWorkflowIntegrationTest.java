package com.tss.labeling.imports;

import com.fasterxml.jackson.databind.*;
import com.tss.labeling.review.ExportWorker;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.test.context.*;
import org.springframework.test.web.servlet.MockMvc;
import javax.imageio.ImageIO;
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
class ImageFormatWorkflowIntegrationTest {
    @DynamicPropertySource static void properties(DynamicPropertyRegistry properties) {
        ImportIntegrationTest.properties(properties);
    }
    @Autowired ImportStorage storage;@Autowired MockMvc mvc;@Autowired ObjectMapper json;@Autowired ImportWorker imports;@Autowired ExportWorker exports;
    static final String API="/api/labeling/v1";
    JsonNode postApi(String path,Object body,int expected)throws Exception {
        var response=mvc.perform(post(API+path).header("Authorization","Bearer owner").header("Idempotency-Key",UUID.randomUUID().toString())
                .contentType("application/json").content(json.writeValueAsBytes(body))).andReturn().getResponse();
        assertEquals(expected,response.getStatus(),response.getContentAsString());return json.readTree(response.getContentAsString()).path("data");
    }
    JsonNode getApi(String path)throws Exception {
        return json.readTree(mvc.perform(get(API+path).header("Authorization","Bearer owner")).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString()).path("data");
    }
    String upload(String project,Map<String,byte[]> files)throws Exception {
        byte[] bytes=ImageTestFiles.zip(files);
        String batch=postApi("/projects/"+project+"/imports",Map.of("filename","images.zip","sizeBytes",bytes.length,"sha256",ImageTestFiles.sha(bytes)),201).path("batchId").asText();
        for(int offset=0;offset<bytes.length;offset+=256) {
            byte[] part=Arrays.copyOfRange(bytes,offset,Math.min(offset+256,bytes.length));
            mvc.perform(put(API+"/imports/"+batch+"/chunks").queryParam("offset",Integer.toString(offset)).header("Authorization","Bearer owner")
                    .header("X-Chunk-SHA256",ImageTestFiles.sha(part)).contentType("application/octet-stream").content(part)).andExpect(status().isOk());
        }
        mvc.perform(post(API+"/imports/"+batch+"/complete").header("Authorization","Bearer owner").header("Idempotency-Key",UUID.randomUUID().toString())).andExpect(status().isAccepted());
        imports.runOnce();assertEquals("READY",getApi("/imports/"+batch).path("status").asText());return batch;
    }
    @Test void classificationPagesExposeAuthorizedPngWithoutChangingOriginalMetadata()throws Exception {
        String project=postApi("/projects",Map.of("name","TIFF分类","taskType","IMAGE_CLASSIFICATION"),201).path("projectId").asText();
        byte[] original=ImageFormatImportTest.fixture("two-pages.tiff");String batch=upload(project,Map.of("中文/扫描.TIFF",original));
        JsonNode items=getApi("/imports/"+batch+"/samples").path("items");assertEquals(2,items.size());
        for(JsonNode sample:items) {
            assertEquals("image/tiff",sample.path("mediaType").asText());assertEquals(ImageTestFiles.sha(original),sample.path("contentSha256").asText());
            String url=sample.path("fileUrl").asText();
            var response=mvc.perform(get(url).header("Authorization","Bearer owner")).andExpect(status().isOk()).andExpect(content().contentType("image/png")).andReturn().getResponse();
            var png=ImageIO.read(new ByteArrayInputStream(response.getContentAsByteArray()));
            assertEquals(sample.at("/metadata/width").asInt(),png.getWidth());assertEquals(sample.at("/metadata/height").asInt(),png.getHeight());
            mvc.perform(get(url).header("Authorization","Bearer other")).andExpect(status().isNotFound());
            mvc.perform(get(url)).andExpect(status().isUnauthorized());
        }
    }

    @Test void realAirportImageCompletesHumanReviewAndOriginalExport() throws Exception {
        String root = System.getProperty("labeling.acceptance.dataset-root");
        org.junit.jupiter.api.Assumptions.assumeTrue(root != null && !root.isBlank(),
                "Set labeling.acceptance.dataset-root to the local acceptance dataset directory");
        byte[] original = entry(Path.of(root, "01-图像分类-航拍与格式验证.zip"), "airport/airport-01.jpg");
        String project = postApi("/projects", Map.of("name", "真实机场图像验收", "taskType", "IMAGE_CLASSIFICATION",
                "templateId", "image-classification", "templateVersion", "1.0.0"), 201).path("projectId").asText();
        String batch = upload(project, Map.of("airport/airport-01.jpg", original));
        var importedSample = getApi("/imports/" + batch + "/samples").path("items").get(0);
        String sample = importedSample.path("sampleId").asText();
        assertEquals(ImageTestFiles.sha(original), importedSample.path("contentSha256").asText());
        var input = getApi("/projects/" + project + "/samples/" + sample + "/data");
        assertEquals("image/jpeg", input.path("mediaType").asText());

        String spec = postApi("/projects/" + project + "/spec-versions", Map.of("taskType", "IMAGE_CLASSIFICATION",
                "schemaVersion", "1", "labels", List.of(Map.of("id", "normal", "name", "正常"))), 201)
                .path("specVersionId").asText();
        var plan = postApi("/projects/" + project + "/package-plans", Map.of("batchId", batch,
                "specVersionId", spec, "packageSize", 1, "annotatorsPerSample", 1), 201);
        var publication = postApi("/package-plans/" + plan.path("planId").asText() + "/publish",
                Map.of("selectionHash", plan.path("selectionHash").asText()), 200);
        String packageId = publication.path("packages").get(0).path("packageId").asText();
        String assignment = postApi("/packages/" + packageId + "/claims", Map.of(), 201)
                .path("assignmentId").asText();
        var authorized = getApi("/assignments/" + assignment + "/samples/" + sample + "/data");
        var result = Map.of("labelId", "normal");
        var draft = new LinkedHashMap<String, Object>();
        draft.put("baseRevision", 0); draft.put("explicitDone", true);
        draft.put("resultFormat", "image-classification-v1"); draft.put("result", result);
        mvc.perform(put(API + "/assignments/" + assignment + "/drafts/" + sample)
                        .header("Authorization", "Bearer owner").contentType("application/json")
                        .content(json.writeValueAsBytes(draft)))
                .andExpect(status().isOk());
        String submission = postApi("/assignments/" + assignment + "/submissions",
                Map.of("items", List.of(Map.of("sampleId", sample, "revision", 1))), 201)
                .path("submissionId").asText();
        postApi("/submissions/" + submission + "/review/decide", Map.of("action", "ACCEPT"), 200);
        String snapshot = postApi("/projects/" + project + "/final-snapshots", Map.of("name", "机场图像成果",
                "specVersionId", spec, "sampleIds", List.of(sample)), 201).path("finalSnapshotId").asText();
        String export = postApi("/projects/" + project + "/exports", Map.of("format", "classification-csv-zip",
                "includeOriginals", true, "finalSnapshotIds", List.of(snapshot)), 202).path("exportId").asText();
        exports.runOnce();
        assertEquals("SUCCEEDED", getApi("/exports/" + export).path("status").asText());
        byte[] archive = mvc.perform(get(API + "/exports/" + export + "/download")
                        .header("Authorization", "Bearer owner"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        var files = new HashMap<String, byte[]>();
        try (var zip = new ZipInputStream(new ByteArrayInputStream(archive), StandardCharsets.UTF_8)) {
            for (var item = zip.getNextEntry(); item != null; item = zip.getNextEntry()) files.put(item.getName(), zip.readAllBytes());
        }
        assertTrue(files.containsKey("results.csv"));
        var manifest = json.readTree(files.get("manifest.json"));
        assertEquals(1, manifest.path("sampleCount").asInt());
        assertEquals(1, manifest.path("originalFiles").size());
        var originalEntry = manifest.path("originalFiles").get(0);
        assertEquals(ImageTestFiles.sha(original), originalEntry.path("sha256").asText());
        String originalPath = originalEntry.path("path").asText();
        assertArrayEquals(original, files.get(originalPath));
    }

    private static byte[] entry(Path archivePath, String name) throws IOException {
        try (var zip = new ZipInputStream(Files.newInputStream(archivePath), StandardCharsets.UTF_8)) {
            for (var item = zip.getNextEntry(); item != null; item = zip.getNextEntry()) {
                if (name.equals(item.getName())) return zip.readAllBytes();
            }
        }
        throw new FileNotFoundException(name + " in " + archivePath);
    }
}
