package com.englishflow.commerce.adapter.http;

import com.englishflow.commerce.adapter.jdbc.JdbcCommerceAuditPort;
import com.englishflow.commerce.adapter.jdbc.JdbcCommerceIdempotencyPort;
import com.englishflow.commerce.adapter.jdbc.JdbcCommerceOutboxPort;
import com.englishflow.commerce.application.LocalCommerceSandbox;
import com.englishflow.commerce.domain.PaymentGate;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.PrintStream;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import tools.jackson.databind.ObjectMapper;

/** L36-01. Test JVM only. No HTTP, providers or credentials in the pipe. */
final class LocalCommerceSandboxProcess {
    static final List<String> STEPS=List.of("PAY","RECONCILE","REFUND","RECONCILE");
    private final LocalMembershipController user;
    private final LocalCommerceAdminController admin;
    private final JwtAuthenticationToken alice=actor("alice",List.of("commerce:local:practice","commerce:order:read",
            "commerce:order:write","commerce:payment:write","commerce:refund:write",
            "commerce:activation:redeem","commerce:entitlement:read"));
    private final JwtAuthenticationToken staff=actor("editor",List.of("commerce:local:manage","admin.commerce.read",
            "commerce:activation:write","commerce:sku:write","commerce:reconciliation:read"));

    LocalCommerceSandboxProcess(JdbcTemplate jdbc) {
        var mapper=new ObjectMapper();
        var service=new LocalCommerceSandbox(jdbc,new JdbcCommerceIdempotencyPort(jdbc,mapper),
                new JdbcCommerceAuditPort(jdbc,mapper),new JdbcCommerceOutboxPort(jdbc,mapper),
                ()->Instant.parse("2026-12-26T01:00:00Z"),PaymentGate.disabled(),"127.0.0.1");
        var access=new LocalSandboxAccess(new CommercePrincipalResolver());
        user=new LocalMembershipController(service,access);
        admin=new LocalCommerceAdminController(service,access);
    }

    private static JwtAuthenticationToken actor(String subject,List<String> permissions) {
        var jwt=Jwt.withTokenValue("test").header("alg","RS256").subject(subject).claim("tenant_id","platform")
                .claim("adult_gate","PASSED").claim("consent_state","GRANTED").claim("permissions",permissions)
                .claim("roles",List.of("learner")).build();
        return new JwtAuthenticationToken(jwt,List.of(),subject);
    }

    String create() {
        var published=admin.apply(staff,java.util.UUID.randomUUID().toString(),Map.of("action","PUBLISH"));
        require("ACTIVE".equals(((Map<?,?>)published.getBody().get("data")).get("status")));
        var created=user.apply(alice,java.util.UUID.randomUUID().toString(),Map.of("action","CREATE"));
        return (String)((Map<?,?>)created.getBody().get("data")).get("ref");
    }

    private boolean apply(String order,String key,int step) {
        var action=STEPS.get(step);
        var command=Map.<String,Object>of("action",action,"orderId",order);
        boolean reconcile="RECONCILE".equals(action);
        var reply=reconcile?admin.apply(staff,key,command):user.apply(alice,key,command);
        require(reply.getStatusCode().value()==200);
        var result=(Map<?,?>)reply.getBody().get("data");
        require(order.equals(result.get("ref")) && action.equals(result.get("action")));
        require((reconcile?"MATCH":step==0?"PAID":"REFUNDED").equals(result.get("status")));
        if (reconcile) require(Boolean.TRUE.equals(result.get("matched")));
        var me=(Map<?,?>)user.read(alice).getBody().get("data");
        require(Boolean.valueOf(step<2).equals(me.get("vipActive")));
        require(result.get("replayed") instanceof Boolean);
        return Boolean.TRUE.equals(result.get("replayed"));
    }

    private static void require(boolean value) {
        if (!value) throw new IllegalStateException("isolated commerce protocol failed");
    }

    public static void main(String[] args) {
        var output=new PrintWriter(System.out,true,StandardCharsets.UTF_8);
        System.setOut(new PrintStream(OutputStream.nullOutputStream()));
        System.setErr(new PrintStream(OutputStream.nullOutputStream()));
        try (var input=new BufferedReader(new InputStreamReader(System.in,StandardCharsets.UTF_8))) {
            require(args.length==0 && Boolean.getBoolean("commerce.sandbox.integration"));
            String base=System.getenv("COMMERCE_SANDBOX_TEST_ADMIN_URL");
            String schema=input.readLine();
            String order=input.readLine();
            require(base.matches("jdbc:mysql://127[.]0[.]0[.]1:[0-9]{4,5}/")
                    && schema.matches("commerce_sandbox_case_[0-9a-f]{32}") && order.matches("ord_[0-9a-f-]{36}"));
            var jdbc=new JdbcTemplate(new DriverManagerDataSource(base+schema,
                    System.getenv("COMMERCE_SANDBOX_TEST_ADMIN_USER"),System.getenv("COMMERCE_SANDBOX_TEST_ADMIN_PASSWORD")));
            require(schema.equals(jdbc.queryForObject("SELECT DATABASE()",String.class)));
            require(jdbc.queryForObject("SELECT COUNT(*) FROM commerce_order WHERE order_id=? "
                    +"AND tenant_id='platform-local-sandbox' AND status='CREATED'",Integer.class,order)==1);
            var instance=new LocalCommerceSandboxProcess(jdbc);
            output.println("READY "+ProcessHandle.current().pid());
            for (int i=0;i<STEPS.size();i++) {
                String key=input.readLine();
                require(key.matches("[0-9a-f-]{36}"));
                output.println("ARMED "+i);
                require(("GO "+i).equals(input.readLine()));
                boolean replay=instance.apply(order,key,i);
                output.println((replay?"REPLAY ":"COMMIT ")+i);
            }
        } catch (Throwable ignored) {
            // Never copy JDBC exception messages or environment fields into the build log.
            output.println("FAILED");
            System.exit(1);
        }
    }
}
