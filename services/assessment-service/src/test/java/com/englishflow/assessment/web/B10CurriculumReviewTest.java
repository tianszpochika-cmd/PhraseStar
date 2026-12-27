package com.englishflow.assessment.web;

import com.englishflow.assessment.adapter.content.HttpProtectedContentSnapshotTransport;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;

class B10CurriculumReviewTest {
    private static final String HASH = "a".repeat(64);
    private static final String RULE = "b".repeat(64);
    private static final String CODE = "lab.practice.gate";
    private static final String SNAPSHOT = "snap_reading_123";
    private final ObjectMapper mapper = new ObjectMapper();
    private final AtomicInteger calls = new AtomicInteger();
    private final AtomicReference<String> body = new AtomicReference<>();
    private final AtomicReference<String> authorization = new AtomicReference<>();
    private final AtomicReference<String> result = new AtomicReference<>();
    private final AtomicInteger status = new AtomicInteger(200);
    private JdbcTemplate jdbc;
    private HttpServer server;
    private B10AssessmentJdbcController controller;

    @BeforeEach
    void setUp() throws Exception {
        jdbc = new JdbcTemplate(new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID()
                + ";MODE=MySQL;DB_CLOSE_DELAY=-1","sa",""));
        jdbc.execute("""
                CREATE TABLE b10_assessment_report(
                    tenant_id VARCHAR(64), principal_id VARCHAR(64), report_id VARCHAR(64), session_id VARCHAR(64),
                    attempt_id VARCHAR(64), status VARCHAR(16), score_bucket VARCHAR(16))
                """);
        jdbc.execute("""
                CREATE TABLE b10_assessment_session(
                    tenant_id VARCHAR(64), principal_id VARCHAR(64), session_id VARCHAR(64), status VARCHAR(16),
                    mode VARCHAR(16), content_code VARCHAR(128), content_version_id BIGINT,
                    items_json VARCHAR(4000), answers_json VARCHAR(4000), snapshot_hash VARCHAR(64),
                    owner_snapshot_ref VARCHAR(128), last_report_id VARCHAR(64), last_attempt_id VARCHAR(64))
                """);
        jdbc.update("""
                INSERT INTO b10_assessment_report VALUES
                  ('platform','learner-one','report-one','session-one','attempt-one','READY','ZERO')
                """);
        var items = List.of(Map.of("itemId",111,"stem","My desk ___ here.","ruleDigest",RULE,
                "options",List.of(Map.of("optionId","a","label","is"),Map.of("optionId","b","label","are"))));
        jdbc.update("""
                INSERT INTO b10_assessment_session VALUES ('platform','learner-one','session-one','ASSESSED',
                   'PRACTICE',?,123,?,?,?,?, 'report-one','attempt-one')
                """, CODE, mapper.writeValueAsString(items), "{\"111\":\"b\"}", HASH,SNAPSHOT);
        result.set(mapper.writeValueAsString(Map.of("contentVersionId",123, "snapshotId",SNAPSHOT,
                "snapshotHash",HASH,"items",List.of(Map.of("itemId",111,"ruleDigest",RULE,
                        "answerOptionId","a","explanation",Map.of("zh-CN","单数用 is。","en-US","My desk is here."))))));
        server = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/internal/v1/content/assessment-snapshots/123/review", exchange -> {
            calls.incrementAndGet();
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            body.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] response = result.get().getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type","application/json");
            exchange.sendResponseHeaders(status.get(),response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        server.start();
        controller = create(true);
    }

    private B10AssessmentJdbcController create(boolean enabled) {
        String origin = "http://127.0.0.1:" + server.getAddress().getPort();
        var transport = new HttpProtectedContentSnapshotTransport(mapper,origin,() -> "test-workload",Duration.ofSeconds(2),enabled);
        return new B10AssessmentJdbcController(jdbc,mapper,origin,null,transport,null);
    }

    @AfterEach
    void close() {
        if (server != null) server.stop(0);
    }

    @Test
    void theOwnerRequestsOnlyTheBoundItemWithAWorkloadCredential() {
        assertFalse(read("learner-one",null).containsKey("review"));
        assertEquals(404,assertThrows(ResponseStatusException.class,() -> read("other-learner","review"))
                .getStatusCode().value());
        assertEquals(0,calls.get());
        var report = read("learner-one","review");
        var review = (Map<?,?>) report.get("review");
        assertEquals("READY",review.get("status"));
        var item = (Map<?,?>) ((List<?>) review.get("items")).getFirst();
        assertEquals("b",item.get("selectedOptionId"));
        assertEquals("a",item.get("answerOptionId"));
        assertEquals("ZERO",item.get("outcome"));
        assertEquals(Map.of("zh-CN","单数用 is。","en-US","My desk is here."),item.get("explanation"));
        assertFalse(item.containsKey("ruleDigest"));
        assertEquals(1,calls.get());
        assertEquals("Bearer test-workload",authorization.get());
        assertEquals(Map.of("contentCode",CODE,"snapshotId",SNAPSHOT,"snapshotHash",HASH,
                "items",List.of(Map.of("itemId",111,"ruleDigest",RULE))),mapper.readValue(body.get(),Map.class));
    }

    @Test
    void excludedOrIncompleteSessionsNeverAskForAnAnswer() {
        controller = create(false);
        unavailable();
        controller = create(true);
        jdbc.update("UPDATE b10_assessment_session SET status='IN_PROGRESS'");
        unavailable();
        jdbc.update("UPDATE b10_assessment_session SET status='ASSESSED', last_report_id='other-report'");
        unavailable();
        jdbc.update("UPDATE b10_assessment_session SET last_report_id='report-one', answers_json='{}'");
        unavailable();
        jdbc.update("UPDATE b10_assessment_session SET answers_json=?", "{\"111\":\"z\"}");
        unavailable();
        jdbc.update("UPDATE b10_assessment_session SET answers_json=?, content_code='reading.nontrial'", "{\"111\":\"b\"}");
        unavailable();
        assertEquals(0,calls.get());
    }

    @Test
    void unavailableOrAlteredOwnerResponseDoesNotLeakAnswersOrInvalidateTheReport() {
        String valid = result.get();
        for (String altered : List.of(valid.replace(RULE,HASH),valid.replace("111","222"),
                valid.replace(SNAPSHOT,"snap_reading_444"),
                valid.replace("\"answerOptionId\":\"a\"","\"answerOptionId\":\"z\""),
                valid.replace("\"answerOptionId\"","\"correctOption\""))) {
            result.set(altered);
            unavailable();
        }
        result.set(valid);
        status.set(410);
        unavailable();
        status.set(503);
        unavailable();
        assertEquals(7,calls.get());
    }

    private void unavailable() {
        var report = read("learner-one","review");
        assertEquals("ZERO",report.get("scoreBucket"));
        assertEquals("READY",report.get("status"));
        assertEquals(Map.of("status","UNAVAILABLE"),report.get("review"));
    }

    private Map<?,?> read(String subject,String include) {
        Jwt jwt = Jwt.withTokenValue("test-learner").header("alg","RS256").subject(subject).claim("tenant_id","platform")
                .claim("roles",List.of("learner")).claim("permissions",List.of("assessment.session.read"))
                .claim("adult_gate","PASSED").claim("consent_state","GRANTED").build();
        return (Map<?,?>)controller.readReport(new JwtAuthenticationToken(jwt,List.of(),subject),"report-one",include).get("data");
    }
}
