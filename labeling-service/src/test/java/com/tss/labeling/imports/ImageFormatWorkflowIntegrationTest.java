package com.tss.labeling.imports;

import com.fasterxml.jackson.databind.*;
import com.tss.labeling.ls.SourceExportWorker;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.test.context.*;
import org.springframework.test.web.servlet.MockMvc;
import javax.imageio.ImageIO;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
@EnabledIfSystemProperty(named="ls.test.python",matches=".+")
class ImageFormatWorkflowIntegrationTest {
    @DynamicPropertySource static void properties(DynamicPropertyRegistry properties) {
        ImportIntegrationTest.properties(properties);
        properties.add("labeling.exports.worker-enabled",()->false);
        properties.add("labeling.ls-source.python",()->System.getProperty("ls.test.python"));
    }
    @Autowired ImportStorage storage;@Autowired MockMvc mvc;@Autowired ObjectMapper json;@Autowired ImportWorker imports;@Autowired com.tss.labeling.ls.SourceExportService exportService;
    static final String API="/api/labeling/v1";
    JsonNode postApi(String path,Object body,int expected)throws Exception {
        var response=mvc.perform(post(API+path).header("Authorization","Bearer owner").header("Idempotency-Key",UUID.randomUUID().toString())
                .contentType("application/json").content(json.writeValueAsBytes(body))).andReturn().getResponse();
        assertEquals(expected,response.getStatus(),response.getContentAsString());return json.readTree(response.getContentAsString()).path("data");
    }
    JsonNode getApi(String path)throws Exception {
        return json.readTree(mvc.perform(get(API+path).header("Authorization","Bearer owner")).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString()).path("data");
    }
    String upload(String project,Map<String,byte[]> files)throws Exception {
        byte[] bytes=ImageTestFiles.zip(files);
        String batch=postApi("/projects/"+project+"/imports",Map.of("filename","images.zip","sizeBytes",bytes.length,"sha256",ImageTestFiles.sha(bytes)),201).path("batchId").asText();
        for(int offset=0;offset<bytes.length;offset+=256) {
            byte[] part=Arrays.copyOfRange(bytes,offset,Math.min(offset+256,bytes.length));
            mvc.perform(put(API+"/imports/"+batch+"/chunks").queryParam("offset",Integer.toString(offset)).header("Authorization","Bearer owner")
                    .header("X-Chunk-SHA256",ImageTestFiles.sha(part)).contentType("application/octet-stream").content(part)).andExpect(status().isOk());
        }
        mvc.perform(post(API+"/imports/"+batch+"/complete").header("Authorization","Bearer owner").header("Idempotency-Key",UUID.randomUUID().toString())).andExpect(status().isAccepted());
        imports.runOnce();assertEquals("READY",getApi("/imports/"+batch).path("status").asText());return batch;
    }
    @Test void classificationPagesExposeAuthorizedPngWithoutChangingOriginalMetadata()throws Exception {
        String project=postApi("/projects",Map.of("name","TIFF分类","taskType","IMAGE_CLASSIFICATION"),201).path("projectId").asText();
        byte[] original=ImageFormatImportTest.fixture("two-pages.tiff");String batch=upload(project,Map.of("中文/扫描.TIFF",original));
        JsonNode items=getApi("/imports/"+batch+"/samples").path("items");assertEquals(2,items.size());
        for(JsonNode sample:items) {
            assertEquals("image/tiff",sample.path("mediaType").asText());assertEquals(ImageTestFiles.sha(original),sample.path("contentSha256").asText());
            String url=sample.path("fileUrl").asText();
            var response=mvc.perform(get(url).header("Authorization","Bearer owner")).andExpect(status().isOk()).andExpect(content().contentType("image/png")).andReturn().getResponse();
            var png=ImageIO.read(new ByteArrayInputStream(response.getContentAsByteArray()));
            assertEquals(sample.at("/metadata/width").asInt(),png.getWidth());assertEquals(sample.at("/metadata/height").asInt(),png.getHeight());
            mvc.perform(get(url).header("Authorization","Bearer other")).andExpect(status().isNotFound());
            mvc.perform(get(url)).andExpect(status().isUnauthorized());
        }
    }
}
