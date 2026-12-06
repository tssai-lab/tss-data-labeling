package com.tss.labeling.ai;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AiControllerCredentialTransportTest {
    private final AiController controller = new AiController(null, null, null, null);

    @Test
    void httpEntryRequiresExplicitConfigurationAndMatchingHostAndPort() {
        var request = new MockHttpServletRequest();
        request.setServerName("labeling.example");
        request.setServerPort(8001);
        request.setMethod("GET");
        assertFalse(controller.allowHttpCredentialRequest(request));

        ReflectionTestUtils.setField(controller, "credentialHttpOrigin", "http://labeling.example:8001");
        assertTrue(controller.allowHttpCredentialRequest(request));
        request.setServerPort(8080);
        assertFalse(controller.allowHttpCredentialRequest(request));
        request.setServerPort(8001);
        request.setServerName("other.example");
        assertFalse(controller.allowHttpCredentialRequest(request));
    }

    @Test
    void postingACredentialOverHttpRequiresExactBrowserOrigin() {
        ReflectionTestUtils.setField(controller, "credentialHttpOrigin", "http://labeling.example:8001");
        var request = new MockHttpServletRequest();
        request.setServerName("labeling.example");
        request.setServerPort(8001);
        request.setMethod("POST");
        assertFalse(controller.allowHttpCredentialRequest(request));
        request.addHeader("Origin", "http://other.example:8001");
        assertFalse(controller.allowHttpCredentialRequest(request));
        request.removeHeader("Origin");
        request.addHeader("Origin", "http://labeling.example:8001");
        assertTrue(controller.allowHttpCredentialRequest(request));
    }
}
