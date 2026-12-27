package com.englishflow.learning.localreview;

import com.englishflow.learning.domain.CurriculumSchedule.*;
import com.englishflow.learning.domain.Sm2Scheduler;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import static org.junit.jupiter.api.Assertions.*;

@EnabledIfSystemProperty(named="learning.srs.integration",matches="true")
class LocalSrsQueueJdbcTest {
    private final Instant now=Instant.parse("2026-12-28T10:00:00Z");
    private final String owner=UUID.randomUUID().toString();
    private final LocalReviewChannel channel=new LocalReviewChannel("abcdef0123456789","isolated",UUID.randomUUID().toString());
    private final String course="lab.practice.synthetic";

    private Task due(String id) {
        return new Task(new Seed(id,"word"+id,course,2,Skill.VOCABULARY,Level.A1,1),2,"LEARNING",now);
    }
    private LocalSrsQueue current(JdbcTemplate db,List<Task> ready) {
        return new LocalSrsQueue(db,channel,owner,"plan",now,ready);
    }

    @Test void oneAnchoredDailyReminderChecksTheOwnerPinAndRemainingReviewAfterPartialCompletion() {
        String url=Objects.requireNonNull(System.getenv("LEARNING_FLYWAY_TEST_ADMIN_URL"));
        String user=Objects.requireNonNull(System.getenv("LEARNING_FLYWAY_TEST_ADMIN_USER"));
        String password=Objects.requireNonNull(System.getenv("LEARNING_FLYWAY_TEST_ADMIN_PASSWORD"));
        assertTrue(url.matches("jdbc:mysql://127[.]0[.]0[.]1:[0-9]{4,5}/"));
        String schema="learning_srs_test_"+UUID.randomUUID().toString().replace("-","");
        new JdbcTemplate(new DriverManagerDataSource(url,user,password)).execute(
                "CREATE DATABASE "+schema+" CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        var source=new DriverManagerDataSource(url+schema+"?serverTimezone=UTC&useSSL=false&allowPublicKeyRetrieval=true",user,password);
        var db=new JdbcTemplate(source);
        assertEquals(schema,db.queryForObject("SELECT DATABASE()",String.class));
        assertTrue(Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate().success);

        var tasks=List.of(due("101"),due("102"));
        for(var task:tasks) {
            var id=task.seed().id();
            var ref="receipt_"+id;
            db.update("""
                    INSERT INTO learning_verified_practice(practice_ref,tenant_id,principal_id,practice_kind,
                        target_id,target_version,content_code,content_version_id,question_item_id,attempt_id,
                        receipt_json,settled_at,curriculum_dimension,curriculum_item_code,curriculum_outcome)
                    VALUES (?,'platform',?,'TODAY',?,1,?,2,?,?,'{}',?,'VOCABULARY',?,'FULL')
                    """,ref,owner,id,course,id,"attempt_"+id,Timestamp.from(now.minusSeconds(86400)),task.seed().itemCode());
            db.update("""
                    INSERT INTO b25_learning_srs_state(principal_id,item_id,stage,due_at,review_count,
                        last_idempotency_key,verified_algorithm_version)
                    VALUES (?,?,'LEARNING',?,1,?,?)
                    """,owner,id,Timestamp.from(now),ref,Sm2Scheduler.ALGORITHM_VERSION);
        }
        var queue=current(db,tasks);
        var anchor=queue.first(false);
        assertNotNull(anchor);
        var payload=queue.payload(anchor);
        assertEquals("SRS",payload.verificationStage());
        assertEquals(channel.alias(),payload.principalId());
        assertNotEquals(owner,payload.principalId());
        assertEquals("NOT_DUE",queue.recheck(payload,anchor.reference(),now.minusSeconds(1)));
        assertEquals("ACTIVE",queue.recheck(payload,anchor.reference(),now));
        assertEquals("STALE",queue.recheck(payload,"receipt_102",now));
        assertFalse(new LocalSrsQueue(db,channel,owner,"plan",now.minusSeconds(1),tasks).hasReviews());
        assertNull(new LocalSrsQueue(db,channel,"another","plan",now,tasks).first(false));
        assertEquals("STALE",new LocalSrsQueue(db,channel,owner,"plan",now.plusSeconds(86400),tasks)
                .recheck(payload,anchor.reference(),now.plusSeconds(86400)));
        assertEquals("STALE",new LocalSrsQueue(db,channel,owner,"another-plan",now,tasks)
                .recheck(payload,anchor.reference(),now));
        assertEquals("STALE",current(db,List.of()).recheck(payload,anchor.reference(),now));
        db.update("UPDATE b25_learning_srs_state SET review_count=review_count+1 WHERE item_id='101'");
        var remaining=current(db,List.of(tasks.getLast()));
        assertEquals("ACTIVE",remaining.recheck(payload,anchor.reference(),now));
        assertEquals(payload.queueItemId(),remaining.payload(remaining.first(true)).queueItemId());
        db.update("UPDATE b25_learning_srs_state SET review_count=review_count+1 WHERE item_id='102'");
        assertEquals("STALE",queue.recheck(payload,anchor.reference(),now));
    }
}
