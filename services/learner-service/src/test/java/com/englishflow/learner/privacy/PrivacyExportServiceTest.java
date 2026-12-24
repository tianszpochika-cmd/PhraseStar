package com.englishflow.learner.privacy;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import com.englishflow.learner.privacy.PrivacyExportService.Refusal;
import com.englishflow.learner.privacy.PrivacyExportService.Refused;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

/** ADR-0033, on the tables the migration really creates and with a clock the test moves. */
class PrivacyExportServiceTest {
    private static final String LEARNER = "3f8b1c42-9d2e-4a7b-8c1d-5e6f7a8b9c0d";
    private static final String KEY = "export-request-0001";

    private Instant now = Instant.parse("2026-12-24T00:00:00Z");
    private final Clock clock = new Clock() {
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    };
    private final DriverManagerDataSource database = new DriverManagerDataSource(
            "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1", "sa", "");
    private final JdbcTemplate jdbc = new JdbcTemplate(database);
    private final Set<String> confirmations = new HashSet<>(Set.of("reauth_good"));
    private final Set<String> failing = new HashSet<>();
    private PrivacyExportService exports;

    @BeforeEach
    void setUp() throws Exception {
        String migration = new ClassPathResource("db/migration/V13__privacy_export_with_file.sql").getContentAsString(StandardCharsets.UTF_8);
        // H2 cannot evaluate MySQL's IN-list checks; MySQL itself enforces them when the migration runs.
        for (String statement : migration.replaceAll("(?m)^--.*$", "").replaceAll(",\\s*CONSTRAINT \\w+ CHECK \\(status IN\\s*\\([^)]*\\)\\)", "").replaceAll("\\) ENGINE=[^;]*;", ");").split(";")) {
            if (!statement.isBlank()) jdbc.execute(statement);
        }
        exports = new PrivacyExportService(jdbc, new TransactionTemplate(new DataSourceTransactionManager(database)),
                new PrivacyExportService.Owners() {
                    @Override public List<String> names() { return List.of("iam-service", "learning-service", "social-service"); }
                    @Override public PrivacyExportService.Fragment collect(String owner, String principalId) {
                        assertEquals(LEARNER, principalId);
                        if (failing.contains(owner)) throw new IllegalStateException("down");
                        boolean empty = owner.startsWith("social");
                        return new PrivacyExportService.Fragment("rcpt_" + owner, empty ? "NO_DATA" : "COLLECTED",
                                "sha256:" + "0".repeat(64), empty ? "{}" : "{\"" + owner + "_rows\":[{\"id\":1}]}");
                    }
                    @Override public boolean confirmedAgain(String reference, String principalId) { return confirmations.remove(reference); }
                }, clock, Duration.ofHours(72));
    }

    @Test
    void theFileHoldsEveryOwnersRowsAndEachLinkWorksOnce() {
        String id = ready();
        assertEquals("READY", status(id));
        assertEquals(3, ((List<?>) exports.receipt(LEARNER, "platform", id).orElseThrow().get("ownerReceipts")).size());

        String link = grant(id, "download-key-000001");
        assertEquals(link, grant(id, "download-key-000001"), "a repeated request returns the same link");
        String file = new String(exports.download(LEARNER, "platform", id, link).orElseThrow().body(), StandardCharsets.UTF_8);
        assertTrue(file.contains("iam-service_rows") && file.contains("learning-service_rows"));
        assertFalse(file.contains("social-service"), "a service without data is left out");
        refused(Refusal.EXPIRED, () -> exports.download(LEARNER, "platform", id, link));

        String second = grant(id, "download-key-000002");
        now = now.plus(Duration.ofMinutes(6));
        refused(Refusal.EXPIRED, () -> exports.download(LEARNER, "platform", id, second));
        String third = grant(id, "download-key-000003");
        assertTrue(exports.download(LEARNER, "platform", id, third).isPresent(), "a new link still works before the file expires");
    }

    @Test
    void itNeedsAFreshPasswordAndRunsOnceAtATime() {
        refused(Refusal.REAUTHENTICATION_REQUIRED, () -> exports.request(LEARNER, "platform", "reauth_bad", KEY));
        Map<String, Object> first = exports.request(LEARNER, "platform", "reauth_good", KEY);
        assertEquals("COLLECTING", first.get("status"));
        refused(Refusal.NOT_READY, () -> exports.grant(LEARNER, "platform", (String) first.get("exportId"), "download-key-000001"));
        assertEquals(first.get("exportId"), exports.request(LEARNER, "platform", null, "another-request-01").get("exportId"));
    }

    @Test
    void anotherPersonFindsNothing() {
        String id = ready();
        String link = grant(id, "download-key-000001");
        String stranger = UUID.randomUUID().toString();
        assertTrue(exports.status(stranger, "platform", id).isEmpty());
        assertTrue(exports.grant(stranger, "platform", id, "download-key-000009").isEmpty());
        assertTrue(exports.download(stranger, "platform", id, link).isEmpty());
        assertTrue(exports.current(stranger, "platform").isEmpty());
    }

    @Test
    void theFileIsRemovedWhenItExpires() {
        String id = ready();
        String link = grant(id, "download-key-000001");
        now = now.plus(Duration.ofHours(72));
        refused(Refusal.EXPIRED, () -> exports.download(LEARNER, "platform", id, link));
        exports.runDue();
        assertEquals("EXPIRED", status(id));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM learner_privacy_export WHERE file_body IS NOT NULL", Integer.class));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM learner_privacy_export_owner WHERE fragment_json IS NOT NULL", Integer.class));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM learner_privacy_export_grant", Integer.class));
    }

    @Test
    void aServiceThatIsDownDelaysTheFileInsteadOfLeavingItIncomplete() {
        failing.add("learning-service");
        String id = (String) exports.request(LEARNER, "platform", "reauth_good", KEY).get("exportId");
        for (int i = 0; i < 6; i++) { exports.runDue(); now = now.plus(Duration.ofHours(1)); }
        assertEquals("RECOVERY_REQUIRED", status(id));
        failing.clear();
        exports.runDue();
        assertEquals("READY", status(id));
    }

    private String ready() {
        String id = (String) exports.request(LEARNER, "platform", "reauth_good", KEY).get("exportId");
        exports.runDue();
        return id;
    }

    private String grant(String id, String key) {
        String url = (String) exports.grant(LEARNER, "platform", id, key).orElseThrow().get("downloadUrl");
        return url.substring(url.lastIndexOf('/') + 1);
    }

    private String status(String id) { return (String) exports.status(LEARNER, "platform", id).orElseThrow().get("status"); }

    private static void refused(Refusal expected, Executable call) { assertEquals(expected, assertThrows(Refused.class, call).refusal()); }
}
