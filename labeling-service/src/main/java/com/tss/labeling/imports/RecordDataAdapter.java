package com.tss.labeling.imports;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.tss.labeling.common.BusinessException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.concurrent.TimeUnit;

import static com.tss.labeling.common.WorkflowStore.error;

/** 运行平台自有的结构化和半结构化数据解析、校验及导出工具。 */
@Service
public class RecordDataAdapter {
    private final ObjectMapper json;
    private final String python;
    private final Path adapterRoot;
    private final Path workRoot;
    private final long timeoutSeconds;

    public RecordDataAdapter(ObjectMapper json,
            @Value("${labeling.record-data.python:python}") String python,
            @Value("${labeling.record-data.adapter-root:./record-data-adapter}") String adapterRoot,
            @Value("${labeling.record-data.work-root:./data/labeling/record-jobs}") String workRoot,
            @Value("${labeling.record-data.timeout-seconds:60}") long timeoutSeconds) {
        this.json = json;
        this.python = python;
        this.adapterRoot = Path.of(adapterRoot).toAbsolutePath().normalize();
        this.workRoot = Path.of(workRoot).toAbsolutePath().normalize();
        this.timeoutSeconds = Math.max(1, timeoutSeconds);
    }

    public JsonNode parse(Path file, String sourceName, boolean structured) {
        return withJob(job -> {
            Files.copy(file, job.resolve("source.input"));
            ObjectNode request = request("recordsParse");
            request.put("sourceName", sourceName).put("structured", structured);
            JsonNode response = invoke(job, request);
            Path output = job.resolve("records.jsonl");
            if (Files.size(output) > 64L * 1024 * 1024) throw new IOException("解析输出过大");
            var records = json.createArrayNode();
            try (var reader = Files.newBufferedReader(output)) {
                String line;
                while ((line = reader.readLine()) != null) {
                    if (records.size() >= 10000) throw new IOException("记录数超过上限");
                    records.add(json.readTree(line));
                }
            }
            ((ObjectNode) response).set("records", records);
            return response;
        });
    }

    public JsonNode sourceView(Path file, String sourceName, long sourceRow) {
        return withJob(job -> {
            Files.copy(file, job.resolve("source.input"));
            ObjectNode request = request("recordsSourceView");
            request.put("sourceName", sourceName).put("sourceRow", sourceRow);
            invoke(job, request);
            Path result = job.resolve("source-view.json");
            if (Files.size(result) > 64L * 1024 * 1024) throw new IOException("原文映射过大");
            return json.readTree(result.toFile());
        });
    }

    public JsonNode operation(String action, JsonNode fields) {
        if (!java.util.Set.of("recordsConfig", "recordsValidate", "recordsIssues").contains(action))
            throw new IllegalArgumentException("记录操作无效");
        return withJob(job -> {
            ObjectNode request = request(action);
            if (fields != null && fields.isObject()) request.setAll((ObjectNode) fields);
            return invoke(job, request);
        });
    }

    public byte[] parquet(JsonNode rows) {
        return withJob(job -> {
            json.writeValue(job.resolve("rows.json").toFile(), rows);
            invoke(job, request("recordsParquet"));
            Path output = job.resolve("records.parquet");
            if (Files.size(output) > 64L * 1024 * 1024) throw new IOException("Parquet 导出过大");
            return Files.readAllBytes(output);
        });
    }

    private ObjectNode request(String action) {
        ObjectNode request = json.createObjectNode();
        request.put("protocolVersion", 1).put("action", action);
        return request;
    }

    private JsonNode invoke(Path job, ObjectNode request) throws IOException, InterruptedException {
        if (!Files.isRegularFile(adapterRoot.resolve("record_worker.py"))
                || !Files.isRegularFile(adapterRoot.resolve("record_codec.py")))
            throw error(HttpStatus.SERVICE_UNAVAILABLE.value(), "RECORD_WORKER_UNAVAILABLE", "平台记录数据处理模块尚未配置");
        json.writeValue(job.resolve("request.json").toFile(), request);
        Path outputFile = job.resolve("worker-output.json");
        Process process = new ProcessBuilder(python, adapterRoot.resolve("record_worker.py").toString(), job.toString())
                .directory(adapterRoot.toFile())
                .redirectOutput(outputFile.toFile())
                .redirectError(job.resolve("worker.log").toFile())
                .start();
        if (!process.waitFor(timeoutSeconds, TimeUnit.SECONDS)) {
            process.destroyForcibly();
            throw error(HttpStatus.SERVICE_UNAVAILABLE.value(), "RECORD_WORKER_TIMEOUT", "记录数据处理超时");
        }
        if (Files.size(outputFile) > 1024 * 1024)
            throw error(HttpStatus.SERVICE_UNAVAILABLE.value(), "RECORD_WORKER_FAILED", "记录数据处理响应过大");
        byte[] output = Files.readAllBytes(outputFile);
        if (process.exitValue() != 0) {
            try {
                JsonNode response = json.readTree(output);
                String message = response.path("error").path("message").asText("记录数据处理失败");
                throw error(HttpStatus.UNPROCESSABLE_ENTITY.value(), "RECORD_DATA_INVALID", message);
            } catch (IOException ignored) {
                throw error(HttpStatus.SERVICE_UNAVAILABLE.value(), "RECORD_WORKER_FAILED", "记录数据处理失败");
            }
        }
        JsonNode response = json.readTree(output);
        if (!response.path("ok").asBoolean() || response.path("protocolVersion").asInt() != 1)
            throw error(HttpStatus.SERVICE_UNAVAILABLE.value(), "RECORD_WORKER_FAILED", "记录数据处理响应无效");
        return response.path("data");
    }

    private <T> T withJob(JobOperation<T> operation) {
        Path job = null;
        try {
            Files.createDirectories(workRoot);
            job = Files.createTempDirectory(workRoot, "job-");
            return operation.run(job);
        } catch (BusinessException failure) {
            throw failure;
        } catch (InterruptedException failure) {
            Thread.currentThread().interrupt();
            throw error(HttpStatus.SERVICE_UNAVAILABLE.value(), "RECORD_WORKER_INTERRUPTED", "记录数据处理已中断");
        } catch (IOException failure) {
            throw error(HttpStatus.SERVICE_UNAVAILABLE.value(), "RECORD_WORKER_FAILED", "记录数据处理暂不可用");
        } finally {
            if (job != null) {
                try (var paths = Files.walk(job)) {
                    paths.sorted(Comparator.reverseOrder()).forEach(path -> {
                        try { Files.deleteIfExists(path); } catch (IOException ignored) { }
                    });
                } catch (IOException ignored) { }
            }
        }
    }

    @FunctionalInterface
    private interface JobOperation<T> { T run(Path job) throws IOException, InterruptedException; }
}
