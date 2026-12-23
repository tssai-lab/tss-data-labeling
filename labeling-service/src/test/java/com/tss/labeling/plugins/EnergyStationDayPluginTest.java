package com.tss.labeling.plugins;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.imports.*;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;

class EnergyStationDayPluginTest {
    @TempDir Path temporary;
    private final ObjectMapper json = new ObjectMapper();
    private final UUID project = UUID.randomUUID(), spec = UUID.randomUUID(), sample = UUID.randomUUID();

    private EnergyStationDayPlugin plugin() {
        var db = new JdbcTemplate() {
            @Override public <T> T queryForObject(String sql, Class<T> type, Object... arguments) {
                if (type == UUID.class) return type.cast(project);
                if (type == Boolean.class) return type.cast(false);
                throw new IllegalArgumentException("测试未定义此数据库返回类型");
            }
        };
        var store = new WorkflowStore(db, json);
        var categories = new TaskCategoryRegistry(List.of(new NativeTimeSeriesCategoryPlugin(null, store, null)));
        return new EnergyStationDayPlugin(categories, store, null, null) {
            @Override public JsonNode readInput(UUID project, UUID sample, String path) {
                var input = json.createObjectNode().put("stationKey", "ST-test").put("dateLocal", "2026-10-01");
                var series = input.putObject("series");
                var times = series.putArray("time");
                for (int hour = 0; hour < 24; hour++) times.add(hour * 3600000L);
                return input;
            }
        };
    }

    private JsonNode result() throws Exception {
        return json.readTree("""
            {"schemaVersion":"1.0.0","notes":"全天及18时的判定依据","confidence":0.8,"windows":[
              {"id":"daily","kind":"DAY","startTime":0,"endTime":86400000,"labelId":"spike"},
              {"id":"point","kind":"POINT","startTime":64800000,"endTime":64800000,"labelId":"spike"}]}
            """);
    }

    @Test void acceptsWholeDayAndSingleHourButRejectsDuplicateDailyLabels() throws Exception {
        var plugin = plugin();
        assertDoesNotThrow(() -> plugin.validateResult(spec, sample, Set.of("spike"), result(), true));
        var invalid = (com.fasterxml.jackson.databind.node.ObjectNode)result();
        var duplicate = (com.fasterxml.jackson.databind.node.ObjectNode)invalid.path("windows").get(0).deepCopy();
        duplicate.put("id", "duplicate");
        ((com.fasterxml.jackson.databind.node.ArrayNode)invalid.path("windows")).add(duplicate);
        assertThrows(RuntimeException.class, () -> plugin.validateResult(spec, sample, Set.of("spike"), invalid, true));
    }

    @Test void acceptsManualResultsWithoutConfidenceButRequiresNotesAndValidBoundaries() throws Exception {
        var manual = (com.fasterxml.jackson.databind.node.ObjectNode)result();
        manual.remove("confidence");
        assertDoesNotThrow(() -> plugin().validateResult(spec, sample, Set.of("spike"), manual, true));
        var missingNotes = (com.fasterxml.jackson.databind.node.ObjectNode)result();
        missingNotes.remove("notes");
        assertThrows(RuntimeException.class, () -> plugin().validateResult(spec, sample, Set.of("spike"), missingNotes, true));
        var invalid = (com.fasterxml.jackson.databind.node.ObjectNode)result();
        ((com.fasterxml.jackson.databind.node.ObjectNode)invalid.path("windows").get(0)).put("endTime", 82800000);
        assertThrows(RuntimeException.class, () -> plugin().validateResult(spec, sample, Set.of("spike"), invalid, true));
        assertDoesNotThrow(() -> plugin().validateResult(spec, sample, Set.of("spike"), json.readTree(
                "{\"schemaVersion\":\"1.0.0\",\"windows\":[]}"), false));
    }

    @Test void acceptsPointOrIntervalWithoutDailyLabelForManualAndModelResults() throws Exception {
        for (String kind : List.of("POINT", "INTERVAL")) {
            var answer = (com.fasterxml.jackson.databind.node.ObjectNode)result();
            var windows = (com.fasterxml.jackson.databind.node.ArrayNode)answer.path("windows");
            windows.remove(0);
            var event = (com.fasterxml.jackson.databind.node.ObjectNode)windows.get(0);
            event.put("kind", kind);
            if (kind.equals("INTERVAL")) event.put("endTime", 68400000L);
            assertDoesNotThrow(() -> plugin().validateModelResult(spec, sample, Set.of("spike"), answer, true));
            answer.remove("confidence");
            assertDoesNotThrow(() -> plugin().validateResult(spec, sample, Set.of("spike"), answer, true));
            windows.removeAll();
            assertThrows(RuntimeException.class, () -> plugin().validateResult(spec, sample, Set.of("spike"), answer, true));
        }
    }

    @Test void modelResultsStillRequireConfidenceAndRejectInvalidValues() throws Exception {
        assertDoesNotThrow(() -> plugin().validateModelResult(spec, sample, Set.of("spike"), result(), true));
        var missing = (com.fasterxml.jackson.databind.node.ObjectNode)result();
        missing.remove("confidence");
        assertThrows(RuntimeException.class, () -> plugin().validateModelResult(spec, sample, Set.of("spike"), missing, true));
        for (String value : List.of("null", "-0.1", "1.1", "\"0.8\"")) {
            var invalid = (com.fasterxml.jackson.databind.node.ObjectNode)result();
            invalid.set("confidence", json.readTree(value));
            assertThrows(RuntimeException.class, () -> plugin().validateModelResult(spec, sample, Set.of("spike"), invalid, true));
        }
    }

    @Test void resultValidatorUsesDifferentCompletionRulesForManualAndModelResults() throws Exception {
        var plugin = plugin();
        var store = new WorkflowStore(null, json) {
            @Override public Map<String, Object> one(String sql, Object... arguments) {
                return Map.of("task_type", "TIME_SERIES", "schema_version", "energy-time-series-v1",
                        "template_id", "energy-time-series", "template_version", "1.0.0",
                        "labels", "[{\"id\":\"spike\",\"name\":\"异常尖峰\"}]", "editor_config", "{}");
            }
        };
        var categories = new TaskCategoryRegistry(List.of(new NativeTimeSeriesCategoryPlugin(null, store, null)));
        var registry = new TaskPluginRegistry(List.of(plugin), new TaskCapabilityRegistry(), categories);
        var validator = new com.tss.labeling.tasks.TaskResultValidator(store, registry);
        var manual = (com.fasterxml.jackson.databind.node.ObjectNode)result();
        manual.remove("confidence");
        assertDoesNotThrow(() -> validator.validate(spec, sample, null, manual, true));
        assertThrows(RuntimeException.class, () -> validator.validateModel(spec, sample, null, manual, true));
        assertDoesNotThrow(() -> validator.validateModel(spec, sample, null, result(), true));
    }

    @Test void freezesReferenceDefaultsAndRejectsReversedThresholds() throws Exception {
        var frozen = plugin().freezeConfig(json.createObjectNode());
        assertEquals(50, frozen.path("energyRules").path("lowDailyPercent").asDouble());
        assertEquals("SUGGESTED_REFERENCE", frozen.path("energyRules").path("status").asText());
        assertThrows(RuntimeException.class, () -> plugin().freezeConfig(json.readTree(
                "{\"energyRules\":{\"lowDailyPercent\":200,\"highDailyPercent\":100}}")));
    }

    @Test void acceptsAllElevenGuideLabelsForManualAnnotation() throws Exception {
        for (String label : List.of("normal", "idle_zero", "partial_zero", "low_load", "high_load",
                "spike", "dip", "missing", "meter_fault", "shift_change", "holiday")) {
            var answer = (com.fasterxml.jackson.databind.node.ObjectNode) result();
            answer.remove("confidence");
            for (JsonNode window : answer.path("windows"))
                ((com.fasterxml.jackson.databind.node.ObjectNode) window).put("labelId", label);
            assertDoesNotThrow(() -> plugin().validateResult(spec, sample, Set.of(label), answer, true), label);
        }
    }

    @Test void csvExportsOneStationDayAndKeepsTypedWindowsAndNotes() throws Exception {
        var settings = new ImportSettings(temporary.toString(), 4194304, 2147483648L,
                8589934592L, 67108864L, 100000, 40000000L, 1000, "UTF-8", true);
        var storage = new ImportStorage(settings);
        UUID batch = UUID.randomUUID();
        Path directory = temporary.resolve(batch.toString()).resolve("samples");
        Files.createDirectories(directory);
        Files.writeString(directory.resolve(sample + ".bin"), """
            {"id":"T1","stationKey":"ST-test","enterpriseKey":"ENT-test","stationLevel":"device",
             "dateLocal":"2026-10-01","dailyKwh":300,"series":{"value":[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24]}}
            """);
        var store = new WorkflowStore(null, json);
        var categories = new TaskCategoryRegistry(List.of(new NativeTimeSeriesCategoryPlugin(null, store, storage)));
        var plugin = new EnergyStationDayPlugin(categories, store, storage, null);
        var row = new HashMap<String,Object>();
        row.put("batchId", batch); row.put("sampleId", sample); row.put("resultId", UUID.randomUUID());
        row.put("inputHash", ImportStorage.sha256(directory.resolve(sample + ".bin")));
        row.put("result", result()); row.put("labelDefinitions", json.readTree("[{\"id\":\"spike\",\"name\":\"异常尖峰\"}]"));
        var exported = plugin.export("energy-time-series-csv-zip", List.of(row));
        assertEquals("station-days.csv", exported.filename());
        assertTrue(new String(exported.bytes(), java.nio.charset.StandardCharsets.UTF_8).contains("全天及18时的判定依据"));
        String windows = new String(exported.sidecars().get("windows.csv"), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(windows.contains("DAY")); assertTrue(windows.contains("POINT"));
        assertTrue(windows.contains("86400000"));
        var manual = (com.fasterxml.jackson.databind.node.ObjectNode)result();
        manual.remove("confidence");
        row.put("result", manual);
        row.put("sourceKind", "HUMAN");
        var manualJsonl = plugin.export("energy-time-series-jsonl-zip", List.of(row));
        assertFalse(json.readTree(manualJsonl.bytes()).path("result").has("confidence"));
        var manualExport = plugin.export("energy-time-series-csv-zip", List.of(row));
        try (var csv = org.apache.commons.csv.CSVParser.parse(
                new String(manualExport.bytes(), java.nio.charset.StandardCharsets.UTF_8),
                org.apache.commons.csv.CSVFormat.DEFAULT.builder().setHeader().setSkipHeaderRecord(true).build())) {
            assertEquals("", csv.iterator().next().get("confidence"));
        }
        row.put("result", result());
        row.put("sourceKind", "AI");
        var modelJsonl = plugin.export("energy-time-series-jsonl-zip", List.of(row));
        assertEquals(.8, json.readTree(modelJsonl.bytes()).path("result").path("confidence").asDouble());
        var modelExport = plugin.export("energy-time-series-csv-zip", List.of(row));
        try (var csv = org.apache.commons.csv.CSVParser.parse(
                new String(modelExport.bytes(), java.nio.charset.StandardCharsets.UTF_8),
                org.apache.commons.csv.CSVFormat.DEFAULT.builder().setHeader().setSkipHeaderRecord(true).build())) {
            assertEquals("0.8", csv.iterator().next().get("confidence"));
        }
        var pointOnly = (com.fasterxml.jackson.databind.node.ObjectNode)result();
        ((com.fasterxml.jackson.databind.node.ArrayNode)pointOnly.path("windows")).remove(0);
        row.put("result", pointOnly);
        var pointExport = plugin.export("energy-time-series-csv-zip", List.of(row));
        try (var csv = org.apache.commons.csv.CSVParser.parse(
                new String(pointExport.bytes(), java.nio.charset.StandardCharsets.UTF_8),
                org.apache.commons.csv.CSVFormat.DEFAULT.builder().setHeader().setSkipHeaderRecord(true).build())) {
            var record = csv.iterator().next();
            assertEquals("", record.get("label"));
            assertEquals("", record.get("label_name"));
            assertTrue(record.get("label_detail").contains("POINT"));
        }
        Files.writeString(directory.resolve(sample + ".bin"), "{}");
        assertThrows(RuntimeException.class, () -> plugin.export("energy-time-series-csv-zip", List.of(row)));
    }
}
