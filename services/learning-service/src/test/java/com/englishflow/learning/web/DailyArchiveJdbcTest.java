package com.englishflow.learning.web;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;

/** Isolated real MySQL only. The learning report projection reads its own original interaction facts. */
@EnabledIfSystemProperty(named="learning.archive.integration",matches="true")
class DailyArchiveJdbcTest {
    private static final String OWNER = "test-subject-archive";
    private static final LocalDate DATE = LocalDate.of(2026, 9, 30);
    private static JwtAuthenticationToken auth(String subject) {
        var jwt = Jwt.withTokenValue("fixture").header("alg","RS256").subject(subject)
                .claim("tenant_id","platform").claim("roles",List.of("learner"))
                .claim("permissions",List.of("learning.progress.write","learning.progress.read"))
                .claim("adult_gate","PASSED").claim("consent_state","GRANTED")
                .claim("phase","phase-1").claim("account_status","ACTIVE").build();
        return new JwtAuthenticationToken(jwt,Set.of(),subject);
    }

    private static void accepted(JdbcTemplate jdbc, String key, String time, boolean correct) {
        jdbc.update("""
                INSERT INTO b3_learning_interaction
                  (interaction_id,principal_id,domain_code,action_code,resource_key,idempotency_key,payload_json,result_json,created_at)
                 VALUES(?,?,'PRACTICE','VERIFIED_PRACTICE',?,?,'{}',?,?)
                """,UUID.randomUUID().toString(),OWNER,key,key,
                "{\"activityKind\":\"NEW\",\"correct\":" + correct + "}",time);
    }

    @Test
    void closedDayCorrectionAppendsAndReplaysOriginalVersionWithoutTrustingTheClient() {
        String schema = System.getenv("LEARNING_ARCHIVE_TEST_SCHEMA");
        assertTrue(schema!=null && schema.matches("learning_archive_test_[a-f0-9]{16}"));
        var ds = new DriverManagerDataSource("jdbc:mysql://127.0.0.1:13306/"+schema+
                "?serverTimezone=UTC&allowPublicKeyRetrieval=true&useSSL=false",
                System.getenv("LEARNING_ARCHIVE_TEST_USER"),System.getenv("LEARNING_ARCHIVE_TEST_PASSWORD"));
        var jdbc = new JdbcTemplate(ds);
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=?", Integer.class,schema));
        var flyway=Flyway.configure().dataSource(ds).schemas(schema).createSchemas(false).load();
        assertTrue(flyway.migrate().success);
        assertEquals(0,flyway.migrate().migrationsExecuted);
        var clock = new CurriculumPractice(jdbc,null,Clock.fixed(Instant.parse("2026-09-30T16:00:01Z"),ZoneOffset.UTC),new MockEnvironment());
        var owner=auth(OWNER);
        var mapper=new ObjectMapper();
        var reports=new B25LearningJdbcController(jdbc);
        reports.setStudyTime(new StudyTimeLedger(jdbc,clock));
        var archive=new DailyArchiveController(reports,clock,jdbc,mapper);
        String key=UUID.randomUUID().toString();
        Map<String,Object> first=Map.of("date",DATE.toString(),"expectedVersion",0,"reason","SEAL");
        Map<String,Object> correction=Map.of("date",DATE.toString(),"expectedVersion",1,"reason","CORRECT");
        accepted(jdbc,"one","2026-09-30 15:00:00",true);
        accepted(jdbc,"tomorrow","2026-09-30 16:00:00",false);
        assertEquals(400,assertThrows(ResponseStatusException.class,()->archive.archive(owner,key,
                Map.of("date","2026-10-01","expectedVersion",0,"reason","SEAL"))).getStatusCode().value());
        assertEquals(400,assertThrows(ResponseStatusException.class,()->archive.archive(owner,key,
                Map.of("date","2026-09-30","expectedVersion",0,"reason","SEAL","creditedSeconds",999))).getStatusCode().value());
        var saved=archive.archive(owner,key,first);
        assertEquals(1,((Map<?,?>)saved.get("data")).get("newItems"));
        assertEquals(404,assertThrows(ResponseStatusException.class,()->archive.read(auth("test-other"),DATE,1)).getStatusCode().value());
        assertEquals(409,assertThrows(ResponseStatusException.class,()->archive.archive(owner,UUID.randomUUID().toString(),
                correction)).getStatusCode().value());
        accepted(jdbc,"late","2026-09-30 15:40:00",false);
        var updated=archive.archive(owner,UUID.randomUUID().toString(),correction);
        var view=(Map<?,?>)updated.get("data");
        assertEquals(50,view.get("accuracy"));
        assertEquals(2,view.get("reportVersion"));
        assertEquals(1,view.get("previousVersion"));
        assertNotEquals(((Map<?,?>)saved.get("data")).get("watermark"),view.get("watermark"));
        assertEquals(saved,archive.read(owner,DATE,1));
        assertEquals(updated,archive.read(owner,DATE,null));
        assertEquals(saved,archive.archive(owner,key,first));
        assertEquals(409,assertThrows(ResponseStatusException.class,()->archive.archive(owner,key,correction)).getStatusCode().value());
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM learning_daily_archive",Integer.class));
    }
}
