package com.englishflow.assessment.security;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Collection;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Check the exact session after local signature/issuer verification, including direct
 * service calls. Revocation and consent cannot be cached until access-token expiry. */
final class LiveLearnerSession implements JwtDecoder {
    private final JwtDecoder local;
    private final URI principal;
    private final ObjectMapper json = new ObjectMapper();
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2))
            .followRedirects(HttpClient.Redirect.NEVER).build();

    LiveLearnerSession(JwtDecoder local, String origin) {
        this.local = local;
        URI base = URI.create(origin);
        if (base.getHost() == null || base.getUserInfo() != null || base.getQuery() != null
                || base.getFragment() != null || !base.getPath().isEmpty()
                || !("https".equals(base.getScheme()) || "http".equals(base.getScheme()))) {
            throw new IllegalArgumentException("IAM origin required");
        }
        principal = base.resolve("/api/v1/iam/principal/me");
    }

    @Override
    public Jwt decode(String raw) {
        Jwt token = local.decode(raw);
        Object roles = token.getClaim("roles");
        if (!(roles instanceof Collection<?> values ? values.contains("learner") : "learner".equals(roles))) {
            return token;
        }
        try {
            var request = HttpRequest.newBuilder(principal).timeout(Duration.ofSeconds(3))
                    .header("Authorization", "Bearer " + token.getTokenValue()).GET().build();
            var result = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
            if (result.statusCode() == 200 && result.body().length <= 524288
                    && matches(token, json.readTree(result.body()).path("data"))) return token;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (java.io.IOException | RuntimeException unavailable) {
            // Never log bearer values, the principal document, or transport details.
        }
        throw new BadJwtException("Learner session is no longer valid");
    }

    static boolean matches(Jwt token, JsonNode fact) {
        return bound(token.getSubject(), fact.path("principalId"))
                && bound(token.getClaimAsString("tenant_id"), fact.path("tenantId"))
                && bound(token.getClaimAsString("session_id"), fact.path("sessionId"))
                && bound(token.getClaimAsString("device_id"), fact.path("deviceId"))
                && (!"GRANTED".equals(token.getClaimAsString("consent_state")) || "ACTIVE".equals(fact.path("status").asString(""))
                && fact.path("consentState").path("accepted").asBoolean(false));
    }

    private static boolean bound(String expected, JsonNode value) {
        return expected != null && !expected.isBlank() && expected.equals(value.asString(""));
    }
}
