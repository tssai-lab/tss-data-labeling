package com.tss.labeling.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.Locale;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import javax.net.ssl.HttpsURLConnection;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import static com.tss.labeling.common.WorkflowStore.error;

@Component
public class OnlineModelCredentials {
    private final ObjectMapper json;
    private final String encryptionKey;
    private final String allowedHosts;
    private final SecureRandom random = new SecureRandom();

    public OnlineModelCredentials(ObjectMapper json,
            @Value("${LABELING_ONLINE_MODEL_ENCRYPTION_KEY:}") String encryptionKey,
            @Value("${LABELING_ONLINE_MODEL_HOSTS:}") String allowedHosts) {
        this.json = json;
        this.encryptionKey = encryptionKey;
        this.allowedHosts = allowedHosts;
    }

    public String testAndEncrypt(UUID id, JsonNode config, String apiKey) {
        if (apiKey == null || apiKey.isBlank() || apiKey.length() > 2000
                || apiKey.chars().anyMatch(ch -> ch < 33 || ch > 126))
            throw error(422, "INVALID_MODEL_KEY", "请输入有效的 API Key");
        byte[] nonce = new byte[12];
        random.nextBytes(nonce);
        Cipher cipher = cipher(Cipher.ENCRYPT_MODE, nonce, id);
        test(config, apiKey);
        try {
            var encoder = Base64.getEncoder();
            return encoder.encodeToString(nonce) + "." + encoder.encodeToString(cipher.doFinal(apiKey.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException failure) {
            throw credentialUnavailable();
        }
    }

    public String decrypt(JsonNode config) {
        try {
            UUID id = UUID.fromString(config.path("connectionId").asText());
            String[] parts = config.path("encryptedApiKey").asText().split("\\.", -1);
            var decoder = Base64.getDecoder();
            var cipher = cipher(Cipher.DECRYPT_MODE, decoder.decode(parts[0]), id);
            return new String(cipher.doFinal(decoder.decode(parts[1])), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | IllegalArgumentException | IndexOutOfBoundsException failure) {
            throw credentialUnavailable();
        }
    }

    private Cipher cipher(int mode, byte[] nonce, UUID id) {
        try {
            byte[] key = Base64.getDecoder().decode(encryptionKey);
            if (key.length != 32 || nonce.length != 12) throw credentialUnavailable();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
            cipher.updateAAD(id.toString().getBytes(StandardCharsets.UTF_8));
            return cipher;
        } catch (IllegalArgumentException | GeneralSecurityException failure) {
            throw credentialUnavailable();
        }
    }

    void test(JsonNode config, String apiKey) {
        URI endpoint = URI.create(config.path("endpoint").asText());
        if (!"https".equals(endpoint.getScheme()) || endpoint.getHost() == null
                || endpoint.getUserInfo() != null || endpoint.getQuery() != null || endpoint.getFragment() != null
                || (endpoint.getPort() != -1 && endpoint.getPort() != 443)
                || Arrays.stream(allowedHosts.split(",")).map(String::trim).map(host -> host.toLowerCase(Locale.ROOT))
                    .noneMatch(endpoint.getHost().toLowerCase(Locale.ROOT)::equals))
            throw error(422, "MODEL_ENDPOINT_NOT_ALLOWED", "该模型域名尚未配置在服务端允许列表中");

        boolean openAi = "openai-chat".equals(config.path("protocol").asText());
        ObjectNode body = json.createObjectNode().put("model", config.path("model").asText());
        if (openAi) {
            body.put("stream", false).put("temperature", 0);
            if (config.path("enableThinking").isBoolean()) body.set("enable_thinking", config.get("enableThinking"));
            body.putObject("response_format").put("type", "json_object");
            body.putArray("messages").addObject().put("role", "user").put("content",
                    "Connection test with synthetic data. Return only this JSON object: {\"label\":\"OK\",\"confidence\":null}.");
        } else {
            ObjectNode input = body.putObject("input");
            input.put("task", "Synthetic connection test. Return the only allowed label.");
            input.put("guidelines", "Return OK.").putArray("labels").add("OK");
            input.putObject("sample").putArray("values").add(1);
            ObjectNode schema = body.putObject("outputSchema").put("type", "object");
            schema.putArray("required").add("label");
            schema.put("additionalProperties", false);
            var properties = schema.putObject("properties");
            properties.putObject("label").put("type", "string").putArray("enum").add("OK");
            properties.putObject("confidence").putArray("type").add("number").add("null");
        }
        HttpsURLConnection connection = null;
        try {
            connection = (HttpsURLConnection) endpoint.toURL().openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(8000);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Authorization", "Bearer " + apiKey);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setDoOutput(true);
            try (var output = connection.getOutputStream()) { output.write(json.writeValueAsBytes(body)); }
            int status = connection.getResponseCode();
            if (status == 401 || status == 403) throw error(422, "MODEL_AUTH_FAILED", "API Key 无效或没有调用该模型的权限");
            if (status == 429) throw error(422, "MODEL_RATE_LIMITED", "模型接口限流或额度不足");
            if (status < 200 || status >= 300) throw error(422, "MODEL_TEST_FAILED", "模型连接测试失败，请检查地址和模型 ID");
            JsonNode result;
            try (var stream = connection.getInputStream()) {
                byte[] response = stream.readNBytes(65537);
                if (response.length > 65536) throw invalidOutput();
                result = json.readTree(response);
            }
            if (result == null) throw invalidOutput();
            if (openAi) {
                JsonNode choice = result.at("/choices/0");
                if ("length".equals(choice.path("finish_reason").asText())) throw invalidOutput();
                result = json.readTree(choice.at("/message/content").asText());
            }
            if (result == null || !result.isObject() || !"OK".equals(result.path("label").asText())
                    || result.size() != (result.has("confidence") ? 2 : 1)
                    || (openAi && !result.has("confidence"))) throw invalidOutput();
            JsonNode confidence = result.path("confidence");
            if (!confidence.isMissingNode() && !confidence.isNull()
                    && (!confidence.isNumber() || !Double.isFinite(confidence.asDouble())
                        || confidence.asDouble() < 0 || confidence.asDouble() > 1)) throw invalidOutput();
        } catch (com.fasterxml.jackson.core.JsonProcessingException failure) {
            throw invalidOutput();
        } catch (IOException failure) {
            throw error(422, "MODEL_TEST_FAILED", "模型接口连接失败或超时");
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static RuntimeException invalidOutput() {
        return error(422, "MODEL_OUTPUT_INVALID", "模型响应未通过预测格式测试");
    }

    private static RuntimeException credentialUnavailable() {
        return error(503, "MODEL_CREDENTIAL_STORAGE_UNAVAILABLE", "模型凭据存储不可用，请联系管理员");
    }
}
