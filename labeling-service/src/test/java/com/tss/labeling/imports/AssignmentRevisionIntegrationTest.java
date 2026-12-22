package com.tss.labeling.imports;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
class AssignmentRevisionIntegrationTest {
    static final String API = "/api/labeling/v1";
    @DynamicPropertySource static void properties(DynamicPropertyRegistry properties) {
        ImportIntegrationTest.properties(properties);
        String python = System.getProperty("record.test.python");
        if (python != null && !python.isBlank())
            properties.add("labeling.record-data.python", () -> python);
    }
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired ImportWorker imports;
    @Autowired JdbcTemplate db;
    NativeWorkflowIntegrationTest helper;

    @BeforeEach void helper() {
        helper = new NativeWorkflowIntegrationTest();
        helper.mvc = mvc; helper.json = json; helper.imports = imports;
    }

    @Test void newlyClaimedPackageCanBeReleasedWithReasonWu() throws Exception {
        var fixture = claim("IMAGE_CLASSIFICATION");
        long revision = fixture.revision();
        String path = "/assignments/" + fixture.assignment() + "/release";
        for (var invalid : List.of(Map.of("reason", "无"), Map.of("reason", "无", "baseRevision", 0))) {
            mvc.perform(post(API + path).header("Authorization", "Bearer owner")
                    .header("Idempotency-Key", UUID.randomUUID().toString())
                    .contentType("application/json").content(json.writeValueAsBytes(invalid)))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("INVALID_REQUEST"));
        }
        release(fixture, revision);
    }

    @ParameterizedTest
    @ValueSource(strings = {"IMAGE_CLASSIFICATION", "TIME_SERIES"})
    void nativeDraftResponsesExposeLatestAssignmentRevision(String taskType) throws Exception {
        saveAndRelease(taskType);
    }

    @ParameterizedTest
    @ValueSource(strings = {"STRUCTURED", "SEMI_STRUCTURED"})
    @EnabledIfSystemProperty(named = "record.test.python", matches = ".+")
    void recordDraftResponsesExposeLatestAssignmentRevision(String taskType) throws Exception {
        saveAndRelease(taskType);
    }

    private void saveAndRelease(String taskType) throws Exception {
        var fixture = claim(taskType);
        String draftPath = "/assignments/" + fixture.assignment() + "/drafts/" + fixture.sample();
        var initial = getApi(draftPath);
        assertEquals(0, initial.path("revision").asLong());
        assertEquals(fixture.revision(), initial.path("assignmentRevision").asLong());
        long latest = fixture.revision();
        for (int save = 0; save < 2; save++) {
            var response = mvc.perform(put(API + draftPath).header("Authorization", "Bearer owner")
                    .contentType("application/json").content(json.writeValueAsBytes(Map.of(
                            "baseRevision", save, "explicitDone", save == 1,
                            "resultFormat", fixture.resultFormat(), "result", fixture.result()))))
                    .andExpect(status().isOk()).andReturn().getResponse();
            var saved = json.readTree(response.getContentAsByteArray()).path("data");
            latest++;
            assertEquals(save + 1, saved.path("revision").asLong());
            assertEquals(latest, saved.path("assignmentRevision").asLong());
            assertEquals(latest, getApi(draftPath).path("assignmentRevision").asLong());
            assertEquals(latest, getApi("/assignments/" + fixture.assignment() + "/items").path("revision").asLong());
        }
        // A stale assignment version still conflicts; never substitute a sample's draft revision.
        mvc.perform(post(API + "/assignments/" + fixture.assignment() + "/release")
                .header("Authorization", "Bearer owner").header("Idempotency-Key", UUID.randomUUID().toString())
                .contentType("application/json").content(json.writeValueAsBytes(Map.of(
                        "baseRevision", fixture.revision(), "reason", "无"))))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error.code").value("REVISION_CONFLICT"));
        assertEquals(1, getApi("/assignments/" + fixture.assignment() + "/items").path("items")
                .findValues("explicitDone").stream().filter(JsonNode::asBoolean).count());
        release(fixture, latest);
        assertEquals(1, db.queryForObject("SELECT count(*) FROM annotation_draft WHERE assignment_id=? AND explicit_done",
                Integer.class, UUID.fromString(fixture.assignment())));
    }

    private void release(Fixture fixture, long revision) throws Exception {
        String path = "/assignments/" + fixture.assignment() + "/release";
        String key = UUID.randomUUID().toString();
        var body = json.writeValueAsBytes(Map.of("baseRevision", revision, "reason", "无"));
        JsonNode first = null;
        for (int attempt = 0; attempt < 2; attempt++) {
            var response = mvc.perform(post(API + path).header("Authorization", "Bearer owner")
                    .header("Idempotency-Key", key).contentType("application/json").content(body))
                    .andExpect(status().isOk()).andReturn().getResponse();
            var released = json.readTree(response.getContentAsByteArray()).path("data");
            assertEquals("RELEASED", released.path("status").asText());
            assertEquals(revision + 1, released.path("revision").asLong());
            if (first == null) first = released; else assertEquals(first, released);
        }
        var assignment = db.queryForMap("SELECT status,revision,release_reason FROM assignment WHERE id=?",
                UUID.fromString(fixture.assignment()));
        assertEquals("RELEASED", assignment.get("status"));
        assertEquals(revision + 1, ((Number) assignment.get("revision")).longValue());
        assertEquals("无", assignment.get("release_reason"));
        mvc.perform(get(API + "/assignments/" + fixture.assignment() + "/items")
                .header("Authorization", "Bearer owner")).andExpect(status().isNotFound());
    }

    private Fixture claim(String taskType) throws Exception {
        var projectRequest = new java.util.LinkedHashMap<String,Object>(Map.of("name", "领取版本回归", "taskType", taskType));
        String project = postApi("/projects", projectRequest, 201)
                .path("projectId").asText();
        String schema;
        Object result;
        Map<String, byte[]> files;
        switch (taskType) {
            case "IMAGE_CLASSIFICATION" -> {
                schema = "1";
                files = Map.of("one.png", ImportIntegrationTest.image("png"), "two.png", ImportIntegrationTest.image("png"));
                result = Map.of("labelId", "ok");
            }
            case "TIME_SERIES" -> {
                schema = "energy-time-series-v1";
                var energy = new ImportIntegrationTest();
                energy.json = json;
                byte[] archive = energy.energyArchive("assignment-v1", energy.energyRow("one", "s-one", "1", ""), energy.energyRow("two", "s-two", "2", ""));
                files = new java.util.LinkedHashMap<>();
                try (var zip = new java.util.zip.ZipInputStream(new java.io.ByteArrayInputStream(archive))) {
                    for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) files.put(entry.getName(), zip.readAllBytes());
                }
                result = null;
            }
            case "STRUCTURED", "SEMI_STRUCTURED" -> {
                boolean table = "STRUCTURED".equals(taskType);
                schema = table ? "structured-entity-result-v1" : "semi-structured-relation-result-v1";
                files = table ? Map.of("data.csv", "id,text\n1,王五\n2,李四\n".getBytes(StandardCharsets.UTF_8))
                        : Map.of("data.jsonl", "{\"text\":\"王五\",\"organization\":\"测试公司\"}\n{\"text\":\"李四\",\"organization\":\"测试公司\"}\n".getBytes(StandardCharsets.UTF_8));
                result = Map.of("schemaVersion", table ? "structured-entity-result@1.0.0" : "semi-structured-relation-result@1.0.0",
                        "entities", List.of(Map.of("id", "e1", "path", "/text", "start", 0, "end", 2, "labelId", "ok")),
                        "relations", table ? List.of() : List.of(Map.of("from", "e1", "to", "/organization", "labelId", "ok")));
            }
            default -> throw new IllegalArgumentException(taskType);
        }
        helper.upload(project, files);
        var samples = getApi("/projects/" + project + "/input-samples").path("items");
        assertEquals(2, samples.size());
        String sample = samples.get(0).path("sampleId").asText();
        if (result == null) {
            var time = getApi("/projects/" + project + "/samples/" + sample + "/data").at("/series/time");
            result = Map.of("schemaVersion", "1.0.0", "notes", "领取版本验证", "confidence", .8, "windows", List.of(Map.of("id", "w1", "kind", "DAY",
                    "startTime", time.get(0).asLong(), "endTime", time.get(0).asLong()+86400000L, "labelId", "ok")));
        }
        String spec = postApi("/projects/" + project + "/spec-versions", Map.of("taskType", taskType,
                "schemaVersion", schema, "labels", List.of(Map.of("id", "ok", "name", "有效")),
                "editorConfig", Map.of("entityLabels", List.of(Map.of("id", "ok", "name", "人员")), "validation", Map.of())), 201)
                .path("specVersionId").asText();
        var selection = List.of(Map.of("sampleId", sample), Map.of("sampleId", samples.get(1).path("sampleId").asText()));
        var plan = postApi("/projects/" + project + "/package-plans", Map.of("samples", selection,
                "specVersionId", spec, "packageSize", 10, "annotatorsPerSample", 1), 201);
        var published = postApi("/package-plans/" + plan.path("planId").asText() + "/publish",
                Map.of("selectionHash", plan.path("selectionHash").asText()), 200);
        var claim = postApi("/packages/" + published.at("/packages/0/packageId").asText() + "/claims", Map.of(), 201);
        String assignment = claim.path("assignmentId").asText();
        var items = getApi("/assignments/" + assignment + "/items?limit=1");
        assertEquals(claim.path("revision").asLong(), items.path("revision").asLong());
        assertTrue(items.path("revision").isIntegralNumber());
        assertTrue(items.path("revision").asLong() >= 1);
        var next = getApi("/assignments/" + assignment + "/items?limit=1&cursor=" + items.path("nextCursor").asText());
        assertEquals(items.path("revision"), next.path("revision"));
        return new Fixture(assignment, sample, items.path("revision").asLong(),
                items.at("/specification/resultFormat").asText(), result);
    }

    private JsonNode postApi(String path, Object body, int status) throws Exception {
        return helper.postApi("owner", path, body, status);
    }
    private JsonNode getApi(String path) throws Exception { return helper.getApi("owner", path); }
    private record Fixture(String assignment, String sample, long revision, String resultFormat, Object result) {}
}
