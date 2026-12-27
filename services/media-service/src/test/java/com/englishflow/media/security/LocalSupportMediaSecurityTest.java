package com.englishflow.media.security;

import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.oauth2.jwt.Jwt;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class LocalSupportMediaSecurityTest {
    private static final String URL = "/internal/v1/media/local-support-objects";
    private static final String IAM = "https://127.0.0.1";
    private static final String CLIENT = "admin-ops-service";
    private static final String PERMISSION = "media:support:local";

    @Test
    void workloadJwtCannotEnterAnyOtherEndpoint() {
        var matcher = LocalSupportMediaSecurity.OBJECT_ENDPOINT;
        assertTrue(matcher.matches(new MockHttpServletRequest("POST",URL)));
        assertFalse(matcher.matches(new MockHttpServletRequest("GET",URL)));
        assertFalse(matcher.matches(new MockHttpServletRequest("POST",URL + "/extra")));
        assertFalse(matcher.matches(new MockHttpServletRequest("POST","/internal/v1/media/uploads")));
    }

    @Test
    void exclusiveIamWorkloadAndShortLivedPlatformPermissionRequired() {
        var validator = LocalSupportMediaSecurity.workload(IAM,"local");
        assertFalse(validator.validate(token().build()).hasErrors());
        for (var invalid : List.of(
                token().subject("learner").build(),
                token().claim("token_type","access").build(),
                token().claim("tenant_id","other").build(),
                token().claim("service_id","other").build(),
                token().claim("client_id","other").build(),
                token().claim("scope","media:read").build(),
                token().claim("permissions",List.of(PERMISSION,"media:read")).build(),
                token().issuer("https://other.invalid").build(),
                token().audience(List.of("other")).build(),
                token().expiresAt(Instant.now().plusSeconds(360)).build(),
                token().issuedAt(Instant.now().minusSeconds(30)).expiresAt(Instant.now().minusSeconds(10)).build())) {
            assertTrue(validator.validate(invalid).hasErrors());
        }
    }

    private static Jwt.Builder token() {
        var now = Instant.now().minusSeconds(1);
        return Jwt.withTokenValue("fixture").header("alg","RS256").issuer(IAM).audience(List.of("local"))
                .subject(CLIENT).issuedAt(now).expiresAt(now.plusSeconds(300))
                .claim("token_type","service").claim("tenant_id","platform")
                .claim("service_id",CLIENT).claim("client_id",CLIENT)
                .claim("permissions",List.of(PERMISSION)).claim("scope",PERMISSION);
    }
}
