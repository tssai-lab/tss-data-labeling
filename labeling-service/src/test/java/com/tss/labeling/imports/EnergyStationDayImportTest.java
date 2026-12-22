package com.tss.labeling.imports;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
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

    private static void write(ZipOutputStream zip, String name, String value) throws Exception {
        zip.putNextEntry(new ZipEntry(name));
        zip.write(value.getBytes(StandardCharsets.UTF_8));
        zip.closeEntry();
    }
}
