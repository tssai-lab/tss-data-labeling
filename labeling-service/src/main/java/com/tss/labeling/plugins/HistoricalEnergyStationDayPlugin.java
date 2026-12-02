package com.tss.labeling.plugins;

import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.imports.ArchiveParser;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import static com.tss.labeling.common.WorkflowStore.error;

/** 保留旧站点日能耗项目的输入和导出解释，不再参与新任务执行。 */
public final class HistoricalEnergyStationDayPlugin implements TaskPlugin, HistoricalReadOnlyTaskPlugin {
    private final WorkflowStore store;

    public HistoricalEnergyStationDayPlugin(WorkflowStore store) { this.store = store; }

    @Override public Descriptor descriptor() {
        return new Descriptor("energy-station-day", "1.0.0", "旧版站点日能耗（只读）", "TIMESERIES_ANNOTATION",
                "energy-station-day-input-v1", "annotation-record-v1", "energy-station-day-input@1.0.0",
                "energy-station-day-result@1.0.0", "energy-station-day-editor", false, false,
                new Capabilities(false, true, false, false, true));
    }

    @Override public ArchiveParser.ParsedArchive parseArchive(UUID batch, UUID project) throws IOException {
        throw new IOException("历史时序插件只读");
    }

    @Override public JsonNode readInput(UUID project, UUID sample, String path) {
        var row = store.one("SELECT input_payload::text AS input FROM sample_input WHERE sample_id=? AND project_id=?", sample, project);
        return store.read((String) row.get("input"));
    }

    @Override public void validateResult(UUID spec, UUID sample, Set<String> labels, JsonNode result, boolean done) {
        throw error(409, "HISTORICAL_PLUGIN_READ_ONLY", "历史插件仅支持读取，不能创建或修改标注");
    }

    @Override public Set<String> exportFormats() {
        var formats = new java.util.HashSet<>(GenericTaskExport.formats());
        formats.add("energy-jsonl-zip");
        return Set.copyOf(formats);
    }

    @Override public ExportData export(String format, List<Map<String, Object>> rows) {
        var generic = GenericTaskExport.export(format, rows);
        if (generic != null) return generic;
        if (!exportFormats().contains(format)) throw error(422, "UNSUPPORTED_EXPORT_FORMAT", "历史时序结果不支持该导出格式");
        var lines = new StringBuilder();
        for (var row : rows) lines.append(store.write(row)).append('\n');
        return new ExportData("results.jsonl", lines.toString().getBytes(StandardCharsets.UTF_8));
    }
}
