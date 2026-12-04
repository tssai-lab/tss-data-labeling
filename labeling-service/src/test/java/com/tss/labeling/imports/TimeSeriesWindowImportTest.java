package com.tss.labeling.imports;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.plugins.TaskCategoryRegistry;
import com.tss.labeling.plugins.TimeSeriesCategoryPlugin;
import com.tss.labeling.plugins.TimeSeriesWindowPlugin;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.io.TempDir;

class TimeSeriesWindowImportTest {
    @TempDir Path temporary;

    @Test
    void convertsEnergyRowsIntoIndependentNativeTimeSeriesTasks() throws Exception {
        var settings = new ImportSettings(temporary.toString(), 4194304, 2147483648L,
                8589934592L, 67108864L, 100000, 40000000L, 1000, "UTF-8", true);
        var storage = new ImportStorage(settings);
        var json = new ObjectMapper();
        var batch = UUID.randomUUID();
        var source = new StringBuilder("task_id,station_key,enterprise_key,station_level,date_local,daily_kwh");
        for (int hour = 0; hour < 24; hour++) source.append(",h").append(String.format("%02d", hour));
        source.append('\n');
        for (int row = 1; row <= 2; row++) {
            source.append("task-").append(row).append(",station-").append(row)
                    .append(",enterprise-1,device,2026-09-01,23");
            for (int hour = 0; hour < 24; hour++) source.append(hour == 3 && row == 2 ? "," : ",1");
            source.append('\n');
        }
        try (var zip = new ZipOutputStream(Files.newOutputStream(storage.archive(batch)))) {
            zip.putNextEntry(new ZipEntry("manifest.json"));
            zip.write("{\"datasetVersion\":\"test-v1\"}".getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
            zip.putNextEntry(new ZipEntry(EnergyArchiveParser.SOURCE));
            zip.write(source.toString().getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        var importer = new TimeSeriesWindowImport(new EnergyArchiveParser(settings, storage, json),
                storage, new NativeInputParser(json), json, settings);
        assertTrue(importer.accepts(batch));
        var parsed = importer.parse(batch, UUID.randomUUID());
        assertEquals(2, parsed.samples().size());
        assertEquals(0, parsed.errorCount());
        assertEquals("label-studio-task-v1", parsed.samples().get(0).metadata().get("inputFormat"));
        var first = json.readTree(storage.sample(batch, parsed.samples().get(0).id()).toFile());
        var second = json.readTree(storage.sample(batch, parsed.samples().get(1).id()).toFile());
        assertEquals(24, first.path("data").path("series").path("time").size());
        assertEquals(24, first.path("data").path("series").path("value").size());
        assertEquals("station-1", first.path("data").path("stationKey").asText());
        assertTrue(second.path("data").path("series").path("value").get(3).isNull());
        assertFalse(first.has("annotations"));
        var categories = new TaskCategoryRegistry(java.util.List.of(
                new TimeSeriesCategoryPlugin(null, null, null)));
        var plugin = new TimeSeriesWindowPlugin(categories, new WorkflowStore(null, json),
                null, importer, storage);
        plugin.validateImport(UUID.randomUUID(), parsed);
        Files.writeString(storage.sample(batch, parsed.samples().get(1).id()),
                "{\"data\":{\"series\":{\"time\":[1,1],\"value\":[1,2]}}}");
        assertThrows(TimeSeriesWindowPlugin.ImportFailure.class,
                () -> plugin.validateImport(UUID.randomUUID(), parsed));
    }

    @Test
    void convertsProvidedEnergyDatasetWhenAvailable() throws Exception {
        String location = System.getProperty("energy.dataset", "");
        Assumptions.assumeTrue(!location.isBlank());
        Path dataset = Path.of(location);
        var settings = new ImportSettings(temporary.toString(), 4194304, 2147483648L,
                8589934592L, 67108864L, 100000, 40000000L, 1000, "UTF-8", true);
        var storage = new ImportStorage(settings);
        var json = new ObjectMapper();
        var batch = UUID.randomUUID();
        try (var zip = new ZipOutputStream(Files.newOutputStream(storage.archive(batch)))) {
            for (String file : new String[] {"manifest.json", EnergyArchiveParser.SOURCE}) {
                zip.putNextEntry(new ZipEntry(file));
                Files.copy(dataset.resolve(file), zip);
                zip.closeEntry();
            }
        }
        var importer = new TimeSeriesWindowImport(new EnergyArchiveParser(settings, storage, json),
                storage, new NativeInputParser(json), json, settings);
        var parsed = importer.parse(batch, UUID.randomUUID());
        assertEquals(2000, parsed.samples().size());
        assertEquals(0, parsed.errorCount());
        var first = json.readTree(storage.sample(batch, parsed.samples().get(0).id()).toFile());
        assertEquals(24, first.path("data").path("series").path("time").size());
        var categories = new TaskCategoryRegistry(java.util.List.of(
                new TimeSeriesCategoryPlugin(null, null, null)));
        new TimeSeriesWindowPlugin(categories, new WorkflowStore(null, json),
                null, importer, storage).validateImport(UUID.randomUUID(), parsed);
    }
}
