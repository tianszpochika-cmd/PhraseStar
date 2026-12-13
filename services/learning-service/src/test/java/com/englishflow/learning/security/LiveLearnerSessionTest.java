package com.englishflow.learning.security;

import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.Jwt;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;

class LiveLearnerSessionTest {
    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void liveSessionRequiresMatchingDeviceOwnerTenantSessionAndConsent() {
        var token = Jwt.withTokenValue("test").header("alg", "RS256").subject("account")
                .claim("session_id", "session").claim("tenant_id", "platform")
                .claim("device_id", "device").claim("consent_state", "GRANTED").build();
        String live = """
                {"principalId":"account","tenantId":"platform","sessionId":"session","deviceId":"device",
                 "status":"ACTIVE","consentState":{"accepted":true}}
                """;
        assertTrue(LiveLearnerSession.matches(token, mapper.readTree(live)));
        for (String field : new String[]{"account", "platform", "session", "device", "ACTIVE"}) {
            assertFalse(LiveLearnerSession.matches(token, mapper.readTree(live.replace("\"" + field + "\"", "\"other\""))));
        }
        assertFalse(LiveLearnerSession.matches(token, mapper.readTree(live.replace("true", "false"))));
        assertFalse(LiveLearnerSession.matches(token, mapper.readTree("{}")));
    }
}
