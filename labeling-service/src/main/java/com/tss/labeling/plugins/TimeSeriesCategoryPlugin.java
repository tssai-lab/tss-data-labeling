package com.tss.labeling.plugins;

import static com.tss.labeling.common.WorkflowStore.error;

import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.imports.ArchiveParser;
import com.tss.labeling.imports.ImportStorage;
import java.io.IOException;
import java.nio.file.Files;
import java.util.UUID;
import org.springframework.stereotype.Component;

@Component
public class TimeSeriesCategoryPlugin implements TaskCategoryPlugin {
    private final ArchiveParser parser;
    private final WorkflowStore store;
    private final ImportStorage storage;

    public TimeSeriesCategoryPlugin(ArchiveParser parser, WorkflowStore store, ImportStorage storage) {
        this.parser = parser;
        this.store = store;
        this.storage = storage;
    }

    @Override public Descriptor descriptor() {
        return new Descriptor("time-series", "1.0.0", "时序标注", "label-studio-task-v1", "time-series-input@1.0.0", true);
    }

    @Override public ArchiveParser.ParsedArchive parseArchive(UUID batch, String taskType) throws IOException {
        return parser.parse(batch, taskType);
    }

    @Override public JsonNode readInput(UUID project, UUID sample, String path) {
        var row = store.one("SELECT batch_id,media_type FROM sample WHERE id=? AND project_id=?", sample, project);
        if (!"application/json".equals(row.get("media_type")))
            throw error(422, "INPUT_TYPE_MISMATCH", "通用时序任务需要原生 JSON 输入");
        try {
            return store.json.createObjectNode()
                    .put("sampleId", sample.toString())
                    .put("inputFormat", descriptor().inputFormat())
                    .set("task", store.json.readTree(Files.readString(storage.sample((UUID) row.get("batch_id"), sample))));
        } catch (IOException exception) {
            throw error(503, "STORAGE_UNAVAILABLE", "任务输入暂不可读取");
        }
    }
}
