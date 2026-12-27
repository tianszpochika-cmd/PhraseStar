package com.englishflow.learning.web;

import com.englishflow.learning.domain.PracticeActivity;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.*;

/** L17-04. Synthetic historic settlements and server decisions in a newly
 * migrated throwaway schema. No shared data, application clock or HTTP server. */
@EnabledIfSystemProperty(named="learning.activity.integration",matches="true")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class LocalActivityControllerJdbcTest {
    private static final String LAB="lab.practice.metrics";
    private final LocalDate today=LocalDate.now(PracticeActivity.ZONE);
    private final LocalDate base=today.minusDays(21);
    private JdbcTemplate jdbc;
    private LocalActivityController controller;
    private TransactionTemplate read;
    private int next;

    @BeforeAll
    void freshDatabase() {
        var url=required("LEARNING_FLYWAY_TEST_ADMIN_URL");
        var user=required("LEARNING_FLYWAY_TEST_ADMIN_USER");
        var password=required("LEARNING_FLYWAY_TEST_ADMIN_PASSWORD");
        assertTrue(url.matches("jdbc:mysql://127[.]0[.]0[.]1:[0-9]{4,5}/"));
        var schema="learning_activity_test_"+UUID.randomUUID().toString().replace("-","");
        new JdbcTemplate(new DriverManagerDataSource(url,user,password))
                .execute("CREATE DATABASE "+schema+" CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        var source=new DriverManagerDataSource(url+schema+"?serverTimezone=UTC&useSSL=false&allowPublicKeyRetrieval=true",user,password);
        jdbc=new JdbcTemplate(source);
        assertEquals(schema,jdbc.queryForObject("SELECT DATABASE()",String.class));
        assertTrue(Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate().success);
        controller=new LocalActivityController(jdbc);
        read=new TransactionTemplate(new DataSourceTransactionManager(source));
        read.setReadOnly(true);
        // Six starts. Three settled on opening day, one across midnight, two
        // never submitted. A is counted once and B is active from time alone.
        var midnight=base.plusDays(1).atStartOfDay(PracticeActivity.ZONE).toInstant();
        var a=session("A",0,0);
        signal("A",a,midnight.minusSeconds(86400-420),3,PracticeActivity.POLICY);
        session("A",0,0);
        session("A",0,1);
        String b=session("B",0,null);
        signal("B",b,midnight.plusSeconds(2),8,PracticeActivity.POLICY);
        signal("B",b,midnight.plusSeconds(3),7,PracticeActivity.POLICY);
        signal("B",b,midnight.plusSeconds(3),7,PracticeActivity.POLICY);
        session("C",0,0);
        String d=session("D",0,null);
        signal("D",d,midnight.minusSeconds(1),5,"OTHER_POLICY");
        signal("D",a,midnight.minusSeconds(1),6,PracticeActivity.POLICY); // mismatched owner
        // A and B return on day one. Only B returns on day seven. The
        // observation cohort includes people who did not qualify on day zero.
        session("A",1,1);
        session("A",1,1);
        session("D",1,1);
        session("E",1,1);
        session("C",6,6);
        session("C",8,8);
        session("E",7,7);
        String b7=session("B",7,null);
        signal("B",b7,midnight.plusSeconds(6*86400+480),4,PracticeActivity.POLICY);
        // Real rows outside the metric's scope cannot enter the numerator or denominator.
        session("other",0,0,"REPAIR",LAB,true,true);
        session("other",0,0,"TODAY","LAB.practice.metrics",true,true);
        session("other",0,0,"TODAY","another.course",true,true);
        session("other",0,0,"TODAY",LAB,false,true);
        session("other",0,0,"TODAY",LAB,true,false);
        // No initial active cohort, a mature zero, and existing but still
        // unobservable D1/D7 rows when the target day has not closed yet.
        session("empty",10,null);
        session("gone",11,11);
        session("new",20,20);
        session("new",21,21);
        session("new",27,27);
    }

    private static String required(String name) {
        return Objects.requireNonNull(System.getenv(name),"isolated MySQL gate required");
    }

    private String session(String person,int opened,Integer settled) {
        return session(person,opened,settled,"TODAY",LAB,true,true);
    }

    private String session(String person,int opened,Integer settled,String kind,String code,boolean bound,boolean tagged) {
        String ref="practice-"+(++next);
        var starts=base.plusDays(opened).atStartOfDay(PracticeActivity.ZONE).plusMinutes(5).toInstant();
        var ends=settled==null?null:base.plusDays(settled).atStartOfDay(PracticeActivity.ZONE).plusMinutes(10).toInstant();
        jdbc.update("""
                INSERT INTO learning_verified_practice(practice_ref,tenant_id,principal_id,practice_kind,target_id,target_version,
                    content_code,content_version_id,question_item_id,session_id,attempt_id,settled_at,created_at,
                    curriculum_dimension,curriculum_item_code,curriculum_outcome)
                VALUES (?,'platform',?,?,?,1,?,1,?,?,?,?,?,?,?,?)
                """,ref,person,kind,ref,code,String.valueOf(next),bound?"session-"+next:null,
                settled==null?null:"attempt-"+next,ends==null?null:Timestamp.from(ends),Timestamp.from(starts),
                tagged?"VOCABULARY":null,tagged?code+".skill."+next:null,settled==null?null:"FULL");
        return ref;
    }

    private void signal(String person,String ref,Instant end,int seconds,String policy) {
        String key=UUID.randomUUID().toString().replace("-","");
        jdbc.update("""
                INSERT INTO learning_practice_signal(tenant_id,principal_id,practice_ref,stream_id,seq_no,
                  request_key,signal_kind,accepted_ms,credited_seconds,policy_version)
                VALUES ('platform',?,?,?,1,?,'HEARTBEAT',?,?,?)
                """,person,ref,key,key,end.toEpochMilli(),seconds,policy);
    }

    private static JwtAuthenticationToken operator(String tenant,String permission,boolean revoked) {
        var jwt=Jwt.withTokenValue("synthetic").subject("synthetic-operator").header("alg","RS256")
                .claim("tenant_id",tenant).claim("phase","phase-1").claim("account_status","ACTIVE")
                .claim("permissions",List.of(permission)).claim("revoked",revoked).build();
        return new JwtAuthenticationToken(jwt,Set.of());
    }

    private Map<?,?> day(int offset) {
        LocalDate date=base.plusDays(offset);
        var result=read.execute(tx->controller.read(operator("platform","analytics.read",false),date,date));
        assertNotNull(result);
        assertEquals(Set.of("scope","capturedAt","days"),result.keySet());
        assertEquals("LAB_PRACTICE_TODAY",result.get("scope"));
        assertEquals(today,Instant.parse(result.get("capturedAt").toString()).atZone(PracticeActivity.ZONE).toLocalDate());
        var rows=assertInstanceOf(List.class,result.get("days"));
        assertEquals(1,rows.size());
        var row=assertInstanceOf(Map.class,rows.getFirst());
        assertEquals(date.toString(),row.get("day"));
        return row;
    }

    @Test
    void historicalCountsDeduplicatePeopleAndUseExactFollowupDaysOutsideTheRequestedWindow() {
        var first=day(0);
        assertEquals(Map.of("day",base.toString(),"opened",6,"completed",3,"active",3,"timed",2,
                "studySeconds",9L,"returningD1",2L,"returningD7",1L),first);
        assertEquals(3L,day(1).get("studySeconds"));
        assertEquals(4L,day(7).get("studySeconds"));
        assertEquals(4,day(1).get("active"));
        assertEquals(2,day(7).get("active"));
        // A separate SQL oracle expands the 15 possible credited seconds.
        // Only aggregate counts leave MySQL. The controller merges intervals instead.
        var observed=jdbc.queryForMap("""
                WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<15),
                scoped AS (
                    SELECT principal_id,practice_ref,DATE(settled_at+INTERVAL 8 HOUR) settled
                    FROM learning_verified_practice
                    WHERE tenant_id='platform' AND practice_kind='TODAY' AND session_id IS NOT NULL
                      AND CAST(content_code AS BINARY) LIKE 'lab.practice.%'
                      AND curriculum_dimension IS NOT NULL AND curriculum_item_code IS NOT NULL
                ), timed AS (
                    SELECT DISTINCT p.principal_id, (s.accepted_ms DIV 1000)-seq.n AS stamp
                    FROM scoped p JOIN learning_practice_signal s USING(principal_id,practice_ref)
                    JOIN seq ON seq.n<=s.credited_seconds WHERE s.policy_version='P1_SESSION_V1' AND s.tenant_id='platform'
                ), by_day AS (
                    SELECT principal_id,DATE(TIMESTAMPADD(SECOND,stamp+28800,'1970-01-01 00:00:00')) AS d FROM timed
                ), cohort AS (
                    SELECT principal_id,d FROM by_day UNION SELECT principal_id,settled FROM scoped WHERE settled IS NOT NULL
                )
                SELECT COUNT(*) AS active,COUNT(n.principal_id) AS returningD1,COUNT(w.principal_id) AS returningD7,
                       (SELECT COUNT(*) FROM by_day WHERE d=?) AS studySeconds
                FROM cohort b LEFT JOIN cohort n ON n.principal_id=b.principal_id AND n.d=b.d+INTERVAL 1 DAY
                LEFT JOIN cohort w ON w.principal_id=b.principal_id AND w.d=b.d+INTERVAL 7 DAY WHERE b.d=?
                """,java.sql.Date.valueOf(base),java.sql.Date.valueOf(base));
        for (String field:List.of("active","returningD1","returningD7","studySeconds"))
            assertEquals(((Number)observed.get(field)).longValue(),((Number)first.get(field)).longValue(),field);
    }

    @Test
    void matureZeroIsDifferentFromUnfinishedObservationAndMissingDenominator() {
        var absent=day(10);
        assertEquals(0,absent.get("active"));
        assertFalse(absent.containsKey("returningD1"));
        assertFalse(absent.containsKey("returningD7"));
        assertEquals(0L,day(11).get("returningD1"));
        assertEquals(0L,day(11).get("returningD7"));
        var last=day(20);
        assertEquals(1,last.get("active"));
        assertFalse(last.containsKey("returningD1"));
        assertFalse(last.containsKey("returningD7"));
    }

    @Test
    void aggregateReadRejectsMissingPermissionOtherTenantAndRevocation() {
        assertEquals(401,assertThrows(ResponseStatusException.class,()->controller.read(null,base,base)).getStatusCode().value());
        for (var denied:List.of(operator("elsewhere","analytics.read",false),operator("platform","admin.dashboard.read",false),
                operator("platform","analytics.read",true))) {
            assertEquals(403,assertThrows(ResponseStatusException.class,()->controller.read(denied,base,base)).getStatusCode().value());
        }
    }
}
