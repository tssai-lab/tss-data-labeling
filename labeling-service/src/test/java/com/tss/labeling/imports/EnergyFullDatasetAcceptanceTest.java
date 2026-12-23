package com.tss.labeling.imports;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.plugins.*;
import java.lang.management.ManagementFactory;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.zip.*;
import org.apache.commons.csv.CSVFormat;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** 使用原始全量数据验证解析及导出；模拟标签仅测试文件处理，不是模型答案。 */
class EnergyFullDatasetAcceptanceTest {
    @TempDir Path temporary;
    private final ObjectMapper json = new ObjectMapper();

    @Test void repeatedlyImportsAndExportsEveryStationDay() throws Exception {
        String location = System.getProperty("energy.dataset", "");
        Assumptions.assumeTrue(!location.isBlank(), "需显式提供原始数据目录");
        Path dataset = Path.of(location);
        var manifest = json.readTree(dataset.resolve("manifest.json").toFile());
        int expected = manifest.path("record_counts").path("daily").asInt();
        assertTrue(expected > 0);
        var settings = new ImportSettings(temporary.toString(), 4194304, 2147483648L,
                8589934592L, 67108864L, 100000, 40000000L, 1000, "UTF-8", true);
        var storage = new ImportStorage(settings);
        var importer = new EnergyStationDayImport(storage, settings, new NativeInputParser(json), json);
        UUID project = UUID.nameUUIDFromBytes("energy-full-dataset-acceptance".getBytes(StandardCharsets.UTF_8));
        Set<UUID> previous = null;
        var timings = new ArrayList<Map<String, Object>>();
        var rows = new ArrayList<Map<String, Object>>();
        int repeats = Integer.getInteger("energy.acceptance.repeats", 3);
        assertTrue(repeats >= 2 && repeats <= 10);
        String output = System.getProperty("energy.acceptance.output", "");
        Path directory = output.isBlank() ? temporary.resolve("report") : Path.of(output);
        Files.createDirectories(directory);
        try (var inputWriter = Files.newBufferedWriter(directory.resolve("inputs.jsonl"), StandardCharsets.UTF_8, StandardOpenOption.CREATE_NEW)) {
            for (int run = 0; run < repeats; run++) {
                UUID batch = UUID.randomUUID();
                try (var zip = new ZipOutputStream(Files.newOutputStream(storage.archive(batch)))) {
                    for (String file : List.of("manifest.json", "data/hourly.csv", "data/daily.csv", EnergyStationDayImport.SOURCE)) {
                        zip.putNextEntry(new ZipEntry("dataset/" + file));
                        Files.copy(dataset.resolve(file), zip);
                        zip.closeEntry();
                    }
                }
                long started = System.nanoTime();
                var parsed = importer.parse(batch, project);
                double seconds = (System.nanoTime() - started) / 1_000_000_000.0;
                assertEquals(expected, parsed.samples().size());
                Set<UUID> ids = new HashSet<>();
                Set<String> stationDays = new HashSet<>();
                for (var sample : parsed.samples()) {
                    assertTrue(ids.add(sample.id()));
                    Path inputFile = storage.sample(batch, sample.id());
                    JsonNode input = json.readTree(inputFile.toFile());
                    assertEquals(24, input.path("series").path("time").size());
                    assertEquals(24, input.path("series").path("value").size());
                    assertTrue(stationDays.add(input.path("stationKey").asText() + "@" + input.path("dateLocal").asText()));
                    if (run != 0) continue;
                    String hash = ImportStorage.sha256(inputFile);
                    inputWriter.write(json.writeValueAsString(Map.of("sampleId", sample.id(), "inputHash", hash, "energyInput", input)));
                    inputWriter.newLine();
                    var result = json.createObjectNode().put("schemaVersion", "1.0.0")
                            .put("notes", "LOAD_TEST_FIXTURE：仅验证文件处理，不是人工或AI标注结果").put("confidence", 0);
                    long start = input.path("series").path("time").get(0).asLong();
                    result.putArray("windows").addObject().put("id", "fixture-day").put("kind", "DAY")
                            .put("startTime", start).put("endTime", start + 86400000L).put("labelId", "normal");
                    var row = new HashMap<String, Object>();
                    row.put("sampleId", sample.id()); row.put("batchId", batch); row.put("inputHash", hash);
                    row.put("resultId", sample.id()); row.put("result", result); row.put("sourceKind", "TEST_FIXTURE");
                    row.put("labelDefinitions", json.readTree("[{\"id\":\"normal\",\"name\":\"正常生产\"}]"));
                    rows.add(row);
                }
                if (previous != null) assertEquals(previous, ids, "相同项目和数据重新解析的样本编号必须一致");
                previous = ids;
                timings.add(Map.of("run", run + 1, "seconds", seconds, "stationDays", ids.size()));
            }
        }
        var store = new WorkflowStore(null, json);
        var categories = new TaskCategoryRegistry(List.of(new NativeTimeSeriesCategoryPlugin(null, store, storage)));
        var plugin = new EnergyStationDayPlugin(categories, store, storage, importer);
        long started = System.nanoTime();
        var csv = plugin.export("energy-time-series-csv-zip", rows);
        try (var parser = CSVFormat.DEFAULT.builder().setHeader().setSkipHeaderRecord(true).build()
                .parse(new java.io.StringReader(new String(csv.bytes(), StandardCharsets.UTF_8)))) {
            int count = 0;
            for (var row : parser) { assertEquals("normal", row.get("label")); count++; }
            assertEquals(expected, count);
        }
        double csvSeconds = (System.nanoTime() - started) / 1_000_000_000.0;
        started = System.nanoTime();
        var jsonl = plugin.export("energy-time-series-jsonl-zip", rows);
        int count = 0;
        for (String line : new String(jsonl.bytes(), StandardCharsets.UTF_8).split("\n")) {
            assertEquals("TEST_FIXTURE", json.readTree(line).path("sourceKind").asText()); count++;
        }
        assertEquals(expected, count);
        double jsonlSeconds = (System.nanoTime() - started) / 1_000_000_000.0;
        var report = new LinkedHashMap<String, Object>();
        report.put("scope", "LOCAL_IMPORT_AND_EXPORT_CODEC_ONLY");
        report.put("containsMockResults", true);
        report.put("notCovered", List.of("数据库批量生成与发布", "浏览器全量预览", "队列并发与故障恢复", "真实模型调用与准确率", "确认结果筛选与ZIP交付"));
        report.put("stationDays", expected); report.put("imports", timings);
        report.put("csvExportSeconds", csvSeconds); report.put("jsonlExportSeconds", jsonlSeconds);
        report.put("csvBytes", csv.bytes().length); report.put("jsonlBytes", jsonl.bytes().length);
        report.put("heapLimitBytes", Runtime.getRuntime().maxMemory());
        report.put("sumPeakHeapPoolsBytesUpperBound", ManagementFactory.getMemoryPoolMXBeans().stream()
                .filter(pool -> pool.getType() == java.lang.management.MemoryType.HEAP)
                .mapToLong(pool -> pool.getPeakUsage().getUsed()).sum());
        Files.writeString(directory.resolve("local-load-report.json"), json.writerWithDefaultPrettyPrinter().writeValueAsString(report), StandardOpenOption.CREATE_NEW);
        System.out.println("ENERGY_FULL_DATASET_ACCEPTANCE " + json.writeValueAsString(report));
    }
}
