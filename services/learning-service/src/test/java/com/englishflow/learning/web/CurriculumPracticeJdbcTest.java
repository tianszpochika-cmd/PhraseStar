package com.englishflow.learning.web;

import com.englishflow.learning.adapter.http.VerifiedPracticeUpstreams;
import com.englishflow.learning.domain.CurriculumSchedule.Skill;
import com.englishflow.learning.domain.RepairSchedule.Stage;

import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** Real isolated MySQL and Learning JDBC writes, synthetic owner HTTP fixtures.
 * The runner provisions a new empty test schema and a schema-scoped account. */
@EnabledIfSystemProperty(named = "learning.curriculum.integration", matches = "true")
class CurriculumPracticeJdbcTest {
    private static final String SUBJECT = "prn_curriculum_jdbc_learner001";
    private static final String TOKEN = "fixture-token";
    private static final long PLACEMENT = 410010L;
    private static final long COURSE = 710050L;
    private static final String CODE = "lab.practice.jdbc";
    private static final String HASH = "1".repeat(64);

    @Test
    void openRecoverSettleReplayAndReadBackOneDay() {
        String schema = System.getenv("LEARNING_CURRICULUM_TEST_SCHEMA");
        assertNotNull(schema);
        assertTrue(schema.matches("learning_curriculum_test_[a-f0-9]{16}"));
        var ds = new DriverManagerDataSource("jdbc:mysql://127.0.0.1:13306/" + schema
                + "?serverTimezone=UTC&allowPublicKeyRetrieval=true&useSSL=false",
                System.getenv("LEARNING_CURRICULUM_TEST_USER"), System.getenv("LEARNING_CURRICULUM_TEST_PASSWORD"));
        JdbcTemplate jdbc = new JdbcTemplate(ds);
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = ?",
                Integer.class, schema), "only a new empty schema may be used");
        var flyway = Flyway.configure().dataSource(ds).schemas(schema).createSchemas(false).load();
        assertTrue(flyway.migrate().success);
        assertEquals(0, flyway.migrate().migrationsExecuted);
        var tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
        seedPlan(jdbc);

        var owners = mock(VerifiedPracticeUpstreams.class);
        var catalog = new ArrayList<Map<String, Object>>();
        for (int n = 1; n <= 5; ++n) {
            Skill skill = n == 2 ? Skill.BASIC_GRAMMAR : n == 3 ? Skill.READING : Skill.VOCABULARY;
            catalog.add(Map.of("itemId", n, "itemCode", CODE + "." + n, "dimension", skill.name(),
                    "level", "A2", "displayOrder", n, "hasRepairVariant", true,
                    "practiceRef", Map.of("contentCode", CODE, "contentVersionId", COURSE,
                            "questionItemId", String.valueOf(n))));
            setupOwner(owners, n);
        }
        doReturn(Map.of("bankCode", "P1_PLACEMENT_V1", "contentVersionId", PLACEMENT,
                "contentStateVersion", 4, "contentEpoch", 4, "curriculumItems", catalog))
                .when(owners).curriculum(TOKEN, PLACEMENT);
        var env = new MockEnvironment().withProperty("content.curriculum.local.enabled", "true");
        env.setActiveProfiles("local-real");
        var curriculum = new CurriculumPractice(jdbc, owners, Clock.systemUTC(), env);
        var read = new V2LearningController(jdbc, curriculum);
        var practice = new LearningPracticeController(jdbc, new ObjectMapper(), owners, curriculum);
        var owner = auth(SUBJECT);
        var other = auth("prn_curriculum_jdbc_learner002");
        var today = data(read.today(owner));
        List<?> offered = (List<?>) today.get("items");
        assertEquals(3, offered.size());
        assertEquals(List.of("VOCABULARY_REVIEW", "GRAMMAR_PRACTICE", "READING"),
                offered.stream().map(item -> ((Map<?, ?>) item).get("taskType")).toList());
        assertEquals("READY", today.get("emptyReason"));
        assertEquals(offered, data(read.currentPlan(owner)).get("tasks"));
        assertEquals(offered, ((Map<?, ?>) data(read.firstDay(owner)).get("today")).get("items"));
        assertEquals("NO_PLAN", data(read.today(other)).get("emptyReason"));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM b25_learning_srs_state", Integer.class));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM learning_verified_practice", Integer.class));
        int settled = 0;
        for (Object row : offered) {
            var item = (Map<?, ?>) row;
            String target = (String) item.get("practiceTaskId");
            var first = data(practice.open(owner, "today", target, key()));
            var restored = new LearningPracticeController(jdbc, new ObjectMapper(), owners,
                    new CurriculumPractice(jdbc, owners, Clock.systemUTC(), env));
            var same = data(restored.open(owner, "today", target, key()));
            assertEquals(first.get("sessionId"), same.get("sessionId"));
            assertEquals(first.get("completion"), same.get("completion"));
            @SuppressWarnings("unchecked")
            var command = (Map<String, Object>) same.get("completion");
            assertEquals(404, assertThrows(ResponseStatusException.class,
                    () -> restored.completeTask(other, target, command, key())).getStatusCode().value());
            String key = key();
            var receipt = tx.execute(status -> data(restored.completeTask(owner, target, command, key)));
            assertEquals("COMPLETED", receipt.get("status"));
            assertEquals(false, receipt.get("replayed"));
            var replay = tx.execute(status -> data(restored.completeTask(owner, target, command, key)));
            assertEquals(true, replay.get("replayed"));
            assertEquals(++settled, data(read.today(owner)).get("completedTodayCount"));
        }
        var after = data(read.today(owner));
        assertEquals("COMPLETED", after.get("emptyReason"));
        assertTrue(((List<?>) after.get("items")).isEmpty());
        assertEquals(3, jdbc.queryForObject("SELECT COUNT(*) FROM learning_verified_practice WHERE curriculum_outcome='FULL'", Integer.class));
        assertEquals(3, jdbc.queryForObject("SELECT COUNT(*) FROM b3_learning_interaction WHERE action_code='VERIFIED_PRACTICE'", Integer.class));
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM b25_learning_review", Integer.class));
        assertEquals(1, jdbc.queryForObject("""
                SELECT COUNT(*) FROM b25_learning_review WHERE verified_algorithm_version = 'SM2_Q03_V1'
                    AND verified_transition_json->>'$.algorithmVersion' = verified_algorithm_version
                    AND verified_transition_json->>'$.before.stateVersion' = '1'
                    AND verified_transition_json->>'$.after.stateVersion' = '2'
                    AND verified_transition_json->>'$.after.intervalDays' = '1'
                    AND verified_transition_json->>'$.scheduleTimezoneId' = 'Asia/Shanghai'
                    AND verified_transition_json->>'$.timePolicyVersion' = 'P1_TIME_SYNC_V1'
                """, Integer.class));
        assertEquals(1, jdbc.queryForObject("""
                SELECT COUNT(*) FROM b25_learning_srs_state WHERE review_count=1 AND interval_days=1
                    AND due_at>CURRENT_TIMESTAMP(6) AND verified_algorithm_version='SM2_Q03_V1'
                """, Integer.class));
        delayedVerification(jdbc, owners, tx, env, owner, catalog);
        CrossEntryPracticeTest.probe(jdbc, tx, SUBJECT, catalog);
        ReopenMasteredPracticeProbe.run(jdbc,tx,owner,SUBJECT,TOKEN,catalog);
        catalog.clear();
        assertEquals("NO_CONTENT", data(read.today(owner)).get("emptyReason"));
    }

    private static void delayedVerification(JdbcTemplate jdbc, VerifiedPracticeUpstreams owners,
            TransactionTemplate tx, MockEnvironment env, JwtAuthenticationToken owner, List<Map<String, Object>> catalog) {
        env.setProperty("learning.local.repair.delay.enabled", "true");
        String source = jdbc.queryForObject("SELECT item_id FROM b25_learning_srs_state", String.class);
        String target = Long.toString(B3LearningJdbcController.mistakeId(SUBJECT, source));
        String attempt = "aatm_curriculum_origin";
        jdbc.update("""
                INSERT INTO b3_learning_interaction
                (interaction_id,principal_id,domain_code,action_code,resource_key,idempotency_key,payload_json,result_json)
                VALUES (?,?, 'VOCAB','ASSESSMENT_ZERO',?,?,'{}',?)
                """, UUID.randomUUID().toString(), SUBJECT, source,
                com.englishflow.learning.domain.ZeroMistakeProjection.idempotencyKey(SUBJECT,source),
                new ObjectMapper().writeValueAsString(Map.of("sourceAttemptId",attempt,"correct",false)));
        doReturn(Map.of("contentCode",CODE,"contentVersionId",COURSE,"scoreBucket","ZERO","mistakeCodes",List.of(source)))
                .when(owners).mistakeSource(TOKEN, attempt);
        doReturn(Map.of("curriculumItems",catalog)).when(owners).repairAvailability(TOKEN);
        int index = 0;
        for (Stage stage : Stage.values()) {
            int variant = 101 + index;
            setupOwner(owners, variant);
            doReturn(Map.of("contentCode",CODE,"contentVersionId",COURSE,"questionItemId",String.valueOf(variant),
                    "relation","SAME_PUBLISHED_SKILL","variantSelectionRuleVersion","P1_VARIANT_V1",
                    "variantCatalogDigest",HASH,"relationship","LEGAL_VARIANT","contentVariantRank",index+1))
                    .when(owners).variant(TOKEN, Long.parseLong(source), COURSE, stage);
            var clock = Clock.offset(Clock.systemUTC(), Duration.ofDays(new int[]{0,1,8}[index]));
            var curriculum = new CurriculumPractice(jdbc, owners, clock, env);
            var flow = new LearningPracticeController(jdbc, new ObjectMapper(), owners, curriculum);
            var read = new V2LearningController(jdbc, curriculum);
            if (stage != Stage.IMMEDIATE_REPAIR) {
                var before = data(read.today(owner));
                var items = (List<?>) before.get("items");
                var check = (Map<?, ?>) items.getFirst();
                assertEquals("repair", check.get("practiceKind"));
                assertEquals(target, check.get("practiceTargetId"));
                assertEquals(source, check.get("itemId"));
                assertEquals(1, items.stream().filter(item -> source.equals(((Map<?, ?>) item).get("itemId"))).count());
                var withdrawn = List.copyOf(catalog);
                catalog.clear();
                var projection = new java.util.LinkedHashMap<String,Object>();
                curriculum.repairs(SUBJECT, TOKEN).project(target, projection);
                assertEquals("WAITING_FOR_CONTENT", ((Map<?,?>)projection.get("repairProgress")).get("repairAvailability"));
                assertThrows(ResponseStatusException.class, () -> flow.open(owner, "repair", target, key()));
                catalog.addAll(withdrawn);
            }
            var first = data(flow.open(owner, "repair", target, key()));
            assertEquals(stage.name(), ((Map<?, ?>)first.get("repairProgress")).get("verificationStage"));
            assertEquals(first.get("sessionId"), data(flow.open(owner, "repair", target, key())).get("sessionId"));
            @SuppressWarnings("unchecked")
            Map<String,Object> command = (Map<String,Object>) first.get("completion");
            String key = key();
            var saved = tx.execute(status -> data(flow.completePractice(owner, "repair", target, command, key)));
            assertEquals("PASSED", saved.get("status"));
            assertEquals(List.of("DELAY_VERIFY_D1", "DELAY_VERIFY_D7", "MASTERED").get(index),
                    ((Map<?, ?>)saved.get("repairProgress")).get("workflowState"));
            assertEquals(true, tx.execute(status -> data(flow.completePractice(owner, "repair", target, command, key)))
                    .get("replayed"));
            assertEquals(409, assertThrows(ResponseStatusException.class, () -> flow.open(owner, "repair", target, key())).getStatusCode().value());
            if (stage != Stage.IMMEDIATE_REPAIR) {
                var after = data(read.today(owner));
                assertEquals(1, after.get("completedTodayCount"));
                assertTrue(((List<?>)after.get("items")).stream().noneMatch(item -> source.equals(((Map<?, ?>)item).get("itemId"))));
            }
            index++;
        }
        assertEquals(3, jdbc.queryForObject("SELECT COUNT(*) FROM learning_verified_practice WHERE repair_outcome_json IS NOT NULL",Integer.class));
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM b25_learning_review",Integer.class), "never settle SRS by verification");
    }

    private static Map<?, ?> data(Map<String, Object> result) { return (Map<?, ?>) result.get("data"); }
    private static String key() { return UUID.randomUUID().toString(); }

    private static void seedPlan(JdbcTemplate jdbc) {
        jdbc.update("""
                INSERT INTO learning_runtime_plan
                    (plan_id, tenant_id, principal_id, user_id, target_id, goal_code, content_version_id,
                     content_epoch, time_zone_id, daily_quota_minutes, status, plan_version, created_at, updated_at)
                VALUES (101,'platform',?,1,1001,'foundation',?,4,'Asia/Shanghai',15,'ACTIVE',2,NOW(6),NOW(6))
                """, SUBJECT, PLACEMENT);
        jdbc.update("""
                INSERT INTO b25_learning_plan(plan_id, principal_id, tenant_id, status, target_minutes, plan_version)
                VALUES ('plan-101',?,'platform','ACTIVE',15,2)
                """, SUBJECT);
        jdbc.update("""
                INSERT INTO learning_plan_input_snapshot
                    (tenant_id,principal_id,target_id,content_version_id,content_epoch,plan_id,pin_id,pin_version,
                     pin_digest,input_fact_watermark,input_json)
                VALUES ('platform',?,1001,?,4,101,'test-pin',1,?,?,
                    '{"timezone":"Asia/Shanghai","weeklyStudyDays":[1,2,3,4,5,6,7],"placementBaseline":{"resultKind":"ASSESSED","referenceLevel":"A2"}}')
                """, SUBJECT, PLACEMENT, HASH, HASH);
    }

    private static void setupOwner(VerifiedPracticeUpstreams owners, int n) {
        String session = "asess_curriculum_" + n;
        String attempt = "aatm_curriculum_" + n;
        String report = "rpt_curriculum_" + n;
        var pin = Map.of("contentCode", CODE, "contentVersionId", COURSE, "pinStatus", "PINNED", "snapshotHash", HASH);
        var questions = List.of(Map.of("itemId", String.valueOf(n), "options", List.of("a", "b")));
        doReturn(Map.of("items", questions, "status", "ACTIVE", "sessionId", session, "pin", pin, "stateVersion", 1))
                .when(owners).open(eq(TOKEN), anyString(), eq(CODE), eq(COURSE), eq(String.valueOf(n)), eq(n > 100 ? "REVIEW" : "PRACTICE"));
        doReturn(Map.of("items", questions, "status", "ASSESSED", "sessionId", session, "pin", pin, "stateVersion", 2,
                "attemptCount", 1, "lastAttemptId", attempt, "reportId", report)).when(owners).session(TOKEN, session);
        doReturn(Map.of("pin", pin, "attemptId", attempt, "status", "READY", "scoreBucket", "FULL"))
                .when(owners).report(TOKEN, report);
    }

    private static JwtAuthenticationToken auth(String subject) {
        var jwt = Jwt.withTokenValue(TOKEN).header("alg", "RS256").subject(subject)
                .claim("tenant_id", "platform").claim("roles", List.of("learner"))
                .claim("permissions", List.of("learning.plan.read", "learning.review.read", "learning.task.write",
                        "learning.mastery.read", "learning.mastery.write"))
                .claim("adult_gate", "PASSED").claim("consent_state", "GRANTED")
                .claim("phase", "phase-1").claim("account_status", "ACTIVE").build();
        return new JwtAuthenticationToken(jwt, Set.of(), subject);
    }
}
