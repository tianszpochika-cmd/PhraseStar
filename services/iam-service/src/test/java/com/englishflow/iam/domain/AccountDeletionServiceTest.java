package com.englishflow.iam.domain;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import com.englishflow.iam.config.IamServiceProperties;
import com.englishflow.iam.domain.ReauthenticationService.Purpose;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

/** ADR-0033: from the request to the last receipt, on a real SQL database with a clock the test moves. */
class AccountDeletionServiceTest {
    private static final String PASSWORD = "correct horse battery";
    private static final String KEY = "delete-request-0001";

    private Instant now = Instant.parse("2026-12-24T00:00:00Z");
    private final Clock clock = new Clock() {
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    };
    private final JdbcTemplate jdbc = new JdbcTemplate(new DriverManagerDataSource(
            "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1", "sa", ""));
    private final InMemorySessionStore sessionStore = new InMemorySessionStore();
    private final Set<String> failing = new HashSet<>();
    private final List<String> calls = new ArrayList<>();
    private final PrincipalId learner = PrincipalId.random();
    private ReauthenticationService reauthentication;
    private SessionService sessions;
    private AccountDeletionService deletions;

    @BeforeEach
    void setUp() {
        for (String ddl : List.of(
                "CREATE TABLE iam_account (principal_id CHAR(36) PRIMARY KEY, identifier VARCHAR(128), password_hash VARCHAR(512), roles TEXT, permissions TEXT, status VARCHAR(16), failed_attempts INT, locked_until TIMESTAMP(6), updated_at TIMESTAMP(6))",
                "CREATE TABLE iam_principal (principal_id CHAR(36) PRIMARY KEY, status VARCHAR(24), updated_at TIMESTAMP(6))",
                "CREATE TABLE iam_session (session_id CHAR(36) PRIMARY KEY, principal_id CHAR(36))",
                "CREATE TABLE iam_refresh_token_history (session_id CHAR(36))",
                "CREATE TABLE iam_device (principal_id CHAR(36))",
                "CREATE TABLE iam_password_reset_challenge (principal_id CHAR(36))",
                "CREATE TABLE iam_local_mailbox_confirmation (principal_id CHAR(36))",
                "CREATE TABLE iam_principal_role (principal_id CHAR(36))",
                "CREATE TABLE iam_account_legal_hold (hold_id VARCHAR(64) PRIMARY KEY, principal_id CHAR(36), released_at TIMESTAMP(6))",
                "CREATE TABLE iam_reauthentication (reference_digest CHAR(64) PRIMARY KEY, principal_id CHAR(36), purpose VARCHAR(32), created_at TIMESTAMP(6), expires_at TIMESTAMP(6), consumed_at TIMESTAMP(6))",
                "CREATE TABLE iam_account_deletion (deletion_request_id VARCHAR(128) PRIMARY KEY, principal_id CHAR(36), tenant_id VARCHAR(128), status VARCHAR(24), execute_at TIMESTAMP(6), idempotency_key VARCHAR(256), created_at TIMESTAMP(6), decided_at TIMESTAMP(6), UNIQUE (tenant_id, principal_id, idempotency_key))",
                "CREATE TABLE iam_account_deletion_owner (deletion_request_id VARCHAR(128), owner_service VARCHAR(64), pass_no TINYINT, status VARCHAR(16) DEFAULT 'PENDING', attempts INT DEFAULT 0, next_attempt_at TIMESTAMP(6), receipt_id VARCHAR(128), outcome VARCHAR(32), artifact_digest VARCHAR(80), failure_code VARCHAR(64), completed_at TIMESTAMP(6), PRIMARY KEY (deletion_request_id, owner_service, pass_no))")) {
            jdbc.execute(ddl);
        }
        IamServiceProperties properties = new IamServiceProperties();
        InMemoryAccountStore accounts = new InMemoryAccountStore();
        InMemoryAuditFactPort audit = new InMemoryAuditFactPort();
        BCryptPasswordEncoder encoder = new BCryptPasswordEncoder(4);
        accounts.save(new AccountRecord(learner, "leaver@example.com", encoder.encode(PASSWORD), Set.of("learner"),
                Set.of("learning.plan.read"), AccountStatus.ACTIVE, 0, null, now, now));
        jdbc.update("INSERT INTO iam_account (principal_id, identifier, password_hash, roles, permissions, status, failed_attempts)"
                + " VALUES (?, 'leaver@example.com', 'hash', 'learner', 'learning.plan.read', 'ACTIVE', 0)", learner.toString());
        jdbc.update("INSERT INTO iam_principal (principal_id, status) VALUES (?, 'ACTIVE')", learner.toString());
        jdbc.update("INSERT INTO iam_device VALUES (?)", learner.toString());
        jdbc.update("INSERT INTO iam_local_mailbox_confirmation VALUES (?)", learner.toString());
        sessions = new SessionService(sessionStore, audit, clock, properties);
        reauthentication = new ReauthenticationService(
                new PasswordAccountService(accounts, encoder, audit, clock, properties), jdbc, clock);
        AccountDeletionService.OwnerPort owners = new AccountDeletionService.OwnerPort() {
            @Override public List<String> owners() { return List.of("learner-service", "learning-service"); }
            @Override public AccountDeletionService.Receipt erase(String owner, String principal) {
                assertEquals(learner.toString(), principal);
                if (failing.contains(owner)) throw new IllegalStateException("owner is down");
                calls.add(owner);
                return new AccountDeletionService.Receipt("rcpt_" + owner + calls.size(), "DELETED", "sha256:00");
            }
        };
        deletions = new AccountDeletionService(jdbc, IamTransactionRunner.direct(), sessions, reauthentication, audit,
                owners, clock, Duration.ofMinutes(10));
    }

    @Test
    void aRequestNeedsAFreshPasswordAndSignsEveryDeviceOut() {
        SessionRecord session = sessions.open(ServerPrincipalContext.forPlatform(learner, Set.of()), new DeviceId("web-device-0001")).session();

        assertThrows(AccountDeletionService.Refused.class, () -> deletions.request(learner, "platform", "reauth_made_up_value", KEY));
        String forExport = confirm(Purpose.DATA_EXPORT);
        assertThrows(AccountDeletionService.Refused.class, () -> deletions.request(learner, "platform", forExport, KEY));
        assertFalse(deletions.open(learner));

        Map<String, Object> accepted = deletions.request(learner, "platform", confirm(Purpose.ACCOUNT_DELETION), KEY);
        assertEquals("PENDING_COOLING_OFF", accepted.get("status"));
        assertEquals("2026-12-31T00:00:00Z", accepted.get("executeAt"));
        assertEquals(SessionStatus.REVOKED, sessions.find(session.sessionId()).status());
        assertTrue(deletions.open(learner));
        assertEquals(accepted.get("deletionRequestId"),
                deletions.request(learner, "platform", null, "another-request-key").get("deletionRequestId"),
                "asking again returns the open request");
    }

    @Test
    void aPasswordConfirmationWorksOnceForOnePersonAndExpires() {
        assertThrows(IamPolicyException.class, () -> reauthentication.confirm(learner, "wrong password", Purpose.DATA_EXPORT));
        String reference = confirm(Purpose.DATA_EXPORT);
        assertFalse(reauthentication.consume(reference, PrincipalId.random(), Purpose.DATA_EXPORT));
        assertTrue(reauthentication.consume(reference, learner, Purpose.DATA_EXPORT));
        assertFalse(reauthentication.consume(reference, learner, Purpose.DATA_EXPORT));
        String late = confirm(Purpose.DATA_EXPORT);
        now = now.plus(Duration.ofMinutes(6));
        assertFalse(reauthentication.consume(late, learner, Purpose.DATA_EXPORT));
    }

    @Test
    void itCanBeCancelledDuringTheSevenDaysAndNothingIsDeleted() {
        String id = accept();
        now = now.plus(Duration.ofDays(6));
        deletions.runDue();
        assertEquals("CANCELLED", deletions.cancel(learner, "platform", id, confirm(Purpose.ACCOUNT_DELETION_CANCEL)).orElseThrow().get("status"));
        now = now.plus(Duration.ofDays(6));
        deletions.runDue();
        assertTrue(calls.isEmpty());
        assertFalse(deletions.open(learner));
        assertTrue(deletions.cancel(PrincipalId.random(), "platform", id, "reauth_x").isEmpty(), "another person's request does not exist");
    }

    @Test
    void itIsFinishedOnlyAfterEveryOwnerAnsweredTwice() {
        String id = accept();
        failing.add("learning-service");
        now = now.plus(Duration.ofHours(AccountDeletionService.COOLING_OFF_HOURS));
        deletions.runDue();
        assertEquals("EXECUTING", status(id));
        assertEquals("DELETED", column("status"));
        assertEquals("leaver@example.com", column("identifier"), "the account's own identifiers go last");
        assertThrows(AccountDeletionService.Refused.class,
                () -> deletions.cancel(learner, "platform", id, confirm(Purpose.ACCOUNT_DELETION_CANCEL)));

        for (int i = 0; i < 6; i++) { now = now.plus(Duration.ofHours(1)); deletions.runDue(); }
        assertEquals("RECOVERY_REQUIRED", status(id));
        assertEquals(1, ((Map<?, ?>) deletions.find(learner, "platform", id).orElseThrow().get("receiptSummary")).get("receivedOwnerCount"));

        failing.clear();
        now = now.plus(Duration.ofHours(2));
        deletions.runDue();
        assertEquals("ANONYMIZED", status(id));
        assertEquals(List.of("learner-service", "learner-service"), calls.stream().filter("learner-service"::equals).toList());
        assertEquals(4, calls.size());
        assertEquals("deleted:" + id, column("identifier"));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM iam_local_mailbox_confirmation",Integer.class));
        assertEquals("deleted", column("password_hash"));
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM iam_device", Integer.class));
        assertEquals(4, ((List<?>) deletions.receipts(id).orElseThrow().get("ownerReceipts")).size());
    }

    @Test
    void theSecondRoundWaitsForLateEvents() {
        String id = accept();
        now = now.plus(Duration.ofDays(7));
        deletions.runDue();
        deletions.runDue();
        assertEquals(2, calls.size());
        assertEquals("EXECUTING", status(id));
        now = now.plus(Duration.ofMinutes(10));
        deletions.runDue();
        assertEquals("ANONYMIZED", status(id));
    }

    @Test
    void anActiveLegalHoldStopsTheDeletionUntilItIsReleased() {
        String id = accept();
        jdbc.update("INSERT INTO iam_account_legal_hold VALUES ('hold-1', ?, NULL)", learner.toString());
        now = now.plus(Duration.ofDays(8));
        deletions.runDue();
        assertTrue(calls.isEmpty());
        assertEquals("ACTIVE_RETAINED", deletions.find(learner, "platform", id).orElseThrow().get("legalHoldSummary"));
        jdbc.update("UPDATE iam_account_legal_hold SET released_at = CURRENT_TIMESTAMP");
        deletions.runDue();
        assertEquals(2, calls.size());
    }

    private String accept() {
        return (String) deletions.request(learner, "platform", confirm(Purpose.ACCOUNT_DELETION), KEY).get("deletionRequestId");
    }

    private String confirm(Purpose purpose) { return reauthentication.confirm(learner, PASSWORD, purpose).reference(); }

    private String status(String id) { return (String) deletions.find(learner, "platform", id).orElseThrow().get("status"); }

    private String column(String name) { return jdbc.queryForObject("SELECT " + name + " FROM iam_account", String.class); }
}
