package com.tss.labeling.plugins;

import com.fasterxml.jackson.databind.JsonNode;
import com.tss.labeling.imports.ArchiveParser;
import com.tss.labeling.imports.ImageDataReader;
import org.springframework.stereotype.Component;
import java.io.IOException;
import java.util.UUID;

@Component
public class ImageCategoryPlugin implements TaskCategoryPlugin {
    private final ArchiveParser parser;
    private final ImageDataReader images;

    public ImageCategoryPlugin(ArchiveParser parser, ImageDataReader images) {
        this.parser = parser;
        this.images = images;
    }

    @Override public Descriptor descriptor() {
        return new Descriptor("image", "1.0.0", "图像标注", "image", "image-classification-input@1.0.0", true);
    }

    @Override public ArchiveParser.ParsedArchive parseArchive(UUID batch, String taskType) throws IOException {
        return parser.parse(batch, taskType);
    }

    @Override public JsonNode readInput(UUID project, UUID sample, String path) {
        return images.sampleInput(project, sample, path, descriptor().inputSchemaId());
    }
}
