package com.tss.labeling.imports;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.*;
import java.nio.file.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.*;
import org.springframework.test.web.servlet.MockMvc;

/** 仅在显式提供数据目录时运行；数据库、身份服务和任务均属于隔离测试环境。 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
@EnabledIfSystemProperty(named = "energy.dataset", matches = ".+")
class EnergyFullWorkflowIntegrationTest {
    @DynamicPropertySource static void properties(DynamicPropertyRegistry properties) {
        ImportIntegrationTest.properties(properties);
        // 单独建库，避免数万条验收任务影响其他用例的任务广场和全局计数。
        String database = "energy_full_" + UUID.randomUUID().toString().replace("-", "");
        try (var connection = ImportIntegrationTest.PG.getPostgresDatabase().getConnection();
                var statement = connection.createStatement()) {
            statement.execute("CREATE DATABASE " + database);
        } catch (java.sql.SQLException failure) {
            throw new IllegalStateException("创建全量验收隔离数据库失败", failure);
        }
        properties.add("spring.datasource.url", () -> "jdbc:postgresql://127.0.0.1:"
                + ImportIntegrationTest.PG.getPort() + "/" + database + "?currentSchema=labeling");
        properties.add("labeling.imports.chunk-size-bytes", () -> 1048576);
    }
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate db;
    @Autowired ApplicationContext context;

    @Test void generatesAndPublishesEverySampleInBoundedBatchesWithoutDuplicates() throws Exception {
        var api = new ImportIntegrationTest();
        api.mvc = mvc; api.json = json; api.db = db; api.context = context;
        Path dataset = Path.of(System.getProperty("energy.dataset"));
        int expected = json.readTree(dataset.resolve("manifest.json").toFile()).at("/record_counts/daily").asInt();
        var files = new LinkedHashMap<String, byte[]>();
        for (String file : List.of("manifest.json", "data/hourly.csv", "data/daily.csv", EnergyStationDayImport.SOURCE))
            files.put("dataset/" + file, Files.readAllBytes(dataset.resolve(file)));
        byte[] bytes = ImportIntegrationTest.zip(files);
        String project = api.taskPost("/projects", "owner", UUID.randomUUID().toString(), Map.of(
                "name", "全量站点日隔离验收", "taskType", "TIME_SERIES", "templateId", "energy-time-series",
                "templateVersion", "1.0.0"), 201).path("projectId").asText();
        String base = "/projects/" + project;
        String batch = api.taskPost(base + "/imports", "owner", UUID.randomUUID().toString(), Map.of(
                "filename", "full-energy.zip", "sizeBytes", bytes.length, "sha256", ImportIntegrationTest.sha(bytes),
                "previewBeforeImport", true), 201).path("batchId").asText();
        for (int offset = 0; offset < bytes.length; offset += 1048576) {
            byte[] part = Arrays.copyOfRange(bytes, offset, Math.min(bytes.length, offset + 1048576));
            mvc.perform(put(ImportIntegrationTest.API + "/imports/" + batch + "/chunks")
                    .queryParam("offset", Integer.toString(offset)).header("Authorization", "Bearer owner")
                    .header("X-Chunk-SHA256", ImportIntegrationTest.sha(part)).contentType("application/octet-stream").content(part))
                    .andExpect(status().isOk());
        }
        api.command(batch, "complete", UUID.randomUUID().toString()).andExpect(status().isAccepted());
        long started = System.nanoTime();
        api.processQueue();
        assertEquals("READY", api.statusOf(batch).path("status").asText());
        assertEquals(0, api.statusOf(batch).path("validSampleCount").asInt(), "预览不能自动生成全部样本");
        var resources = pages(api, base + "/input-resources");
        assertEquals(expected, resources.size());
        double previewSeconds = elapsed(started);
        var tasks = resources.stream().map(row -> Map.of("inputResourceId", row.path("resourceId").asText())).toList();
        String generation = base + "/imports/" + batch + "/tasks";
        String key = UUID.randomUUID().toString();
        started = System.nanoTime();
        var generated = api.taskPost(generation, "owner", key, Map.of("tasks", tasks), 200);
        assertEquals(expected, generated.path("createdTaskCount").asInt());
        assertEquals(generated, api.taskPost(generation, "owner", key, Map.of("tasks", tasks), 200));
        assertEquals(0, api.taskPost(generation, "owner", UUID.randomUUID().toString(), Map.of("tasks", tasks), 200)
                .path("createdTaskCount").asInt());
        assertEquals(expected, db.queryForObject("SELECT count(*) FROM sample WHERE project_id=?", Integer.class, UUID.fromString(project)));
        double generationSeconds = elapsed(started);
        var samples = pages(api, base + "/input-samples");
        assertEquals(expected, samples.size());
        assertEquals(expected, samples.stream().map(row -> row.path("sampleId").asText()).distinct().count());
        String spec = api.taskPost(base + "/spec-versions", "owner", UUID.randomUUID().toString(), Map.of(
                "taskType", "TIME_SERIES", "schemaVersion", "energy-time-series-v1",
                "labels", List.of(Map.of("id", "normal", "name", "正常"))), 201).path("specVersionId").asText();
        // 沿用每轮最多一万条的保护限制；全量项目按互不重叠的范围依次发布。
        started = System.nanoTime();
        int packages = 0;
        for (int offset = 0; offset < samples.size(); offset += 10000) {
            var selected = samples.subList(offset, Math.min(samples.size(), offset + 10000)).stream()
                    .map(row -> Map.of("sampleId", row.path("sampleId").asText())).toList();
            var plan = api.taskPost(base + "/package-plans", "owner", UUID.randomUUID().toString(), Map.of(
                    "specVersionId", spec, "samples", selected, "packageSize", 1000, "annotatorsPerSample", 1), 201);
            var published = api.taskPost("/package-plans/" + plan.path("planId").asText() + "/publish", "owner",
                    UUID.randomUUID().toString(), Map.of("selectionHash", plan.path("selectionHash").asText()), 200);
            packages += published.path("packages").size();
        }
        assertEquals(expected, db.queryForObject("SELECT sum(sample_count)::int FROM package_plan WHERE project_id=? AND status='PUBLISHED'",
                Integer.class, UUID.fromString(project)));
        var report = Map.of("scope", "ISOLATED_POSTGRES_HTTP_API_IMPORT_GENERATE_AND_HUMAN_PUBLISH",
                "stationDays", expected, "packages", packages, "previewAndPaginationSeconds", previewSeconds,
                "generationAndReplaySeconds", generationSeconds, "humanPublicationSeconds", elapsed(started),
                "realAiCalls", 0, "notCovered", List.of("浏览器渲染", "实际在线模型与准确率", "完整人工提交和需求方核查", "服务器连续运行"));
        String output = System.getProperty("energy.acceptance.output", "");
        if (!output.isBlank()) Files.writeString(Path.of(output).resolve("workflow-load-report.json"),
                json.writerWithDefaultPrettyPrinter().writeValueAsString(report), StandardOpenOption.CREATE_NEW);
        System.out.println("ENERGY_FULL_WORKFLOW_ACCEPTANCE " + json.writeValueAsString(report));
    }

    private List<JsonNode> pages(ImportIntegrationTest api, String path) throws Exception {
        var rows = new ArrayList<JsonNode>();
        Set<String> cursors = new HashSet<>();
        String cursor = null;
        do {
            var page = api.resultGet(path + "?limit=100" + (cursor == null ? "" : "&cursor=" + cursor), "owner", 200);
            page.path("items").forEach(rows::add);
            cursor = page.path("nextCursor").isTextual() ? page.path("nextCursor").asText() : null;
            if (cursor != null) assertTrue(cursors.add(cursor), "分页游标不能重复或无限循环");
        } while (cursor != null);
        return rows;
    }

    private static double elapsed(long start) { return (System.nanoTime() - start) / 1_000_000_000.0; }
}
