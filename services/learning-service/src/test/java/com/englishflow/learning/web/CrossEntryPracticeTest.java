package com.englishflow.learning.web;

import com.englishflow.learning.adapter.http.VerifiedPracticeUpstreams;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class CrossEntryPracticeTest {
    private static final String TASK = "learning.task.write";
    private static final String REVIEW = "learning.review.write";
    private static final String TOKEN = "fixture-token";
    private static final String CODE = "lab.practice.jdbc";
    private static final String HASH = "1".repeat(64);
    private static final long COURSE = 710050L;

    @Test
    void aliasesNeverMatchFirstExposureOtherSkillsRepairsOrAnUnrelatedWord() {
        var jdbc = mock(JdbcTemplate.class);
        var owners = mock(VerifiedPracticeUpstreams.class);
        var curriculum = mock(CurriculumPractice.class);
        when(curriculum.enabled()).thenReturn(true);
        var flow = new LearningPracticeController(jdbc, new ObjectMapper(), owners, curriculum, mock(TransactionTemplate.class));
        var owner = auth("prn_cross_entry_learner01", TASK, REVIEW, "learning.mastery.write");
        var fake = LearningPracticeController.completionFields("fact_" + "b".repeat(32), HASH, 2);
        for (var row : List.of(
                assignment("TODAY", "VOCABULARY", 1, "5"),
                assignment("TODAY", "READING", 2, "5"),
                assignment("TODAY", "VOCABULARY", 2, "6"),
                assignment("REPAIR", "VOCABULARY", 2, "5"))) {
            doReturn(List.of(row)).when(jdbc).queryForList(anyString(), any(Object[].class));
            assertEquals(404, assertThrows(ResponseStatusException.class,
                    () -> flow.completePractice(owner, "vocabulary", "5", fake, key())).getStatusCode().value());
        }
        verifyNoInteractions(owners);
    }

    @Test
    void bothWritePermissionsAreRequiredBeforeReadingTheOtherEntry() {
        var jdbc = mock(JdbcTemplate.class);
        var owners = mock(VerifiedPracticeUpstreams.class);
        var curriculum = mock(CurriculumPractice.class);
        when(curriculum.enabled()).thenReturn(true);
        var flow = new LearningPracticeController(jdbc, new ObjectMapper(), owners, curriculum, mock(TransactionTemplate.class));
        var fake = LearningPracticeController.completionFields("fact_" + "b".repeat(32), HASH, 2);
        for (var permission : List.of(TASK, REVIEW)) {
            var owner = auth("prn_cross_entry_learner01", permission);
            doReturn(List.of(assignment("TODAY", "VOCABULARY", 2, "5")))
                    .when(jdbc).queryForList(anyString(), any(Object[].class));
            assertEquals(403, assertThrows(ResponseStatusException.class,
                    () -> flow.completePractice(owner, "vocabulary", "5", fake, key())).getStatusCode().value());
            doReturn(List.of(assignment("VOCABULARY", "VOCABULARY", 2, "5")))
                    .when(jdbc).queryForList(anyString(), any(Object[].class));
            assertEquals(403, assertThrows(ResponseStatusException.class,
                    () -> flow.completeTask(owner, "ltask_due_5", fake, key())).getStatusCode().value());
        }
        verifyNoInteractions(owners);
    }

    private static Map<String,Object> assignment(String kind, String skill, int version, String item) {
        return Map.of("practice_kind", kind, "target_id", "TODAY".equals(kind) ? "ltask_due_" + item : item,
                "target_version", version, "curriculum_dimension", skill, "question_item_id", item);
    }

    // Reuse the freshly migrated, isolated schema and the SRS state left by the
    // owner-verified D1/D7 scenario. The clock is private to this controller.
    static void probe(JdbcTemplate jdbc, TransactionTemplate tx, String subject, List<Map<String,Object>> catalog) {
        String item = jdbc.queryForObject("SELECT item_id FROM b25_learning_srs_state WHERE principal_id=?", String.class, subject);
        String task = LearningPracticeController.TASK_PREFIX + item;
        var env = new MockEnvironment().withProperty("content.curriculum.local.enabled", "true")
                .withProperty("learning.local.repair.delay.enabled", "true")
                .withProperty("learning.local.minute.budget.enabled", "true");
        env.setActiveProfiles("local-real");
        var owner = auth(subject, TASK, REVIEW);
        var owners = mock(VerifiedPracticeUpstreams.class);
        doReturn(Map.of("bankCode", "P1_PLACEMENT_V1", "contentVersionId", 410010L, "contentStateVersion", 4,
                "contentEpoch", 4, "curriculumItems", catalog)).when(owners).curriculum(TOKEN, 410010L);
        var clock = Clock.offset(Clock.systemUTC(), Duration.ofDays(10));
        var curriculum = new CurriculumPractice(jdbc, owners, clock, env);
        var today = new LearningPracticeController(jdbc, new ObjectMapper(), owners, curriculum, tx);
        var words = new LearningPracticeController(jdbc, new ObjectMapper(), owners, curriculum, tx);
        String session = "asess_cross_entry_word";
        String attempt = "aatm_cross_entry_word";
        String report = "rpt_cross_entry_word";
        var pin = Map.of("contentCode", CODE, "contentVersionId", COURSE, "pinStatus", "PINNED", "snapshotHash", HASH);
        var questions = List.of(Map.of("itemId", item, "options", List.of("a", "b")));
        var opens = ConcurrentHashMap.<String>newKeySet();
        var barrier = new CyclicBarrier(2);
        doAnswer(call -> {
            assertFalse(TransactionSynchronizationManager.isActualTransactionActive());
            opens.add(call.getArgument(1, String.class) + ":" + call.getArgument(5, String.class));
            barrier.await(15, TimeUnit.SECONDS);
            return Map.of("items", questions, "status", "ACTIVE", "sessionId", session, "pin", pin, "stateVersion", 1);
        }).when(owners).open(eq(TOKEN), anyString(), eq(CODE), eq(COURSE), eq(item), anyString());
        doReturn(Map.of("items", questions, "status", "ASSESSED", "sessionId", session, "pin", pin, "stateVersion", 2,
                "attemptCount", 1, "lastAttemptId", attempt, "reportId", report)).when(owners).session(TOKEN, session);
        doReturn(Map.of("pin", pin, "attemptId", attempt, "status", "READY", "scoreBucket", "FULL"))
                .when(owners).report(TOKEN, report);
        Map<?,?> a;
        Map<?,?> b;
        try (var threads = Executors.newFixedThreadPool(2)) {
            var todayOpen = threads.submit(() -> data(today.open(owner, "today", task, key())));
            var wordOpen = threads.submit(() -> data(words.open(owner, "vocabulary", "next", key())));
            a = todayOpen.get(25, TimeUnit.SECONDS);
            b = wordOpen.get(25, TimeUnit.SECONDS);
        } catch (Exception failure) {
            throw new AssertionError("concurrent review entry failed", failure);
        }
        assertEquals(1, opens.size(), "both remote calls must have the same idempotency key and mode");
        assertEquals(task, a.get("targetId"));
        assertEquals(item, b.get("targetId"));
        assertEquals(a.get("sessionId"), b.get("sessionId"));
        assertEquals(a.get("completion"), b.get("completion"));
        assertEquals(1, jdbc.queryForObject("""
                SELECT COUNT(*) FROM learning_verified_practice
                 WHERE principal_id=? AND question_item_id=? AND target_version=2
                """, Integer.class, subject, item));
        boolean startedToday = "TODAY".equals(jdbc.queryForObject(
                "SELECT practice_kind FROM learning_verified_practice WHERE session_id=?", String.class, session));
        var partial = auth(subject, startedToday ? REVIEW : TASK);
        String otherLane = startedToday ? "vocabulary" : "today";
        String otherTarget = startedToday ? item : task;
        assertEquals(403, assertThrows(ResponseStatusException.class,
                () -> words.open(partial, otherLane, otherTarget, key())).getStatusCode().value());
        var resumed = data(words.open(owner, otherLane, otherTarget, key()));
        assertEquals(a.get("completion"), resumed.get("completion"));
        assertEquals(true, resumed.get("assessed"));
        @SuppressWarnings("unchecked")
        var command = (Map<String,Object>) resumed.get("completion");
        String once = key();
        var receipt = tx.execute(status -> complete(words, owner, startedToday, item, command, once));
        assertEquals(otherTarget, receipt.get(startedToday ? "itemId" : "taskId"));
        assertEquals("COMPLETED", receipt.get("status"));
        assertEquals(true, tx.execute(status -> complete(words, owner, startedToday, item, command, once)).get("replayed"));
        assertEquals(409, assertThrows(ResponseStatusException.class,
                () -> tx.execute(status -> complete(today, owner, !startedToday, item, command, once))).getStatusCode().value());
        assertEquals(2, jdbc.queryForObject("SELECT review_count FROM b25_learning_srs_state WHERE principal_id=? AND item_id=?",
                Integer.class, subject, item));
        assertEquals(2, jdbc.queryForObject("SELECT COUNT(*) FROM b25_learning_review WHERE principal_id=? AND item_id=?",
                Integer.class, subject, item));
        assertEquals(1, curriculum.read(subject, TOKEN, "plan-101").completed());
        assertEquals(2, curriculum.read(subject, TOKEN, "plan-101").budget().usedMinutes());
    }

    private static Map<?,?> complete(LearningPracticeController flow, JwtAuthenticationToken auth, boolean vocabulary,
                                     String item, Map<String,Object> command, String key) {
        return data(vocabulary ? flow.completePractice(auth, "vocabulary", item, command, key)
                : flow.completeTask(auth, LearningPracticeController.TASK_PREFIX + item, command, key));
    }

    private static String key() { return UUID.randomUUID().toString(); }
    private static Map<?,?> data(Map<String,Object> envelope) { return (Map<?,?>) envelope.get("data"); }

    private static JwtAuthenticationToken auth(String subject, String... permissions) {
        var jwt = Jwt.withTokenValue(TOKEN).header("alg", "RS256").subject(subject)
                .claim("tenant_id", "platform").claim("roles", List.of("learner"))
                .claim("permissions", List.of(permissions)).claim("adult_gate", "PASSED").claim("consent_state", "GRANTED")
                .claim("phase", "phase-1").claim("account_status", "ACTIVE").build();
        return new JwtAuthenticationToken(jwt, Set.of(), subject);
    }
}

