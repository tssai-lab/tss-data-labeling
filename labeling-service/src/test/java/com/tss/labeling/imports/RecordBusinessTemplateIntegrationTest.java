package com.tss.labeling.imports;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.tss.labeling.review.ExportWorker;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Exercises static presets through existing APIs; does not register new task plugins. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
@EnabledIfSystemProperty(named = "record.test.python", matches = ".+")
class RecordBusinessTemplateIntegrationTest {
    private static final String API = "/api/labeling/v1";
    private static final Path FIXTURES = Path.of("..", "examples", "record-data", "business-templates");

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry properties) {
        ImportIntegrationTest.properties(properties);
        properties.add("labeling.record-data.python", () -> System.getProperty("record.test.python"));
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired ImportWorker imports;
    @Autowired ExportWorker exports;

    @Test
    void customerInformationPresetImportsMarksReviewsAndExportsWithoutNewPlugin() throws Exception {
        workflow("customer-information", "csv", "customer_id", "structured-jsonl-zip");
    }

    @Test
    void employmentPresetSupportsFieldAndEntityEndpointsThroughExistingPlugin() throws Exception {
        workflow("person-employment", "jsonl", "record_id", "documents-jsonl-sidecar-zip");
    }

    private void workflow(String name, String extension, String recordKey, String format) throws Exception {
        JsonNode preset = json.readTree(Files.readAllBytes(FIXTURES.resolve(name + ".v1.json")));
        ObjectNode specification = (ObjectNode) preset.path("specification").deepCopy();
        String pluginId = preset.path("pluginId").asText();
        String pluginVersion = preset.path("pluginVersion").asText();
        boolean structured = "STRUCTURED".equals(specification.path("taskType").asText());
        assertEquals(pluginId, specification.path("templateId").asText());
        assertEquals(pluginVersion, specification.path("templateVersion").asText());

        JsonNode catalogue = getApi("/task-templates");
        JsonNode installed = null;
        for (JsonNode entry : catalogue) {
            assertNotEquals(preset.path("businessTemplateId").asText(), entry.path("templateId").asText());
            if (pluginId.equals(entry.path("templateId").asText())) installed = entry;
        }
        assertNotNull(installed);
        assertEquals(pluginVersion, installed.path("templateVersion").asText());
        assertEquals(preset.path("categoryId").asText(), installed.path("categoryId").asText());
        assertTrue(installed.path("enabled").asBoolean());

        String project = postApi("/projects", Map.of(
                "name", preset.path("name").asText(), "taskType", specification.path("taskType").asText(),
                "templateId", pluginId, "templateVersion", pluginVersion), 201).path("projectId").asText();
        String filename = name + "." + extension;
        byte[] source = Files.readAllBytes(FIXTURES.resolve("samples").resolve(filename));
        upload(project, filename, source);

        ObjectNode wrongBinding = specification.deepCopy();
        wrongBinding.put("templateId", structured ? "semi-structured-relation-annotation" : "structured-entity-extraction");
        postApi("/projects/" + project + "/spec-versions", wrongBinding, 422);
        JsonNode saved = postApi("/projects/" + project + "/spec-versions", specification, 201);
        assertEquals(pluginId, saved.path("templateId").asText());
        assertEquals(specification.path("labels"), saved.path("labels"));
        assertEquals(specification.at("/editorConfig/entityLabels"), saved.at("/editorConfig/entityLabels"));
        assertEquals(specification.path("instructions"), saved.path("instructions"));
        assertFalse(saved.at("/editorConfig/completion/allowEmpty").asBoolean());
        String specId = saved.path("specVersionId").asText();

        Map<String, JsonNode> expected = new HashMap<>();
        for (JsonNode example : json.readTree(Files.readAllBytes(
                FIXTURES.resolve("expected").resolve(name + ".results.json"))).path("examples"))
            expected.put(example.path("recordId").asText(), example.path("result"));
        JsonNode samples = getApi("/projects/" + project + "/input-samples").path("items");
        assertEquals(expected.size(), samples.size());
        List<Map<String, String>> selected = new ArrayList<>();
        for (JsonNode sample : samples) selected.add(Map.of("sampleId", sample.path("sampleId").asText()));
        JsonNode plan = postApi("/projects/" + project + "/package-plans", Map.of(
                "samples", selected, "specVersionId", specId, "packageSize", 10, "annotatorsPerSample", 1), 201);
        JsonNode publication = postApi("/package-plans/" + plan.path("planId").asText() + "/publish",
                Map.of("selectionHash", plan.path("selectionHash").asText()), 200);
        String assignment = postApi("/packages/" + publication.path("packages").get(0).path("packageId").asText()
                + "/claims", Map.of(), 201).path("assignmentId").asText();

        List<Map<String, Object>> submitted = new ArrayList<>();
        for (JsonNode sample : samples) {
            String sampleId = sample.path("sampleId").asText();
            JsonNode input = getApi("/assignments/" + assignment + "/samples/" + sampleId + "/data");
            JsonNode result = expected.get(input.path("record").path(recordKey).asText());
            assertNotNull(result);
            Map<String, Object> body = new LinkedHashMap<>(Map.of(
                    "baseRevision", 0, "explicitDone", true, "inputHash", input.path("inputHash").asText(),
                    "resultFormat", specification.path("schemaVersion").asText()));
            String draft = API + "/assignments/" + assignment + "/drafts/" + sampleId;
            ObjectNode empty = json.createObjectNode().put("schemaVersion", result.path("schemaVersion").asText());
            empty.putArray("entities");
            empty.putArray("relations");
            body.put("result", empty);
            putDraft(draft, body, 422);
            ObjectNode invalid = result.deepCopy();
            ((ObjectNode) invalid.path(structured ? "entities" : "relations").get(0)).put("labelId", "not-in-spec");
            body.put("result", invalid);
            putDraft(draft, body, 422);
            body.put("result", result);
            putDraft(draft, body, 200);
            submitted.add(Map.of("sampleId", sampleId, "revision", 1));
        }
        String submission = postApi("/assignments/" + assignment + "/submissions", Map.of("items", submitted), 201)
                .path("submissionId").asText();
        postApi("/submissions/" + submission + "/review/decide", Map.of("action", "ACCEPT"), 200);
        JsonNode delivery = postApi("/projects/" + project + "/deliveries", Map.of(
                "name", preset.path("name").asText() + "验证成果", "format", format, "includeOriginals", true), 202);
        String exportId = delivery.path("export").path("exportId").asText();
        exports.runOnce();
        assertEquals("SUCCEEDED", getApi("/exports/" + exportId).path("status").asText());
        byte[] archive = mvc.perform(get(API + "/exports/" + exportId + "/download")
                .header("Authorization", "Bearer owner")).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        Map<String, byte[]> files = new HashMap<>();
        try (var zip = new ZipInputStream(new ByteArrayInputStream(archive), StandardCharsets.UTF_8)) {
            for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry())
                files.put(entry.getName(), zip.readAllBytes());
        }
        JsonNode manifest = json.readTree(files.get("manifest.json"));
        assertEquals(expected.size(), manifest.path("sampleCount").asInt());
        assertEquals(pluginId, manifest.path("pluginVersions").get(0).path("pluginId").asText());
        assertEquals(pluginVersion, manifest.path("pluginVersions").get(0).path("pluginVersion").asText());
        for (JsonNode original : manifest.path("originalFiles"))
            assertArrayEquals(source, files.get(original.path("path").asText()));
        byte[] sidecar = files.entrySet().stream().filter(entry -> entry.getKey().endsWith("annotations.jsonl"))
                .findFirst().orElseThrow().getValue();
        int count = 0;
        for (String line : new String(sidecar, StandardCharsets.UTF_8).lines().toList()) {
            JsonNode annotation = json.readTree(line);
            String key = annotation.at("/source/record").path(recordKey).asText();
            assertEquals(expected.get(key), annotation.path("annotations"));
            count++;
        }
        assertEquals(expected.size(), count);
    }

    private JsonNode postApi(String path, Object body, int status) throws Exception {
        var response = mvc.perform(post(API + path).header("Authorization", "Bearer owner")
                .header("Idempotency-Key", UUID.randomUUID().toString()).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(body))).andReturn().getResponse();
        assertEquals(status, response.getStatus(), response.getContentAsString());
        return json.readTree(response.getContentAsString()).path("data");
    }

    private JsonNode getApi(String path) throws Exception {
        return json.readTree(mvc.perform(get(API + path).header("Authorization", "Bearer owner"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).path("data");
    }

    private void putDraft(String path, Object body, int status) throws Exception {
        var response = mvc.perform(put(path).header("Authorization", "Bearer owner")
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(body)))
                .andReturn().getResponse();
        assertEquals(status, response.getStatus(), response.getContentAsString());
    }

    private void upload(String project, String filename, byte[] source) throws Exception {
        byte[] bytes = ImportIntegrationTest.zip(Map.of(filename, source));
        String batch = postApi("/projects/" + project + "/imports", Map.of(
                "filename", "business-template-samples.zip", "sizeBytes", bytes.length,
                "sha256", ImportIntegrationTest.sha(bytes)), 201).path("batchId").asText();
        for (int offset = 0; offset < bytes.length; offset += 256) {
            byte[] chunk = java.util.Arrays.copyOfRange(bytes, offset, Math.min(offset + 256, bytes.length));
            mvc.perform(put(API + "/imports/" + batch + "/chunks?offset=" + offset)
                    .header("Authorization", "Bearer owner").header("X-Chunk-SHA256", ImportIntegrationTest.sha(chunk))
                    .contentType(MediaType.APPLICATION_OCTET_STREAM).content(chunk)).andExpect(status().isOk());
        }
        mvc.perform(post(API + "/imports/" + batch + "/complete").header("Authorization", "Bearer owner")
                .header("Idempotency-Key", UUID.randomUUID().toString())).andExpect(status().isAccepted());
        imports.runOnce();
        assertEquals("READY", getApi("/imports/" + batch).path("status").asText());
    }
}
