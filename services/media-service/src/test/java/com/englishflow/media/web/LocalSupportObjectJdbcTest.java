package com.englishflow.media.web;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.*;

class LocalSupportObjectJdbcTest {
    private static final String ID = UUID.randomUUID().toString(), TICKET = UUID.randomUUID().toString();
    private static final String TEXT = "Synthetic example\n本机合成演练。";
    private JdbcTemplate jdbc;
    private LocalSupportObjectController endpoint;
    private final JwtAuthenticationToken service = token("admin-ops-service","service");

    @BeforeEach
    void setup() {
        var db = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1","sa","");
        jdbc = new JdbcTemplate(db);
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V8__local_support_objects.sql")).execute(db);
        endpoint = new LocalSupportObjectController(jdbc);
    }

    @Test
    void privateObjectCanOnlyBeReadByItsWorkloadAndOriginalTicket() {
        var created = invoke("CREATE",TEXT);
        assertFalse(created.containsKey("text"));
        assertEquals(created,invoke("CREATE",TEXT));
        assertEquals(TEXT,invoke("READ",null).get("text"));
        assertEquals(409,assertThrows(ResponseStatusException.class,() -> invoke("CREATE","different")).getStatusCode().value());
        for (var impostor : List.of(token("admin-ops-service","access"),token("learning-service","service"))) {
            assertEquals(403,assertThrows(ResponseStatusException.class,() ->
                    endpoint.manage(impostor,request("READ",null,TICKET),key("READ"))).getStatusCode().value());
        }
        assertEquals(404,assertThrows(ResponseStatusException.class,() ->
                endpoint.manage(service,request("READ",null,UUID.randomUUID().toString()),key("READ"))).getStatusCode().value());
        assertEquals("REVOKED",invoke("REVOKE",null).get("status"));
        assertEquals(410,assertThrows(ResponseStatusException.class,() -> invoke("READ",null)).getStatusCode().value());
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM media_local_support_object WHERE body_bytes IS NOT NULL",Integer.class));
    }

    @Test
    void cancellationBeforeCreateIsATombstoneAndInvalidSamplesHaveNoSideEffects() {
        for (var unsafe : List.of("", "a\0b", "图".repeat(342), "<script>", "x@local.invalid", "1234567890", "https://external")) {
            assertEquals(422,assertThrows(ResponseStatusException.class,() -> invoke("CREATE",unsafe)).getStatusCode().value());
        }
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM media_local_support_object",Integer.class));
        assertEquals("REVOKED",invoke("REVOKE",null).get("status"));
        assertEquals("REVOKED",invoke("REVOKE",null).get("status"));
        assertEquals(410,assertThrows(ResponseStatusException.class,() -> invoke("CREATE",TEXT)).getStatusCode().value());
    }

    private Map<?,?> invoke(String action,String text) {
        var result = endpoint.manage(service,request(action,text,TICKET),key(action));
        assertTrue(result.getHeaders().getCacheControl().contains("no-store"));
        return (Map<?,?>)result.getBody().get("data");
    }

    private String key(String action) { return "local-ticket-" + ID + "-" + action; }

    private Map<String,Object> request(String action,String text,String ticket) {
        var data = new java.util.LinkedHashMap<String,Object>();
        data.put("action",action);
        data.put("objectId",ID);
        data.put("ticketId",ticket);
        data.put("requesterRef","synthetic-person");
        if (text != null) data.put("text",text);
        return data;
    }

    private static JwtAuthenticationToken token(String subject,String type) {
        var jwt = Jwt.withTokenValue("test").header("alg","RS256").subject(subject).claim("tenant_id","platform")
                .claim("service_id",subject).claim("token_type",type).claim("permissions",List.of("media:support:local")).build();
        return new JwtAuthenticationToken(jwt,List.of(),subject);
    }
}
