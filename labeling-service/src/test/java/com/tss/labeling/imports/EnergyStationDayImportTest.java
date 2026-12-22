package com.tss.labeling.imports;

import static org.junit.jupiter.api.Assertions.*;
import static com.tss.labeling.imports.EnergyStationDayImport.SOURCE;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import java.util.List;
import java.util.Map;
import com.tss.labeling.plugins.TaskPlugin.ImportFailure;
import com.tss.labeling.plugins.EnergyStationDayPlugin;
import com.tss.labeling.plugins.NativeTimeSeriesCategoryPlugin;
import com.tss.labeling.plugins.TaskCategoryRegistry;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class EnergyStationDayImportTest {
    @TempDir Path temporary;
    private final ObjectMapper json = new ObjectMapper();

    private ImportSettings settings() {
        return new ImportSettings(temporary.toString(), 4194304, 2147483648L,
                8589934592L, 67108864L, 100000, 40000000L, 1000, "UTF-8", true);
    }

    @Test
    void computesPastOnlyBaselinesAndKeepsSingleHourFaults() throws Exception {
        var storage = new ImportStorage(settings());
        UUID batch = UUID.randomUUID();
        var hourly = new StringBuilder("station_key,enterprise_key,station_level,date_local,hour_local,timestamp_local,value_kwh\n");
        var daily = new StringBuilder("station_key,enterprise_key,station_level,date_local,value_kwh\n");
        var first = java.time.LocalDate.of(2026, 9, 1);
        for (int index = 0; index < 32; index++) {
            var day = first.plusDays(index);
            for (int hour = 0; hour < 24; hour++) {
                double value = index == 30 && hour == 5 ? -1 : index == 31 ? 9999 : 10;
                hourly.append("ST-0001,ENT-001,device,").append(day).append(',').append(hour).append(',')
                        .append(day.atTime(hour, 0).atOffset(java.time.ZoneOffset.ofHours(8))).append(',').append(value).append('\n');
            }
            daily.append("ST-0001,ENT-001,device,").append(day).append(',').append(index == 31 ? 9999 : 240).append('\n');
        }
        try (var zip = new ZipOutputStream(Files.newOutputStream(storage.archive(batch)))) {
            write(zip, "dataset/manifest.json", "{\"name\":\"energy\",\"version\":\"test\"}");
            write(zip, "dataset/data/hourly.csv", hourly.toString());
            write(zip, "dataset/data/daily.csv", daily.toString());
        }
        var importer = new EnergyStationDayImport(storage, settings(), new NativeInputParser(json), json);
        assertTrue(importer.accepts(batch));
        var parsed = importer.parse(batch, UUID.randomUUID());
        assertEquals(32, parsed.samples().size());
        var firstTask = json.readTree(storage.sample(batch, parsed.samples().get(0).id()).toFile());
        assertEquals("INSUFFICIENT_HISTORY", firstTask.path("historySummary").path("status").asText());
        var task = json.readTree(storage.sample(batch, parsed.samples().get(30).id()).toFile());
        assertEquals("READY", task.path("historySummary").path("status").asText());
        assertEquals(10, task.path("historySummary").path("hourlyP99").asDouble());
        assertEquals(240, task.path("historySummary").path("dailyMedian").asDouble());
        assertEquals(-1, task.path("series").path("value").get(5).asDouble());
        assertEquals(86400000, task.path("dayEnd").asLong() - task.path("dayStart").asLong());
    }

    @Test
    void importsAllProvidedStationDaysWithoutDuplicatingSampleTasks() throws Exception {
        String location = System.getProperty("energy.dataset", "");
        Assumptions.assumeTrue(!location.isBlank());
        Path dataset = Path.of(location);
        var storage = new ImportStorage(settings());
        UUID batch = UUID.randomUUID();
        try (var zip = new ZipOutputStream(Files.newOutputStream(storage.archive(batch)))) {
            for (String file : new String[]{"manifest.json", "data/hourly.csv", "data/daily.csv", EnergyStationDayImport.SOURCE}) {
                zip.putNextEntry(new ZipEntry("dataset/" + file));
                Files.copy(dataset.resolve(file), zip);
                zip.closeEntry();
            }
        }
        var importer = new EnergyStationDayImport(storage, settings(), new NativeInputParser(json), json);
        var parsed = importer.parse(batch, UUID.randomUUID());
        assertEquals(23177, parsed.samples().size());
        assertEquals(23177, parsed.samples().stream().map(ArchiveParser.ParsedSample::id).distinct().count());
        var first = json.readTree(storage.sample(batch, parsed.samples().get(0).id()).toFile());
        assertEquals(24, first.path("series").path("time").size());
        assertEquals("STATION_DAYS", first.path("meta").path("importMode").asText());
    }

    @Test
    void fullRawDataDoesNotRequireSampleTasksOrAnnotationColumns() throws Exception {
        var storage = new ImportStorage(settings());
        UUID batch = rawArchive(storage, "", "", "");
        var importer = new EnergyStationDayImport(storage, settings(), new NativeInputParser(json), json);
        var parsed = importer.parse(batch, UUID.randomUUID());
        assertEquals(1, parsed.samples().size());
        var task = json.readTree(storage.sample(batch, parsed.samples().get(0).id()).toFile());
        assertEquals(24, task.path("series").path("time").size());
        assertFalse(task.has("label"));
        assertFalse(task.has("annotations"));
    }

    @Test
    void rejectsExistingAnnotationsInHourlyDailyAndSampleData() throws Exception {
        var storage = new ImportStorage(settings());
        var importer = new EnergyStationDayImport(storage, settings(), new NativeInputParser(json), json);
        for (String file : List.of("data/hourly.csv", "data/daily.csv", EnergyStationDayImport.SOURCE)) {
            for (String field : List.of("label", "label_detail", "point_labels", "annotator", "confidence", "notes")) {
                UUID batch = rawArchive(storage, file, field, field.equals("confidence") ? "0.8" : "已有标注");
                var failure = assertThrows(ImportFailure.class, () -> importer.parse(batch, UUID.randomUUID()));
                assertEquals("INVALID_ENERGY_INPUT", failure.code);
                assertEquals(file, failure.sourcePath);
                assertEquals(field, failure.field);
                assertTrue(failure.getMessage().contains("未标注"));
                assertFalse(Files.exists(temporary.resolve(batch.toString()).resolve("samples")));
            }
        }
    }

    @Test
    void blankAnnotationColumnsRemainValidUnannotatedData() throws Exception {
        var storage = new ImportStorage(settings());
        var importer = new EnergyStationDayImport(storage, settings(), new NativeInputParser(json), json);
        for (String file : List.of("data/hourly.csv", "data/daily.csv", EnergyStationDayImport.SOURCE)) {
            UUID batch = rawArchive(storage, file, "label", " ");
            assertEquals(1, importer.parse(batch, UUID.randomUUID()).samples().size());
        }
    }

    @Test
    void reportsSpecificLayoutFailuresThroughTheTaskPlugin() throws Exception {
        var storage = new ImportStorage(settings());
        var importer = new EnergyStationDayImport(storage, settings(), new NativeInputParser(json), json);
        var categories = new TaskCategoryRegistry(List.of(new NativeTimeSeriesCategoryPlugin(null, null, null)));
        var plugin = new EnergyStationDayPlugin(categories, null, storage, importer);
        var cases = List.of(
                Map.entry(Map.of(SOURCE, "task_id\n"), "缺少数据清单"),
                Map.entry(Map.of("manifest.json", "{}"), "未找到站点日能耗数据表"),
                Map.entry(Map.of("dataset/manifest.json", "{}", SOURCE, "task_id\n"), "不在同一数据集目录"),
                Map.entry(Map.of("manifest.json", "{}", "data/hourly.csv", "value_kwh\n", SOURCE, "task_id\n"), "缺少日表"),
                Map.entry(Map.of("manifest.json", "{}", "data/daily.csv", "value_kwh\n"), "缺少小时表"),
                Map.entry(Map.of("dataset/manifest.json", "{}", "dataset/data/daily.csv", "value_kwh\n",
                        "data/hourly.csv", "value_kwh\n"), "小时表目录不匹配"),
                Map.entry(Map.of("one/manifest.json", "{}", "one/" + SOURCE, "task_id\n",
                        "two/manifest.json", "{}", "two/" + SOURCE, "task_id\n"), "只能包含一份站点日能耗数据集"));
        for (var entry : cases) {
            UUID batch = archive(storage, entry.getKey());
            var failure = assertThrows(ImportFailure.class, () -> plugin.parseArchive(batch, UUID.randomUUID()));
            assertEquals("INVALID_ENERGY_INPUT", failure.code);
            assertTrue(failure.getMessage().contains(entry.getValue()), failure.getMessage());
            assertFalse(failure.sourcePath.isBlank());
            assertFalse(failure.field.isBlank());
        }
    }

    @Test
    void distinguishesInvalidManifestJsonFromMissingVersion() throws Exception {
        var storage = new ImportStorage(settings());
        var importer = new EnergyStationDayImport(storage, settings(), new NativeInputParser(json), json);
        var cases = Map.of("{invalid", "不是有效JSON", "[]", "必须是JSON对象", "null", "必须是JSON对象",
                "{}", "缺少有效数据版本", "{\"datasetVersion\":\"" + "x".repeat(201) + "\"}", "不能超过200");
        for (var entry : cases.entrySet()) {
            UUID batch = archive(storage, Map.of("manifest.json", entry.getKey(),
                    "data/hourly.csv", "", "data/daily.csv", ""));
            var failure = assertThrows(ImportFailure.class, () -> importer.parse(batch, UUID.randomUUID()));
            assertEquals("manifest.json", failure.sourcePath);
            assertTrue(failure.getMessage().contains(entry.getValue()), failure.getMessage());
        }
    }

    @Test
    void locatesCsvHeaderAndDataErrorsInsteadOfReportingArchiveReadFailure() throws Exception {
        var storage = new ImportStorage(settings());
        var importer = new EnergyStationDayImport(storage, settings(), new NativeInputParser(json), json);
        String header = "station_key,enterprise_key,station_level,date_local,hour_local,timestamp_local,value_kwh\n";
        var cases = List.of(
                Map.entry("station_key\nST-1\n", "缺少必需列"),
                Map.entry("station_key,station_key\nST-1,ST-1\n", "CSV表头无法解析"),
                Map.entry(header + "ST-1,ENT-1\n", "CSV列数与表头不一致"),
                Map.entry(header + "ST-1,ENT-1,device,2026-10-01,0,2026-10-01T00:00:00+08:00,\"unfinished\n", "CSV行无法解析"));
        for (var entry : cases) {
            UUID batch = archive(storage, Map.of("manifest.json", "{\"datasetVersion\":\"test\"}",
                    "data/hourly.csv", entry.getKey(), "data/daily.csv", ""));
            var failure = assertThrows(ImportFailure.class, () -> importer.parse(batch, UUID.randomUUID()));
            assertEquals("data/hourly.csv", failure.sourcePath);
            assertTrue(failure.sourceRow > 0, failure.getMessage());
            assertTrue(failure.getMessage().contains(entry.getValue()), failure.getMessage());
        }
    }

    private static UUID archive(ImportStorage storage, Map<String, String> files) throws Exception {
        UUID batch = UUID.randomUUID();
        try (var zip = new ZipOutputStream(Files.newOutputStream(storage.archive(batch)))) {
            for (var entry : files.entrySet()) write(zip, entry.getKey(), entry.getValue());
        }
        return batch;
    }

    private UUID rawArchive(ImportStorage storage, String annotatedFile, String field, String value) throws Exception {
        UUID batch = UUID.randomUUID();
        var hourly = new StringBuilder("station_key,enterprise_key,station_level,date_local,hour_local,timestamp_local,value_kwh");
        if (annotatedFile.equals("data/hourly.csv")) hourly.append(',').append(field);
        hourly.append('\n');
        for (int hour = 0; hour < 24; hour++) {
            hourly.append("ST-1,ENT-1,device,2026-10-01,").append(hour).append(',')
                    .append(java.time.LocalDate.of(2026, 10, 1).atTime(hour, 0).atOffset(java.time.ZoneOffset.ofHours(8)))
                    .append(",1");
            if (annotatedFile.equals("data/hourly.csv")) hourly.append(',').append(value);
            hourly.append('\n');
        }
        var daily = new StringBuilder("station_key,enterprise_key,station_level,date_local,value_kwh");
        if (annotatedFile.equals("data/daily.csv")) daily.append(',').append(field);
        daily.append("\nST-1,ENT-1,device,2026-10-01,24");
        if (annotatedFile.equals("data/daily.csv")) daily.append(',').append(value);
        daily.append('\n');
        try (var zip = new ZipOutputStream(Files.newOutputStream(storage.archive(batch)))) {
            write(zip, "dataset/manifest.json", "{\"datasetVersion\":\"unannotated-test\"}");
            write(zip, "dataset/data/hourly.csv", hourly.toString());
            write(zip, "dataset/data/daily.csv", daily.toString());
            if (annotatedFile.equals(EnergyStationDayImport.SOURCE)) {
                var header = new StringBuilder("task_id,station_key,enterprise_key,station_level,date_local,daily_kwh");
                var row = new StringBuilder("task-1,ST-1,ENT-1,device,2026-10-01,24");
                for (int hour = 0; hour < 24; hour++) { header.append(String.format(",h%02d", hour)); row.append(",1"); }
                write(zip, "dataset/" + EnergyStationDayImport.SOURCE, header + "," + field + "\n" + row + "," + value + "\n");
            }
        }
        return batch;
    }

    private static void write(ZipOutputStream zip, String name, String value) throws Exception {
        zip.putNextEntry(new ZipEntry(name));
        zip.write(value.getBytes(StandardCharsets.UTF_8));
        zip.closeEntry();
    }
}
