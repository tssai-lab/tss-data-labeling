package com.tss.labeling.plugins;

import static com.tss.labeling.common.WorkflowStore.error;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.imports.*;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;

/** 能耗时序第一版，整日主标签、异常点和区间共用唯一结果契约。 */
public class EnergyStationDayPlugin extends NativeTaskPlugin {
    private final WorkflowStore store;
    private final ImportStorage storage;
    private final EnergyStationDayImport importer;

    public EnergyStationDayPlugin(TaskCategoryRegistry categories, WorkflowStore store,
            ImportStorage storage, EnergyStationDayImport importer) {
        super(binding(), categories, store, "time-series", "1.0.0");
        this.store = store;
        this.storage = storage;
        this.importer = importer;
    }

    private static Descriptor binding() {
        return new Descriptor("energy-time-series", "1.0.0", "站点日能耗标注", "TIME_SERIES",
                "energy-time-series-input-v1", "energy-time-series-v1", "energy-time-series-input@1.0.0",
                "energy-time-series-result@1.0.0", "time-series-window-editor", true, true,
                new Capabilities(true, true, true, true, true));
    }

    @Override public Set<String> exportFormats() {
        return Set.of("energy-time-series-jsonl-zip", "energy-time-series-csv-zip");
    }

    @Override
    public void validateImport(UUID project, ArchiveParser.ParsedArchive archive) {
        if (archive.samples().isEmpty()) throw new ImportFailure("INVALID_ENERGY_INPUT", "archive", 0, "series", "数据集没有站点日记录");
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
                if (!times.isArray() || !values.isArray() || times.size() != 24 || values.size() != times.size()) invalid(sample);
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
                "series", "站点日需要24个严格递增的毫秒时间点和对应的能耗数值");
    }

    @Override public ArchiveParser.ParsedArchive parseArchive(UUID batch, UUID project) throws IOException {
        return importer.parse(batch, project);
    }

    @Override public JsonNode freezeConfig(JsonNode config) {
        ObjectNode result = config != null && config.isObject() ? (ObjectNode)config.deepCopy() : store.json.createObjectNode();
        JsonNode requested = result.path("energyRules");
        if (!requested.isMissingNode() && !requested.isObject()) throw error(422, "INVALID_ENERGY_RULES", "能耗参考规则必须为对象");
        var rules = store.json.createObjectNode();
        for (var entry : Map.of("lowDailyPercent", 50, "highDailyPercent", 150,
                "spikePercent", 150, "dropPercent", 50).entrySet()) {
            JsonNode value = requested.path(entry.getKey());
            if (!value.isMissingNode() && (!value.isNumber() || !Double.isFinite(value.asDouble())
                    || value.asDouble() < 0 || value.asDouble() > 10000)) throw error(422, "INVALID_ENERGY_RULES", "参考比例须为0至10000的有限数值");
            rules.put(entry.getKey(), value.isMissingNode() ? entry.getValue() : value.asDouble());
        }
        if (rules.path("lowDailyPercent").asDouble() >= rules.path("highDailyPercent").asDouble()
                || rules.path("dropPercent").asDouble() > 100 || rules.path("spikePercent").asDouble() < 100)
            throw error(422, "INVALID_ENERGY_RULES", "低负荷比例须低于高负荷比例，跌落比例不高于100%，尖峰比例不低于100%");
        rules.put("version", "energy-guide-rules@1.0.0");
        rules.put("status", "SUGGESTED_REFERENCE");
        result.set("energyRules", rules);
        return result;
    }

    @Override public void validateResult(UUID spec, UUID sample, Set<String> labels, JsonNode result, boolean done) {
        if (result == null || !result.isObject() || !result.path("schemaVersion").asText().equals("1.0.0")
                || !result.path("windows").isArray() || result.path("windows").size() > 10000)
            throw error(422, "INVALID_ENERGY_RESULT", "能耗结果需要第一版窗口结构");
        JsonNode notes = result.path("notes"), confidence = result.path("confidence");
        if ((!notes.isMissingNode() && !notes.isTextual()) || notes.asText().length() > 4000
                || (!confidence.isMissingNode() && !confidence.isNull() && (!confidence.isNumber()
                || !Double.isFinite(confidence.asDouble()) || confidence.asDouble() < 0 || confidence.asDouble() > 1)))
            throw error(422, "INVALID_ENERGY_RESULT", "说明不超过4000字，置信度须为0至1");
        if (done && notes.asText().isBlank())
            throw error(422, "ENERGY_EXPLANATION_REQUIRED", "完成能耗标注前请填写判定说明");
        UUID project = store.db.queryForObject("SELECT project_id FROM sample WHERE id=?", UUID.class, sample);
        JsonNode task = readInput(project, sample, "");
        var times = task.path("series").path("time");
        if (times.size() != 24 || !task.hasNonNull("stationKey") || !task.hasNonNull("dateLocal"))
            throw error(422, "INVALID_ENERGY_INPUT", "第一版要求站点日24小时能耗输入");
        long first = times.get(0).asLong(), last = first + 86400000L;
        var allowedTimes = new HashSet<Long>();
        times.forEach(time -> allowedTimes.add(time.asLong()));
        allowedTimes.add(last);
        var ids = new HashSet<String>();
        int dailyCount = 0;
        for (JsonNode window : result.path("windows")) {
            JsonNode startNode = window.path("startTime"), endNode = window.path("endTime");
            long start = startNode.asLong(Long.MIN_VALUE), end = endNode.asLong(Long.MIN_VALUE);
            String kind = window.path("kind").asText(), id = window.path("id").asText();
            if (!startNode.isIntegralNumber() || !startNode.canConvertToLong() || !endNode.isIntegralNumber()
                    || !endNode.canConvertToLong() || id.isBlank() || !ids.add(id)
                    || !labels.contains(window.path("labelId").asText()) || !allowedTimes.contains(start)
                    || !allowedTimes.contains(end) || start == last || !Set.of("DAY", "POINT", "INTERVAL").contains(kind))
                throw error(422, "INVALID_ENERGY_RESULT", "标注类型、标签或小时边界无效");
            if (kind.equals("DAY")) {
                if (++dailyCount > 1 || start != first || end != last) throw error(422, "INVALID_ENERGY_RESULT", "整日主标签只能一个，且须覆盖当日00:00至次日00:00");
            } else if (kind.equals("POINT")) {
                if (start != end) throw error(422, "INVALID_ENERGY_RESULT", "点位异常的起止小时必须相同");
            } else if (start >= end || (start == first && end == last)) {
                throw error(422, "INVALID_ENERGY_RESULT", "区间须递增，全天范围请使用整日主标签");
            }
        }
        boolean allowEmpty = Boolean.TRUE.equals(store.db.queryForObject(
                "SELECT COALESCE((editor_config#>>'{completion,allowEmpty}')::boolean,false) FROM spec_version WHERE id=?", Boolean.class, spec));
        if (done && dailyCount != 1 && !(allowEmpty && result.path("windows").isEmpty()))
            throw error(422, "ENERGY_DAY_LABEL_REQUIRED", "请选择一个整日主标签；异常点和区间作为补充");
    }

    @Override public void validateModelResult(UUID spec, UUID sample, Set<String> labels, JsonNode result, boolean done) {
        validateResult(spec, sample, labels, result, done);
        if (done && !result.path("confidence").isNumber())
            throw error(422, "ENERGY_EXPLANATION_REQUIRED", "AI能耗结果须包含0至1的置信度");
    }

    @Override public ExportData export(String format, List<Map<String, Object>> rows) {
        for (var row : rows) {
            try {
                var path = storage.sample(UUID.fromString(row.get("batchId").toString()), UUID.fromString(row.get("sampleId").toString()));
                if (!Objects.equals(row.get("inputHash"), ImportStorage.sha256(path)))
                    throw error(409, "INPUT_VERSION_MISMATCH", "能耗源样本与已确认的输入版本不一致");
                row.put("energyInput", store.json.readTree(Files.readString(path)));
            } catch (IOException failure) { throw error(503, "STORAGE_UNAVAILABLE", "能耗源样本不可读取"); }
        }
        if (!format.equals("energy-time-series-csv-zip")) return super.export(format, rows);
        var csv = new StringBuilder("\uFEFFtask_id,station_key,enterprise_key,station_level,date_local");
        for (int hour = 0; hour < 24; hour++) csv.append(String.format(Locale.ROOT, ",h%02d", hour));
        csv.append(",daily_kwh,label,label_name,label_detail,annotator,confidence,notes,reviewer,sampleId,resultId,specVersionId,sourceKind,submittedAt,reviewedAt,modelVersion,inputHash,batchId,exportedAt\r\n");
        var windows = new StringBuilder("\uFEFFsampleId,resultId,windowId,kind,startTime,endTime,timeUnit,labelId,label\r\n");
        for (var row : rows) {
            JsonNode input = (JsonNode)row.get("energyInput"), result = (JsonNode)row.get("result");
            var cells = new ArrayList<Object>();
            for (String field : List.of("id", "stationKey", "enterpriseKey", "stationLevel", "dateLocal")) cells.add(input.path(field).asText(""));
            input.path("series").path("value").forEach(value -> cells.add(value.isNull() ? null : value.asText()));
            cells.add(input.path("dailyKwh").isNull() ? null : input.path("dailyKwh").asText(""));
            String dayLabel = "";
            String dayLabelId = "";
            for (JsonNode window : result.path("windows")) {
                String label = ExportContract.labelName((JsonNode)row.get("labelDefinitions"), window.path("labelId").asText());
                if (window.path("kind").asText().equals("DAY")) {
                    dayLabel = label;
                    dayLabelId = window.path("labelId").asText();
                }
                append(windows, Arrays.asList(row.get("sampleId"), row.get("resultId"), window.path("id").asText(),
                        window.path("kind").asText(), window.path("startTime").asText(), window.path("endTime").asText(),
                        "unix-milliseconds", window.path("labelId").asText(), label));
            }
            cells.add(dayLabelId);
            cells.add(dayLabel);
            cells.add(result.path("windows").toString());
            cells.add(row.get("annotator"));
            cells.add(result.path("confidence").isNumber() ? result.path("confidence").asText() : null);
            cells.add(result.path("notes").asText(""));
            for (String field : List.of("reviewer", "sampleId", "resultId", "specVersionId", "sourceKind", "submittedAt", "reviewedAt", "modelVersion", "inputHash", "batchId", "exportedAt")) cells.add(row.get(field));
            append(csv, cells);
        }
        return new ExportData("station-days.csv", csv.toString().getBytes(StandardCharsets.UTF_8),
                Map.of("windows.csv", windows.toString().getBytes(StandardCharsets.UTF_8)));
    }

    private static void append(StringBuilder csv, List<Object> values) {
        csv.append(String.join(",", values.stream().map(ExportContract::csvCell).toList())).append("\r\n");
    }
}
