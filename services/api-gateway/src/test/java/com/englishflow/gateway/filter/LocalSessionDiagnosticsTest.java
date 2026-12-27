package com.englishflow.gateway.filter;

import com.englishflow.gateway.config.GatewayProperties;
import com.englishflow.gateway.policy.GatewayRoutePolicy;
import com.englishflow.gateway.support.GatewayAuthenticationFailureHandler;
import com.englishflow.gateway.support.SecurityAuditRecorder;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import reactor.core.publisher.Mono;
import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@ExtendWith(OutputCaptureExtension.class)
class LocalSessionDiagnosticsTest {
    private static final String TRACE="a1".repeat(16),REQUEST="req-"+TRACE;
    private static final String FACT="""
            {"data":{"principalId":"isolated-actor","tenantId":"platform","deviceId":"test-device",
            "sessionId":"test-session","consentState":{"accepted":true},"status":"ACTIVE"}}
            """;
    private HttpServer server;
    private final AtomicInteger status=new AtomicInteger(200);
    private final AtomicReference<String> response=new AtomicReference<>(FACT);
    private final AtomicReference<String> ids=new AtomicReference<>("");
    private LiveLearnerSessionFilter live;
    private volatile boolean slow;

    @BeforeEach void open() throws Exception {
        server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/api/v1/iam/principal/me",req->{
            ids.set(req.getRequestHeaders().getFirst("X-Request-Id")+"/"+req.getRequestHeaders().getFirst("X-Trace-Id"));
            try(req){
                if(slow) try {Thread.sleep(3500);}catch(InterruptedException e){Thread.currentThread().interrupt();}
                byte[] body=response.get().getBytes(UTF_8);
                req.getResponseHeaders().add("Content-Type","application/json");
                req.sendResponseHeaders(status.get(),body.length);
                req.getResponseBody().write(body);
            }
        });
        server.start();
        var props=mock(GatewayProperties.class);
        when(props.identity()).thenReturn(new GatewayProperties.Identity(true,"http://127.0.0.1:"+server.getAddress().getPort()));
        when(props.requestContext()).thenReturn(new GatewayProperties.RequestContext(128));
        var audit=mock(SecurityAuditRecorder.class);
        when(audit.record(any(),anyLong())).thenReturn(Mono.empty());
        live=new LiveLearnerSessionFilter(props,new GatewayRoutePolicy(),new GatewayAuthenticationFailureHandler(props,audit));
    }

    @AfterEach void close(){server.stop(0);}

    private void probe(boolean active) {
        var token=Jwt.withTokenValue("synthetic-secret-marker").header("alg","RS256")
                .subject("isolated-actor").claim("tenant_id","platform").claim("session_id","test-session")
                .claim("device_id","test-device").claim("roles",List.of("learner")).claim("consent_state","GRANTED").build();
        var raw=MockServerWebExchange.from(MockServerHttpRequest.get("/api/v1/learner/home?query=never-print")
                .header("X-Trace-Id",TRACE).header("X-Request-Id",REQUEST).build());
        var exchange=raw.mutate().principal(Mono.just(new JwtAuthenticationToken(token))).build();
        raw.getResponse().getHeaders().set("X-Trace-Id",TRACE);
        raw.getResponse().getHeaders().set("X-Request-Id",REQUEST);
        var calls=new AtomicInteger();
        new LocalSessionDiagnostics().filter(exchange,e->live.filter(e,accepted->{
            calls.incrementAndGet();
            return accepted.getResponse().setComplete();
        })).block(Duration.ofSeconds(6));
        assertEquals(active?1:0,calls.get());
        assertEquals(REQUEST+"/"+TRACE,ids.get());
        if(!active) {
            assertEquals(401,raw.getResponse().getStatusCode().value());
            var body=raw.getResponse().getBodyAsString().block();
            assertTrue(body.contains("Authentication is required."));
            assertFalse(body.contains("verdict") || body.contains("test-session") || body.contains("isolated-actor"));
        }
    }

    @Test void correlatesWithoutIdentitiesOrBody(CapturedOutput output) {
        probe(true);
        response.set(FACT.replace("test-device","rejected-device"));
        probe(false);
        response.set("broken-json");
        probe(false);
        response.set("");
        probe(false);
        for(int code:List.of(401,403,429,503)) {status.set(code);probe(false);}
        // A downstream block() may return before Reactor invokes doFinally.
        org.awaitility.Awaitility.await().atMost(Duration.ofSeconds(2)).until(() ->
                output.getAll().lines().filter(s->s.contains("local_session service=gateway")).count()==8);
        var lines=output.getAll().lines().filter(s->s.contains("local_session service=gateway")).toList();
        for(String verdict:List.of("ACTIVE","MISMATCH","REFUSED","INVALID_DATA","EMPTY","RATE_LIMIT","IAM_ERROR")) {
            assertTrue(lines.stream().anyMatch(line->line.contains("verdict="+verdict)),verdict);
        }
        for(String s:lines) {
            assertTrue(s.contains("requestId="+REQUEST+" traceId="+TRACE));
            for(String sensitive:List.of("isolated-actor","never-print","test-device","test-session","synthetic-secret-marker","broken-json")) {
                assertFalse(s.contains(sensitive));
            }
        }
    }

    @Test void sameThreeSecondTimeoutStillRejects(CapturedOutput output) {
        slow=true;
        probe(false);
        org.awaitility.Awaitility.await().atMost(Duration.ofSeconds(2)).untilAsserted(() ->
                assertTrue(output.getAll().contains("status=401 stage=IAM verdict=TIMEOUT")));
    }

    @Test void namesAreFixedAndArbitraryIdsAreNotLogged() {
        var ex=MockServerWebExchange.from(MockServerHttpRequest.get("/api/v1/private/must-not-appear"));
        ex.getResponse().getHeaders().set("X-Request-Id","must-not-appear");
        ex.getResponse().getHeaders().set("X-Trace-Id","must-not-appear");
        String text=LocalSessionDiagnostics.line(ex,LocalSessionDiagnostics.operation(ex.getRequest().getPath().value()),
                null,401,4,reactor.core.publisher.SignalType.ON_COMPLETE);
        assertFalse(text.contains("must-not-appear"));
        assertTrue(text.contains("stage=INGRESS"));
        assertEquals("SUBMIT",LocalSessionDiagnostics.operation("/api/v1/assessment/sessions/private/attempts"));
    }
}
