package com.englishflow.learning.web;

import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;

import com.englishflow.learning.adapter.http.AssessmentMistakeQueueProjector;
import com.englishflow.learning.adapter.http.VerifiedPracticeUpstreams;
import com.englishflow.learning.domain.LearningPeriodReport.Activity;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class B25ReviewEvidenceGateTest {
    private static final java.time.LocalDate DAY = java.time.LocalDate.parse("2026-09-23");
    private static final String DIGEST = com.englishflow.learning.domain.LearningPeriodReport.previewDigest(
            com.englishflow.learning.domain.LearningPeriodReport.compose("fixture", "DAILY", DAY,
                    DAY.plusDays(1), java.util.List.of(), java.time.Instant.EPOCH));
    private static final String PREVIEW = "\"" + DIGEST + "\"";


    @Test
    void clientRatedLegacyAndCanonicalWritesCannotChangeSrsOrReviewFacts() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        B25LearningJdbcController controller = new B25LearningJdbcController(jdbc);
        JwtAuthenticationToken learner = learner(List.of("learning.review.write"));

        assertEvidenceConflict(() -> controller.review(learner,
                Map.of("itemId", "word-1", "quality", 5), "review-1"));
        assertEvidenceConflict(() -> controller.sync(learner,
                Map.of("events", List.of(Map.of("itemId", "word-1", "rawQuality", 3))), "sync-1"));
        assertEvidenceConflict(() -> controller.completeReviewQueue(learner, "word-1",
                Map.of("result", "PASS", "expectedStateVersion", 0), "complete-1"));

        verifyNoInteractions(jdbc);
    }

    @Test
    void writePermissionIsCheckedBeforeReportingMissingEvidence() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        B25LearningJdbcController controller = new B25LearningJdbcController(jdbc);
        ResponseStatusException failure = assertThrows(ResponseStatusException.class,
                () -> controller.completeReviewQueue(learner(List.of("learning.plan.read")),
                        "word-1", Map.of("result", "PASS"), "complete-2"));
        assertEquals(HttpStatus.FORBIDDEN, failure.getStatusCode());
        verifyNoInteractions(jdbc);
    }

    @Test
    void legacyBatchAndReportDoNotPromoteUnverifiedRowsToAchievements() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        B25LearningJdbcController controller = new B25LearningJdbcController(jdbc);
        JwtAuthenticationToken learner = learner(List.of(
                "learning.review.read", "learning.review.write", "learning.progress.read"));

        Map<String, Object> batch = controller.createBatch(learner);
        assertEquals("RECOVERY_REQUIRED", batch.get("status"));
        assertTrue(((List<?>) batch.get("items")).isEmpty());

        org.mockito.Mockito.when(jdbc.queryForList(org.mockito.ArgumentMatchers.contains("b3_learning_interaction"),
                org.mockito.ArgumentMatchers.any(Object[].class))).thenReturn(List.of());

        Map<String, Object> report = controller.dailyReport(learner, "2026-09-23");
        assertEquals("PARTIAL", report.get("status"));
        assertEquals("UNVERIFIED_LEGACY_REVIEW", report.get("verificationStatus"));
        assertNull(report.get("reviewItems"));
        assertNull(report.get("accuracy"));
        assertTrue(((List<?>) report.get("weakness")).isEmpty());
        @SuppressWarnings("unchecked")
        Map<String, Object> period = (Map<String, Object>) report.get("period");
        assertEquals("NEVER_STUDIED", period.get("availability"));
        assertNull(period.get("newItems"));
        assertEquals(false, period.get("officialScore"));
        org.mockito.Mockito.verify(jdbc).queryForList(org.mockito.ArgumentMatchers.contains("b3_learning_interaction"),
                org.mockito.ArgumentMatchers.any(Object[].class));
    }

    @Test
    void reportReadsMysqlLocalTimesInUtcAndExcludesCorrectionRegistrations() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        B25LearningJdbcController controller = new B25LearningJdbcController(jdbc);
        when(jdbc.queryForList(contains("action_code IN ('ATTEMPT', 'ASSESSMENT_ZERO', 'REVIEW', 'VERIFIED_PRACTICE')"),
                eq("platform"), eq("learner-srs-test"))).thenReturn(List.of(Map.of(
                        "interaction_id", 2, "action_code", "ASSESSMENT_ZERO",
                        "created_at", LocalDateTime.parse("2026-09-22T17:00:00.123456"),
                        "correct_value", "false")));

        Map<?, ?> period = (Map<?, ?>) controller.dailyReport(
                learner(List.of("learning.progress.read")), "2026-09-23").get("period");
        assertEquals("READY", period.get("availability"));
        assertEquals(1, period.get("newItems"));
        assertEquals(0, period.get("reviewItems"));
        assertEquals("NOT_RECORDED", period.get("durationStatus"));
        assertNull(period.get("activeMillis"));
    }

    @Test
    void wrongDailyAnswerIsCountedOnceAfterItsMistakeIsProjected() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        B25LearningJdbcController controller = new B25LearningJdbcController(jdbc);
        LocalDateTime at = LocalDateTime.parse("2026-09-23T04:00:00");
        String wrong = "aatm_" + "a".repeat(32);
        when(jdbc.queryForList(contains("source_attempt_id"), eq("platform"), eq("learner-srs-test")))
                .thenReturn(List.of(
                        Map.of("interaction_id", 1, "action_code", "VERIFIED_PRACTICE", "activity_kind", "NEW",
                                "created_at", at, "source_attempt_id", wrong, "correct_value", "false"),
                        Map.of("interaction_id", 2, "action_code", "VERIFIED_PRACTICE", "activity_kind", "NEW",
                                "created_at", at, "source_attempt_id", "aatm_" + "b".repeat(32), "correct_value", "true"),
                        Map.of("interaction_id", 3, "action_code", "ASSESSMENT_ZERO",
                                "created_at", at, "source_attempt_id", wrong, "correct_value", "false")));

        Map<?, ?> period = (Map<?, ?>) controller.dailyReport(
                learner(List.of("learning.progress.read")), "2026-09-23").get("period");
        assertEquals(2, period.get("newItems"));
        assertEquals(50, period.get("accuracy"));
    }

    @Test
    void emptyWindowAfterEarlierSelfStartedPracticeIsNotNeverStudied() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        VerifiedPracticeUpstreams assessment = mock(VerifiedPracticeUpstreams.class);
        B25LearningJdbcController controller = new B25LearningJdbcController(
                jdbc, AssessmentMistakeQueueProjector.disabled(), assessment);
        JwtAuthenticationToken learner = learner(List.of("learning.progress.read"));
        when(jdbc.queryForList(contains("source_attempt_id"), eq("platform"), eq("learner-srs-test")))
                .thenReturn(List.of());
        when(assessment.protectedReading(any(), any(), any(), any()))
                .thenReturn(new VerifiedPracticeUpstreams.ReadingActivities(List.of(), Set.of()));

        Map<?, ?> never = (Map<?, ?>) controller.dailyReport(learner, "2026-09-23").get("period");
        assertEquals("NEVER_STUDIED", never.get("availability"));
        assertNull(never.get("newItems"));

        when(jdbc.queryForObject(contains("learning_runtime_mastery_projection"), eq(Boolean.class),
                eq("platform"), eq("learner-srs-test"))).thenReturn(true);
        Map<?, ?> empty = (Map<?, ?>) controller.dailyReport(learner, "2026-09-23").get("period");
        assertEquals("EMPTY", empty.get("availability"));
        assertEquals(0, empty.get("newItems"));
        assertEquals(0, empty.get("reviewItems"));
    }

    @Test
    void bothPeriodsCountCompletedReadingOnceAndKeepUnrelatedMistakes() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        VerifiedPracticeUpstreams assessment = mock(VerifiedPracticeUpstreams.class);
        B25LearningJdbcController controller = new B25LearningJdbcController(
                jdbc, AssessmentMistakeQueueProjector.disabled(), assessment);
        JwtAuthenticationToken learner = learner(List.of("learning.progress.read"));
        String reading = "aatm_" + "a".repeat(32);
        String grammar = "aatm_" + "b".repeat(32);
        LocalDateTime projected = LocalDateTime.parse("2026-09-23T04:00:00");
        when(jdbc.queryForList(contains("source_attempt_id"), eq("platform"), eq("learner-srs-test")))
                .thenReturn(List.of(
                        Map.of("interaction_id", 1, "action_code", "ASSESSMENT_ZERO", "created_at", projected,
                                "source_attempt_id", reading, "correct_value", "false"),
                        Map.of("interaction_id", 2, "action_code", "ASSESSMENT_ZERO", "created_at", projected,
                                "source_attempt_id", grammar, "correct_value", "false")));
        var ownerReading = new Activity("protected-reading:one", Instant.parse("2026-09-22T17:00:00Z"),
                "NEW", 2, 4, null, null);
        var facts = new VerifiedPracticeUpstreams.ReadingActivities(List.of(ownerReading), Set.of(reading));
        when(assessment.protectedReading(eq("test-token"), any(), any(), eq(List.of(reading, grammar)))).thenReturn(facts);
        for (var report : List.of(controller.dailyReport(learner, "2026-09-23"),
                controller.weeklyReport(learner, "2026-09-23"))) {
            Map<?, ?> period = (Map<?, ?>) report.get("period");
            assertEquals("READY", period.get("availability"));
            assertEquals(2, period.get("newItems"));
            assertEquals(40, period.get("accuracy"));
            assertNull(period.get("activeMillis"));
        }
        org.mockito.Mockito.verify(assessment).protectedReading("test-token", Instant.parse("2026-09-22T16:00:00Z"),
                Instant.parse("2026-09-23T16:00:00Z"), List.of(reading, grammar));
        org.mockito.Mockito.verify(assessment).protectedReading("test-token", Instant.parse("2026-09-20T16:00:00Z"),
                Instant.parse("2026-09-27T16:00:00Z"), List.of(reading, grammar));

        when(assessment.protectedReading(eq("test-token"), any(), any(), eq(List.of(reading, grammar))))
                .thenThrow(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE));
        assertEquals("NOT_READY", ((Map<?, ?>) controller.dailyReport(learner, "2026-09-23").get("period")).get("availability"));
        var failure = assertThrows(ResponseStatusException.class,
                () -> controller.issueReportShare(learner, "DAILY", "2026-09-23", "test-reading-owner-unavailable", PREVIEW));
        assertEquals(HttpStatus.SERVICE_UNAVAILABLE, failure.getStatusCode());
    }

    private static void assertEvidenceConflict(Runnable action) {
        ResponseStatusException failure = assertThrows(ResponseStatusException.class, action::run);
        assertEquals(HttpStatus.CONFLICT, failure.getStatusCode());
        assertTrue(failure.getReason().contains("UNTRUSTED_REVIEW_EVIDENCE"));
    }

    private static JwtAuthenticationToken learner(List<String> permissions) {
        Instant now = Instant.parse("2026-09-23T00:00:00Z");
        Jwt jwt = Jwt.withTokenValue("test-token")
                .header("alg", "RS256")
                .subject("learner-srs-test")
                .issuedAt(now)
                .expiresAt(now.plusSeconds(300))
                .claim("tenant_id", "platform")
                .claim("roles", List.of("learner"))
                .claim("permissions", permissions)
                .claim("adult_gate", "PASSED")
                .claim("consent_state", "GRANTED")
                .claim("phase", "phase-1")
                .claim("account_status", "ACTIVE")
                .build();
        return new JwtAuthenticationToken(jwt, Set.of(), jwt.getSubject());
    }
}
