package com.tss.labeling.plugins;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

class ImageClassificationExportTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    private ImageClassificationPlugin plugin() {
        return new ImageClassificationPlugin(new TaskCategoryRegistry(List.of(new ImageCategoryPlugin(null, null))));
    }

    private List<Map<String, Object>> sampleRows() {
        var row1 = new LinkedHashMap<String, Object>();
        row1.put("sampleId", UUID.randomUUID().toString());
        row1.put("sourcePath", "缺陷样本01.png");
        row1.put("specVersionId", UUID.randomUUID().toString());
        row1.put("resultId", UUID.randomUUID().toString());
        row1.put("result", JSON.createObjectNode().put("labelId", "lbl_stain"));
        row1.put("labelId", "lbl_stain");
        row1.put("label", "污渍,脏污");
        row1.put("sourceKind", "AI");

        var row2 = new LinkedHashMap<String, Object>();
        row2.put("sampleId", UUID.randomUUID().toString());
        row2.put("sourcePath", "IMG-06_format.bmp");
        row2.put("specVersionId", UUID.randomUUID().toString());
        row2.put("resultId", UUID.randomUUID().toString());
        row2.put("result", JSON.createObjectNode().put("labelId", "lbl_dent"));
        row2.put("labelId", "lbl_dent");
        row2.put("label", "\"凹陷\"");
        row2.put("sourceKind", "MANUAL");
        return List.of(row1, row2);
    }

    @Test
    void genericCsvIncludesUtf8BomCrlfAndChineseLabelColumn() {
        var data = plugin().export("CSV", sampleRows());
        assertEquals("tasks.csv", data.filename());
        byte[] bytes = data.bytes();
        assertTrue(bytes.length >= 3 && (bytes[0] & 0xFF) == 0xEF && (bytes[1] & 0xFF) == 0xBB && (bytes[2] & 0xFF) == 0xBF,
                "tasks.csv must start with UTF-8 BOM");
        String text = new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8);
        assertPureCrlf(text);
        String[] lines = text.split("\r\n");
        assertEquals(3, lines.length);
        assertTrue(lines[0].contains(",labelId,label,result,"));
        assertTrue(lines[1].contains("\"污渍,脏污\""));
        assertTrue(lines[2].contains("\"\"\"凹陷\"\"\""));
    }

    @Test
    void jsonAndJsonMinUsePrettyCrlfAndIncludeChineseLabel() throws Exception {
        var rows = sampleRows();

        var full = plugin().export("JSON", rows);
        assertEquals("tasks.json", full.filename());
        String fullText = new String(full.bytes(), StandardCharsets.UTF_8);
        assertPureCrlf(fullText);
        assertTrue(fullText.split("\r\n").length > 5, "tasks.json should be pretty-printed");
        var fullTree = JSON.readTree(fullText);
        assertEquals("污渍,脏污", fullTree.path("tasks").get(0).path("label").asText());

        var min = plugin().export("JSON_MIN", rows);
        assertEquals("tasks.min.json", min.filename());
        String minText = new String(min.bytes(), StandardCharsets.UTF_8);
        assertPureCrlf(minText);
        assertTrue(minText.split("\r\n").length > 5, "tasks.min.json should be pretty-printed");
        var minTree = JSON.readTree(minText);
        assertEquals("lbl_stain", minTree.path("tasks").get(0).path("labelId").asText());
        assertEquals("污渍,脏污", minTree.path("tasks").get(0).path("label").asText());
        assertEquals("\"凹陷\"", minTree.path("tasks").get(1).path("label").asText());
    }

    @Test
    void jsonlUsesWindowsCrlfAndValidSingleLineRecords() throws Exception {
        var data = plugin().export("JSONL", sampleRows());
        assertEquals("results.jsonl", data.filename());
        String text = new String(data.bytes(), StandardCharsets.UTF_8);
        assertPureCrlf(text);
        String[] lines = text.split("\r\n");
        assertEquals(2, lines.length);
        assertEquals("污渍,脏污", JSON.readTree(lines[0]).path("label").asText());
        assertEquals("\"凹陷\"", JSON.readTree(lines[1]).path("label").asText());
    }

    @Test
    void dedicatedClassificationCsvRemainsIntact() {
        var data = plugin().export("classification-csv-zip", sampleRows());
        assertEquals("results.csv", data.filename());
        byte[] bytes = data.bytes();
        assertTrue((bytes[0] & 0xFF) == 0xEF && (bytes[1] & 0xFF) == 0xBB && (bytes[2] & 0xFF) == 0xBF);
        String text = new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8);
        assertPureCrlf(text);
        assertTrue(text.contains("\"污渍,脏污\""));
    }

    private static void assertPureCrlf(String text) {
        assertTrue(text.contains("\r\n"), "Expected CRLF line endings");
        assertFalse(text.replace("\r\n", "").contains("\n"), "Found bare LF line ending");
    }
}
