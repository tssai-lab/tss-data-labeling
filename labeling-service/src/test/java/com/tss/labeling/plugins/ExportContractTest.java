package com.tss.labeling.plugins;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.tss.labeling.common.WorkflowStore;
import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ExportContractTest {
    private final ObjectMapper json = new ObjectMapper();

    @Test void imageJsonlPreservesIndependentRecordsUnicodeAndNewlines() throws Exception {
        var image = new ImageClassificationPlugin(new TaskCategoryRegistry(List.of(new ImageCategoryPlugin(null, null))));
        var first = new LinkedHashMap<String, Object>();
        first.put("sampleId", "a"); first.put("result", json.readTree("{\"labelId\":\"good\"}"));
        first.put("sourcePath", "目录/换行\\n图片.png"); first.put("updated_at", "2026-12-06 08:00:00+08:00");
        var spec = new HashMap<String, Object>();
        spec.put("labels", json.readTree("[{\"id\":\"good\",\"name\":\"合格\"}]"));
        spec.put("templateId", "image-classification"); spec.put("templateVersion", "1.0.0");
        ExportContract.enrich(first, spec, OffsetDateTime.parse("2026-12-06T09:00:00+08:00"));
        var rows = List.of(first, Map.<String, Object>of("sampleId", "b", "result", json.createObjectNode()));
        assertTrue(image.exportFormats().contains("JSONL"));
        var output = image.export("JSONL", rows);
        assertEquals("results.jsonl", output.filename());
        var lines = new String(output.bytes(), StandardCharsets.UTF_8).lines().toList();
        assertEquals(2, lines.size());
        var record = json.readTree(lines.get(0));
        assertEquals("合格", record.path("label").asText());
        assertEquals("1.0.0", record.path("exportContractVersion").asText());
        assertEquals(first.get("result"), record.path("annotations"));
        assertEquals("2026-12-06T00:00:00Z", record.path("reviewedAt").asText());
        assertEquals("2026-12-06T01:00:00Z", record.path("exportedAt").asText());
        assertTrue(record.path("submittedAt").isNull());
        assertTrue(json.readTree(lines.get(1)).path("result").isEmpty());
        assertNull(ExportContract.timestamp("2026-12-06 08:00:00"));
        assertEquals("\"'=SUM(1,\n2)\"", ExportContract.csvCell("=SUM(1,\n2)"));
        var multi = new ImageMultilabelPlugin(new TaskCategoryRegistry(List.of(new ImageCategoryPlugin(null, null))));
        assertTrue(multi.exportFormats().contains("JSONL"));
    }

    @Test void windowCsvFlattensIntervalsPreservesEmptySamplesAndEscapesText() throws Exception {
        var store = new WorkflowStore(null, json);
        var categories = new TaskCategoryRegistry(List.of(new NativeTimeSeriesCategoryPlugin(null, store, null)));
        var plugin = new TimeSeriesWindowPlugin(categories, store, null, null);
        var windows = json.readTree("{\"schemaVersion\":\"2.0.0\",\"windows\":[{\"id\":\"w1\",\"startTime\":1000,\"endTime\":2000,\"labelId\":\"fault\"},{\"id\":\"w2\",\"startTime\":2000,\"endTime\":3000,\"labelId\":\"fault\"}]}");
        var rows = List.of(Map.<String,Object>of("sampleId", "a", "sourcePath", "=危险,路径.csv", "result", windows,
                "labelDefinitions", json.readTree("[{\"id\":\"fault\",\"name\":\"异常\"}]")),
                Map.<String,Object>of("sampleId", "empty", "result", json.readTree("{\"schemaVersion\":\"2.0.0\",\"windows\":[]}")));
        assertTrue(plugin.exportFormats().contains("time-series-window-csv-zip"));
        var csv = plugin.export("time-series-window-csv-zip", rows);
        assertEquals("windows.csv", csv.filename());
        String content = new String(csv.bytes(), StandardCharsets.UTF_8);
        assertEquals(4, content.lines().count());
        assertTrue(content.contains("\"1000\",\"2000\",\"unix-milliseconds\",\"fault\",\"异常\""));
        assertTrue(content.contains("\"'=危险,路径.csv\""));
        assertTrue(content.contains("\"empty\""));
        assertThrows(RuntimeException.class, () -> plugin.export("unsupported", rows));
    }
}
