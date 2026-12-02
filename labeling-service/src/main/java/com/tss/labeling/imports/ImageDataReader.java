package com.tss.labeling.imports;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.tss.labeling.common.WorkflowStore;
import org.springframework.stereotype.Component;
import java.util.Map;
import java.util.UUID;
import static com.tss.labeling.common.WorkflowStore.error;

/** 图片样本与原生任务引用的图片资源共用的读取边界。 */
@Component
public class ImageDataReader {
    private final WorkflowStore store;

    public ImageDataReader(WorkflowStore store) {
        this.store = store;
    }

    public ImageData sample(UUID project, UUID sample) {
        var row = store.one("SELECT media_type,metadata::text AS metadata FROM sample WHERE id=? AND project_id=?", sample, project);
        return decode(row);
    }

    public JsonNode sampleInput(UUID project, UUID sample, String path, String schemaId) {
        var image = sample(project, sample);
        ObjectNode input = store.json.createObjectNode()
                .put("sampleId", sample.toString()).put("inputFormat", "image")
                .put("schemaId", schemaId).put("url", authorizedFileUrl(path))
                .put("mediaType", image.mediaType());
        input.set("metadata", image.metadata());
        return input;
    }

    public JsonNode resourceMetadata(UUID resource) {
        var row = store.one("""
                SELECT media_type,metadata::text AS metadata FROM input_resource WHERE id=?
                UNION ALL SELECT media_type,metadata::text AS metadata FROM sample WHERE id=?
                """, resource, resource);
        return decode(row).metadata();
    }

    public static String authorizedFileUrl(String path) {
        int query = path.indexOf('?');
        String base = query < 0 ? path : path.substring(0, query);
        return (base.startsWith("/internal/labeling/v1/") ? "" : "/api/labeling/v1")
                + base + "/file" + (query < 0 ? "" : path.substring(query));
    }

    private ImageData decode(Map<String, Object> row) {
        String mediaType = (String) row.get("media_type");
        if (mediaType == null || !mediaType.startsWith("image/"))
            throw error(422, "INPUT_TYPE_MISMATCH", "图片引用资源类型不正确");
        return new ImageData(mediaType, store.read((String) row.get("metadata")));
    }

    public record ImageData(String mediaType, JsonNode metadata) {}
}
