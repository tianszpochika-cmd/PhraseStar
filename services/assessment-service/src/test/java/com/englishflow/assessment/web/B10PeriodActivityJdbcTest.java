package com.englishflow.assessment.web;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** The period report must see right and wrong answers of every self-started practice, once per session. */
public class B10PeriodActivityJdbcTest {

    private static final String OWNER = "prn_learner0000000001";
    private static final Instant FROM = Instant.parse("2026-12-20T16:00:00Z");
    private static final Instant TO = Instant.parse("2026-12-27T16:00:00Z");

    private JdbcTemplate jdbc;
    private B10AssessmentJdbcController controller;

    @BeforeEach
    void setUp() {
        jdbc = new JdbcTemplate(new DriverManagerDataSource("jdbc:h2:mem:b10period_"
                + UUID.randomUUID().toString().replace("-", "") + ";MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", ""));
        jdbc.execute("CREATE ALIAS JSON_LENGTH FOR \"" + B10PeriodActivityJdbcTest.class.getName() + ".jsonLength\"");
        jdbc.execute("""
                CREATE TABLE b10_assessment_session (session_id VARCHAR(128) PRIMARY KEY, principal_id VARCHAR(128),
                    tenant_id VARCHAR(64), mode VARCHAR(16), status VARCHAR(24), content_code VARCHAR(128),
                    content_version_id BIGINT, alternative_content_version_id BIGINT, owner_snapshot_ref VARCHAR(160),
                    items_json VARCHAR(4000), last_attempt_id VARCHAR(128), last_report_id VARCHAR(128),
                    idempotency_key VARCHAR(192))
                """);
        jdbc.execute("""
                CREATE TABLE b10_assessment_attempt (attempt_id VARCHAR(128) PRIMARY KEY, session_id VARCHAR(128),
                    principal_id VARCHAR(128), tenant_id VARCHAR(64), status VARCHAR(24), created_at TIMESTAMP)
                """);
        jdbc.execute("""
                CREATE TABLE b10_assessment_report (report_id VARCHAR(128) PRIMARY KEY, attempt_id VARCHAR(128),
                    session_id VARCHAR(128), principal_id VARCHAR(128), tenant_id VARCHAR(64), status VARCHAR(24),
                    score_bucket VARCHAR(24), mistake_codes_json VARCHAR(4000))
                """);
        controller = new B10AssessmentJdbcController(jdbc, new ObjectMapper(), "http://127.0.0.1:18089");
    }

    @Test
    void grammarDrillsCountRightAndWrongAnswersLikeReading() {
        practice(1, "p1.placement.v1", 266100, "snap_p1.placement.v1-266100", "open-study-1", true);
        practice(2, "p1.placement.v1", 266100, "snap_p1.placement.v1-266100", "open-study-2", false);
        practice(3, "walk", 266102, "snap_reading_266102", "open-study-3", true);
        practice(4, "walk", 266102, "snap_reading_266102", "open-study-4", false);

        Map<?, ?> data = read(attempt(2) + "," + attempt(4));
        assertEquals(List.of("FULL", "ZERO", "FULL", "ZERO"), ((List<?>) data.get("items")).stream()
                .map(item -> ((Map<?, ?>) item).get("scoreBucket")).toList());
        // Both wrong answers are already in the items, so Learning must not add their mistake rows again.
        assertEquals(Set.of(attempt(2), attempt(4)), Set.copyOf((List<?>) data.get("protectedAttempts")));
    }

    @Test
    void courseAssignmentIsNotCountedAsAStandaloneProtectedPractice() {
        practice(1, "lab.practice.unit.one", 266102, "snap_reading_266102",
                "learn_assign_0123456789abcdef0123456789abcdef", false);
        practice(2, "lab.practice.unit.one", 266102, "snap_reading_266102", "open-study-2", false);
        Map<?, ?> data = read(attempt(1) + "," + attempt(2));
        assertEquals(1, ((List<?>) data.get("items")).size());
        assertEquals(List.of(attempt(2)), data.get("protectedAttempts"));
    }

    @Test
    void sessionsAssignedByLearningStayWithLearning() {
        practice(1, "p1.placement.v1", 266100, "snap_p1.placement.v1-266100",
                "learn_assign_0123456789abcdef0123456789abcdef", false);
        practice(2, "p1.placement.v1", 266100, "legacy-snapshot", "open-study-2", false);

        Map<?, ?> data = read(attempt(1) + "," + attempt(2));
        assertEquals(List.of(), data.get("items"));
        assertEquals(List.of(), data.get("protectedAttempts"));
    }

    private Map<?, ?> read(String projected) {
        return (Map<?, ?>) controller.protectedReadingActivities(learner(), FROM, TO, projected).get("data");
    }

    private void practice(int n, String code, long version, String snapshot, String key, boolean right) {
        String session = "asess_" + n;
        jdbc.update("INSERT INTO b10_assessment_session VALUES (?, ?, 'platform', 'PRACTICE', 'ASSESSED', ?, ?, NULL,"
                + " ?, '[1]', ?, ?, ?)", session, OWNER, code, version, snapshot, attempt(n), "rpt_" + n, key);
        jdbc.update("INSERT INTO b10_assessment_attempt VALUES (?, ?, ?, 'platform', 'ASSESSED', ?)",
                attempt(n), session, OWNER, java.sql.Timestamp.from(FROM.plusSeconds(n)));
        jdbc.update("INSERT INTO b10_assessment_report VALUES (?, ?, ?, ?, 'platform', 'READY', ?, ?)",
                "rpt_" + n, attempt(n), session, OWNER, right ? "FULL" : "ZERO", right ? "[]" : "[1]");
    }

    private static String attempt(int n) {
        return "aatm_" + String.format("%032x", n);
    }

    private static JwtAuthenticationToken learner() {
        Jwt jwt = Jwt.withTokenValue("test-token").header("alg", "RS256").subject(OWNER)
                .issuedAt(Instant.parse("2026-12-24T00:00:00Z")).expiresAt(Instant.parse("2026-12-24T00:05:00Z"))
                .claim("tenant_id", "platform").claim("roles", List.of("learner"))
                .claim("permissions", List.of("assessment.session.read"))
                .claim("adult_gate", "PASSED").claim("consent_state", "GRANTED").build();
        return new JwtAuthenticationToken(jwt, Set.of(), OWNER);
    }

    public static Integer jsonLength(String json) {
        return json == null ? null : new ObjectMapper().readValue(json, List.class).size();
    }
}
