package com.englishflow.assessment.web;

import com.englishflow.assessment.adapter.jdbc.JdbcAssessmentOutbox;
import com.englishflow.assessment.adapter.jdbc.JdbcLocalSkills;
import com.englishflow.assessment.domain.LocalSkillMaterials;
import com.englishflow.assessment.domain.LocalSkillRepairs;
import com.englishflow.assessment.domain.LocalSkillPhonetics;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;

class LocalSkillsJdbcTest {
    private static final String ALICE = "learner-alice";
    private static final String BOB = "learner-bob";
    private static final String KEY = "skills-test-replay-1";
    private final ObjectMapper mapper = new ObjectMapper();
    private final MutableClock now = new MutableClock();
    private Connection connection;
    private JdbcTemplate jdbc;
    private JdbcLocalSkills store;
    private LocalSkillMaterials source;

    @BeforeEach
    void setup() throws SQLException {
        var db = new DriverManagerDataSource("jdbc:h2:mem:skills_" + UUID.randomUUID() + ";MODE=MySQL","sa","");
        connection = db.getConnection();
        jdbc = new JdbcTemplate(db);
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V15__local_skills.sql")).populate(connection);
        jdbc.execute("""
                CREATE TABLE assessment_idempotency (tenant_id VARCHAR(128),subject_id VARCHAR(128),operation VARCHAR(256),
                  idempotency_key VARCHAR(256),request_digest VARCHAR(64),response_json VARCHAR(1024),created_at TIMESTAMP,
                  PRIMARY KEY(tenant_id,subject_id,operation,idempotency_key))
                """);
        jdbc.execute("""
                CREATE TABLE assessment_outbox_event (event_id VARCHAR(128),aggregate_id VARCHAR(128),event_name VARCHAR(128),
                  schema_version VARCHAR(128),dedupe_key VARCHAR(128) UNIQUE,payload_json VARCHAR(4096),status VARCHAR(16),
                  attempt_count INT,available_at TIMESTAMP,created_at TIMESTAMP,occurred_at TIMESTAMP)
                """);
        source = materials("one");
        reconnect();
    }

    @AfterEach
    void close() throws SQLException {
        if (connection != null) connection.close();
    }

    private LocalSkillMaterials materials(String revision) {
        var sheets = new LinkedHashMap<String,List<LocalSkillMaterials.Rule>>();
        for (String paper : List.of("CET4","CET6","checkpoint")) {
            var rules = new ArrayList<LocalSkillMaterials.Rule>();
            for (int n=0; n<4; n++) {
                rules.add(new LocalSkillMaterials.Rule(n%2 == 0 ? "grammar" : "reading",
                        revision + paper + n,List.of("tea","water","milk"),"water"));
            }
            sheets.put(paper,rules);
        }
        return new LocalSkillMaterials("local-skills-v1","LOCAL_SYNTHETIC_ONLY",
                List.of("It's a rainy day.","Good night.","One more."),
                List.of(List.of("Can we move it?","Could we change it?"),List.of("Bigger."),List.of("It is.")),sheets);
    }

    private void reconnect() {
        store = new JdbcLocalSkills(jdbc,mapper,now,new JdbcAssessmentOutbox(jdbc,mapper,"PUBLIC"),() -> source,this::repairs);
    }

    private void reconnect(Path dir, boolean optIn, String... profiles) {
        var env = new StandardEnvironment();
        env.setActiveProfiles(profiles);
        env.getPropertySources().addFirst(new MapPropertySource("test",Map.of(
                "assessment.local.skills.enabled","true",
                "assessment.local.skill.repair.clock.enabled",Boolean.toString(optIn),
                "assessment.local.skill.repair.clock.directory",dir.toString())));
        store = new JdbcLocalSkills(jdbc,mapper,now,new JdbcAssessmentOutbox(jdbc,mapper,"PUBLIC"),
                () -> source,this::repairs,env);
    }

    private static String ownerHash(String subject) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(subject.getBytes(StandardCharsets.UTF_8)));
    }

    private static Path testClock(Path root) throws Exception {
        var dir = Files.createDirectories(root.resolve(".runtime/local-skill-repair-0123456789ab"));
        Files.writeString(dir.resolve("owners.txt"),ownerHash(ALICE)+"\n"+ownerHash("learner-carol")+"\n");
        Files.writeString(dir.resolve("day.txt"),"0\n");
        return dir;
    }

    @Test
    void clockIsOptInForTwoSpecificLocalOwnersOnly(@TempDir Path root) throws Exception {
        var dir=testClock(root);
        var offset=dir.resolve("day.txt");
        Files.writeString(offset,"2");
        reconnect(dir,false,"local-real");
        assertEquals(now.ms,summary().get("serverNow"));
        for (String disabled:List.of("prod","production")) {
            reconnect(dir,true,"local-real",disabled);
            assertEquals(now.ms,summary().get("serverNow"));
        }
        reconnect(dir,true,"local-real");
        assertEquals(now.ms+172800000,summary().get("serverNow"));
        assertEquals(now.ms,((Map<?,?>)store.progress(BOB).get("progress")).get("serverNow"));
        Files.writeString(offset,"1");
        assertEquals(503,assertThrows(ResponseStatusException.class,this::summary).getStatusCode().value());
        Files.writeString(offset,"10");
        assertThrows(IllegalArgumentException.class,()->reconnect(dir,true,"local-real"));
        Files.writeString(offset,"3");
        Files.writeString(dir.resolve("owners.txt"),ownerHash(ALICE)+"\n"+ownerHash(ALICE));
        assertThrows(IllegalArgumentException.class,()->reconnect(dir,true,"local-real"));
        assertThrows(ResponseStatusException.class,this::summary);
        assertEquals(now.ms,((Map<?,?>)store.progress(BOB).get("progress")).get("serverNow"));
        assertThrows(IllegalArgumentException.class,()->reconnect(root,true,"local-real"));
    }

    @Test
    void localRepairOffsetsNeverChangeExamTimersOrAllowBackdatedCorrections(@TempDir Path root) throws Exception {
        var dir=testClock(root);
        var offset=dir.resolve("day.txt");
        reconnect(dir,true,"local-real");
        String original=start("CET4",0);
        choose(original,1,0,0);
        send(control("SUBMIT",original,2));
        send(repair(3,1));
        Files.writeString(offset,"1");
        send(repair(4,1));
        assertEquals(now.ms+8L*86400000, mistake().get("nextAt"));
        Files.writeString(offset,"0");
        reconnect(dir,true,"local-real");
        assertEquals(503,assertThrows(ResponseStatusException.class,this::summary).getStatusCode().value());
        Files.writeString(offset,"7");
        assertEquals(false,mistake().get("due"));
        String other=start("CET6",5);
        Files.writeString(offset,"8");
        store.settleExpired();
        assertEquals(180000L,active().get("remainingMs"));
        assertFalse(mistake().containsKey("exercise"));
        send(control("SUBMIT",other,6));
        assertEquals(now.ms,latest().get("completedAt"));
        assertEquals(422,assertThrows(ResponseStatusException.class,()->{
            var tampered=new LinkedHashMap<>(repair(7,1));
            tampered.put("day",8);
            send(tampered);
        }).getStatusCode().value());
        send(repair(7,1));
        assertEquals("MASTERED",mistake().get("state"));
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM assessment_outbox_event",Integer.class));
    }

    private LocalSkillRepairs repairs() {
        var rules=new LinkedHashMap<String,List<List<LocalSkillMaterials.Rule>>>();
        for(var entry:source.papers().entrySet()) {
            rules.put(entry.getKey(),entry.getValue().stream().map(row -> java.util.stream.IntStream.range(0,3)
                    .mapToObj(step -> new LocalSkillMaterials.Rule(row.skill(),row.stem()+"-repair-"+step,
                            List.of("north","south","west"),"south")).toList()).toList());
        }
        var bundle=new LocalSkillRepairs.Bundle("local-skills-repairs-v1",source.scope(),
                rules.get("CET4"),rules.get("CET6"),rules.get("checkpoint"));
        return new LocalSkillRepairs(source,mapper.readValue(mapper.writeValueAsString(bundle),LocalSkillRepairs.Bundle.class));
    }

    private Map<?,?> summary() { return (Map<?,?>)store.progress(ALICE).get("progress"); }

    @Test
    void reflectionReceiptIsPrivateIdempotentAndNeverAScore() {
        var first=Map.<String,Object>of("action","REPEAT","expectedRevision",0,"exerciseIndex",1,"reflection","again");
        for (String key:List.of("text","audio","duration","score","matched","subject","materialVersion")) {
            var invalid=new LinkedHashMap<>(first);
            invalid.put(key,"unsupported");
            assertEquals(422,assertThrows(ResponseStatusException.class,()->send(invalid)).getStatusCode().value());
        }
        for (var value:List.of(-1,3,1.5,"1")) {
            var invalid=new LinkedHashMap<>(first);
            invalid.put("exerciseIndex",value);
            assertEquals(422,assertThrows(ResponseStatusException.class,()->send(invalid)).getStatusCode().value());
        }
        var receipt=store.command(ALICE,KEY,first);
        reconnect();
        assertEquals(receipt.get("attemptId"),store.command(ALICE,KEY,first).get("attemptId"));
        assertEquals(409,assertThrows(ResponseStatusException.class,()->send(first)).getStatusCode().value());
        send(Map.of("action","SHADOW","expectedRevision",1,"exerciseIndex",2,"reflection","done"));
        assertEquals(Map.of("repeat",1,"shadow",1,"again",1),summary().get("speaking"));
        assertEquals(0,summary().get("exams"));
        assertEquals(List.of(),summary().get("mistakes"));
        assertEquals(2,((List<?>)store.read(ALICE).get("speaking")).size());
        assertEquals(List.of(),store.read(ALICE).get("history"));
        assertNull(store.read(BOB).get("speaking"));
        assertNull(((Map<?,?>)store.progress(BOB).get("progress")).get("speaking"));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM assessment_outbox_event",Integer.class));
        start("CET4",2);
        assertEquals(409,assertThrows(ResponseStatusException.class,()->send(Map.of("action","REPEAT",
                "expectedRevision",3,"exerciseIndex",0,"reflection","done"))).getStatusCode().value());
    }
    private Map<?,?> mistake() { return (Map<?,?>)((List<?>)summary().get("mistakes")).getFirst(); }
    private Map<String,Object> repair(int revision,int choice) {
        return Map.of("action","REPAIR","paper","CET4","question",0,"expectedRevision",revision,
                "option",choice,"variantRef",mistake().get("variantRef"));
    }

    @Test
    void onlyDistinctDueRepairsAdvanceAnOwnedMistakeAcrossRestarts() {
        var original=start("CET4",0);
        choose(original,1,0,0);
        send(control("SUBMIT",original,2));
        assertEquals(1,summary().get("exams"));
        assertEquals(1,((List<?>)summary().get("mistakes")).size());
        assertFalse(summary().toString().contains("reference"));
        assertFalse(latest().containsKey("answered"));
        var oldPin=mistake().get("variantRef");
        var repeat=start("CET4",3);
        assertTrue(((List<?>)summary().get("mistakes")).isEmpty());
        choose(repeat,4,0,1);
        send(control("SUBMIT",repeat,5));
        assertEquals("PENDING_RETRY",mistake().get("state"));
        var d0=repair(6,1);
        assertEquals(409,assertThrows(ResponseStatusException.class,() -> store.command(BOB,KEY,
                Map.of("action","REPAIR","paper","CET4","question",0,"expectedRevision",0,
                        "option",1,"variantRef",oldPin))).getStatusCode().value());
        var receipt=store.command(ALICE,KEY,d0);
        reconnect();
        var retried=store.command(ALICE,KEY,d0);
        assertEquals(receipt.get("attemptId"),retried.get("attemptId"));
        assertEquals(7L,((Number)retried.get("revision")).longValue());
        assertEquals("DELAY_VERIFY_D1",mistake().get("state"));
        assertFalse(mistake().containsKey("exercise"));
        assertFalse(mistake().containsKey("variantRef"));
        var replay=new LinkedHashMap<String,Object>(d0);
        replay.put("expectedRevision",7);
        assertEquals(409,assertThrows(ResponseStatusException.class,() -> send(replay)).getStatusCode().value());
        now.ms+=86400000L;
        assertNotEquals(oldPin,mistake().get("variantRef"));
        assertTrue(mistake().get("exercise").toString().contains("-repair-1"));
        send(repair(7,1));
        assertEquals("DELAY_VERIFY_D7",mistake().get("state"));
        now.ms+=7L*86400000L;
        assertTrue(mistake().get("exercise").toString().contains("-repair-2"));
        send(repair(8,1));
        assertEquals("MASTERED",mistake().get("state"));
        assertFalse(mistake().containsKey("exercise"));
        assertEquals(3,summary().get("repairMatches"));
        assertEquals(2,((List<?>)store.read(ALICE).get("history")).size());
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM assessment_outbox_event",Integer.class));
    }

    @Test
    void timedOutPapersAndBlankQuestionsNeverBecomeErrors() {
        String timed=start("CET4",0);
        choose(timed,1,0,0);
        now.ms+=180001;
        store.settleExpired();
        var id=start("CET6",3);
        send(control("SUBMIT",id,4));
        assertEquals(1,summary().get("expired"));
        assertEquals(1,summary().get("exams"));
        assertTrue(((List<?>)summary().get("mistakes")).isEmpty());
        assertEquals(4,((List<?>)summary().get("skills")).stream().mapToInt(row ->
                (int)((Map<?,?>)row).get("unanswered")).sum());
    }

    @Test
    void syntheticSoundProjectionCannotSubstituteADifferentCatalogOrUnknownPair() {
        var sounds = new ArrayList<LocalSkillPhonetics.Sound>();
        for (int i=0; i<48; i++) {
            sounds.add(new LocalSkillPhonetics.Sound(i+1,"t"+i,"pen",i < 12 ? "MONOPHTHONG" :
                    i < 20 ? "DIPHTHONG" : i < 44 ? "CONSONANT" : "TEACHING_VARIANT",
                    new LocalSkillPhonetics.Mouth(0.2,0.4,0.5,true)));
        }
        var pair = new LocalSkillPhonetics.Pair(1,1,2,"ship","sheep");
        var projection = new LocalSkillPhonetics("LOCAL_SYNTHETIC_ONLY","LOCAL_EN_48_V1",sounds,List.of(pair));
        var encoded = mapper.writeValueAsString(projection);
        assertEquals(projection,mapper.readValue(encoded, LocalSkillPhonetics.class));
        assertFalse(encoded.contains("reference"));
        assertThrows(IllegalArgumentException.class,() -> new LocalSkillPhonetics(
                "LOCAL_SYNTHETIC_ONLY","EN_48_PHASE1",sounds,List.of(pair)));
        assertThrows(IllegalArgumentException.class,() -> new LocalSkillPhonetics(
                "LOCAL_SYNTHETIC_ONLY","LOCAL_EN_48_V1",sounds,List.of(new LocalSkillPhonetics.Pair(2,1,50,"cat","cut"))));
        sounds.removeLast();
        assertThrows(IllegalArgumentException.class,() -> new LocalSkillPhonetics(
                "LOCAL_SYNTHETIC_ONLY","LOCAL_EN_48_V1",sounds,List.of(pair)));
    }

    @Test
    void textComparisonPreservesNoFreeTextAndRetriesAreDurable() {
        var body = Map.<String,Object>of("action","DICTATION","expectedRevision",0,"exerciseIndex",0,"text","IT’S a rainy day!");
        var receipt = store.command(ALICE,KEY,body);
        reconnect();
        assertEquals(receipt.get("attemptId"),store.command(ALICE,KEY,body).get("attemptId"));
        assertTrue((boolean)latest().get("matched"));
        assertEquals(1L,store.read(ALICE).get("revision"));
        assertEquals(0L,store.read(BOB).get("revision"));
        assertEquals(409,assertThrows(ResponseStatusException.class,
                () -> store.command(ALICE,KEY,Map.of("action","START","expectedRevision",0,"paper","CET4")))
                .getStatusCode().value());
        send(Map.of("action","WRITING","expectedRevision",1,"exerciseIndex",0,"text","Could we change it","reflection","again"));
        assertEquals(true,latest().get("matched"));
        assertEquals("again",latest().get("reflection"));
        send(Map.of("action","WRITING","expectedRevision",2,"exerciseIndex",1,"text","PRIVATE-DRAFT","reflection","done"));
        assertEquals(false,latest().get("matched"));
        assertFalse(latest().containsKey("correct"));
        assertFalse(jdbc.queryForList("SELECT * FROM assessment_idempotency").toString().contains("PRIVATE-DRAFT"));
        assertFalse(jdbc.queryForList("SELECT * FROM assessment_local_skill_attempt").toString().contains("PRIVATE-DRAFT"));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM assessment_outbox_event",Integer.class));
    }

    @Test
    void ownerAndVersionGuardsRejectForgedGradesStaleAnswersAndPrematureCheckpoints() {
        var controller = new LocalSkillsController(store,null);
        assertEquals(401,assertThrows(ResponseStatusException.class,() -> controller.read(null,null)).getStatusCode().value());
        for (var token : List.of(jwt("other","PASSED","GRANTED"),jwt("platform","PENDING","GRANTED"),
                jwt("platform","PASSED","PENDING"))) {
            assertEquals(403,assertThrows(ResponseStatusException.class,() -> controller.read(token,"phonetics")).getStatusCode().value());
        }
        assertEquals(403,assertThrows(ResponseStatusException.class,() -> controller.command(
                jwt("platform","PASSED","GRANTED"),KEY,Map.of())).getStatusCode().value());
        for (var extra : List.of("score","correct","principal","deadline","rights","tenant")) {
            assertEquals(422,assertThrows(ResponseStatusException.class,() ->
                    send(Map.of("action","START","expectedRevision",0,"paper","CET4",extra,99))).getStatusCode().value());
        }
        assertEquals(409,assertThrows(ResponseStatusException.class,() -> start("checkpoint",0)).getStatusCode().value());
        String id = start("CET4",0);
        assertFalse(active().toString().contains("reference"));
        assertFalse(store.read(BOB).containsKey("active"));
        assertEquals(409,assertThrows(ResponseStatusException.class,() ->
                store.command(BOB,KEY,control("SUBMIT",id,0))).getStatusCode().value());
        assertEquals(409,assertThrows(ResponseStatusException.class,() -> choose(id,0,0,1)).getStatusCode().value());
        assertEquals(422,assertThrows(ResponseStatusException.class,() -> choose(id,1,0,3)).getStatusCode().value());
        source = materials("changed");
        assertEquals(503,assertThrows(ResponseStatusException.class,() -> send(control("SUBMIT",id,1))).getStatusCode().value());
        source = materials("one");
        assertEquals(1L,store.read(ALICE).get("revision"));
    }

    @Test
    void expiredPassingScoresStayInHistoryWithoutUnlockingOrMutatingProgress() {
        String paper=start("CET4",0);
        for (int i=0;i<3;i++) choose(paper,i+1,i,1);
        now.ms+=180000;
        var command=control("SUBMIT",paper,4);
        var receipt=store.command(ALICE,KEY,command);
        reconnect();
        assertEquals(receipt.get("attemptId"),store.command(ALICE,KEY,command).get("attemptId"));
        store.settleExpired();
        assertEquals(3,latest().get("correct"));
        assertEquals(true,latest().get("expired"));
        assertEquals(false,store.read(ALICE).get("unlocked"));
        assertEquals(false,store.progress(ALICE).get("unlocked"));
        assertEquals(0,summary().get("exams"));
        assertEquals(1,summary().get("expired"));
        assertEquals(409,assertThrows(ResponseStatusException.class,()->start("checkpoint",5)).getStatusCode().value());
        String other=start("CET6",5);
        for (int i=0;i<4;i++) choose(other,6+i,i,1);
        now.ms+=180001;
        store.settleExpired();
        reconnect();
        assertEquals(4,latest().get("correct"));
        assertEquals(false,store.read(ALICE).get("unlocked"));
        assertEquals(2,summary().get("expired"));
        assertEquals(false,jdbc.queryForObject("SELECT checkpoint_unlocked FROM assessment_local_skill_state",Boolean.class));
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM assessment_outbox_event WHERE status='RECORDED'",Integer.class));
    }

    @Test
    void staleTimeoutBitCannotAuthorizeNewCheckpointsAndExistingRoundIsPreserved() {
        var paper=start("CET4",0);
        for (int i=0;i<3;i++) choose(paper,i+1,i,1);
        now.ms+=180001;
        store.settleExpired();
        String expiredReceipt=jdbc.queryForObject("SELECT result_json FROM assessment_local_skill_attempt",String.class);
        jdbc.update("UPDATE assessment_local_skill_state SET checkpoint_unlocked=TRUE");
        reconnect();
        assertEquals(false,store.read(ALICE).get("unlocked"));
        assertEquals(false,store.progress(ALICE).get("unlocked"));
        assertEquals(409,assertThrows(ResponseStatusException.class,()->start("checkpoint",5)).getStatusCode().value());
        assertEquals(true,jdbc.queryForObject("SELECT checkpoint_unlocked FROM assessment_local_skill_state",Boolean.class));
        // A checkpoint already opened by the older application can still be
        // resumed and scored. Its own score cannot create a fresh entitlement.
        String checkpoint="skill_"+"e".repeat(32);
        jdbc.update("""
                UPDATE assessment_local_skill_state SET revision=6,attempt_id=?,paper='checkpoint',
                       material_digest=?,deadline_ms=NULL,paused_remaining_ms=120000,selections='[1,1,1,1]'
                """,checkpoint,source.digest());
        reconnect();
        assertEquals(checkpoint,active().get("attemptId"));
        assertEquals("PAUSED",active().get("status"));
        send(control("RESUME",checkpoint,6));
        send(control("SUBMIT",checkpoint,7));
        assertEquals(4,latest().get("correct"));
        assertEquals(false,jdbc.queryForObject("SELECT checkpoint_unlocked FROM assessment_local_skill_state",Boolean.class));
        assertEquals(409,assertThrows(ResponseStatusException.class,()->start("checkpoint",8)).getStatusCode().value());
        var honest=start("CET6",8);
        for (int i=0;i<3;i++) choose(honest,9+i,i,1);
        send(control("SUBMIT",honest,12));
        reconnect();
        assertEquals(true,store.progress(ALICE).get("unlocked"));
        assertEquals(expiredReceipt,jdbc.queryForObject(
                "SELECT result_json FROM assessment_local_skill_attempt WHERE attempt_id=?",String.class,paper));
        start("checkpoint",13);
        assertEquals("checkpoint",active().get("paper"));
    }

    @Test
    void olderValidPassSurvivesLaterTimeoutAndHistoryTruncation() {
        var passing=start("CET6",0);
        for (int i=0;i<3;i++) choose(passing,i+1,i,1);
        now.ms+=179999;
        send(control("SUBMIT",passing,4));
        assertEquals(false,latest().get("expired"));
        for (int i=5;i<25;i++) send(Map.of("action","DICTATION","expectedRevision",i,
                "exerciseIndex",0,"text","A practice sentence."));
        var timed=start("CET4",25);
        for (int i=0;i<4;i++) choose(timed,26+i,i,1);
        now.ms+=180000;
        store.settleExpired();
        reconnect();
        assertEquals(20,((List<?>)store.read(ALICE).get("history")).size());
        assertEquals(true,latest().get("expired"));
        assertEquals(true,store.read(ALICE).get("unlocked"));
        assertEquals(true,store.progress(ALICE).get("unlocked"));
        assertEquals(1,summary().get("exams"));
        assertEquals(1,summary().get("expired"));
        start("checkpoint",31);
    }

    @Test
    void paperCanResumeAcrossProcessesAndUnlockOnlyAfterServerScoring() {
        String id = start("CET4",0);
        choose(id,1,0,1);
        choose(id,2,1,1);
        now.ms += 35000;
        send(control("PAUSE",id,3));
        now.ms += 500000;
        reconnect();
        store.settleExpired();
        assertEquals(145000L,active().get("remainingMs"));
        assertEquals(List.of(1,1,-1,-1),active().get("selections"));
        assertEquals(409,assertThrows(ResponseStatusException.class,() -> choose(id,4,2,1)).getStatusCode().value());
        send(control("RESUME",id,4));
        choose(id,5,2,1);
        choose(id,6,3,2);
        send(control("SUBMIT",id,7));
        assertEquals(3,latest().get("correct"));
        assertEquals(List.of("reading"),latest().get("weak"));
        assertEquals(false,latest().get("expired"));
        assertEquals(true,store.read(ALICE).get("unlocked"));
        assertEquals(4,((List<?>)latest().get("review")).size());
        start("checkpoint",8);
        assertEquals("checkpoint",active().get("paper"));
        assertEquals("RECORDED",jdbc.queryForObject("SELECT status FROM assessment_outbox_event",String.class));
        assertFalse(jdbc.queryForObject("SELECT payload_json FROM assessment_outbox_event",String.class).contains("water"));
    }

    @Test
    void failedCompletionRollsBackAndADuplicateSubmissionAcrossInstancesReturnsOneReceipt() throws Exception {
        String id = start("CET4",0);
        var command = control("SUBMIT",id,1);
        var failed = new JdbcLocalSkills(jdbc,mapper,now,event -> {
            throw new IllegalStateException("simulated outbox failure");
        },() -> source);
        assertThrows(IllegalStateException.class,() -> failed.command(ALICE,KEY,command));
        assertEquals(id,active().get("attemptId"));
        assertEquals(1L,store.read(ALICE).get("revision"));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM assessment_local_skill_attempt",Integer.class));
        var first = store;
        reconnect();
        var go = new CountDownLatch(1);
        try (var workers = Executors.newFixedThreadPool(2)) {
            var left = workers.submit(() -> { go.await(); return first.command(ALICE,KEY,command); });
            var right = workers.submit(() -> { go.await(); return store.command(ALICE,KEY,command); });
            go.countDown();
            for (var response : List.of(left.get(10,TimeUnit.SECONDS),right.get(10,TimeUnit.SECONDS))) {
                assertEquals(id,response.get("attemptId"));
                assertEquals(2L,((Number)response.get("revision")).longValue());
            }
        }
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM assessment_local_skill_attempt",Integer.class));
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM assessment_outbox_event",Integer.class));
        start("CET4",2);
        assertFalse(latest().containsKey("review"));
    }

    @Test
    void lateAnswersAndScheduledExpiryCannotDoubleSettle() throws Exception {
        String id = start("CET6",0);
        now.ms += 180001;
        var go = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var timer = pool.submit(() -> { go.await(); store.settleExpired(); return true; });
            var late = pool.submit(() -> {
                go.await();
                try { choose(id,1,0,1); } catch (ResponseStatusException conflict) {
                    assertEquals(409,conflict.getStatusCode().value());
                }
                return true;
            });
            go.countDown();
            assertTrue(timer.get(10,TimeUnit.SECONDS));
            assertTrue(late.get(10,TimeUnit.SECONDS));
        }
        assertFalse(store.read(ALICE).containsKey("active"));
        assertEquals(0,latest().get("correct"));
        assertEquals(true,latest().get("expired"));
        assertEquals(now.ms - 1,latest().get("completedAt"));
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM assessment_local_skill_attempt",Integer.class));
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM assessment_outbox_event",Integer.class));
    }

    private Map<?,?> latest() { return (Map<?,?>)((List<?>) store.read(ALICE).get("history")).getFirst(); }
    private Map<?,?> active() { return (Map<?,?>)store.read(ALICE).get("active"); }

    private Map<String,Object> send(Map<String,Object> command) {
        return store.command(ALICE,UUID.randomUUID().toString(),command);
    }

    private String start(String paper,int revision) {
        return (String)send(Map.of("action","START","paper",paper,"expectedRevision",revision)).get("attemptId");
    }

    private void choose(String id, int revision, int question, int option) {
        send(Map.of("action","CHOOSE","expectedRevision",revision,"attemptId",id,"question",question,"option",option));
    }

    private Map<String,Object> control(String command,String id,int revision) {
        return Map.of("action",command,"attemptId",id,"expectedRevision",revision);
    }

    private static JwtAuthenticationToken jwt(String tenant,String adult,String consent) {
        var jwt = Jwt.withTokenValue("synthetic").header("alg","RS256").subject(ALICE).claim("tenant_id",tenant)
                .claim("adult_gate",adult).claim("consent_state",consent).claim("roles",List.of("learner"))
                .claim("permissions",List.of("assessment.session.read")).build();
        return new JwtAuthenticationToken(jwt,List.of(),ALICE);
    }

    private static final class MutableClock extends Clock {
        long ms = 1800000000000L;
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return Instant.ofEpochMilli(ms); }
    }
}
