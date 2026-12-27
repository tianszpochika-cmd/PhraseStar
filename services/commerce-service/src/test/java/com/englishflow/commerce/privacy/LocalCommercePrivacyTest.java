package com.englishflow.commerce.privacy;

import java.util.List;
import java.util.UUID;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import static org.junit.jupiter.api.Assertions.*;

class LocalCommercePrivacyTest {
    @Test
    void theExportAndErasePathsAreSubjectScopedAndExcludePrivatePaymentReferences() {
        var db = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID()
                + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1","sa","");
        var jdbc = new JdbcTemplate(db);
        var manifest = SubjectDataConfiguration.Manifest.load();
        String local = "platform-local-sandbox";
        String alice = UUID.randomUUID().toString();
        String bob = UUID.randomUUID().toString();
        // Only owner columns and optional protected fields are required for this boundary test.
        for (var table : manifest.tables()) {
            if ("NO_SUBJECT".equals(table.action())) continue;
            String pointer = switch (table.name()) {
                case "commerce_activation_code" -> "redeemed_by";
                case "commerce_audit_record" -> "actor_ref";
                case "commerce_outbox_event" -> "payload_json";
                default -> "subject_id";
            };
            jdbc.execute("CREATE TABLE " + table.name() + " (tenant_id VARCHAR(64), " + pointer
                    + " VARCHAR(64), source_ref VARCHAR(64), code_hash VARCHAR(64), provider_reference VARCHAR(64))");
            for (var id : List.of(alice,bob)) {
                jdbc.update("INSERT INTO " + table.name() + " VALUES (?, ?, NULL, NULL, NULL)",local,id);
            }
        }
        jdbc.update("UPDATE commerce_payment_attempt SET provider_reference='test-provider-reference'");
        jdbc.update("UPDATE commerce_activation_code SET code_hash='test-code-hash'");
        jdbc.update("UPDATE commerce_entitlement SET source_ref='test-entitlement-reference'");
        jdbc.update("INSERT INTO commerce_order VALUES ('platform',?, 'ordinary-order',NULL,NULL)",alice);
        var beans = new DefaultListableBeanFactory();
        beans.registerSingleton("testSource",db);
        var data = new SubjectDataConfiguration.SubjectData(manifest,beans.getBeanProvider(DataSource.class),
                beans.getBeanProvider(SubjectDataConfiguration.BeforeErase.class));
        var exported = data.export(alice, db);
        assertEquals("COLLECTED",exported.get("outcome"));
        assertEquals(5,((java.util.Map<?,?>)exported.get("tables")).size());
        String contents = exported.get("tables").toString();
        assertFalse(contents.contains(bob));
        assertFalse(contents.contains("test-"));
        assertFalse(contents.contains("ordinary-order"));
        assertEquals("ANONYMIZED",data.erase(alice,db).get("outcome"));
        assertEquals("NO_DATA",data.export(alice,db).get("outcome"));
        assertEquals("NO_DATA",data.erase(alice,db).get("outcome"));
        assertEquals("COLLECTED",data.export(bob,db).get("outcome"));
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM commerce_idempotency_record",Integer.class));
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM commerce_outbox_event",Integer.class));
    }
}
