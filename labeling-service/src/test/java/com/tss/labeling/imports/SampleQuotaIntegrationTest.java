package com.tss.labeling.imports;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tss.labeling.common.BusinessException;
import com.tss.labeling.identity.ActorService.ActorContext;
import com.tss.labeling.usage.SampleQuotaService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureMockMvc
class SampleQuotaIntegrationTest {
    private static final String API = "/api/labeling/v1";
    @DynamicPropertySource static void properties(DynamicPropertyRegistry properties) {
        ImportIntegrationTest.properties(properties);
    }
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate db;
    @Autowired SampleQuotaService quotas;
    @Autowired PlatformTransactionManager transactions;
    @Autowired ImportWorker worker;

    record Account(String token, UUID id) {}

    private Account account(boolean admin) throws Exception {
        String token = "quota-" + UUID.randomUUID();
        var response = mvc.perform(get(API + "/me").header("Authorization", "Bearer " + token))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        var account = new Account(token, UUID.fromString(json.readTree(response).path("data").path("actorId").asText()));
        if (admin) db.update("INSERT INTO actor_role_grant(actor_id,role_code) VALUES (?,'LABELING_ADMIN')", account.id());
        return account;
    }

    private Map<String, Long> limits(long limit) {
        return Map.of("IMAGE", limit, "TIME_SERIES", limit, "STRUCTURED", limit, "SEMI_STRUCTURED", limit);
    }

    private void configure(Account target, long limit) throws Exception {
        Account admin = account(true);
        quotas.configure(new ActorContext(admin.id(), "ENABLED", true), target.id(), limits(limit), "试用额度验收");
    }

    private UUID project(Account owner, String taskType) {
        UUID project = UUID.randomUUID();
        db.update("INSERT INTO project(id,owner_actor_id,name,task_type) VALUES (?,?,'额度测试项目',?)", project, owner.id(), taskType);
        return project;
    }

    private UUID batch(UUID project) {
        UUID batch = UUID.randomUUID();
        db.update("""
                INSERT INTO import_batch(id,project_id,status,original_name,storage_key,size_bytes,chunk_size_bytes,sha256)
                VALUES (?,?,'READY','test.zip','test.zip',1,1,?)
                """, batch, project, "a".repeat(64));
        return batch;
    }

    private void insert(UUID project, UUID batch, String source) {
        db.update("""
                INSERT INTO sample(id,project_id,batch_id,source_path,storage_key,content_sha256,media_type,metadata)
                VALUES (?,?,?,?,?,?,'image/png','{}')
                """, UUID.randomUUID(), project, batch, source, source, "a".repeat(64));
    }

    private void generate(UUID project, int count) {
        new TransactionTemplate(transactions).executeWithoutResult(ignored -> {
            UUID batch = batch(project);
            for (int index = 0; index < count; index++) insert(project, batch, "sample-" + index);
            quotas.consume(project, count);
        });
    }

    private SampleQuotaService.QuotaView quota(Account owner, String category) {
        return quotas.list(owner.id()).stream().filter(row -> row.category().equals(category)).findFirst().orElseThrow();
    }

    @Test void fourCategoriesHaveIndependentLimitsAndImageModesShareOneLimit() throws Exception {
        Account owner = account(false);
        configure(owner, 2);
        generate(project(owner, "IMAGE_CLASSIFICATION"), 1);
        generate(project(owner, "IMAGE_MULTILABEL"), 1);
        generate(project(owner, "TIME_SERIES"), 2);
        generate(project(owner, "STRUCTURED"), 2);
        generate(project(owner, "SEMI_STRUCTURED"), 2);
        assertTrue(quotas.list(owner.id()).stream().allMatch(row -> row.usedSamples() == 2 && row.remainingSamples() == 0));
        var exception = assertThrows(BusinessException.class, () -> generate(project(owner, "IMAGE_CLASSIFICATION"), 1));
        assertEquals("SAMPLE_QUOTA_EXCEEDED", exception.code());
        assertTrue(exception.getMessage().contains("剩余 0 条"));
    }

    @Test void quotaOverflowRollsBackWholeBatchAndAnotherAccountIsUnaffected() throws Exception {
        Account owner = account(false), other = account(false);
        configure(owner, 2);
        UUID project = project(owner, "STRUCTURED");
        generate(project, 1);
        assertThrows(BusinessException.class, () -> generate(project, 2));
        assertEquals(1L, db.queryForObject("SELECT count(*) FROM sample WHERE project_id=?", Long.class, project));
        assertEquals(1, quota(owner, "STRUCTURED").usedSamples());
        generate(project(other, "STRUCTURED"), 3);
        assertTrue(quotas.list(other.id()).isEmpty());
    }

    @Test void rollbackAfterConsumptionDoesNotBurnQuota() throws Exception {
        Account owner = account(false);
        configure(owner, 2);
        UUID project = project(owner, "IMAGE_CLASSIFICATION");
        assertThrows(IllegalStateException.class, () -> new TransactionTemplate(transactions).executeWithoutResult(ignored -> {
            insert(project, batch(project), "rolled-back.png");
            quotas.consume(project, 1);
            throw new IllegalStateException("模拟后续写入失败");
        }));
        assertEquals(0, quota(owner, "IMAGE").usedSamples());
        assertEquals(0L, db.queryForObject("SELECT count(*) FROM sample WHERE project_id=?", Long.class, project));
    }

    @Test void removingSamplesAndReapplyingLimitsDoesNotResetUsage() throws Exception {
        Account owner = account(false);
        configure(owner, 2);
        UUID project = project(owner, "IMAGE_CLASSIFICATION");
        generate(project, 2);
        new JdbcTemplate(ImportIntegrationTest.PG.getPostgresDatabase()).update("DELETE FROM labeling.sample WHERE project_id=?", project);
        configure(owner, 2);
        assertEquals(2, quota(owner, "IMAGE").usedSamples());
        assertThrows(BusinessException.class, () -> generate(project, 1));
    }

    @Test void firstConfigurationCountsExistingSamplesAndCannotShrinkBelowUsage() throws Exception {
        Account owner = account(false);
        generate(project(owner, "STRUCTURED"), 3);
        configure(owner, 5);
        assertEquals(3, quota(owner, "STRUCTURED").usedSamples());
        Account admin = account(true);
        var exception = assertThrows(BusinessException.class, () -> quotas.configure(
                new ActorContext(admin.id(), "ENABLED", true), owner.id(), limits(2), "不能少于已用量"));
        assertEquals("SAMPLE_QUOTA_BELOW_USAGE", exception.code());
        assertTrue(quotas.list(owner.id()).stream().allMatch(row -> row.limitSamples() == 5));
    }

    @Test void concurrentProjectsCannotSpendTheSameRemainingQuota() throws Exception {
        Account owner = account(false);
        configure(owner, 2);
        UUID first = project(owner, "STRUCTURED"), second = project(owner, "STRUCTURED");
        var ready = new CountDownLatch(2);
        var start = new CountDownLatch(1);
        var executor = Executors.newFixedThreadPool(2);
        try {
            var jobs = List.of(first, second).stream().map(project -> executor.submit(() -> {
                ready.countDown();
                if (!start.await(5, TimeUnit.SECONDS)) throw new IllegalStateException("并发测试超时");
                try { generate(project, 2); return "OK"; }
                catch (BusinessException exception) { return exception.code(); }
            })).toList();
            assertTrue(ready.await(5, TimeUnit.SECONDS));
            start.countDown();
            var results = List.of(jobs.get(0).get(10, TimeUnit.SECONDS), jobs.get(1).get(10, TimeUnit.SECONDS));
            assertEquals(1L, results.stream().filter("OK"::equals).count());
            assertEquals(1L, results.stream().filter("SAMPLE_QUOTA_EXCEEDED"::equals).count());
            assertEquals(2, quota(owner, "STRUCTURED").usedSamples());
            assertEquals(2L, db.queryForObject("SELECT count(*) FROM sample s JOIN project p ON p.id=s.project_id WHERE p.owner_actor_id=?", Long.class, owner.id()));
        } finally { executor.shutdownNow(); }
    }

    @Test void onlyAdminCanConfigureAllFourCategoriesAndUsersSeeOnlyOwnQuota() throws Exception {
        Account owner = account(false), other = account(false), admin = account(true);
        String path = API + "/admin/users/" + owner.id() + "/sample-quotas";
        String payload = json.writeValueAsString(Map.of("limits", limits(5000), "reason", "盐城公司试用，各类 5000 条，不设到期"));
        mvc.perform(put(path).header("Authorization", "Bearer " + owner.token()).contentType("application/json").content(payload))
                .andExpect(status().isForbidden());
        mvc.perform(put(path).header("Authorization", "Bearer " + admin.token()).contentType("application/json").content(payload))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.length()").value(4));
        mvc.perform(get(API + "/me/sample-quotas").header("Authorization", "Bearer " + owner.token()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].remainingSamples").value(5000));
        mvc.perform(get(API + "/me/sample-quotas").header("Authorization", "Bearer " + other.token()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.length()").value(0));
        assertEquals(4L, db.queryForObject("SELECT count(*) FROM sample_quota_audit WHERE actor_id=?", Long.class, owner.id()));
        for (Object bad : List.of(Map.of("IMAGE", 2), Map.of("IMAGE", -1, "TIME_SERIES", 1, "STRUCTURED", 1, "SEMI_STRUCTURED", 1),
                Map.of("IMAGE", 1.5, "TIME_SERIES", 1, "STRUCTURED", 1, "SEMI_STRUCTURED", 1))) {
            mvc.perform(put(path).header("Authorization", "Bearer " + admin.token()).contentType("application/json")
                            .content(json.writeValueAsString(Map.of("limits", bad, "reason", "无效配置"))))
                    .andExpect(status().isUnprocessableEntity());
        }
    }

    private JsonNode upload(Account owner, UUID project, boolean preview) throws Exception {
        byte[] archive = ImportIntegrationTest.zip(Map.of("a.png", ImportIntegrationTest.image("png"), "b.png", ImportIntegrationTest.image("png")));
        var response = mvc.perform(post(API + "/projects/" + project + "/imports").header("Authorization", "Bearer " + owner.token())
                        .header("Idempotency-Key", UUID.randomUUID()).contentType("application/json")
                        .content(json.writeValueAsString(Map.of("filename", "images.zip", "sizeBytes", archive.length,
                                "sha256", ImportIntegrationTest.sha(archive), "previewBeforeImport", preview))))
                .andExpect(status().isCreated()).andReturn().getResponse();
        String batch = json.readTree(response.getContentAsString()).path("data").path("batchId").asText();
        for (int offset = 0; offset < archive.length; offset += 256) {
            byte[] chunk = java.util.Arrays.copyOfRange(archive, offset, Math.min(offset + 256, archive.length));
            mvc.perform(put(API + "/imports/" + batch + "/chunks").param("offset", "" + offset)
                            .header("Authorization", "Bearer " + owner.token()).header("X-Chunk-SHA256", ImportIntegrationTest.sha(chunk))
                            .contentType("application/octet-stream").content(chunk)).andExpect(status().isOk());
        }
        mvc.perform(post(API + "/imports/" + batch + "/complete").header("Authorization", "Bearer " + owner.token())
                        .header("Idempotency-Key", UUID.randomUUID())).andExpect(status().isAccepted());
        worker.runOnce();
        return json.readTree(mvc.perform(get(API + "/imports/" + batch).header("Authorization", "Bearer " + owner.token()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).path("data");
    }

    private UUID imageProject(Account owner) throws Exception {
        var result = mvc.perform(post(API + "/projects").header("Authorization", "Bearer " + owner.token())
                        .header("Idempotency-Key", UUID.randomUUID()).contentType("application/json")
                        .content("{\"name\":\"实际图像额度验收\",\"taskType\":\"IMAGE_CLASSIFICATION\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse();
        return UUID.fromString(json.readTree(result.getContentAsString()).path("data").path("projectId").asText());
    }

    @Test void previewIsFreeActualImageGenerationChargesOnceAndOverQuotaRollsBack() throws Exception {
        Account owner = account(false);
        configure(owner, 1);
        UUID project = imageProject(owner);
        JsonNode batch = upload(owner, project, true);
        assertEquals("READY", batch.path("status").asText());
        assertEquals(0, quota(owner, "IMAGE").usedSamples());
        String path = API + "/projects/" + project + "/imports/" + batch.path("batchId").asText() + "/tasks";
        String key = UUID.randomUUID().toString();
        String single = "{\"tasks\":[{\"data\":{\"image\":\"a.png\"}}]}";
        for (String replayKey : List.of(key, key, UUID.randomUUID().toString())) {
            mvc.perform(post(path).header("Authorization", "Bearer " + owner.token()).header("Idempotency-Key", replayKey)
                    .contentType("application/json").content(single)).andExpect(status().isOk());
        }
        assertEquals(1, quota(owner, "IMAGE").usedSamples());
        mvc.perform(post(path).header("Authorization", "Bearer " + owner.token()).header("Idempotency-Key", UUID.randomUUID())
                        .contentType("application/json").content("{\"tasks\":[{\"data\":{\"image\":\"b.png\"}}]}"))
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.error.code").value("SAMPLE_QUOTA_EXCEEDED"));
        assertEquals(1L, db.queryForObject("SELECT count(*) FROM sample WHERE project_id=?", Long.class, project));
    }

    @Test void automaticImportOverQuotaStopsRetryingAndLeavesNoPartialSamples() throws Exception {
        Account owner = account(false);
        configure(owner, 1);
        UUID project = imageProject(owner);
        JsonNode batch = upload(owner, project, false);
        assertEquals("FAILED", batch.path("status").asText());
        assertEquals("SAMPLE_QUOTA_EXCEEDED", batch.path("errorCode").asText());
        worker.runOnce();
        assertEquals(0, quota(owner, "IMAGE").usedSamples());
        assertEquals(0L, db.queryForObject("SELECT count(*) FROM sample WHERE project_id=?", Long.class, project));
    }
}
