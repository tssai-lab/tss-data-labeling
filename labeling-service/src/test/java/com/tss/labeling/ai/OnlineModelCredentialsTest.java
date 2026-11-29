package com.tss.labeling.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tss.labeling.common.BusinessException;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class OnlineModelCredentialsTest {
    private final ObjectMapper json = new ObjectMapper();
    private final String storageKey = Base64.getEncoder().encodeToString(new byte[32]);

    @Test
    void ciphertextIsBoundToConnectionAndRotationPreservesPreviousSnapshot() {
        var credentials = new OnlineModelCredentials(json, storageKey, "") {
            @Override
            void test(JsonNode config, String apiKey) {
                assertTrue(apiKey.startsWith("fixture-"));
            }
        };
        UUID id = UUID.randomUUID();
        var config = json.createObjectNode().put("connectionId", id.toString());
        var previous = config.deepCopy().put("encryptedApiKey", credentials.testAndEncrypt(id, config, "fixture-original"));
        config.put("encryptedApiKey", credentials.testAndEncrypt(id, config, "fixture-rotated"));

        assertFalse(config.toString().contains("fixture-rotated"));
        assertEquals("fixture-rotated", credentials.decrypt(config));
        assertEquals("fixture-original", credentials.decrypt(previous));
        assertNotEquals(config.get("encryptedApiKey").asText(), credentials.testAndEncrypt(id, config, "fixture-rotated"));
        config.put("connectionId", UUID.randomUUID().toString());
        assertEquals("MODEL_CREDENTIAL_STORAGE_UNAVAILABLE",
                assertThrows(BusinessException.class, () -> credentials.decrypt(config)).code());
    }

    @Test
    void unapprovedEndpointAndInvalidKeyAreRejectedBeforeTheProbe() {
        var credentials = new OnlineModelCredentials(json, storageKey, "approved.example");
        var config = json.createObjectNode().put("endpoint", "https://approved.example.evil.example/chat/completions");
        UUID id = UUID.randomUUID();
        assertEquals("MODEL_ENDPOINT_NOT_ALLOWED",
                assertThrows(BusinessException.class, () -> credentials.testAndEncrypt(id, config, "fixture-secret")).code());
        assertEquals("INVALID_MODEL_KEY",
                assertThrows(BusinessException.class, () -> credentials.testAndEncrypt(id, config, "fixture\nheader")).code());
    }
}
