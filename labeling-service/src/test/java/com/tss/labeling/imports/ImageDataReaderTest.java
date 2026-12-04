package com.tss.labeling.imports;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.tss.labeling.common.WorkflowStore;
import org.junit.jupiter.api.Test;
import java.util.Map;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;

class ImageDataReaderTest {
    private ImageDataReader reader(String mediaType) {
        var store = new WorkflowStore(null, new ObjectMapper()) {
            @Override public Map<String, Object> one(String sql, Object... args) {
                return Map.of("media_type", mediaType, "metadata", "{\"width\":320,\"height\":240}");
            }
        };
        return new ImageDataReader(store);
    }

    @Test void classificationSampleAndNativeImageResourceReadTheSameMetadata() {
        var reader = reader("image/png");
        var sample = UUID.randomUUID();
        var input = reader.sampleInput(UUID.randomUUID(), sample,
                "/projects/p/samples/s?token=abc", "image-classification-input@1.0.0");
        assertEquals("/api/labeling/v1/projects/p/samples/s/file?token=abc", input.path("url").asText());
        assertEquals(320, input.path("metadata").path("width").asInt());
        assertEquals(input.path("metadata"), reader.resourceMetadata(sample));
        assertEquals("/internal/labeling/v1/assignments/a/samples/s/file",
                ImageDataReader.authorizedFileUrl("/internal/labeling/v1/assignments/a/samples/s"));
    }

    @Test void nonImageResourceCannotBeReadAsImage() {
        var reader = reader("application/json");
        assertThrows(RuntimeException.class, () -> reader.resourceMetadata(UUID.randomUUID()));
        assertThrows(RuntimeException.class, () -> reader.sampleInput(UUID.randomUUID(), UUID.randomUUID(),
                "/projects/p/samples/s", "image-classification-input@1.0.0"));
    }
}
