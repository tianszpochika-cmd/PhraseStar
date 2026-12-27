package com.englishflow.commerce.adapter.http;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import static org.junit.jupiter.api.Assertions.*;

/** L32: run all sandbox cases through two independent transaction managers,
 * real owner migrations and MySQL row locks. Only the isolated gate supplies
 * the test administrator. No rights, callback or billing provider is external. */
@EnabledIfSystemProperty(named = "commerce.sandbox.integration", matches = "true")
class LocalCommerceClusterMySqlTest extends LocalCommerceSandboxJdbcTest {
    private String schema;
    private JdbcTemplate primary;
    @Override
    @BeforeEach
    void setup() {
        String base = Objects.requireNonNull(System.getenv("COMMERCE_SANDBOX_TEST_ADMIN_URL"));
        assertTrue(base.matches("jdbc:mysql://127[.]0[.]0[.]1:[0-9]{4,5}/"));
        String account = Objects.requireNonNull(System.getenv("COMMERCE_SANDBOX_TEST_ADMIN_USER"));
        String credential = Objects.requireNonNull(System.getenv("COMMERCE_SANDBOX_TEST_ADMIN_PASSWORD"));
        schema = "commerce_sandbox_case_" + UUID.randomUUID().toString().replace("-","");
        var bootstrap = new JdbcTemplate(new DriverManagerDataSource(base,account,credential));
        bootstrap.execute("CREATE DATABASE " + schema + " CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        var first = new DriverManagerDataSource(base+schema,account,credential);
        var second = new DriverManagerDataSource(base+schema,account,credential);
        assertTrue(Flyway.configure().dataSource(first).locations("classpath:db/migration").load().migrate().success);
        var left = new JdbcTemplate(first);
        primary=left;
        var right = new JdbcTemplate(second);
        assertNotEquals(left.queryForObject("SELECT CONNECTION_ID()",Long.class),
                right.queryForObject("SELECT CONNECTION_ID()",Long.class));
        useStores(left,right);
    }

    /** L36-01. Keep the sandbox row locked until two distinct InnoDB threads
     * are actually waiting on this case. A start latch alone cannot prove overlap. */
    @Test
    void independentJvmsContendForTheSamePaymentRefundAndReconciliationKeys() throws Exception {
        String order=new LocalCommerceSandboxProcess(primary).create();
        try (var left=new Peer(schema,order); var right=new Peer(schema,order)) {
            assertNotEquals(left.process.pid(),right.process.pid());
            for (var peer:List.of(left,right)) peer.expect("READY "+peer.process.pid());
            for (int i=0;i<LocalCommerceSandboxProcess.STEPS.size();i++) {
                String key=UUID.randomUUID().toString();
                left.send(key);
                right.send(key);
                left.expect("ARMED "+i);
                right.expect("ARMED "+i);
                try (var gate=Objects.requireNonNull(primary.getDataSource()).getConnection()) {
                    gate.setAutoCommit(false);
                    try (var lock=gate.createStatement();
                            var waiters=gate.prepareStatement("""
                                    SELECT COUNT(DISTINCT THREAD_ID) FROM performance_schema.data_locks
                                    WHERE OBJECT_SCHEMA=? AND OBJECT_NAME='commerce_local_lock'
                                      AND LOCK_TYPE='RECORD' AND LOCK_STATUS='WAITING'
                                    """)) {
                        lock.setQueryTimeout(10);
                        try (var rows=lock.executeQuery("SELECT lock_id FROM commerce_local_lock WHERE lock_id=1 FOR UPDATE")) {
                            assertTrue(rows.next());
                        }
                        waiters.setString(1,schema);
                        waiters.setQueryTimeout(5);
                        left.send("GO "+i);
                        right.send("GO "+i);
                        long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(15);
                        int n=0;
                        while (System.nanoTime()<end && n<2) {
                            try (var rows=waiters.executeQuery()) {
                                assertTrue(rows.next());
                                n=rows.getInt(1);
                            }
                            if (n<2) Thread.sleep(30);
                        }
                        assertEquals(2,n,"both sandbox processes must be in the same MySQL critical section");
                    } finally {
                        gate.rollback(); // The harness owns only the barrier lock, never a business write.
                    }
                }
                assertEquals(List.of("COMMIT "+i,"REPLAY "+i),
                        List.of(left.receive(),right.receive()).stream().sorted().toList());
                assertEquals(1,primary.queryForObject("""
                        SELECT COUNT(*) FROM commerce_idempotency_record
                         WHERE tenant_id='platform-local-sandbox' AND operation='local.sandbox.v1'
                           AND idempotency_key=SHA2(?,256)
                        """,Integer.class,key));
                assertLedger(order,i);
            }
            left.finished();
            right.finished();
        }
    }

    private void assertLedger(String order,int step) {
        boolean refunded=step>=2;
        for (String table:List.of("order","payment_attempt","payment_callback","entitlement","refund","refund_callback")) {
            int count=table.startsWith("refund") && !refunded ? 0:1;
            assertEquals(count,primary.queryForObject("SELECT COUNT(*) FROM commerce_"+table,Integer.class),table);
        }
        assertEquals(refunded?"REFUNDED":"PAID",primary.queryForObject(
                "SELECT status FROM commerce_order WHERE tenant_id='platform-local-sandbox' AND order_id=?",
                String.class,order));
        assertEquals(refunded?"REVOKED":"ACTIVE",primary.queryForObject(
                "SELECT status FROM commerce_entitlement WHERE tenant_id='platform-local-sandbox' AND source_ref=?",
                String.class,order));
        int reconciled=(step+1)/2;
        assertEquals(reconciled,primary.queryForObject("SELECT COUNT(*) FROM commerce_reconciliation_record",Integer.class));
        for (int j=0;j<reconciled;j++) {
            assertEquals(1,primary.queryForObject("""
                    SELECT COUNT(*) FROM commerce_reconciliation_record
                     WHERE tenant_id='platform-local-sandbox' AND order_id=? AND state='MATCH'
                       AND expected_amount_minor=990 AND paid_amount_minor=990 AND refunded_amount_minor=?
                       AND entitlement_state=? AND repair_required=FALSE
                    """,Integer.class,order,990*j,j==0?"ACTIVE":"REVOKED"));
        }
        assertEquals(0,primary.queryForObject("SELECT COUNT(*) FROM commerce_outbox_event "
                +"WHERE status<>'RECORDED' OR tenant_id<>'platform-local-sandbox'",Integer.class));
    }

    private static final class Peer implements AutoCloseable {
        private final Process process;
        private final BufferedReader input;
        private final PrintWriter output;

        Peer(String schema,String order) throws Exception {
            var command=new ProcessBuilder(Path.of(System.getProperty("java.home"),"bin","java").toString(),
                    "-XX:ActiveProcessorCount=1","-Xmx160m","-Dcommerce.sandbox.integration=true",
                    "-cp",System.getProperty("surefire.test.class.path",System.getProperty("java.class.path")),
                    LocalCommerceSandboxProcess.class.getName()).redirectError(ProcessBuilder.Redirect.DISCARD);
            command.environment().clear();
            for (String field:List.of("URL","USER","PASSWORD")) {
                String name="COMMERCE_SANDBOX_TEST_ADMIN_"+field;
                command.environment().put(name,Objects.requireNonNull(System.getenv(name)));
            }
            process=command.start();
            input=new BufferedReader(new InputStreamReader(process.getInputStream(),StandardCharsets.UTF_8));
            output=new PrintWriter(process.getOutputStream(),true,StandardCharsets.UTF_8);
            output.println(schema);
            output.println(order);
        }

        void send(String line) {
            output.println(line);
            assertFalse(output.checkError(),"child input unavailable");
        }

        String receive() throws Exception {
            var pending=new FutureTask<>(input::readLine);
            Thread.startVirtualThread(pending);
            String reply=pending.get(30,TimeUnit.SECONDS);
            assertTrue(reply!=null && reply.matches("(READY|ARMED|COMMIT|REPLAY) [0-9]+"),"isolated JVM failed");
            return reply;
        }

        void expect(String line) throws Exception { assertEquals(line,receive()); }

        void finished() throws Exception {
            assertTrue(process.waitFor(15,TimeUnit.SECONDS));
            assertEquals(0,process.exitValue());
        }

        @Override public void close() throws Exception {
            output.close();
            if (!process.waitFor(2,TimeUnit.SECONDS)) {
                process.destroyForcibly();
                assertTrue(process.waitFor(5,TimeUnit.SECONDS));
            }
            input.close();
        }
    }
}
