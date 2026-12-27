package com.englishflow.workflow.localoperations;

import java.sql.Connection;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

class LocalRecoveryTest {
    private final String id = "rsk_" + "a".repeat(32), trace = "c".repeat(32), event = key();
    private final Jwt maker = actor("one","make"), reviewer = actor("two","review"), runner = actor("three","run");
    private final Instant now = Instant.parse("2026-12-26T01:02:03Z");
    private final Map<String,LocalOperationsOwners.AuditJob> reports = new HashMap<>();
    private final LocalOperationsOwners owners = new LocalOperationsOwners() {
        public Source closed(String target,String bearer) {
            assertEquals(id,target);
            return new Source(id,event,trace);
        }
        public Map<String,Object> report(AuditJob job,boolean read) {
            if (!read) reports.put(job.jobId(),job);
            assertEquals(reports.get(job.jobId()),job);
            return Map.of("redacted",true);
        }
    };
    private Connection connection;
    private JdbcTemplate jdbc;
    private LocalRecoveryController api;

    @BeforeEach
    void setup() throws Exception {
        var db = new DriverManagerDataSource("jdbc:h2:mem:" + key() + ";MODE=MySQL","sa","");
        connection = db.getConnection();
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V4__local_ops_tasks.sql")).populate(connection);
        jdbc = new JdbcTemplate(db);
        api = new LocalRecoveryController(jdbc,owners,Clock.fixed(now,ZoneOffset.UTC));
    }

    @AfterEach
    void close() throws Exception { if (connection!=null) connection.close(); }

    @Test
    void verifiesAuthorityAndExpiryOnTheFirstRequestAndEveryRetry() {
        String job = request("EXPORT");
        forbid(409,runner,command("EXECUTE",job));
        forbid(403,maker,command("APPROVE",job));
        forbid(403,actor("one","review"),command("APPROVE",job));
        apply(reviewer,command("APPROVE",job));
        forbid(403,actor("two","run"),command("EXECUTE",job));
        forbid(403,actor("one","run"),command("EXECUTE",job));
        forbid(409,runner,command("DOWNLOAD",job));
        apply(runner,command("EXECUTE",job));
        assertEquals(1,reports.size());
        forbid(403,actor("other","run"),command("DOWNLOAD",job));
        String key = key();
        var outcome = api.apply(runner,key,command("DOWNLOAD",job));
        assertTrue(outcome.getBody().toString().contains("redacted"));
        assertTrue(outcome.getHeaders().getCacheControl().contains("no-store"));
        assertEquals(409,assertThrows(ResponseStatusException.class,() -> api.apply(runner,key,command("EXECUTE",job))).getStatusCode().value());
        api = new LocalRecoveryController(jdbc,owners,Clock.fixed(now.plusSeconds(600),ZoneOffset.UTC));
        assertEquals(410,assertThrows(ResponseStatusException.class,() -> api.apply(runner,key,command("DOWNLOAD",job))).getStatusCode().value());
        assertTrue(api.list(reviewer,null,20,null,null).getBody().toString().contains("EXPIRED"));
    }

    @Test
    void twoApprovedRunsHaveOneEventReceiptAndOneCompensation() {
        var one = request("REPLAY");
        var two = request("REPLAY");
        for (String job : List.of(one,two)) {
            apply(reviewer,command("APPROVE",job));
            forbid(409,runner,effect("APPLY",job));
            apply(runner,command("EXECUTE",job));
            forbid(409,runner,Map.of("action","APPLY","jobId",job,"eventId",key(),"traceId",trace));
            assertEquals(job.equals(two),apply(runner,effect("APPLY",job)).get("duplicate"));
            assertEquals(job.equals(two),apply(runner,effect("COMPENSATE",job)).get("duplicate"));
        }
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM workflow_local_ops_effect WHERE compensated_at IS NOT NULL",Integer.class));
        assertTrue(api.list(maker,null,20,null,null).getBody().toString().contains("COMPENSATED"));
        var page=api.list(maker,null,1,null,null).getBody();
        var meta=(Map<?,?>)page.get("meta");
        assertEquals(true,meta.get("hasMore"));
        String cursor=(String)meta.get("nextCursor");
        var last=api.list(maker,cursor,1,null,null).getBody();
        assertTrue(page.get("data").toString().contains(cursor));
        assertFalse(last.get("data").toString().contains(cursor));
        assertEquals(false,((Map<?,?>)last.get("meta")).get("hasMore"));
        assertThrows(ResponseStatusException.class,()->api.list(maker,"invalid",2,null,null));
        assertThrows(ResponseStatusException.class,()->api.list(maker,null,0,null,null));
    }

    @Test
    void rejectedApprovalsAndUnexpectedTargetsNeverChangeAnEffect() {
        var job = request("REPLAY");
        apply(reviewer,command("REJECT",job));
        forbid(409,reviewer,command("APPROVE",job));
        forbid(409,runner,command("EXECUTE",job));
        forbid(400,maker,Map.of("action","REQUEST_REPLAY","caseId",id,"topic","anything"));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM workflow_local_ops_effect",Integer.class));
    }

    private String request(String kind) {
        var value = apply(maker,Map.of("action","REQUEST_" + kind,"caseId",id));
        return (String)((Map<?,?>)value.get("task")).get("jobId");
    }

    private static Map<String,Object> command(String action,String job) { return Map.of("action",action,"jobId",job); }
    private Map<String,Object> effect(String action,String job) {
        return Map.of("action",action,"jobId",job,"eventId",event,"traceId",trace);
    }
    private Map<?,?> apply(Jwt actor,Map<String,Object> body) {
        return (Map<?,?>)api.apply(actor,key(),body).getBody().get("data");
    }
    private void forbid(int code,Jwt actor,Map<String,Object> body) {
        assertEquals(code,assertThrows(ResponseStatusException.class,() -> apply(actor,body)).getStatusCode().value());
    }
    private static String key() { return UUID.randomUUID().toString(); }
    private static Jwt actor(String name,String role) {
        return Jwt.withTokenValue("sample").header("alg","RS256").subject(name).claim("tenant_id","platform")
                .claim("token_type","access").claim("permissions",List.of("ops.local.read","ops.local."+role)).build();
    }
}
