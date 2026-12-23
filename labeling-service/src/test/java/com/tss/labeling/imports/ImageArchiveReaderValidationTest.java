package com.tss.labeling.imports;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import javax.imageio.ImageIO;
import java.awt.*;
import java.awt.image.BufferedImage;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class ImageArchiveReaderValidationTest {

    private ImportSettings settings(Path root) {
        return new ImportSettings(root.toString(), 4 * 1024 * 1024, 64L * 1024 * 1024, 64L * 1024 * 1024,
                32L * 1024 * 1024, 200, 50_000_000L, 100, "UTF-8", false);
    }

    private byte[] createValidJpegBytes() throws Exception {
        BufferedImage img = new BufferedImage(128, 96, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        g.setColor(Color.LIGHT_GRAY);
        g.fillRect(0, 0, 128, 96);
        g.setColor(Color.RED);
        g.drawLine(10, 10, 110, 80);
        g.dispose();
        var out = new java.io.ByteArrayOutputStream();
        assertTrue(ImageIO.write(img, "jpg", out));
        return out.toByteArray();
    }

    @Test
    void rejectsTruncatedJpegAndAcceptsCompleteJpeg(@TempDir Path tempDir) throws Exception {
        Path storageRoot = tempDir.resolve("storage");
        var importSettings = settings(storageRoot);
        var storage = new ImportStorage(importSettings);
        UUID batch = UUID.randomUUID();

        byte[] fullJpeg = createValidJpegBytes();
        Path validFile = tempDir.resolve("valid.jpg");
        Files.write(validFile, fullJpeg);

        var ok = ImageArchiveReader.read(validFile, "valid.jpg", batch, ImageFormats.JPEG,
                importSettings, storage, 10, 64L * 1024 * 1024);
        assertEquals(1, ok.samples().size());

        Path truncatedFile = tempDir.resolve("truncated.jpg");
        Files.write(truncatedFile, Arrays.copyOf(fullJpeg, fullJpeg.length / 2));

        var ex = assertThrows(ImageArchiveReader.InvalidImage.class, () ->
                ImageArchiveReader.read(truncatedFile, "truncated.jpg", batch, ImageFormats.JPEG,
                        importSettings, storage, 10, 64L * 1024 * 1024));
        assertEquals("INVALID_IMAGE", ex.code);
    }

    @Test
    void largePngUsesSmallerPreviewWhileNormalPngUsesOriginal(@TempDir Path tempDir) throws Exception {
        Path storageRoot = tempDir.resolve("storage");
        var storage = new ImportStorage(settings(storageRoot));
        UUID batch = UUID.randomUUID();
        UUID smallSample = UUID.randomUUID();
        UUID largeSample = UUID.randomUUID();

        Path sampleDir = storage.sampleDirectory(batch);
        byte[] smallBytes = new byte[1024];
        Files.write(sampleDir.resolve(smallSample + ".bin"), smallBytes);
        Files.write(sampleDir.resolve(smallSample + ".preview.png"), new byte[512]);

        var smallDisplay = storage.displayFile(batch, smallSample, "image/png", smallBytes.length);
        assertEquals(sampleDir.resolve(smallSample + ".bin"), smallDisplay.path());

        byte[] largeBytes = new byte[(int) (ImportStorage.LARGE_IMAGE_PREVIEW_THRESHOLD + 1024)];
        byte[] compressedPreview = new byte[4096];
        Files.write(sampleDir.resolve(largeSample + ".bin"), largeBytes);
        Files.write(sampleDir.resolve(largeSample + ".preview.png"), compressedPreview);

        var largeDisplay = storage.displayFile(batch, largeSample, "image/png", largeBytes.length);
        assertEquals(sampleDir.resolve(largeSample + ".preview.png"), largeDisplay.path());
        assertEquals("image/png", largeDisplay.mediaType());
        assertEquals(compressedPreview.length, largeDisplay.size());
    }

    @Test
    void archiveParserRejectsTruncatedJpgInZip(@TempDir Path tempDir) throws Exception {
        Path storageRoot = tempDir.resolve("storage");
        var importSettings = settings(storageRoot);
        var storage = new ImportStorage(importSettings);
        var parser = new ArchiveParser(importSettings, storage, new NativeInputParser(new com.fasterxml.jackson.databind.ObjectMapper()));
        UUID batch = UUID.randomUUID();
        byte[] fullJpeg = createValidJpegBytes();
        byte[] truncatedJpeg = Arrays.copyOf(fullJpeg, fullJpeg.length / 2);

        Path archivePath = storage.archive(batch);
        try (var zos = new java.util.zip.ZipOutputStream(Files.newOutputStream(archivePath))) {
            zos.putNextEntry(new java.util.zip.ZipEntry("ok.jpg"));
            zos.write(fullJpeg);
            zos.closeEntry();
            zos.putNextEntry(new java.util.zip.ZipEntry("truncated.jpg"));
            zos.write(truncatedJpeg);
            zos.closeEntry();
        }

        var parsed = parser.parse(batch, "IMAGE_CLASSIFICATION", "image");
        assertEquals(1, parsed.samples().size());
        assertEquals("ok.jpg", parsed.samples().get(0).sourcePath());
        assertEquals(1, parsed.errorCount());
        assertEquals("truncated.jpg", parsed.errors().get(0).sourcePath());
        assertEquals("INVALID_IMAGE", parsed.errors().get(0).code());
    }
}
