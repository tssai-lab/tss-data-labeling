package com.tss.labeling.plugins;

import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.imports.ArchiveParser;
import com.tss.labeling.imports.ImportStorage;
import com.tss.labeling.imports.TimeSeriesWindowImport;
import com.fasterxml.jackson.databind.JsonNode;
import java.io.IOException;
import java.util.Set;
import java.util.List;
import java.util.Map;
import java.util.StringJoiner;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.UUID;

/** 时序窗口标注方式复用时序数据大类读取器，并接入站点日数据适配器。 */
public class TimeSeriesWindowPlugin extends NativeTaskPlugin {
    private final TimeSeriesWindowImport energyImport;
    private final ImportStorage storage;
    private final WorkflowStore store;
    private final String inputFormat;
    private final String categoryVersion;
    private final String resultSchemaVersion;

    public TimeSeriesWindowPlugin(TaskCategoryRegistry categories, WorkflowStore store,
            TimeSeriesWindowImport energyImport, ImportStorage storage) {
        super(new Descriptor("time-series-window", "2.0.0", "时序窗口标注", "TIME_SERIES",
                        "time-series-window-input-v2", "time-series-window-v2", "time-series-window-input@2.0.0",
                        "time-series-window-result@2.0.0", "time-series-window-editor", true, true,
                        new Capabilities(true, true, true, true, true)),
                categories, store, "time-series", "2.0.0");
        this.energyImport = energyImport;
        this.storage = storage;
        this.store = store;
        this.inputFormat = "time-series-window-input-v2";
        this.categoryVersion = "2.0.0";
        this.resultSchemaVersion = "2.0.0";
    }

    @Override
    public Set<String> exportFormats() {
        return Set.of("time-series-window-jsonl-zip", "time-series-window-csv-zip");
    }

    @Override
    public ExportData export(String format, List<Map<String, Object>> rows) {
        if (!"time-series-window-csv-zip".equals(format)) return super.export(format, rows);
        var csv = new StringBuilder("\uFEFFsampleId,sourcePath,batchId,inputHash,specVersionId,resultId,windowId,startTime,endTime,timeUnit,labelId,label,annotator,reviewer,submittedAt,reviewedAt,exportedAt,modelVersion\r\n");
        for (var row : rows) {
            JsonNode windows = ((JsonNode) row.get("result")).path("windows");
            // 空结果也保留样本行，不能在展平窗口时丢失已确认的无标注样本。
            int count = Math.max(1, windows.size());
            for (int index = 0; index < count; index++) {
                var values = new java.util.ArrayList<Object>();
                for (String field : List.of("sampleId", "sourcePath", "batchId", "inputHash", "specVersionId", "resultId")) values.add(row.get(field));
                var window = windows.path(index);
                values.add(window.path("id").asText(""));
                values.add(window.path("startTime").asText(""));
                values.add(window.path("endTime").asText(""));
                values.add("unix-milliseconds");
                String label = window.path("labelId").asText("");
                values.add(label);
                values.add(ExportContract.labelName((JsonNode) row.get("labelDefinitions"), label));
                for (String field : List.of("annotator", "reviewer", "submittedAt", "reviewedAt", "exportedAt", "modelVersion")) values.add(row.get(field));
                var line = new StringJoiner(",");
                values.forEach(value -> line.add(ExportContract.csvCell(value)));
                csv.append(line).append("\r\n");
            }
        }
        return new ExportData("windows.csv", csv.toString().getBytes(StandardCharsets.UTF_8));
    }

    @Override
    public ArchiveParser.ParsedArchive parseArchive(UUID batch, UUID project) throws IOException {
        return energyImport.accepts(batch) ? energyImport.parse(batch, project)
                : super.parseArchive(batch, project);
    }

    @Override
    public void validateImport(UUID project, ArchiveParser.ParsedArchive archive) {
        // 原始 CSV 可以先作为资源导入，之后再通过字段映射生成时序任务样本。
        if (archive.samples().isEmpty()) return;
        for (var sample : archive.samples()) {
            Boolean alreadyImported = store.db == null ? false : store.db.queryForObject(
                    "SELECT EXISTS(SELECT 1 FROM sample WHERE project_id=? AND id=? UNION ALL SELECT 1 FROM input_resource WHERE project_id=? AND id=?)",
                    Boolean.class, project, sample.id(), project, sample.id());
            if (Boolean.TRUE.equals(alreadyImported))
                throw new ImportFailure("DUPLICATE_TIME_SERIES_SAMPLE", sample.sourcePath(), 0,
                        "sampleId", "该时序样本已导入或已在待选预览中，请继续已有批次");
            if (!"application/json".equals(sample.mediaType()))
                throw new ImportFailure("INVALID_TIME_SERIES_WINDOW", sample.sourcePath(), 0,
                        "series", "时序窗口任务必须是 JSON");
            try {
                var task = store.json.readTree(Files.readString(storage.sample(
                        UUID.fromString(sample.storageKey().split("/")[0]), sample.id())));
                var series = task.path("series");
                var times = series.path("time");
                var values = series.path("value");
                if (!times.isArray() || !values.isArray() || times.size() < 2
                        || times.size() > 50000 || values.size() != times.size()) invalid(sample);
                long previous = Long.MIN_VALUE;
                for (int i = 0; i < times.size(); i++) {
                    var time = times.get(i);
                    var value = values.get(i);
                    if (!time.isIntegralNumber() || !time.canConvertToLong()
                            || time.longValue() <= previous
                            || !(value.isNull() || (value.isNumber() && Double.isFinite(value.doubleValue()))))
                        invalid(sample);
                    previous = time.longValue();
                }
            } catch (IOException | IllegalArgumentException failure) {
                invalid(sample);
            }
        }
    }

    private static void invalid(ArchiveParser.ParsedSample sample) {
        throw new ImportFailure("INVALID_TIME_SERIES_WINDOW", sample.sourcePath(), 0,
                "series", "时序窗口需要严格递增的毫秒时间轴和对应的数值列");
    }

    @Override
    public void validateResult(UUID spec, UUID sample, Set<String> labels, JsonNode result, boolean done) {
        JsonNode value = result;
        if (value == null || !value.isObject() || !value.path("schemaVersion").asText().equals(resultSchemaVersion)
                || !value.path("windows").isArray() || value.path("windows").size() > 10000)
            throw com.tss.labeling.common.WorkflowStore.error(422, "INVALID_TIME_SERIES_WINDOW_RESULT", "时序窗口结果结构无效");
        var windows = value.path("windows");
        if (done && windows.isEmpty() && !Boolean.TRUE.equals(store.db.queryForObject(
                "SELECT COALESCE((editor_config#>>'{completion,allowEmpty}')::boolean,false) FROM spec_version WHERE id=?", Boolean.class, spec)))
            throw com.tss.labeling.common.WorkflowStore.error(422, "EMPTY_RESULT_NOT_ALLOWED", "完成标注至少需要一个时间窗口");
        UUID project = store.db.queryForObject("SELECT project_id FROM sample WHERE id=?", UUID.class, sample);
        var task = readInput(project, sample, "");
        var times = task.path("series").path("time");
        var ids = new java.util.HashSet<String>();
        var allowedTimes = new java.util.HashSet<Long>();
        for (JsonNode time : times) allowedTimes.add(time.asLong(Long.MIN_VALUE));
        for (JsonNode window : windows) {
            var startNode = window.path("startTime");
            var endNode = window.path("endTime");
            if (!window.isObject() || !startNode.isIntegralNumber() || !startNode.canConvertToLong()
                    || !endNode.isIntegralNumber() || !endNode.canConvertToLong())
                throw com.tss.labeling.common.WorkflowStore.error(422, "INVALID_TIME_SERIES_WINDOW_RESULT", "窗口时间必须是毫秒时间戳");
            long start = startNode.longValue();
            long end = endNode.longValue();
            String label = window.path("labelId").asText("");
            String id = window.path("id").asText("");
            if (start >= end || id.isBlank() || !ids.add(id) || !labels.contains(label)
                    || !allowedTimes.contains(start) || !allowedTimes.contains(end))
                throw com.tss.labeling.common.WorkflowStore.error(422, "INVALID_TIME_SERIES_WINDOW_RESULT", "时间窗口必须使用样本时间轴上的递增边界和有效标签");
        }
    }
}
