package com.englishflow.assessment.web;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.englishflow.assessment.port.PlacementReviewPort;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** ADR-0032: ordinary practice explains the answer once it is graded, and never before. */
class B10PracticeReviewTest {
    private static final String OWNER = "prn_learner0000000001";
    private static final String ITEMS = """
            [{"itemId":266001,"itemType":"VOCABULARY","stem":"Closest to happy?",
              "options":[{"optionId":"a","label":"glad"},{"optionId":"b","label":"angry"}]}]
            """;

    private final Map<String, Object> session = new HashMap<>(Map.of("session_id", "asess_1", "status", "ASSESSED",
            "content_code", "p1.placement.v1", "content_version_id", 266100L, "items_json", ITEMS,
            "answers_json", "{\"266001\":\"b\"}"));

    @Test
    void gradedPracticeReturnsChoiceAnswerAndExplanationOnlyOnRequest() {
        B10AssessmentJdbcController controller = controller(version -> {
            assertEquals(266100L, version);
            return Map.of(266001L, new PlacementReviewPort.ItemReview("a", Map.of("zh-CN", "glad 是高兴。")));
        });
        Map<?, ?> review = (Map<?, ?>) read(controller, "review").get("review");
        assertEquals("READY", review.get("status"));
        Map<?, ?> item = (Map<?, ?>) ((List<?>) review.get("items")).getFirst();
        assertEquals("ZERO", item.get("outcome"));
        assertEquals("b", item.get("selectedOptionId"));
        assertEquals("a", item.get("answerOptionId"));
        assertEquals(Map.of("zh-CN", "glad 是高兴。"), item.get("explanation"));
        assertFalse(read(controller, null).containsKey("review"));
    }

    @Test
    void unfinishedPracticeNeverRevealsAnswers() {
        session.put("status", "IN_PROGRESS");
        B10AssessmentJdbcController controller = controller(version -> {
            throw new AssertionError("answers must not be read before grading");
        });
        assertEquals(Map.of("status", "UNAVAILABLE"), read(controller, "review").get("review"));
    }

    @Test
    void contentOutageKeepsTheReport() {
        Map<?, ?> report = read(controller(version -> {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "down");
        }), "review");
        assertEquals("ZERO", report.get("scoreBucket"));
        assertEquals(Map.of("status", "UNAVAILABLE"), report.get("review"));
    }

    @Test
    void unknownIncludeIsRejected() {
        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> read(controller(version -> Map.of()), "answers"));
        assertEquals(HttpStatus.BAD_REQUEST, error.getStatusCode());
    }

    private static Map<?, ?> read(B10AssessmentJdbcController controller, String include) {
        return (Map<?, ?>) controller.readReport(learner(), "rpt_1", include).get("data");
    }

    private B10AssessmentJdbcController controller(PlacementReviewPort reviews) {
        JdbcTemplate jdbc = new JdbcTemplate() {
            @Override
            public List<Map<String, Object>> queryForList(String sql, Object... args) {
                if (sql.contains("FROM b10_assessment_report")) {
                    return List.of(new HashMap<>(Map.of("report_id", "rpt_1", "session_id", "asess_1",
                            "attempt_id", "aatm_1", "report_version", 1, "status", "READY", "score_bucket", "ZERO")));
                }
                return List.of(session);
            }
        };
        return new B10AssessmentJdbcController(jdbc, new ObjectMapper(), "http://127.0.0.1:9", null, null, reviews);
    }

    private static JwtAuthenticationToken learner() {
        Jwt jwt = Jwt.withTokenValue("verified").header("alg", "RS256").subject(OWNER)
                .issuedAt(Instant.parse("2026-12-24T00:00:00Z")).expiresAt(Instant.parse("2026-12-24T01:00:00Z"))
                .claim("tenant_id", "platform").claim("roles", List.of("learner"))
                .claim("permissions", List.of("assessment.session.read"))
                .claim("adult_gate", "PASSED").claim("consent_state", "GRANTED").build();
        return new JwtAuthenticationToken(jwt, List.of(), OWNER);
    }
}
