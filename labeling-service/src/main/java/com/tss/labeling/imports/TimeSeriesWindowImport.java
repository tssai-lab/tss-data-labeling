package com.tss.labeling.imports;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.tss.labeling.plugins.TaskPlugin.ImportFailure;
import java.io.IOException;
import java.nio.file.Files;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.apache.commons.compress.archivers.zip.ZipFile;
import org.springframework.stereotype.Component;

/** 将站点日能耗样例适配为时序窗口样本，其余时序任务 JSON 仍由大类导入器处理。 */
@Component
public class TimeSeriesWindowImport {
    private final EnergyArchiveParser energy;
    private final ImportStorage storage;
    private final NativeInputParser nativeInputs;
    private final ObjectMapper json;
    private final ImportSettings settings;

    public TimeSeriesWindowImport(EnergyArchiveParser energy, ImportStorage storage,
            NativeInputParser nativeInputs, ObjectMapper json, ImportSettings settings) {
        this.energy = energy;
        this.storage = storage;
        this.nativeInputs = nativeInputs;
        this.json = json;
        this.settings = settings;
    }

    public boolean accepts(UUID batch) throws IOException {
        try (var zip = ZipFile.builder().setPath(storage.archive(batch))
                .setCharset(settings.zipEncoding()).get()) {
            return zip.getEntry(EnergyArchiveParser.SOURCE) != null;
        }
    }

    public ArchiveParser.ParsedArchive parse(UUID batch, UUID project) throws IOException {
        ArchiveParser.ParsedArchive imported;
        try {
            imported = energy.parse(batch, project, true);
        } catch (EnergyArchiveParser.Invalid failure) {
            throw new ImportFailure(failure.code, EnergyArchiveParser.SOURCE,
                    failure.row, failure.field, failure.getMessage());
        }
        List<ArchiveParser.ParsedSample> samples = new ArrayList<>();
        for (var source : imported.samples()) {
            Map<?, ?> input = source.metadata();
            Map<?, ?> payload = (Map<?, ?>) input.get("payload");
            Map<?, ?> series = (Map<?, ?>) payload.get("series");
            var task = json.createObjectNode();
            var data = task.putObject("data");
            var window = data.putObject("series");
            var times = window.putArray("time");
            var readings = window.putArray("value");
            List<?> values = (List<?>) series.get("values");
            long start = OffsetDateTime.parse((String) series.get("start")).toInstant().toEpochMilli();
            for (int hour = 0; hour < values.size(); hour++) {
                times.add(start + hour * 3_600_000L);
                Object value = values.get(hour);
                if (value == null) readings.addNull();
                else readings.add(((Number) value).doubleValue());
            }
            data.put("stationKey", (String) payload.get("stationKey"));
            data.put("enterpriseKey", (String) payload.get("enterpriseKey"));
            data.put("stationLevel", (String) payload.get("stationLevel"));
            data.put("dateLocal", (String) payload.get("dateLocal"));
            Object daily = payload.get("dailyKwh");
            if (daily == null) data.putNull("dailyKwh");
            else data.put("dailyKwh", ((Number) daily).doubleValue());
            Map<?, ?> origin = (Map<?, ?>) input.get("source");
            task.put("id", (String) origin.get("sourceTaskId"));
            task.putObject("meta")
                    .put("displayName", payload.get("stationKey") + " · " + payload.get("dateLocal"))
                    .put("datasetVersion", (String) origin.get("datasetVersion"));
            var target = storage.sampleDirectory(batch).resolve(source.id() + ".bin");
            nativeInputs.writeTask(target, task);
            long bytes = Files.size(target);
            Map<String, Object> metadata = new LinkedHashMap<>(nativeInputs.metadata(task, bytes));
            metadata.put("sourceTaskId", origin.get("sourceTaskId"));
            metadata.put("datasetVersion", origin.get("datasetVersion"));
            samples.add(new ArchiveParser.ParsedSample(source.id(), source.sourcePath(),
                    batch + "/samples/" + source.id() + ".bin", ImportStorage.sha256(target),
                    "application/json", metadata));
        }
        return new ArchiveParser.ParsedArchive(samples, List.of(), List.of(), 0);
    }
}
