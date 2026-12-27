package com.englishflow.gateway.filter;

import com.englishflow.gateway.config.GatewayProperties;
import com.englishflow.gateway.policy.GatewayRoutePolicy;
import com.englishflow.gateway.support.GatewayAuthenticationFailureHandler;
import java.net.URI;
import java.time.Duration;
import java.util.Collection;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import static com.englishflow.gateway.filter.LocalSessionDiagnostics.Verdict;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.core.Ordered;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;
import tools.jackson.databind.JsonNode;

/** A valid signature alone does not prove that a learner session is still active.
 * IAM handles its own authentication routes, including idempotent logout. */
@Component
final class LiveLearnerSessionFilter implements GlobalFilter, Ordered {
    private final GatewayAuthenticationFailureHandler denied;
    private final GatewayRoutePolicy policy;
    private final URI uri;
    private final WebClient client = WebClient.create();

    LiveLearnerSessionFilter(GatewayProperties properties, GatewayRoutePolicy policy,
                             GatewayAuthenticationFailureHandler denied) {
        this.denied = denied;
        this.policy = policy;
        uri = properties.identity().iamUri().resolve("/api/v1/iam/principal/me");
    }

    @Override
    public int getOrder() { return Ordered.HIGHEST_PRECEDENCE + 41; }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
        String path = exchange.getRequest().getPath().pathWithinApplication().value();
        if (policy.permitsAnonymous(exchange.getRequest()) || policy.isKnownPreflight(exchange.getRequest())
                || path.startsWith("/api/v1/auth/") || path.startsWith("/api/v1/iam/")) {
            return chain.filter(exchange);
        }
        return exchange.getPrincipal().ofType(JwtAuthenticationToken.class)
                .map(JwtAuthenticationToken::getToken)
                .filter(jwt -> jwt.getClaim("roles") instanceof Collection<?> roles
                        ? roles.contains("learner") : "learner".equals(jwt.getClaim("roles")))
                .flatMap(jwt -> verify(jwt,exchange))
                .defaultIfEmpty(true) // non-learner routes retain their own PEP
                .flatMap(ok -> ok ? chain.filter(exchange) : denied.commence(exchange, null));
    }

    private Mono<Boolean> verify(Jwt jwt,ServerWebExchange exchange) {
        long start=System.nanoTime();
        var status=new AtomicInteger(0);
        return client.get().uri(uri).headers(headers -> {
                    headers.setBearerAuth(jwt.getTokenValue());
                    for (String name:java.util.List.of("X-Request-Id","X-Trace-Id")) {
                        String value=exchange.getRequest().getHeaders().getFirst(name);
                        if (value!=null) headers.set(name,value);
                    }
                })
                .exchangeToMono(response -> {
                    int code=response.statusCode().value();
                    status.set(code);
                    if (code!=200) return Mono.just(rejected(code));
                    return response.bodyToMono(JsonNode.class)
                            .map(node -> matches(jwt,node.path("data")) ? Verdict.ACTIVE : Verdict.MISMATCH);
                })
                .timeout(Duration.ofSeconds(3)).defaultIfEmpty(Verdict.EMPTY)
                .onErrorResume(failure -> Mono.just(failure instanceof TimeoutException ? Verdict.TIMEOUT
                        : status.get()==200 ? Verdict.INVALID_DATA : Verdict.UNREACHABLE))
                .map(verdict -> {
                    LocalSessionDiagnostics.checked(exchange,verdict,status.get(),start);
                    return verdict==Verdict.ACTIVE;
                });
    }

    static Verdict rejected(int status) {
        return switch(status) {
            case 401,403 -> Verdict.REFUSED;
            case 429 -> Verdict.RATE_LIMIT;
            default -> Verdict.IAM_ERROR;
        };
    }

    static boolean matches(Jwt token, JsonNode fact) {
        return bound(token.getSubject(), fact.path("principalId"))
                && bound(token.getClaimAsString("tenant_id"), fact.path("tenantId"))
                && bound(token.getClaimAsString("session_id"), fact.path("sessionId"))
                && bound(token.getClaimAsString("device_id"), fact.path("deviceId"))
                && (!"GRANTED".equals(token.getClaimAsString("consent_state"))
                    || "ACTIVE".equals(fact.path("status").asString(""))
                    && fact.path("consentState").path("accepted").asBoolean(false));
    }

    private static boolean bound(String expected, JsonNode value) {
        return expected != null && !expected.isBlank() && expected.equals(value.asString(""));
    }
}
