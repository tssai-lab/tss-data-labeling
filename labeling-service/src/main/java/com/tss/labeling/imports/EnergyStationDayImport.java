package com.tss.labeling.imports;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.tss.labeling.plugins.TaskPlugin.ImportFailure;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.*;
import org.apache.commons.compress.archivers.zip.ZipFile;
import org.apache.commons.csv.CSVFormat;
import org.apache.commons.csv.CSVParser;
import org.apache.commons.csv.CSVRecord;
import org.springframework.stereotype.Component;

/** 能耗专用导入：小时表优先生成全部站点日，样例表只作为备用输入及任务编号映射。 */
@Component
public class EnergyStationDayImport {
    public static final String SOURCE = "sample/station_day_tasks_2k.csv";
    private static final List<String> INPUT_FILES = List.of("data/hourly.csv", "data/daily.csv", SOURCE);
    private final ImportStorage storage;
    private final ImportSettings settings;
    private final NativeInputParser inputs;
    private final ObjectMapper json;

    public EnergyStationDayImport(ImportStorage storage, ImportSettings settings,
            NativeInputParser inputs, ObjectMapper json) {
        this.storage = storage;
        this.settings = settings;
        this.inputs = inputs;
        this.json = json;
    }

    private record Key(String station, LocalDate date) implements Comparable<Key> {
        @Override public int compareTo(Key other) {
            int stationOrder = station.compareTo(other.station);
            return stationOrder == 0 ? date.compareTo(other.date) : stationOrder;
        }
    }

    private static final class Day {
        final Double[] values = new Double[24];
        final boolean[] present = new boolean[24];
        String enterprise;
        String level;
        String taskId;
        Double total;
        long row;
    }

    public boolean accepts(UUID batch) throws IOException {
        try (var zip = open(batch)) {
            try { findRoot(zip); return true; }
            catch (ImportFailure failure) { return false; }
        }
    }

    private ZipFile open(UUID batch) throws IOException {
        return ZipFile.builder().setPath(storage.archive(batch)).setCharset(settings.zipEncoding()).get();
    }

    private String findRoot(ZipFile zip) {
        var roots = new ArrayList<String>();
        var manifests = new ArrayList<String>();
        var dataPaths = new ArrayList<String>();
        var entries = zip.getEntries();
        while (entries.hasMoreElements()) {
            String name = entries.nextElement().getName();
            if (INPUT_FILES.stream().anyMatch(file -> name.equals(file) || name.endsWith("/" + file))) dataPaths.add(name);
            if (!name.equals("manifest.json") && !name.endsWith("/manifest.json")) continue;
            String root = name.substring(0, name.length() - "manifest.json".length());
            manifests.add(root);
            if (INPUT_FILES.stream().anyMatch(file -> zip.getEntry(root + file) != null)) roots.add(root);
        }
        if (manifests.isEmpty()) throw invalid("manifest.json", 0, "file",
                "缺少数据清单 manifest.json，请将清单与站点日能耗数据放在同一数据集目录后重新打包");
        if (roots.size() > 1) throw invalid("archive", 0, "manifest", "一个ZIP只能包含一份站点日能耗数据集，请分别上传");
        if (roots.isEmpty()) {
            if (!dataPaths.isEmpty()) throw invalid("archive", 0, "file",
                    "manifest.json与站点日能耗数据表不在同一数据集目录，请保持清单与data/或sample/的相对路径");
            throw invalid("archive", 0, "file", "未找到站点日能耗数据表，请提供data/hourly.csv和data/daily.csv，或" + SOURCE);
        }
        String root = roots.get(0);
        if (zip.getEntry(root + "data/hourly.csv") != null || zip.getEntry(root + "data/daily.csv") != null) {
            requireFile(zip, root, "data/hourly.csv", "小时表", dataPaths);
            requireFile(zip, root, "data/daily.csv", "日表", dataPaths);
        }
        return root;
    }

    private static void requireFile(ZipFile zip, String root, String file, String label, List<String> paths) {
        String expected = root + file;
        if (zip.getEntry(expected) != null) return;
        var misplaced = paths.stream().filter(path -> path.equals(file) || path.endsWith("/" + file)).findFirst();
        if (misplaced.isPresent()) throw invalid(file, 0, "file", label + "目录不匹配：应为" + expected
                + "，当前为" + misplaced.get() + "，请调整目录后重新打包");
        throw invalid(file, 0, "file", "缺少" + label + " " + expected + "，全量站点日能耗导入需要同时提供小时表和日表");
    }

    public ArchiveParser.ParsedArchive parse(UUID batch, UUID project) throws IOException {
        ZipSafety.check(storage.archive(batch), settings);
        try (var zip = open(batch)) {
            validateEntries(zip);
            String root = findRoot(zip);
            JsonNode manifest;
            try { manifest = json.readTree(read(zip, root + "manifest.json")); }
            catch (JsonProcessingException failure) {
                throw invalid("manifest.json", 0, "json", "数据清单manifest.json不是有效JSON，请修正JSON语法后重新上传");
            }
            if (manifest == null || !manifest.isObject()) throw invalid("manifest.json", 0, "json",
                    "数据清单manifest.json必须是JSON对象，请填写数据版本等清单信息");
            String version = manifest.path("datasetVersion").asText(manifest.path("dataset_version").asText());
            if (version.isBlank() && !manifest.path("name").asText().isBlank()
                    && !manifest.path("version").asText().isBlank()) {
                version = manifest.path("name").asText() + "@" + manifest.path("version").asText();
            }
            if (version.isBlank()) throw invalid("manifest.json", 0, "version",
                    "缺少有效数据版本，请在manifest.json中填写datasetVersion，或同时填写name和version");
            if (version.length() > 200) throw invalid("manifest.json", 0, "version", "数据版本不能超过200个字符");
            var days = new TreeMap<Key, Day>();
            boolean full = zip.getEntry(root + "data/hourly.csv") != null;
            if (full) {
                loadHourly(zip, root, days);
                loadDaily(zip, root, days);
            }
            loadSamples(zip, root, days, full);
            if (days.isEmpty() || days.size() > 100000) throw invalid("archive", 0, "rows", "站点日数量须在1至100000之间");
            var samples = new ArrayList<ArchiveParser.ParsedSample>();
            for (var entry : days.entrySet()) {
                Key key = entry.getKey();
                Day day = entry.getValue();
                var task = json.createObjectNode();
                long start = key.date().atStartOfDay(java.time.ZoneOffset.ofHours(8)).toInstant().toEpochMilli();
                var series = task.putObject("series");
                var times = series.putArray("time");
                var readings = series.putArray("value");
                for (int hour = 0; hour < 24; hour++) {
                    times.add(start + hour * 3600000L);
                    if (day.values[hour] == null) readings.addNull();
                    else readings.add(day.values[hour]);
                }
                series.put("unit", "kWh");
                task.put("stationKey", key.station()).put("enterpriseKey", day.enterprise)
                        .put("stationLevel", day.level).put("dateLocal", key.date().toString())
                        .put("timezone", "Asia/Shanghai").put("unit", "kWh")
                        .put("dayStart", start).put("dayEnd", start + 86400000L);
                if (day.total == null) task.putNull("dailyKwh"); else task.put("dailyKwh", day.total);
                task.set("historySummary", history(days, key));
                String externalId = day.taskId == null ? key.station() + "@" + key.date() : day.taskId;
                task.put("id", externalId);
                task.putObject("meta").put("displayName", key.station() + " · " + key.date())
                        .put("datasetVersion", version).put("importMode", full ? "STATION_DAYS" : "TASK_ROWS");
                UUID id = UUID.nameUUIDFromBytes((project + "\n" + version + "\nstation-day\n"
                        + key.station() + "\n" + key.date()).getBytes(StandardCharsets.UTF_8));
                var path = storage.sampleDirectory(batch).resolve(id + ".bin");
                inputs.writeTimeSeriesWindowTask(path, task);
                var metadata = new LinkedHashMap<>(inputs.timeSeriesWindowMetadata(task, Files.size(path)));
                metadata.put("datasetVersion", version);
                metadata.put("sourceTaskId", externalId);
                metadata.put("stationKey", key.station());
                metadata.put("dateLocal", key.date().toString());
                metadata.put("sourceRow", day.row);
                metadata.put("energyInputVersion", "1.0.0");
                String source = full ? "data/hourly.csv#station=" + key.station() + "&date=" + key.date()
                        : SOURCE + "#row=" + day.row;
                samples.add(new ArchiveParser.ParsedSample(id, source, batch + "/samples/" + id + ".bin",
                        ImportStorage.sha256(path), "application/json", metadata));
            }
            return new ArchiveParser.ParsedArchive(samples, List.of(), List.of(), 0);
        }
    }

    private void loadHourly(ZipFile zip, String root, Map<Key, Day> days) throws IOException {
        String file = "data/hourly.csv";
        var csv = csv(zip, root + file);
        try (csv) {
            requireColumns(csv, file, "station_key", "enterprise_key", "station_level", "date_local", "hour_local", "timestamp_local", "value_kwh");
            for (CSVRecord row : csv) {
                requireUnannotated(row, file);
                Key key = key(row, file);
                Day day = days.computeIfAbsent(key, ignored -> new Day());
                identity(day, row, file);
                int hour;
                try { hour = Integer.parseInt(row.get("hour_local")); }
                catch (NumberFormatException failure) { throw invalid(file, row.getRecordNumber() + 1, "hour_local", "小时须为0至23的整数"); }
                if (hour < 0 || hour > 23 || day.present[hour]) throw invalid(file, row.getRecordNumber() + 1, "hour_local", "小时重复或超出0至23");
                try {
                    var time = OffsetDateTime.parse(row.get("timestamp_local"));
                    var expected = key.date().atTime(hour, 0).atOffset(java.time.ZoneOffset.ofHours(8));
                    if (!time.equals(expected)) throw new IllegalArgumentException();
                } catch (RuntimeException failure) { throw invalid(file, row.getRecordNumber() + 1, "timestamp_local", "时间须与站点日、小时和北京时间一致"); }
                day.present[hour] = true;
                day.values[hour] = number(row, "value_kwh", file);
                if (day.row == 0) day.row = row.getRecordNumber() + 1;
                if (days.size() > 100000) throw invalid(file, day.row, "rows", "站点日数量超过100000");
            }
        } catch (UncheckedIOException failure) {
            throw invalid(file, csv.getCurrentLineNumber(), "csv", "CSV行无法解析，请检查引号是否闭合，以及列分隔符是否为英文逗号");
        }
    }

    private void loadDaily(ZipFile zip, String root, Map<Key, Day> days) throws IOException {
        String file = "data/daily.csv";
        if (zip.getEntry(root + file) == null) throw invalid(file, 0, "file", "全量导入需要同时提供日表");
        var seen = new HashSet<Key>();
        var csv = csv(zip, root + file);
        try (csv) {
            requireColumns(csv, file, "station_key", "enterprise_key", "station_level", "date_local", "value_kwh");
            for (CSVRecord row : csv) {
                requireUnannotated(row, file);
                Key key = key(row, file);
                Day day = days.get(key);
                if (day == null || !seen.add(key)) throw invalid(file, row.getRecordNumber() + 1, "date_local", "日表存在无对应小时数据或重复的站点日");
                identity(day, row, file);
                day.total = number(row, "value_kwh", file);
            }
        } catch (UncheckedIOException failure) {
            throw invalid(file, csv.getCurrentLineNumber(), "csv", "CSV行无法解析，请检查引号是否闭合，以及列分隔符是否为英文逗号");
        }
        if (seen.size() != days.size()) throw invalid(file, 0, "date_local", "小时表和日表的站点日集合不一致");
    }

    private void loadSamples(ZipFile zip, String root, Map<Key, Day> days, boolean full) throws IOException {
        String file = SOURCE;
        if (zip.getEntry(root + file) == null) return;
        var tasks = new HashSet<String>();
        var keys = new HashSet<Key>();
        var csv = csv(zip, root + file);
        try (csv) {
            requireColumns(csv, file, "task_id", "station_key", "enterprise_key", "station_level", "date_local", "daily_kwh");
            for (int hour = 0; hour < 24; hour++) requireColumns(csv, file, String.format(Locale.ROOT, "h%02d", hour));
            for (CSVRecord row : csv) {
                Key key = key(row, file);
                String task = text(row, "task_id", file);
                if (!keys.add(key) || !tasks.add(task)) throw invalid(file, row.getRecordNumber() + 1, "task_id", "样例任务编号或站点日重复");
                requireUnannotated(row, file);
                Day day = full ? days.get(key) : days.computeIfAbsent(key, ignored -> new Day());
                if (day == null) throw invalid(file, row.getRecordNumber() + 1, "station_key", "样例任务在小时表中不存在");
                identity(day, row, file);
                day.taskId = task;
                Double total = number(row, "daily_kwh", file);
                if (full && !Objects.equals(total, day.total)) throw invalid(file, row.getRecordNumber() + 1, "daily_kwh", "样例与日表数值不一致");
                for (int hour = 0; hour < 24; hour++) {
                    Double value = number(row, String.format(Locale.ROOT, "h%02d", hour), file);
                    if (full && !Objects.equals(value, day.values[hour])) throw invalid(file, row.getRecordNumber() + 1, "h" + hour, "样例与小时表数值不一致");
                    if (!full) { day.values[hour] = value; day.present[hour] = true; }
                }
                if (!full) { day.total = total; day.row = row.getRecordNumber() + 1; }
            }
        } catch (UncheckedIOException failure) {
            throw invalid(file, csv.getCurrentLineNumber(), "csv", "CSV行无法解析，请检查引号是否闭合，以及列分隔符是否为英文逗号");
        }
    }

    private JsonNode history(Map<Key, Day> days, Key current) {
        var result = json.createObjectNode();
        var hourly = new ArrayList<Double>();
        var daily = new ArrayList<Double>();
        int completeDays = 0;
        // 仅取当前日之前30个自然日，禁止使用当天或未来数据填满历史窗口。
        for (int offset = 30; offset >= 1; offset--) {
            Day previous = days.get(new Key(current.station(), current.date().minusDays(offset)));
            if (previous == null) continue;
            if (previous.total != null && previous.total >= 0) daily.add(previous.total);
            if (Arrays.stream(previous.values).allMatch(value -> value != null && value >= 0)) {
                completeDays++;
                hourly.addAll(Arrays.asList(previous.values));
            }
        }
        result.put("version", "station-day-history@1.0.0").put("windowDays", 30)
                .put("windowStart", current.date().minusDays(30).toString())
                .put("windowEndExclusive", current.date().toString())
                .put("hourlyDays", completeDays).put("dailyDays", daily.size())
                .put("status", completeDays == 30 && daily.size() == 30 ? "READY" : "INSUFFICIENT_HISTORY")
                .put("quantileMethod", "linear-n-minus-one");
        if (completeDays == 30) {
            hourly.sort(Double::compare);
            result.put("hourlyP5", quantile(hourly, .05)).put("hourlyP50", quantile(hourly, .5))
                    .put("hourlyP99", quantile(hourly, .99));
        }
        if (daily.size() == 30) { daily.sort(Double::compare); result.put("dailyMedian", quantile(daily, .5)); }
        return result;
    }

    private static double quantile(List<Double> sorted, double fraction) {
        double position = (sorted.size() - 1) * fraction;
        int index = (int) position;
        return sorted.get(index) + (position - index) * (sorted.get(Math.min(index + 1, sorted.size() - 1)) - sorted.get(index));
    }

    private CSVParser csv(ZipFile zip, String file) throws IOException {
        String contents;
        try {
            contents = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
                    .decode(java.nio.ByteBuffer.wrap(read(zip, file))).toString();
        } catch (java.nio.charset.CharacterCodingException failure) {
            throw invalid(file, 0, "encoding", "能耗CSV须为有效UTF-8编码");
        }
        if (contents.startsWith("\uFEFF")) contents = contents.substring(1);
        try {
            return CSVParser.parse(contents, CSVFormat.RFC4180.builder().setHeader().setSkipHeaderRecord(true)
                    .setDuplicateHeaderMode(org.apache.commons.csv.DuplicateHeaderMode.DISALLOW).build());
        } catch (IOException | IllegalArgumentException failure) {
            throw invalid(file, 1, "header", "CSV表头无法解析，请检查重复或空列名、英文逗号分隔和引号格式");
        }
    }

    private byte[] read(ZipFile zip, String file) throws IOException {
        var entry = zip.getEntry(file);
        if (entry == null || entry.getSize() < 0 || entry.getSize() > settings.maxFileBytes()) throw invalid(file, 0, "file", "文件不存在或超过容量限制");
        try (var stream = zip.getInputStream(entry)) {
            byte[] content = stream.readNBytes((int)Math.min(settings.maxFileBytes() + 1, Integer.MAX_VALUE));
            var crc = new java.util.zip.CRC32();
            crc.update(content);
            if (content.length != entry.getSize() || crc.getValue() != entry.getCrc()) throw invalid(file, 0, "file", "文件大小或校验失败");
            return content;
        }
    }

    private static void requireColumns(CSVParser csv, String file, String... fields) {
        var missing = Arrays.stream(fields).filter(field -> !csv.getHeaderMap().containsKey(field)).toList();
        if (!missing.isEmpty()) throw invalid(file, 1, missing.get(0), "缺少必需列：" + String.join("、", missing) + "，请补齐CSV表头后重新上传");
    }

    private void validateEntries(ZipFile zip) {
        var paths = new HashSet<String>();
        var entries = zip.getEntries();
        long expanded = 0;
        while (entries.hasMoreElements()) {
            var entry = entries.nextElement();
            String path = ArchiveParser.sourcePath(entry.getName());
            int mode = entry.getUnixMode() & 0170000;
            if (!paths.add(path) || entry.isUnixSymlink() || (mode != 0 && mode != 0100000 && mode != 0040000))
                throw invalid(path, 0, "archive", "归档路径重复或包含特殊文件");
            if (paths.size() > settings.maxEntries() || entry.getSize() < 0 || entry.getSize() > settings.maxFileBytes()
                    || entry.getSize() > settings.maxExpandedBytes() - expanded || !zip.canReadEntryData(entry))
                throw invalid(path, 0, "archive", "归档超过容量限制或包含不可读取条目");
            expanded += entry.getSize();
        }
    }

    private static Key key(CSVRecord row, String file) {
        if (!row.isConsistent()) throw invalid(file, row.getRecordNumber() + 1, "columns", "CSV列数不一致");
        try { return new Key(text(row, "station_key", file), LocalDate.parse(text(row, "date_local", file))); }
        catch (java.time.DateTimeException failure) { throw invalid(file, row.getRecordNumber() + 1, "date_local", "日期须为YYYY-MM-DD"); }
    }

    private static void identity(Day day, CSVRecord row, String file) {
        String enterprise = text(row, "enterprise_key", file), level = text(row, "station_level", file);
        if (!Set.of("enterprise", "device").contains(level) || (day.enterprise != null
                && (!enterprise.equals(day.enterprise) || !level.equals(day.level)))) throw invalid(file, row.getRecordNumber() + 1, "station_level", "站点所属企业或层级不一致");
        day.enterprise = enterprise;
        day.level = level;
    }

    private static String text(CSVRecord row, String field, String file) {
        String value = row.get(field).trim();
        if (value.isBlank() || value.length() > 500) throw invalid(file, row.getRecordNumber() + 1, field, "字段不能为空且不能超过500字");
        return value;
    }

    private static Double number(CSVRecord row, String field, String file) {
        if (row.get(field).isBlank()) return null;
        try {
            double value = Double.parseDouble(row.get(field));
            if (!Double.isFinite(value)) throw new NumberFormatException();
            return value;
        } catch (NumberFormatException failure) { throw invalid(file, row.getRecordNumber() + 1, field, "数值必须有限或留空；零值不作为缺测"); }
    }

    /** 原始数据可以不含标注列；提供标注列时必须为空，避免将已有结果当作待标注样本。 */
    private static void requireUnannotated(CSVRecord row, String file) {
        if (!row.isConsistent()) throw invalid(file, row.getRecordNumber() + 1, "columns", "CSV列数与表头不一致，请检查缺少的单元格、多余逗号和引号格式");
        for (String field : List.of("label", "label_detail", "point_labels", "annotator", "confidence", "notes")) {
            if (row.isMapped(field) && !row.get(field).isBlank())
                throw invalid(file, row.getRecordNumber() + 1, field, "仅支持导入未标注的站点日能耗数据，请清空已有标注列后上传");
        }
    }

    private static ImportFailure invalid(String file, long row, String field, String message) {
        return new ImportFailure("INVALID_ENERGY_INPUT", file, row, field, message);
    }
}
