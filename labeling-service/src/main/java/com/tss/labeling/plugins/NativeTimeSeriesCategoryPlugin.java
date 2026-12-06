package com.tss.labeling.plugins;

import static com.tss.labeling.common.WorkflowStore.error;

import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.imports.ArchiveParser;
import com.tss.labeling.imports.ImportStorage;
import java.io.IOException;
import java.nio.file.Files;
import java.util.UUID;

/** 平台自有的时序输入类别，输入为时间和值数组，不依赖 XML 配置。 */
public class NativeTimeSeriesCategoryPlugin implements TaskCategoryPlugin {
    private final ArchiveParser parser;
    private final WorkflowStore store;
    private final ImportStorage storage;

    public NativeTimeSeriesCategoryPlugin(ArchiveParser parser, WorkflowStore store, ImportStorage storage) {
        this.parser = parser;
        this.store = store;
        this.storage = storage;
    }

    @Override public Descriptor descriptor() {
        return new Descriptor("time-series", "2.0.0", "时序标注", "time-series-window-input-v2",
                "time-series-window-input@2.0.0", true);
    }

    @Override public ArchiveParser.ParsedArchive parseArchive(UUID batch, String taskType) throws IOException {
        return parser.parse(batch, taskType, descriptor().inputFormat());
    }

    @Override public JsonNode readInput(UUID project, UUID sample, String authorizedSamplePath) {
        var row = store.one("SELECT batch_id,media_type,metadata::text AS metadata FROM sample WHERE id=? AND project_id=?", sample, project);
        if (!"application/json".equals(row.get("media_type")))
            throw error(422, "INPUT_TYPE_MISMATCH", "时序窗口样本必须是 JSON");
        JsonNode metadata = store.read((String) row.get("metadata"));
        if (!descriptor().inputFormat().equals(metadata.path("inputFormat").asText()))
            throw error(422, "TEMPLATE_MISMATCH", "样本不符合平台时序窗口输入契约");
        try {
            JsonNode task = store.json.readTree(Files.readString(storage.sample((UUID) row.get("batch_id"), sample)));
            var output = task.deepCopy();
            ((com.fasterxml.jackson.databind.node.ObjectNode) output)
                    .put("sampleId", sample.toString())
                    .put("inputFormat", descriptor().inputFormat())
                    .put("schemaId", descriptor().inputSchemaId());
            return output;
        } catch (IOException exception) {
            throw error(503, "STORAGE_UNAVAILABLE", "时序样本暂不可读取");
        }
    }
}
