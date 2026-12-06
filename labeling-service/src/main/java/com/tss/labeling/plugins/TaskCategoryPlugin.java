package com.tss.labeling.plugins;

import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.imports.ArchiveParser;
import java.io.IOException;
import java.util.UUID;

/** 数据大类插件负责共用输入能力，具体标注结果仍由任务插件处理。 */
public interface TaskCategoryPlugin {
    Descriptor descriptor();
    ArchiveParser.ParsedArchive parseArchive(UUID batch, String taskType) throws IOException;
    JsonNode readInput(UUID project, UUID sample, String authorizedSamplePath);

    record Descriptor(String id, String version, String name, String inputFormat, String inputSchemaId, boolean enabled) {}
}
