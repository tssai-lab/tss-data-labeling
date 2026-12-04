package com.tss.labeling.plugins;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.tss.labeling.common.WorkflowStore;
import com.tss.labeling.imports.ArchiveParser;
import com.tss.labeling.imports.ImportStorage;
import com.tss.labeling.imports.RecordArchiveParser;

import java.io.IOException;
import java.util.UUID;

/** 结构化或半结构化数据大类的解析和授权读取能力。 */
public class RecordDataCategoryPlugin implements TaskCategoryPlugin {
    private final Descriptor descriptor;
    private final boolean structured;
    private final RecordArchiveParser parser;
    private final WorkflowStore store;

    public RecordDataCategoryPlugin(String id, String version, String name, String inputFormat, String inputSchemaId,
            boolean structured, RecordArchiveParser parser, WorkflowStore store) {
        this.descriptor = new Descriptor(id, version, name, inputFormat, inputSchemaId, true);
        this.structured = structured;
        this.parser = parser;
        this.store = store;
    }

    @Override public Descriptor descriptor() { return descriptor; }

    @Override
    public ArchiveParser.ParsedArchive parseArchive(UUID batch, String taskType) throws IOException {
        return parser.parse(batch, structured, descriptor.inputFormat());
    }

    @Override
    public JsonNode readInput(UUID project, UUID sample, String authorizedSamplePath) {
        var row = store.one("SELECT metadata::text AS input,content_sha256 FROM sample WHERE id=? AND project_id=?", sample, project);
        ObjectNode input = (ObjectNode) store.read((String) row.get("input"));
        if (!descriptor.inputFormat().equals(input.path("inputFormat").asText()))
            throw WorkflowStore.error(422, "TEMPLATE_MISMATCH", "输入契约不匹配");
        input.put("sampleId", sample.toString())
                .put("inputHash", (String) row.get("content_sha256"))
                .put("schemaId", descriptor.inputSchemaId());
        return input;
    }
}
