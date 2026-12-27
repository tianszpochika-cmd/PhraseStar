package com.englishflow.audit.localoperations;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;

class LocalAuditTest {
    @Test
    void onlyBoundWorkloadCanReadARedactedApprovalBeforeItsDeadline() throws Exception {
        var db = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL","sa","");
        try (var con = db.getConnection()) {
            new ResourceDatabasePopulator(new ClassPathResource("db/migration/V3__local_ops_reports.sql")).populate(con);
            var jdbc = new JdbcTemplate(db);
            var mapper = new ObjectMapper();
            var now = Instant.parse("2026-12-26T00:00:00Z");
            var api = new LocalAuditController(jdbc,mapper,Clock.fixed(now,ZoneOffset.UTC));
            var id = UUID.randomUUID().toString();
            var prefix = "local-audit-" + id + "-";
            Map<String,Object> create = Map.of("action","CREATE","jobId",id,"caseId","rsk_" + "a".repeat(32),
                    "eventId",UUID.randomUUID().toString(),"traceId","b".repeat(32),"reviewDigest","c".repeat(16),
                    "expiresAt",now.plusSeconds(60).toString(),"history",List.of("FILE","TRIAGE","ISOLATE","ESCALATE","CLOSE"));
            var human = token("access");
            var service = token("service");
            assertEquals(403,assertThrows(ResponseStatusException.class,() -> api.run(human,prefix + "CREATE",create)).getStatusCode().value());
            var receipt = api.run(service,prefix + "CREATE",create);
            assertEquals(receipt,api.run(service,prefix + "CREATE",create));
            var read = new java.util.HashMap<>(create);
            read.put("action","READ");
            String report = mapper.writeValueAsString(api.run(service,prefix + "READ",read).getBody());
            assertTrue(report.contains("redacted"));
            assertFalse(report.contains("rsk_"));
            assertFalse(report.contains("b".repeat(32)));
            read.put("caseId","rsk_" + "d".repeat(32));
            assertEquals(409,assertThrows(ResponseStatusException.class,() -> api.run(service,prefix + "READ",read)).getStatusCode().value());
            var after = new LocalAuditController(jdbc,mapper,Clock.fixed(now.plusSeconds(60),ZoneOffset.UTC));
            assertEquals(410,assertThrows(ResponseStatusException.class,() -> after.run(service,prefix + "CREATE",create)).getStatusCode().value());
            after.purge();
            assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM audit_local_ops_summary WHERE report_json IS NOT NULL",Integer.class));
            assertEquals(410,assertThrows(ResponseStatusException.class,() -> api.run(service,prefix + "CREATE",create)).getStatusCode().value());
        }
    }

    private static JwtAuthenticationToken token(String type) {
        var client = "workflow-service";
        var token = Jwt.withTokenValue("test").header("alg","RS256").subject(client).claim("tenant_id","platform")
                .claim("token_type",type).claim("client_id",client).claim("service_id",client)
                .claim("permissions",List.of("audit:local:export")).build();
        return new JwtAuthenticationToken(token,List.of(),client);
    }
}
