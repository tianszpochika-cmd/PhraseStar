package com.englishflow.commerce.adapter.http;

import com.englishflow.commerce.adapter.jdbc.JdbcCommerceAuditPort;
import com.englishflow.commerce.adapter.jdbc.JdbcCommerceIdempotencyPort;
import com.englishflow.commerce.adapter.jdbc.JdbcCommerceOutboxPort;
import com.englishflow.commerce.application.LocalCommerceSandbox;
import com.englishflow.commerce.application.ports.OutboxPort;
import com.englishflow.commerce.domain.CommerceException;
import com.englishflow.commerce.domain.PaymentGate;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;

class LocalCommerceSandboxJdbcTest {
    private static final String KEY = "local-commerce-sample-1";
    private static final List<String> USER = List.of("commerce:local:practice","commerce:order:read",
            "commerce:order:write","commerce:payment:write","commerce:refund:write",
            "commerce:activation:redeem","commerce:entitlement:read");
    private static final List<String> STAFF = List.of("commerce:local:manage","admin.commerce.read",
            "commerce:activation:write","commerce:sku:write","commerce:reconciliation:read");
    private final JwtAuthenticationToken alice = token("alice",USER,"PASSED","GRANTED");
    private final JwtAuthenticationToken bob = token("bob",USER,"PASSED","GRANTED");
    private final JwtAuthenticationToken staff = token("editor",STAFF,"PASSED","GRANTED");
    private final ObjectMapper mapper = new ObjectMapper();
    private Instant now = Instant.parse("2026-12-26T01:00:00Z");
    private final LocalSandboxAccess access = new LocalSandboxAccess(new CommercePrincipalResolver());
    private JdbcTemplate jdbc;
    private JdbcTemplate peer;
    private Connection connection;
    private LocalMembershipController user;
    private LocalCommerceAdminController admin;

    @BeforeEach
    void setup() throws Exception {
        var db = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL","sa","");
        connection = db.getConnection();
        jdbc = new JdbcTemplate(db);
        // H2 encodes bound strings into JSON a second time. Use its text carrier for these
        // three columns and SQL-native HASH for the empty-schema V2 backfill.
        for (String script : List.of("V1__create_commerce_own_schema.sql","V2__standardize_commerce_outbox_event_shape.sql",
                "V3__local_sandbox_lock.sql")) {
            var source = new ClassPathResource("db/migration/" + script).getContentAsString(StandardCharsets.UTF_8)
                    .replace(" JSON "," VARCHAR(65535) ")
                    .replace("UTC_TIMESTAMP(6)","CURRENT_TIMESTAMP(6)")
                    .replace("SHA2(event_id, 256)","RAWTOHEX(HASH('SHA-256',event_id))");
            new ResourceDatabasePopulator(new ByteArrayResource(source.getBytes(StandardCharsets.UTF_8))).populate(connection);
        }
        useStores(jdbc, new JdbcTemplate(db));
    }

    final void useStores(JdbcTemplate primary, JdbcTemplate secondary) {
        jdbc = primary;
        peer = secondary;
        var service = instance(new JdbcCommerceOutboxPort(jdbc,mapper));
        user = new LocalMembershipController(service,access);
        admin = new LocalCommerceAdminController(service,access);
    }

    @AfterEach
    void close() throws Exception {
        if (connection != null) connection.close();
    }

    private LocalCommerceSandbox instance(OutboxPort port) {
        return instance(jdbc,port);
    }

    private LocalCommerceSandbox instance(JdbcTemplate store,OutboxPort port) {
        return new LocalCommerceSandbox(store,new JdbcCommerceIdempotencyPort(store,mapper),
                new JdbcCommerceAuditPort(store,mapper),port,() -> now,PaymentGate.disabled(),"127.0.0.1");
    }

    private LocalMembershipController secondInstance() {
        return new LocalMembershipController(instance(peer,new JdbcCommerceOutboxPort(peer,mapper)),access);
    }

    @Test
    void purchaseSettlementRefundAndReconciliationCommitExactlyOnce() {
        publish();
        var create = Map.<String,Object>of("action","CREATE");
        var result = user.apply(alice,KEY,create);
        var order = (String)data(result.getBody()).get("ref");
        var restarted = secondInstance();
        assertEquals(order,data(restarted.apply(alice,KEY,create).getBody()).get("ref"));
        assertEquals(409,assertThrows(CommerceException.class,
                () -> user.apply(alice,KEY,order("PAY",order))).status());
        assertEquals(404,assertThrows(CommerceException.class,
                () -> user.apply(bob,key(),order("PAY",order))).status());
        assertEquals("PAID",status(user.apply(alice,key(),order("PAY",order)).getBody()));
        assertEquals(true,me(alice).get("vipActive"));
        assertEquals("LOCAL_MEETING",me(alice).get("sampleLesson"));
        assertFalse(me(bob).containsKey("sampleLesson"));
        assertEquals(409,assertThrows(CommerceException.class,() -> user.apply(alice,key(),order("PAY",order))).status());
        assertEquals(true,data(admin.apply(staff,key(),order("RECONCILE",order)).getBody()).get("matched"));
        var refund = order("REFUND",order);
        String refundKey = key();
        assertEquals("REFUNDED",status(user.apply(alice,refundKey,refund).getBody()));
        assertEquals(true,data(restarted.apply(alice,refundKey,refund).getBody()).get("replayed"));
        assertEquals(false,me(alice).get("vipActive"));
        assertEquals("REVOKED",((Map<?,?>)((List<?>)me(alice).get("entitlements")).getFirst()).get("status"));
        assertEquals(true,data(admin.apply(staff,key(),order("RECONCILE",order)).getBody()).get("matched"));
        for (var table : List.of("order","payment_attempt","payment_callback","entitlement","refund","refund_callback")) {
            assertEquals(1,count(table));
        }
        assertEquals(2,count("reconciliation_record"));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM commerce_outbox_event WHERE status<>'RECORDED'",Integer.class));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM commerce_order WHERE tenant_id='platform'",Integer.class));
    }

    @Test
    void rawCodeIsReturnedOnlyOnceAndACompetingRedeemerCannotReceiveASecondGrant() throws Exception {
        publish();
        var issue = Map.<String,Object>of("action","ISSUE");
        var issued = data(admin.apply(staff,KEY,issue).getBody());
        String code = (String)issued.get("activationCode");
        assertTrue(code.matches("EF-[A-F0-9]{36}"));
        assertFalse(data(admin.apply(staff,KEY,issue).getBody()).containsKey("activationCode"));
        assertFalse(admin.read(staff).getBody().toString().contains(code));
        var competitor = secondInstance();
        var go = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var left = pool.submit(() -> { go.await(); return redeem(user,alice,code); });
            var right = pool.submit(() -> { go.await(); return redeem(competitor,bob,code); });
            go.countDown();
            assertNotEquals(left.get(10,TimeUnit.SECONDS),right.get(10,TimeUnit.SECONDS));
        }
        assertEquals(1,count("entitlement"));
        assertNotEquals(me(alice).get("vipActive"),me(bob).get("vipActive"));
        now = now.plus(Duration.ofDays(30));
        assertFalse((boolean)me(alice).get("vipActive"));
        assertFalse((boolean)me(bob).get("vipActive"));
        for (var table : List.of("activation_code","idempotency_record","audit_record","outbox_event","entitlement")) {
            assertFalse(jdbc.queryForList("SELECT * FROM commerce_" + table).toString().contains(code));
        }
    }

    @Test
    void twoControllersReplayConcurrentPaymentAndRefundWithoutDuplicatingEffects() throws Exception {
        publish();
        String id=(String)data(user.apply(alice,key(),Map.of("action","CREATE")).getBody()).get("ref");
        var other=secondInstance();
        for (String action : List.of("PAY","REFUND")) {
            var request=order(action,id);
            String sameKey=key();
            var start=new CountDownLatch(1);
            try (var pool=Executors.newFixedThreadPool(2)) {
                var first=pool.submit(()->{start.await();return data(user.apply(alice,sameKey,request).getBody());});
                var second=pool.submit(()->{start.await();return data(other.apply(alice,sameKey,request).getBody());});
                start.countDown();
                var left=first.get(10,TimeUnit.SECONDS);
                var right=second.get(10,TimeUnit.SECONDS);
                assertEquals(left.get("status"),right.get("status"));
                assertEquals("PAY".equals(action)?"PAID":"REFUNDED",left.get("status"));
                assertNotEquals(Boolean.TRUE.equals(left.get("replayed")),Boolean.TRUE.equals(right.get("replayed")));
            }
            assertEquals(1,count("payment_attempt"));
            assertEquals(1,count("payment_callback"));
            assertEquals(1,count("entitlement"));
            assertEquals("PAY".equals(action),data(other.read(alice).getBody()).get("vipActive"));
            assertEquals("PAY".equals(action)?0:1,count("refund"));
            assertEquals("PAY".equals(action)?0:1,count("refund_callback"));
            assertEquals(true,data(admin.apply(staff,key(),order("RECONCILE",id)).getBody()).get("matched"));
        }
    }

    @Test
    void actorGateExpiryRevocationAndClientAuthorityAreEnforced() {
        assertEquals(401,assertThrows(CommerceException.class,() -> user.read(null)).status());
        for (var actor : List.of(token("ordinary",USER.subList(1,USER.size()),"PASSED","GRANTED"),
                token("unconfirmed",USER,"UNKNOWN","GRANTED"),token("withdrawn",USER,"PASSED","WITHDRAWN"),staff)) {
            assertEquals(403,assertThrows(CommerceException.class,() -> user.read(actor)).status());
        }
        assertEquals(403,assertThrows(CommerceException.class,() -> admin.read(alice)).status());
        assertEquals(403,assertThrows(CommerceException.class,() -> user.apply(alice,key(),Map.of("action","ISSUE"))).status());
        for (var key : List.of("price","provider","tenant","subject","amountMinor","signature","role")) {
            assertEquals(400,assertThrows(CommerceException.class,
                    () -> user.apply(alice,key(),Map.of("action","CREATE",key,1))).status());
        }
        publish();
        var first = data(admin.apply(staff,key(),Map.of("action","ISSUE")).getBody());
        assertEquals("REVOKED",status(admin.apply(staff,key(),Map.of("action","REVOKE","codeRef",first.get("ref"))).getBody()));
        assertFalse(redeem(user,alice,(String)first.get("activationCode")));
        var second = data(admin.apply(staff,key(),Map.of("action","ISSUE")).getBody());
        now = now.plus(Duration.ofDays(8));
        assertFalse(redeem(user,alice,(String)second.get("activationCode")));
        assertEquals(0,count("entitlement"));
    }

    @Test
    void failureRollsBackEverySideEffectAndProductionProvidersCanNeverJoin() {
        assertThrows(IllegalStateException.class,() -> new LocalCommerceSandbox(jdbc,null,null,null,() -> now,
                PaymentGate.sandbox(),"127.0.0.1"));
        assertThrows(IllegalStateException.class,() -> new LocalCommerceSandbox(jdbc,null,null,null,() -> now,
                PaymentGate.disabled(),"0.0.0.0"));
        publish();
        var id = (String)data(user.apply(alice,key(),Map.of("action","CREATE")).getBody()).get("ref");
        var failed = new LocalMembershipController(instance(event -> {throw new IllegalStateException("simulated rollback");}),access);
        assertThrows(IllegalStateException.class,() -> failed.apply(alice,KEY,order("PAY",id)));
        assertEquals(0,count("payment_attempt"));
        assertEquals(0,count("entitlement"));
        assertEquals("CANCELLED",status(user.apply(alice,key(),order("CANCEL",id)).getBody()));
        assertFalse(me(alice).containsKey("sampleLesson"));
    }

    private boolean redeem(LocalMembershipController client,JwtAuthenticationToken actor,String code) {
        try {
            return "REDEEMED".equals(status(client.apply(actor,key(),Map.of("action","REDEEM","activationCode",code)).getBody()));
        } catch (CommerceException denied) {
            assertEquals(409,denied.status());
            return false;
        }
    }

    private void publish() {
        assertEquals("ACTIVE",status(admin.apply(staff,key(),Map.of("action","PUBLISH")).getBody()));
    }

    private int count(String table) { return jdbc.queryForObject("SELECT COUNT(*) FROM commerce_" + table,Integer.class); }
    private Map<?,?> me(JwtAuthenticationToken actor) { return data(user.read(actor).getBody()); }
    private String status(Map<String,Object> response) { return (String)data(response).get("status"); }
    private Map<?,?> data(Map<String,Object> envelope) { return (Map<?,?>)envelope.get("data"); }
    private String key() { return UUID.randomUUID().toString(); }
    private static Map<String,Object> order(String action, String id) {
        return Map.of("action",action,"orderId",id);
    }

    private static JwtAuthenticationToken token(String subject,List<String> permissions,String adult,String consent) {
        var jwt = Jwt.withTokenValue("test").header("alg","RS256").subject(subject).claim("tenant_id","platform")
                .claim("adult_gate",adult).claim("consent_state",consent).claim("permissions",permissions)
                .claim("roles",List.of("learner")).build();
        return new JwtAuthenticationToken(jwt,List.of(),subject);
    }
}
