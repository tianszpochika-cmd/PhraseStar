package com.englishflow.adminops.localoperations;

import com.englishflow.adminops.adapter.memory.InMemoryAuditTrail;
import com.englishflow.adminops.adapter.memory.InMemoryIdempotencyLedger;
import com.englishflow.adminops.adapter.memory.InMemoryRiskCaseStore;
import com.englishflow.adminops.domain.AdminOpsException;
import com.englishflow.adminops.risk.RiskCaseService;
import com.englishflow.adminops.security.AdminOpsJwtAuthenticationConverter;
import java.time.Clock;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.security.oauth2.jwt.Jwt;
import static org.junit.jupiter.api.Assertions.*;

class LocalOperationsTest {
    @Test
    void onlyDedicatedInitiatorCanAdvanceTheSyntheticPartitionInSequence() throws Exception {
        var db = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL","sa","");
        try (var con = db.getConnection()) {
            new ResourceDatabasePopulator(new ClassPathResource("db/migration/V10__local_ops_cases.sql")).populate(con);
            var cases = new InMemoryRiskCaseStore();
            var risks = new RiskCaseService(Clock.systemUTC(),new InMemoryAuditTrail(),new InMemoryIdempotencyLedger(),
                    cases,(token,limit) -> { throw new AssertionError("no IAM queries in rehearsal"); });
            var jdbc = new JdbcTemplate(db);
            var api = new LocalOperationsController(jdbc,risks,Clock.systemUTC());
            var converter = new AdminOpsJwtAuthenticationConverter();
            var actor = converter.convert(token("ops.local.make"));
            var other = converter.convert(token("admin.risk.write"));
            String key = UUID.randomUUID().toString();
            Map<String,Object> file = Map.of("action","FILE");
            assertEquals(403,assertThrows(AdminOpsException.class,() -> api.handle(other,key,file)).status());
            var opened = api.handle(actor,key,file);
            String id = (String)((Map<?,?>)opened.getBody().get("data")).get("caseId");
            assertEquals(409,assertThrows(AdminOpsException.class,() -> api.handle(actor,UUID.randomUUID().toString(),
                    Map.of("action","CLOSE","caseId",id))).status());
            assertEquals(400,assertThrows(AdminOpsException.class,() -> api.handle(actor,UUID.randomUUID().toString(),
                    Map.of("action","FILE","subjectRef","real"))).status());
            for (String action : List.of("TRIAGE","ISOLATE","ESCALATE","CLOSE")) {
                String command = UUID.randomUUID().toString();
                Map<String,Object> body = Map.of("action",action,"caseId",id);
                var receipt = api.handle(actor,command,body);
                assertEquals(receipt,api.handle(actor,command,body));
            }
            assertEquals(opened,api.handle(actor,key,file));
            assertTrue(api.read(actor,id,null,20,null,null).getBody().toString().contains("CLOSED"));
            assertTrue(cases.list("platform").isEmpty());
            assertEquals(1,cases.list("platform-local-ops").size());
            assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM local_ops_case WHERE isolated_at IS NOT NULL",Integer.class));
            assertEquals(5,jdbc.queryForObject("SELECT COUNT(*) FROM local_ops_write",Integer.class));
            api.handle(actor,UUID.randomUUID().toString(),file);
            var page=api.read(actor,null,null,1,null,null).getBody();
            var meta=(Map<?,?>)page.get("meta");
            assertEquals(true,meta.get("hasMore"));
            String cursor=(String)meta.get("nextCursor");
            assertTrue(page.get("data").toString().contains(cursor));
            var last=api.read(actor,null,cursor,1,null,null).getBody();
            assertEquals(false,((Map<?,?>)last.get("meta")).get("hasMore"));
            assertFalse(last.get("data").toString().contains(cursor));
            assertThrows(AdminOpsException.class,()->api.read(actor,null,"invalid",2,null,null));
            assertThrows(AdminOpsException.class,()->api.read(actor,null,null,101,null,null));
        }
    }

    private static Jwt token(String permission) {
        return Jwt.withTokenValue("test").header("alg","RS256").subject("test").claim("tenant_id","platform")
                .claim("token_type","access").claim("permissions",List.of("ops.local.read",permission)).build();
    }
}
