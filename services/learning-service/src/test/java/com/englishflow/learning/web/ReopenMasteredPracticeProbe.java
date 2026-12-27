package com.englishflow.learning.web;

import com.englishflow.learning.adapter.http.AssessmentMistakeQueueProjector;
import com.englishflow.learning.adapter.http.VerifiedPracticeUpstreams;
import com.englishflow.learning.domain.RepairSchedule.Stage;
import com.englishflow.learning.application.PlanningInputAssembler;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** L38-01. Continue the isolated verified D0/D1/D7 and cross-entry history.
 * A later ordinary vocabulary review is scored ZERO by the assessment fixture. */
final class ReopenMasteredPracticeProbe {
    private static final long VERSION=710050L;
    private static final String CODE="lab.practice.jdbc";
    private static final String HASH="1".repeat(64);
    private static String key() { return UUID.randomUUID().toString(); }
    private static Map<?,?> data(Map<String,Object> answer) {return (Map<?,?>)answer.get("data");}

    static void run(JdbcTemplate jdbc,TransactionTemplate tx,JwtAuthenticationToken owner,String subject,String token,
                    List<Map<String,Object>> catalog) {
        var env=new MockEnvironment().withProperty("content.curriculum.local.enabled","true")
                .withProperty("learning.local.repair.delay.enabled","true")
                .withProperty("learning.local.minute.budget.enabled","true");
        env.setActiveProfiles("local-real");
        String item=jdbc.queryForObject("SELECT item_id FROM b25_learning_srs_state WHERE principal_id=?",String.class,subject);
        String task=LearningPracticeController.TASK_PREFIX+item;
        String target=Long.toString(B3LearningJdbcController.mistakeId(subject,item));
        var upstream=mock(VerifiedPracticeUpstreams.class);
        doReturn(Map.of("bankCode","P1_PLACEMENT_V1","contentVersionId",410010L,"contentStateVersion",4,
                "contentEpoch",4,"curriculumItems",catalog)).when(upstream).curriculum(token,410010L);
        doReturn(Map.of("curriculumItems",catalog)).when(upstream).repairAvailability(token);
        var clock=Clock.offset(Clock.systemUTC(),Duration.ofDays(16));
        var curriculum=new CurriculumPractice(jdbc,upstream,clock,env);
        var flow=new LearningPracticeController(jdbc,new ObjectMapper(),upstream,curriculum,tx);
        var projection=AssessmentMistakeQueueProjector.http(new ObjectMapper(),"http://127.0.0.1");
        assertEquals("MASTERED",curriculum.repairs(subject,token).entries().get(target).status());
        var history=jdbc.queryForList("""
                SELECT target_version,CAST(repair_context_json AS CHAR) pin,CAST(receipt_json AS CHAR) receipt,
                       CAST(repair_outcome_json AS CHAR) outcome FROM learning_verified_practice
                 WHERE practice_kind='REPAIR' AND target_id=? ORDER BY target_version
                """,target);
        assertEquals(3,history.size());
        var finalRound=jdbc.queryForMap("""
                SELECT practice_ref,session_id,snapshot_hash,target_version,settlement_key
                  FROM learning_verified_practice WHERE practice_kind='REPAIR' AND target_id=?
                 ORDER BY target_version DESC LIMIT 1
                """,target);
        String oldRef=(String)finalRound.get("practice_ref");
        String oldDigest=PlanningInputAssembler.sha256(oldRef+"|"+finalRound.get("session_id")+"|"+finalRound.get("snapshot_hash"));
        var oldCommand=LearningPracticeController.completionFields(oldRef,oldDigest,3);
        String oldKey=(String)finalRound.get("settlement_key");
        tx.executeWithoutResult(rollback->{
            int n=0;
            for (String caseName:List.of("edition","lesson","case","other","repair","early","boundary","correct")) {
                String suffix="negative-"+(++n);
                jdbc.update("""
                        INSERT INTO learning_verified_practice
                            (tenant_id,principal_id,practice_ref,practice_kind,target_id,target_version,
                             question_item_id,content_code,content_version_id,session_id,attempt_id,
                             curriculum_dimension,curriculum_item_code,curriculum_outcome,
                             settlement_key,receipt_json,settled_at)
                        SELECT tenant_id,?,?,?,?,1,?,?,?,?,?,'VOCABULARY',?,?,?,JSON_OBJECT('status','COMPLETED'),
                               TIMESTAMPADD(MICROSECOND,?,settled_at)
                          FROM learning_verified_practice WHERE practice_ref=?
                        """,caseName.equals("other")?subject+"2":subject,suffix,caseName.equals("repair")?"REPAIR":"TODAY",
                        suffix,item,switch(caseName) {case "lesson" -> CODE+".other"; case "case" -> "LAB.practice.jdbc"; default -> CODE;},
                        caseName.equals("edition")?VERSION+1:VERSION,
                        "asess_"+suffix,"aatm_"+suffix,CODE+"."+item,caseName.equals("correct")?"FULL":"ZERO",suffix,
                        switch(caseName) {case "early" -> -1; case "boundary" -> 0; default -> 1;},oldRef);
            }
            assertEquals("MASTERED",curriculum.repairs(subject,token).entries().get(target).status());
            rollback.setRollbackOnly();
        });
        String attempt="aatm_"+"e".repeat(32);
        session(upstream,token,item,attempt,"ZERO");
        var round=data(flow.open(owner,"today",task,key()));
        @SuppressWarnings("unchecked")
        var completion=(Map<String,Object>)round.get("completion");
        String once=key();
        assertEquals("COMPLETED",tx.execute(status->data(flow.completeTask(owner,task,completion,once))).get("status"));
        assertEquals(Boolean.TRUE,tx.execute(status->data(flow.completeTask(owner,task,completion,once))).get("replayed"));
        var admitted=Map.<String,Object>of("itemId",item,"sourceAttemptId",attempt,"scoreBucket","ZERO","itemType","VOCABULARY",
                "contentCode",CODE,"contentVersionId",VERSION);
        projection.write(jdbc,subject,List.of(admitted));
        projection.write(jdbc,subject,List.of(admitted));
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM learning_verified_practice WHERE attempt_id=? "
                +"AND curriculum_outcome='ZERO' AND settled_at IS NOT NULL",Integer.class,attempt));
        assertEquals("REOPENED",curriculum.repairs(subject,token).entries().get(target).status(),
                "L38-01 a later verified ordinary ZERO must reopen the original after mastery");
        assertBook(jdbc,owner,upstream,curriculum,"REOPENED");
        doReturn(Map.of("curriculumItems",List.of())).when(upstream).repairAvailability(token);
        var unavailable=new java.util.LinkedHashMap<String,Object>();
        curriculum.repairs(subject,token).project(target,unavailable);
        assertEquals("REOPENED",unavailable.get("mistakeStatus"));
        assertEquals("NO_VARIANT",unavailable.get("variantStatus"));
        assertEquals("WAITING_FOR_CONTENT",assertInstanceOf(Map.class,unavailable.get("repairProgress")).get("repairAvailability"));
        doReturn(Map.of("curriculumItems",catalog)).when(upstream).repairAvailability(token);
        assertEquals(Boolean.TRUE,tx.execute(status->data(flow.completePractice(owner,"repair",target,oldCommand,oldKey))).get("replayed"));
        assertBook(jdbc,owner,upstream,curriculum,"REOPENED");
        doReturn(Map.of("contentCode",CODE,"contentVersionId",VERSION,"scoreBucket","ZERO","mistakeCodes",List.of(item)))
                .when(upstream).mistakeSource(token,attempt);
        int n=0;
        for (Stage step:Stage.values()) {
            var current=new CurriculumPractice(jdbc,upstream,Clock.offset(clock,Duration.ofDays(new int[]{0,1,8}[n])),env);
            var reconnected=new LearningPracticeController(jdbc,new ObjectMapper(),upstream,current,tx);
            String variant=String.valueOf(101+n);
            session(upstream,token,variant,"aatm_"+String.valueOf(n+1).repeat(32),"FULL");
            doReturn(Map.of("contentCode",CODE,"contentVersionId",VERSION,"questionItemId",variant,
                    "relation","SAME_PUBLISHED_SKILL","variantSelectionRuleVersion","P1_VARIANT_V1",
                    "variantCatalogDigest",HASH,"relationship","LEGAL_VARIANT","contentVariantRank",n+1))
                    .when(upstream).variant(token,Long.parseLong(item),VERSION,step);
            var opened=data(reconnected.open(owner,"repair",target,key()));
            assertEquals(step.name(),((Map<?,?>)opened.get("repairProgress")).get("verificationStage"));
            assertEquals(opened.get("sessionId"),data(reconnected.open(owner,"repair",target,key())).get("sessionId"));
            var actual=current.repairs(subject,token).entries().get(target);
            assertEquals(attempt,actual.selection().sourceAttempt());
            assertEquals(n,actual.selection().priorPasses().size());
            assertTrue(actual.selection().progress().version()>4);
            @SuppressWarnings("unchecked")
            var command=(Map<String,Object>)opened.get("completion");
            String settle=key();
            var saved=tx.execute(status->data(reconnected.completePractice(owner,"repair",target,command,settle)));
            assertEquals("PASSED",saved.get("status"));
            assertEquals(Boolean.TRUE,tx.execute(status->data(reconnected.completePractice(owner,"repair",target,command,settle)))
                    .get("replayed"));
            assertBook(jdbc,owner,upstream,current,List.of("DELAY_VERIFY_D1","DELAY_VERIFY_D7","MASTERED").get(n));
            n++;
        }
        projection.write(jdbc,subject,List.of(admitted));
        assertEquals(Boolean.TRUE,tx.execute(status->data(flow.completeTask(owner,task,completion,once))).get("replayed"));
        assertEquals(Boolean.TRUE,tx.execute(status->data(flow.completePractice(owner,"repair",target,oldCommand,oldKey))).get("replayed"));
        assertBook(jdbc,owner,upstream,curriculum,"MASTERED");
        assertEquals(history,jdbc.queryForList("""
                SELECT target_version,CAST(repair_context_json AS CHAR) pin,CAST(receipt_json AS CHAR) receipt,
                       CAST(repair_outcome_json AS CHAR) outcome FROM learning_verified_practice
                 WHERE practice_kind='REPAIR' AND target_id=? AND target_version<=3 ORDER BY target_version
                """,target));
        assertEquals(6,jdbc.queryForObject("SELECT COUNT(*) FROM learning_verified_practice WHERE practice_kind='REPAIR'",Integer.class));
        assertEquals(3,jdbc.queryForObject("SELECT COUNT(*) FROM b25_learning_review",Integer.class));
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM b3_learning_interaction WHERE action_code='ASSESSMENT_ZERO'",Integer.class));
    }

    private static void assertBook(JdbcTemplate jdbc, JwtAuthenticationToken owner, VerifiedPracticeUpstreams upstream,
                                   CurriculumPractice curriculum, String expected) {
        var providers=new org.springframework.beans.factory.support.DefaultListableBeanFactory();
        var b3=new B3LearningJdbcController(jdbc,new ObjectMapper(),
                providers.getBeanProvider(AssessmentMistakeQueueProjector.class),upstream,curriculum);
        var b25=new B25LearningJdbcController(jdbc,AssessmentMistakeQueueProjector.disabled(),upstream,curriculum);
        for (var result:List.of(b3.mistakes(owner,false),b25.mistakes(owner,null))) {
            var rows=assertInstanceOf(List.class,result.get("items"));
            assertEquals(1,rows.size());
            Map<?,?> row=assertInstanceOf(Map.class,rows.getFirst());
            assertEquals(expected,row.get("mistakeStatus"));
            assertEquals(expected,assertInstanceOf(Map.class,row.get("repairProgress")).get("workflowState"));
        }
    }

    private static void session(VerifiedPracticeUpstreams owners,String token,String item,String attempt,String score) {
        String id="asess_"+attempt.substring(5);
        String report="rpt_"+attempt.substring(5);
        var pin=Map.of("contentCode",CODE,"contentVersionId",VERSION,"pinStatus","PINNED","snapshotHash",HASH);
        var questions=List.of(Map.of("itemId",item,"options",List.of("a","b")));
        doReturn(Map.of("items",questions,"status","ACTIVE","sessionId",id,"pin",pin,"stateVersion",1))
                .when(owners).open(eq(token),anyString(),eq(CODE),eq(VERSION),eq(item),anyString());
        doReturn(Map.of("items",questions,"status","ASSESSED","sessionId",id,"pin",pin,"stateVersion",2,
                "attemptCount",1,"lastAttemptId",attempt,"reportId",report)).when(owners).session(token,id);
        doReturn(Map.of("pin",pin,"attemptId",attempt,"status","READY","scoreBucket",score)).when(owners).report(token,report);
    }
}
