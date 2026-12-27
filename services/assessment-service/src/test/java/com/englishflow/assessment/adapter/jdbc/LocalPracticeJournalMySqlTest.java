package com.englishflow.assessment.adapter.jdbc;

import static org.junit.jupiter.api.Assertions.*;
import com.englishflow.assessment.domain.LocalPracticeSource;
import com.englishflow.assessment.domain.LocalSkillPhonetics;
import java.time.Clock;
import java.util.*;
import java.util.function.Supplier;
import java.util.stream.IntStream;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

@EnabledIfSystemProperty(named="assessment.local.practice.integration",matches="true")
class LocalPracticeJournalMySqlTest {
    static String id() {return UUID.randomUUID().toString();}
    static String env(String key) {return Objects.requireNonNull(System.getenv(key));}
    static final String CODE="lab.practice.synthetic",PIN="d".repeat(64),OWNER="synthetic-practice";
    static LocalPracticeSource source(String code) {
        var segments=Collections.nCopies(3,new LocalPracticeSource.Segment("One example.","一个例子。",PIN,PIN));
        var prompts=IntStream.range(0,18).mapToObj(i->new LocalPracticeSource.Prompt(
                i+1,List.of("A1","A2","B1","B2","C1","C2").get(i/3),List.of("TRANSLATE","IMITATE","CORRECT").get(i%3),
                "写例句","Example",List.of("First answer.","Second answer."),"提示","Hint",PIN)).toList();
        return new LocalPracticeSource(LocalPracticeSource.VERSION,
                List.of(new LocalPracticeSource.Lesson(CODE,7,"Example","A2")),
                code==null?null:new LocalPracticeSource.Course(CODE,7,"Example","A2",segments),prompts);
    }
    static LocalSkillPhonetics sounds() {
        return new LocalSkillPhonetics("LOCAL_SYNTHETIC_ONLY","LOCAL_EN_48_V1",IntStream.rangeClosed(1,48)
                .mapToObj(i->new LocalSkillPhonetics.Sound(i,"ipa"+i,"word",
                        i<=12?"MONOPHTHONG":i<=20?"DIPHTHONG":i<=44?"CONSONANT":"TEACHING_VARIANT",
                        new LocalSkillPhonetics.Mouth(.2,.3,.4,true))).toList(),
                List.of(new LocalSkillPhonetics.Pair(1,1,2,"ship","sheep")));
    }
    private JdbcLocalSkills connect(JdbcTemplate jdbc) {
        var mapper=new ObjectMapper();
        return new JdbcLocalSkills(jdbc,mapper,Clock.systemUTC(),new JdbcAssessmentOutbox(jdbc,mapper,"PUBLIC"),
                ()->{throw new IllegalStateException();},()->{throw new IllegalStateException();},null,
                new LocalPracticeJournal(jdbc,mapper,LocalPracticeJournalMySqlTest::source,LocalPracticeJournalMySqlTest::sounds));
    }
    static void failure(int expected,Supplier<?> operation) {
        assertEquals(expected,assertThrows(ResponseStatusException.class,operation::get).getStatusCode().value());
    }
    @Test
    void authenticatedRevisionSharesOneReceiptBoundaryButDoesNotWriteLegacyAttemptsOrRewards() {
        String url=env("ASSESSMENT_FLYWAY_TEST_ADMIN_URL"),user=env("ASSESSMENT_FLYWAY_TEST_ADMIN_USER");
        String password=env("ASSESSMENT_FLYWAY_TEST_ADMIN_PASSWORD");
        assertTrue(url.matches("jdbc:mysql://127[.]0[.]0[.]1:[0-9]{4,5}/"));
        String schema="asm_studio_"+id().replace("-","");
        new JdbcTemplate(new DriverManagerDataSource(url,user,password))
                .execute("CREATE DATABASE "+schema+" CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        var ds=new DriverManagerDataSource(url+schema+"?serverTimezone=UTC&useSSL=false&allowPublicKeyRetrieval=true",user,password);
        var db=new JdbcTemplate(ds);
        assertEquals(schema,db.queryForObject("SELECT DATABASE()",String.class));
        assertTrue(Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate().success);
        var skills=connect(db);
        var draft=Map.<String,Object>of("expectedRevision",0,"action","WRITE_DRAFT","draftText","Private synthetic sample.",
                "savePrivateDraft",true,"promptPin",PIN,"promptId",1);
        String key=id();
        var invalid=new HashMap<>(draft);
        invalid.put("savePrivateDraft",false);
        failure(400,()->skills.command(OWNER,id(),invalid));
        invalid.put("savePrivateDraft",true);
        invalid.put("draftText","name@example.invalid");
        failure(400,()->skills.command(OWNER,id(),invalid));
        var original=skills.command(OWNER,key,draft);
        var resumed=connect(db);
        assertEquals(original.get("attemptId"),resumed.command(OWNER,key,draft).get("attemptId"));
        assertFalse(resumed.practice("another",null).toString().contains("Private synthetic sample."));
        assertTrue(resumed.practice(OWNER,null).toString().contains("Private synthetic sample."));
        failure(409,()->resumed.command(OWNER,id(),draft));
        failure(409,()->resumed.command(OWNER,id(),Map.of("action","WRITE_CLEAR","expectedRevision",1,
                "promptId",1,"promptPin","c".repeat(64))));
        var corrected=Map.<String,Object>of("action","WRITE_REVIEW","expectedRevision",1,"promptId",1,"promptPin",PIN,
                "text","SECOND, answer!","reflection","done");
        failure(409,()->resumed.command(OWNER,key,corrected));
        resumed.command(OWNER,id(),corrected);
        resumed.command(OWNER,key,draft);
        assertFalse(resumed.practice(OWNER,null).toString().contains("Private synthetic sample."));
        assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM assessment_local_practice_note",Integer.class));
        failure(409,()->resumed.command(OWNER,id(),Map.of("action","LISTEN_SAVE","expectedRevision",2,"courseCode",CODE,
                "courseVersion",1,"exerciseIndex",0,"positionMs",900,"ratePct",75,"favorite",true)));
        resumed.command(OWNER,id(),Map.of("action","LISTEN_SAVE","expectedRevision",2,"courseCode",CODE,
                "courseVersion",7,"exerciseIndex",1,"positionMs",900,"ratePct",75,"favorite",true));
        resumed.command(OWNER,id(),Map.of("action","COURSE_DICTATION","expectedRevision",3,"courseCode",CODE,
                "courseVersion",7,"exerciseIndex",1,"text","One example."));
        failure(400,()->resumed.command(OWNER,id(),Map.of("action","SOUND_ANSWER","expectedRevision",4,"pairId",1,"side","LEFT","phonemeId",8)));
        for(int i=0;i<2;i++) resumed.command(OWNER,id(),Map.of("action","SOUND_ANSWER","expectedRevision",4+i,
                "pairId",1,"side","LEFT","phonemeId",2-i));
        var state=new ObjectMapper().valueToTree(connect(db).practice(OWNER,CODE));
        assertEquals(6,state.path("revision").asInt());
        var saved=state.path("practice");
        assertEquals(900,saved.path("bookmarks").get(0).path("positionMs").asInt());
        assertEquals(1,saved.path("sounds").get(0).path("misses").asInt());
        assertFalse(saved.path("sounds").get(0).path("needsRetry").asBoolean());
        assertEquals(4,saved.path("recent").size());
        assertTrue(saved.path("recent").get(3).path("matched").asBoolean());
        for(String table:List.of("assessment_local_skill_attempt","assessment_outbox_event"))
            assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM "+table,Integer.class));
        assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM assessment_idempotency WHERE CAST(response_json AS CHAR) LIKE '%Private synthetic sample%'",Integer.class));
    }
}
