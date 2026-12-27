package com.englishflow.gamification.adapter.http;

import com.englishflow.gamification.application.GamificationAccessPolicy;
import com.englishflow.gamification.adapter.jdbc.JdbcGamificationFactStore;
import com.englishflow.gamification.adapter.jdbc.JdbcUserTimeZonePort;
import com.englishflow.gamification.application.GamificationApplicationService;
import com.englishflow.gamification.domain.CompletionRuleCatalog;
import com.englishflow.gamification.domain.GamificationDomainException;
import com.englishflow.gamification.domain.GamificationPersistenceException;
import com.englishflow.gamification.domain.LocalGrowthRules;
import com.englishflow.gamification.domain.RewardProbabilityCatalog;
import com.englishflow.gamification.domain.TrustedCompletionEvent;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;

/** L43-01. All wins, revocations and replays pass through the existing
 * controller transactions. Only these in-process test instances use a fixed clock. */
@EnabledIfSystemProperty(named="gamification.missions.integration",matches="true")
class LocalGameMissionsJdbcTest {
    private static final String PLAYER="synthetic-mission-player";
    private static final Map<String,String> TERMS=Map.of(
            "门","door","手","hand","纸","paper","花","flower","湖","lake",
            "房子","house","杯子","cup","小船","boat","工具","tool");
    private final ObjectMapper mapper=new ObjectMapper();
    private final GamificationPrincipalResolver principals=new GamificationPrincipalResolver(new GamificationAccessPolicy());
    private JdbcTemplate jdbc;
    private TransactionTemplate tx;
    private String deck;
    private LocalGameRoundController game;
    private LocalGrowthController growth;

    @BeforeEach
    void setup(@TempDir Path temp) throws Exception {
        var url=required("GAMIFICATION_FLYWAY_TEST_ADMIN_URL");
        var user=required("GAMIFICATION_FLYWAY_TEST_ADMIN_USER");
        var password=required("GAMIFICATION_FLYWAY_TEST_ADMIN_PASSWORD");
        assertTrue(url.matches("jdbc:mysql://127[.]0[.]0[.]1:[0-9]{4,5}/"));
        var schema="gamification_missions_test_"+UUID.randomUUID().toString().replace("-","");
        new JdbcTemplate(new DriverManagerDataSource(url,user,password))
                .execute("CREATE DATABASE "+schema+" CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        var source=new DriverManagerDataSource(url+schema+"?serverTimezone=UTC&useSSL=false&allowPublicKeyRetrieval=true",user,password);
        jdbc=new JdbcTemplate(source);
        assertEquals(schema,jdbc.queryForObject("SELECT DATABASE()",String.class));
        assertTrue(Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate().success);
        tx=new TransactionTemplate(new DataSourceTransactionManager(source));
        StringBuilder rows=new StringBuilder();
        TERMS.forEach((meaning,word)->rows.append("local.en.").append(word).append("\t").append(word).append("\t")
                .append(meaning).append("\tFind the ").append(word).append(".\tA\tB\n"));
        String digest=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(rows.toString().getBytes(StandardCharsets.UTF_8)));
        deck=Files.writeString(temp.resolve("games-"+digest+".tsv"),rows).toString();
    }
    private static String required(String key) { return Objects.requireNonNull(System.getenv(key),"isolated MySQL gate"); }
    private void connect(Instant at) throws Exception {
        var clock=Clock.fixed(at,ZoneId.of("Pacific/Honolulu"));
        game=new LocalGameRoundController(jdbc,mapper,principals,deck,clock);
        growth=new LocalGrowthController(jdbc,mapper,principals,clock);
    }
    private static JwtAuthenticationToken user(String subject) {
        var token=Jwt.withTokenValue("synthetic").subject(subject).header("alg","RS256")
                .claim("tenant_id","platform").claim("permissions",List.of("gamification.read"))
                .claim("adult_gate","PASSED").claim("account_status","ACTIVE")
                .claim("phase","phase-1").claim("consent_state","GRANTED").build();
        return new JwtAuthenticationToken(token,List.of(new SimpleGrantedAuthority("PERM_gamification.game.play.self")));
    }
    private LocalGrowthRules.View view() {
        return tx.execute(s->growth.current(user(PLAYER)).get("data"));
    }
    private Map<?,?> send(Map<String,Object> body) {
        var key=UUID.randomUUID().toString();
        Map<?,?> result=tx.execute(s->game.command(user(PLAYER),key,body));
        assertEquals(result,tx.execute(s->game.command(user(PLAYER),key,body)));
        return assertInstanceOf(Map.class,result.get("data"));
    }
    private Map<?,?> open() {
        return send(Map.of("action","START","gameCode","WORD_PUZZLE"));
    }
    private int finish(Map<?,?> current,boolean succeed) {
        for(int i=0;i<3;i++) {
            var card=assertInstanceOf(Map.class,current.get("challenge"));
            String answer=TERMS.get(card.get("instruction"));
            assertNotNull(answer);
            var feedback=send(Map.of("action","ANSWER","expectedSeq",current.get("seq"),
                    "sessionId",current.get("sessionId"),"responseToken",succeed?answer:"wrong"));
            assertEquals("FEEDBACK",feedback.get("state"));
            current=send(Map.of("action","NEXT","expectedSeq",feedback.get("seq"),"sessionId",feedback.get("sessionId")));
        }
        assertEquals("FINISHED",current.get("state"));
        assertEquals(succeed,current.get("passed"));
        return ((Number)current.get("xp")).intValue();
    }
    private int facts(String prefix) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM gamification_feature_state WHERE subject_id=? AND feature_key LIKE ?",
                Integer.class,PLAYER,prefix+":%");
    }

    @Test
    void courseReceiptAndLocalCommandsAreIndependentForTheSamePlayer() throws Exception {
        var at=Instant.parse("2026-12-27T01:00:00Z");
        connect(at);
        var zone=ZoneId.of("Asia/Shanghai");
        var service=new GamificationApplicationService(new JdbcGamificationFactStore(jdbc,tx,mapper),
                new JdbcUserTimeZonePort(jdbc,zone),Clock.fixed(at,zone),new CompletionRuleCatalog(),
                new RewardProbabilityCatalog(),true);
        assertEquals(0,service.summary(PLAYER).xp());
        assertEquals(30,finish(open(),true));
        assertEquals(0,service.summary(PLAYER).xp());
        var reversal=Map.<String,Object>of("action","REVOKE","awardId","2026-12-27:WORD_PUZZLE",
                "expectedRevision",Math.toIntExact(view().revision()));
        String key=UUID.randomUUID().toString();
        var original=tx.execute(s->growth.update(user(PLAYER),key,reversal));
        assertEquals(0,view().xp());
        assertEquals(0,service.summary(PLAYER).xp());
        var event=TrustedCompletionEvent.from(Map.of("sourceService","learning-service",
                "eventId","course-mission-001","traceId","trace-mission-001","schemaVersion","v1",
                "occurredAt",at.toString(),"subject",PLAYER,"aggregateId","course-task-001",
                "ruleVersion",TrustedCompletionEvent.RULE_VERSION,"eventType","learning.lesson.completed.v1"));
        var receipts=jdbc.queryForList("SELECT idempotency_key,response_type,response_json FROM "
                +"gamification_idempotency_record WHERE subject_id=? ORDER BY id",PLAYER);
        assertEquals(8,receipts.size());
        for(String reserved:List.of("local-growth-v1:"+key,"local-game-v1:"+key,
                "LOCAL-GROWTH-V1:"+key,"LOCAL-GAME-V1:"+key)) {
            var error=assertThrows(GamificationDomainException.class,
                    ()->service.consumeTrustedEvent(event,reserved,"learning-service"));
            assertEquals(GamificationDomainException.Code.IDEMPOTENCY_CONFLICT,error.code());
            assertEquals(0,service.summary(PLAYER).xp());
        }
        var settlement=service.consumeTrustedEvent(event,key,"learning-service");
        assertTrue(settlement.applied());
        assertTrue(service.consumeTrustedEvent(event,key,"learning-service").replayed());
        assertEquals(20,service.summary(PLAYER).xp());
        assertEquals(1,service.ledger(PLAYER,20).xp().size());
        assertEquals(1,service.rewards(PLAYER).grants().size());
        assertEquals(1,service.streak(PLAYER).currentStreak());
        assertEquals(0,view().xp());
        assertEquals(receipts,jdbc.queryForList("SELECT idempotency_key,response_type,response_json FROM "
                +"gamification_idempotency_record WHERE subject_id=? AND response_type IN "
                +"('LOCAL_GAME_V1','LOCAL_GROWTH_V1') ORDER BY id",PLAYER));
        var replay=tx.execute(s->growth.update(user(PLAYER),key,reversal));
        assertEquals(mapper.writeValueAsString(original),mapper.writeValueAsString(replay));
    }

    @Test
    void unknownReceiptTypesAndMismatchedNamespacesRemainUnavailable() {
        var store=new JdbcGamificationFactStore(jdbc,tx,mapper);
        for(var row:List.of(List.of("LOCAL_GAME_V1","other:"),List.of("LOCAL_GROWTH_V1","local-game-v1:"),
                List.of("UNKNOWN_V2","local-growth-v1:"),List.of("LOCAL_GAME_V1","LOCAL-GAME-V1:"))) {
            var subject="synthetic-"+UUID.randomUUID();
            jdbc.update("INSERT INTO gamification_idempotency_record(subject_id,idempotency_key,fingerprint,"
                    +"response_type,response_json,created_at) VALUES(?,?,?,?,'{}',UTC_TIMESTAMP(6))",
                    subject,row.getLast()+UUID.randomUUID(),"0".repeat(64),row.getFirst());
            assertThrows(GamificationPersistenceException.class,()->store.inUserReadTransaction(subject,f->f.xpBalance()));
        }
    }

    @Test
    void threeActualWinsAdvanceWeeklyProgressAndReversalRemovesTheDayButPreservesAllReceipts() throws Exception {
        var sunday=Instant.parse("2026-12-27T01:00:00Z");
        for(int d=2;d>=0;d--) {
            connect(sunday.minusSeconds(86400L*d));
            assertEquals(30,finish(open(),true));
            assertEquals(3-d,view().activeDays());
        }
        var complete=view();
        assertEquals("2026-12-21",complete.weekStart());
        assertEquals(3,complete.activeDays());
        assertEquals(90,complete.thisWeek());
        assertEquals(List.of("FIRST","THREE_DAYS"),complete.badges());
        assertTrue(complete.missions().daily().stream().anyMatch(t->t.gameCode().equals("WORD_PUZZLE") && t.completed()));
        String key=UUID.randomUUID().toString();
        Map<String,Object> reversal=Map.of("action","REVOKE","awardId","2026-12-27:WORD_PUZZLE",
                "expectedRevision",Math.toIntExact(complete.revision()));
        assertEquals(404,assertThrows(ResponseStatusException.class,()->tx.execute(s->
                growth.update(user("other-synthetic-owner"),key,reversal))).getStatusCode().value());
        var applied=tx.execute(s->growth.update(user(PLAYER),key,reversal));
        connect(sunday.plusSeconds(5));
        var replay=tx.execute(s->growth.update(user(PLAYER),key,reversal));
        // The replay JSON decoder may materialize a small revision as Integer.
        assertEquals(mapper.writeValueAsString(applied),mapper.writeValueAsString(replay));
        assertEquals(0,finish(open(),true));
        assertEquals(2,view().activeDays());
        assertEquals(60,view().xp());
        assertEquals(List.of("FIRST"),view().badges());
        assertTrue(view().missions().daily().stream().noneMatch(LocalGrowthRules.DailyTask::completed));
        assertEquals(3,facts("local-game-award"));
        assertEquals(1,facts("local-game-revoke"));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM xp_ledger",Integer.class));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM coin_ledger",Integer.class));
    }

    @Test
    void aRoundStartedOnSundayIsCreditedOnlyOnTheBeijingMondayWhenFinished() throws Exception {
        var monday=Instant.parse("2026-12-27T16:00:00Z");
        connect(monday.minusSeconds(10));
        assertEquals(0,finish(open(),false));
        assertEquals(0,view().activeDays());
        assertEquals(30,finish(open(),true));
        assertEquals(0,finish(open(),true));
        var pending=open();
        assertEquals("2026-12-27",view().missions().studyDay());
        assertEquals("2026-12-21",view().weekStart());
        connect(monday);
        assertEquals(0,view().activeDays());
        assertEquals(0,view().thisWeek());
        assertTrue(view().today().isEmpty());
        assertEquals("2026-12-28",view().missions().studyDay());
        assertEquals("2026-12-28",view().weekStart());
        assertEquals(30,finish(pending,true));
        assertEquals(2,view().streak());
        assertEquals(1,view().activeDays());
        assertEquals(30,view().thisWeek());
        assertEquals(60,view().xp());
        assertEquals(2,facts("local-game-award"));
        assertEquals(0,facts("local-game-revoke"));
    }
}
