package com.englishflow.iam.domain;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Account deletion from request to finish (ADR-0033). Accepting a request signs the person out everywhere and
 * starts a seven-day wait in which they can sign in and cancel. After that every owning service is asked to
 * delete what it holds, once at the start and once more after a pause for events that were still on their way.
 * The account counts as deleted only when all of them have answered twice.
 */
public final class AccountDeletionService {
    public static final int COOLING_OFF_HOURS = 168;
    private static final int ATTEMPTS_BEFORE_RECOVERY = 5;
    private static final Duration CLAIM = Duration.ofMinutes(2);
    private static final Logger LOG = LoggerFactory.getLogger(AccountDeletionService.class);

    /** Asks one owning service to delete a person's data and returns its receipt, or throws. */
    public interface OwnerPort {
        List<String> owners();
        Receipt erase(String ownerService, String principalId);
    }

    public record Receipt(String receiptId, String outcome, String artifactDigest) { }

    public enum Refusal { REAUTHENTICATION_REQUIRED, NOT_CANCELLABLE }

    public static final class Refused extends RuntimeException {
        private final Refusal refusal;
        public Refused(Refusal refusal) { super(refusal.name()); this.refusal = refusal; }
        public Refusal refusal() { return refusal; }
    }

    private final JdbcTemplate jdbc;
    private final IamTransactionRunner transactions;
    private final SessionService sessions;
    private final ReauthenticationService reauthentication;
    private final AuditFactPort audit;
    private final OwnerPort owners;
    private final Clock clock;
    private final Duration settleDelay;

    public AccountDeletionService(JdbcTemplate jdbc, IamTransactionRunner transactions, SessionService sessions,
                                  ReauthenticationService reauthentication, AuditFactPort audit, OwnerPort owners,
                                  Clock clock, Duration settleDelay) {
        this.jdbc = Objects.requireNonNull(jdbc, "jdbc");
        this.transactions = Objects.requireNonNull(transactions, "transactions");
        this.sessions = Objects.requireNonNull(sessions, "sessions");
        this.reauthentication = Objects.requireNonNull(reauthentication, "reauthentication");
        this.audit = Objects.requireNonNull(audit, "audit");
        this.owners = Objects.requireNonNull(owners, "owners");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.settleDelay = Objects.requireNonNull(settleDelay, "settleDelay");
    }

    public Map<String, Object> request(PrincipalId principal, String tenantId, String reference, String idempotencyKey) {
        return transactions.execute(() -> {
            // Holding the account row keeps two simultaneous requests from both finding nothing open.
            jdbc.queryForList("SELECT principal_id FROM iam_account WHERE principal_id = ? FOR UPDATE", principal.toString());
            Optional<Map<String, Object>> existing = jdbc.queryForList(
                    "SELECT * FROM iam_account_deletion WHERE tenant_id = ? AND principal_id = ?"
                            + " AND (idempotency_key = ? OR status IN ('REQUESTED', 'EXECUTING', 'RECOVERY_REQUIRED'))"
                            + " ORDER BY status = 'CANCELLED', created_at DESC LIMIT 1",
                    tenantId, principal.toString(), idempotencyKey).stream().findFirst();
            if (existing.isPresent()) return view(existing.get());
            if (!reauthentication.consume(reference, principal, ReauthenticationService.Purpose.ACCOUNT_DELETION)) {
                throw new Refused(Refusal.REAUTHENTICATION_REQUIRED);
            }
            String id = "del_" + UUID.randomUUID().toString().replace("-", "");
            Instant now = Instant.now(clock);
            jdbc.update("INSERT INTO iam_account_deletion (deletion_request_id, principal_id, tenant_id, status, execute_at,"
                            + " idempotency_key, created_at) VALUES (?, ?, ?, 'REQUESTED', ?, ?, ?)",
                    id, principal.toString(), tenantId,
                    Timestamp.from(now.plus(Duration.ofHours(COOLING_OFF_HOURS))), idempotencyKey, Timestamp.from(now));
            sessions.revokeAll(principal, "account_deletion_requested");
            record(principal, IamDecisionCode.ACCOUNT_DELETION_REQUESTED);
            return view(row(id).orElseThrow());
        });
    }

    /** The newest request that is not cancelled. */
    public Optional<Map<String, Object>> current(PrincipalId principal, String tenantId) {
        return jdbc.queryForList("SELECT * FROM iam_account_deletion WHERE tenant_id = ? AND principal_id = ?"
                + " AND status <> 'CANCELLED' ORDER BY created_at DESC LIMIT 1", tenantId, principal.toString())
                .stream().findFirst().map(this::view);
    }

    public Optional<Map<String, Object>> find(PrincipalId principal, String tenantId, String requestId) {
        return owned(principal, tenantId, requestId).map(this::view);
    }

    public Optional<Map<String, Object>> cancel(PrincipalId principal, String tenantId, String requestId, String reference) {
        return transactions.execute(() -> {
            Optional<Map<String, Object>> found = owned(principal, tenantId, requestId);
            if (found.isEmpty()) return Optional.empty();
            if ("CANCELLED".equals(found.get().get("status"))) return found.map(this::view);
            if (!reauthentication.consume(reference, principal, ReauthenticationService.Purpose.ACCOUNT_DELETION_CANCEL)) {
                throw new Refused(Refusal.REAUTHENTICATION_REQUIRED);
            }
            Timestamp now = Timestamp.from(Instant.now(clock));
            if (jdbc.update("UPDATE iam_account_deletion SET status = 'CANCELLED', decided_at = ?"
                    + " WHERE deletion_request_id = ? AND status = 'REQUESTED' AND execute_at > ?", now, requestId, now) != 1) {
                throw new Refused(Refusal.NOT_CANCELLABLE);
            }
            record(principal, IamDecisionCode.ACCOUNT_DELETION_CANCELLED);
            return row(requestId).map(this::view);
        });
    }

    /** While a request is open the account can sign in, but only to look at or cancel the request. */
    public boolean open(PrincipalId principal) {
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM iam_account_deletion WHERE principal_id = ?"
                + " AND status IN ('REQUESTED', 'EXECUTING', 'RECOVERY_REQUIRED')", Integer.class, principal.toString());
        return count != null && count > 0;
    }

    public Optional<Map<String, Object>> receipts(String requestId) {
        return row(requestId).map(row -> {
            Map<String, Object> data = new LinkedHashMap<>();
            data.put("deletionRequestId", requestId);
            data.put("status", publicStatus(row));
            data.put("sessionRevocationState", "REVOKED");
            data.put("ownerReceipts", jdbc.query("SELECT * FROM iam_account_deletion_owner WHERE deletion_request_id = ?"
                    + " AND status = 'DONE' ORDER BY pass_no, owner_service", (rs, index) -> {
                Map<String, Object> receipt = new LinkedHashMap<>();
                receipt.put("ownerService", rs.getString("owner_service"));
                receipt.put("receiptId", rs.getString("receipt_id"));
                receipt.put("taskVersion", rs.getInt("pass_no"));
                receipt.put("outcome", rs.getString("outcome"));
                receipt.put("artifactDigest", rs.getString("artifact_digest"));
                receipt.put("legalHoldDecision", "CLEARED");
                receipt.put("completedAt", rs.getTimestamp("completed_at").toInstant().toString());
                return receipt;
            }, requestId));
            data.put("issuedAt", Instant.now(clock).toString());
            return data;
        });
    }

    /** One round of background work: start what is due, call the owners, finish what is complete. */
    public void runDue() {
        Timestamp now = Timestamp.from(Instant.now(clock));
        for (String id : jdbc.queryForList("SELECT deletion_request_id FROM iam_account_deletion WHERE status = 'REQUESTED'"
                + " AND execute_at <= ? ORDER BY execute_at LIMIT 20", String.class, now)) {
            guarded(id, () -> transactions.execute(() -> { start(id); return null; }));
        }
        for (Map<String, Object> task : jdbc.queryForList("SELECT o.deletion_request_id, o.owner_service, o.pass_no,"
                + " o.attempts, o.next_attempt_at, d.principal_id FROM iam_account_deletion_owner o"
                + " JOIN iam_account_deletion d ON d.deletion_request_id = o.deletion_request_id"
                + " WHERE o.status = 'PENDING' AND o.next_attempt_at <= ? ORDER BY o.next_attempt_at LIMIT 50", now)) {
            guarded((String) task.get("deletion_request_id"), () -> callOwner(task));
        }
        for (String id : jdbc.queryForList("SELECT d.deletion_request_id FROM iam_account_deletion d"
                + " WHERE d.status IN ('EXECUTING', 'RECOVERY_REQUIRED')"
                + " AND EXISTS (SELECT 1 FROM iam_account_deletion_owner o WHERE o.deletion_request_id = d.deletion_request_id)"
                + " AND NOT EXISTS (SELECT 1 FROM iam_account_deletion_owner o WHERE o.deletion_request_id = d.deletion_request_id"
                + " AND o.status <> 'DONE') LIMIT 20", String.class)) {
            guarded(id, () -> transactions.execute(() -> { finish(id); return null; }));
        }
    }

    private void start(String id) {
        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM iam_account_deletion WHERE deletion_request_id = ? FOR UPDATE", id);
        if (!"REQUESTED".equals(row.get("status"))) return;
        String principal = (String) row.get("principal_id");
        if (held(principal)) return;
        Instant now = Instant.now(clock);
        jdbc.update("UPDATE iam_account_deletion SET status = 'EXECUTING' WHERE deletion_request_id = ?", id);
        // From here the account cannot sign in again, even while an owner is still being retried.
        jdbc.update("UPDATE iam_account SET status = 'DELETED', updated_at = ? WHERE principal_id = ?", Timestamp.from(now), principal);
        sessions.revokeAll(new PrincipalId(UUID.fromString(principal)), "account_deletion_started");
        for (String owner : owners.owners()) {
            for (int pass = 1; pass <= 2; pass++) {
                jdbc.update("INSERT INTO iam_account_deletion_owner (deletion_request_id, owner_service, pass_no, next_attempt_at)"
                        + " VALUES (?, ?, ?, ?)", id, owner, pass, Timestamp.from(pass == 1 ? now : now.plus(settleDelay)));
            }
        }
    }

    private void callOwner(Map<String, Object> task) {
        String id = (String) task.get("deletion_request_id");
        String owner = (String) task.get("owner_service");
        int pass = ((Number) task.get("pass_no")).intValue();
        int attempts = ((Number) task.get("attempts")).intValue() + 1;
        Instant now = Instant.now(clock);
        String key = " WHERE deletion_request_id = ? AND owner_service = ? AND pass_no = ? AND status = 'PENDING'";
        // Only the instance that moves the row forward makes the call.
        if (jdbc.update("UPDATE iam_account_deletion_owner SET attempts = ?, next_attempt_at = ?" + key + " AND attempts = ?",
                attempts, Timestamp.from(now.plus(CLAIM)), id, owner, pass, attempts - 1) != 1) return;
        try {
            Receipt receipt = owners.erase(owner, (String) task.get("principal_id"));
            jdbc.update("UPDATE iam_account_deletion_owner SET status = 'DONE', receipt_id = ?, outcome = ?, artifact_digest = ?,"
                    + " failure_code = NULL, completed_at = ?" + key, receipt.receiptId(), receipt.outcome(),
                    receipt.artifactDigest(), Timestamp.from(Instant.now(clock)), id, owner, pass);
        } catch (RuntimeException failure) {
            LOG.warn("account deletion {}: {} did not finish pass {} (attempt {}): {}", id, owner, pass, attempts,
                    failure.getClass().getSimpleName());
            Duration wait = Duration.ofMinutes(Math.min(60, 1L << Math.min(attempts, 6)));
            jdbc.update("UPDATE iam_account_deletion_owner SET failure_code = 'OWNER_FAILURE', next_attempt_at = ?" + key,
                    Timestamp.from(now.plus(wait)), id, owner, pass);
            if (attempts >= ATTEMPTS_BEFORE_RECOVERY) {
                jdbc.update("UPDATE iam_account_deletion SET status = 'RECOVERY_REQUIRED' WHERE deletion_request_id = ?"
                        + " AND status = 'EXECUTING'", id);
            }
        }
    }

    /** What stays is the random principal id, the consent decisions made under it and the audit trail. */
    private void finish(String id) {
        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM iam_account_deletion WHERE deletion_request_id = ? FOR UPDATE", id);
        if ("EXECUTED".equals(row.get("status"))) return;
        String principal = (String) row.get("principal_id");
        Timestamp now = Timestamp.from(Instant.now(clock));
        jdbc.update("UPDATE iam_account SET identifier = ?, password_hash = 'deleted', roles = '', permissions = '',"
                + " failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE principal_id = ?", "deleted:" + id, now, principal);
        jdbc.update("UPDATE iam_principal SET status = 'DELETED', updated_at = ? WHERE principal_id = ?", now, principal);
        jdbc.update("DELETE FROM iam_refresh_token_history WHERE session_id IN (SELECT session_id FROM iam_session WHERE principal_id = ?)", principal);
        for (String table : List.of("iam_session", "iam_device", "iam_password_reset_challenge",
                "iam_local_mailbox_confirmation", "iam_reauthentication", "iam_principal_role")) {
            jdbc.update("DELETE FROM " + table + " WHERE principal_id = ?", principal);
        }
        jdbc.update("UPDATE iam_account_deletion SET status = 'EXECUTED', decided_at = ? WHERE deletion_request_id = ?", now, id);
        record(new PrincipalId(UUID.fromString(principal)), IamDecisionCode.ACCOUNT_DELETION_COMPLETED);
    }

    private boolean held(String principal) {
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM iam_account_legal_hold WHERE principal_id = ? AND released_at IS NULL",
                Integer.class, principal);
        return count == null || count > 0;
    }

    private void guarded(String id, Runnable work) {
        try { work.run(); }
        catch (RuntimeException failure) { LOG.error("account deletion {} did not advance", id, failure); }
    }

    private Optional<Map<String, Object>> row(String requestId) {
        return jdbc.queryForList("SELECT * FROM iam_account_deletion WHERE deletion_request_id = ?", requestId).stream().findFirst();
    }

    private Optional<Map<String, Object>> owned(PrincipalId principal, String tenantId, String requestId) {
        return jdbc.queryForList("SELECT * FROM iam_account_deletion WHERE deletion_request_id = ? AND tenant_id = ? AND principal_id = ?",
                requestId, tenantId, principal.toString()).stream().findFirst();
    }

    private Map<String, Object> view(Map<String, Object> row) {
        String id = (String) row.get("deletion_request_id");
        String status = publicStatus(row);
        boolean held = "PENDING_COOLING_OFF".equals(status) && held((String) row.get("principal_id"));
        Integer unfinished = jdbc.queryForObject("SELECT COUNT(DISTINCT owner_service) FROM iam_account_deletion_owner"
                + " WHERE deletion_request_id = ? AND status <> 'DONE'", Integer.class, id);
        Integer started = jdbc.queryForObject("SELECT COUNT(DISTINCT owner_service) FROM iam_account_deletion_owner"
                + " WHERE deletion_request_id = ?", Integer.class, id);
        boolean done = "ANONYMIZED".equals(status);
        boolean recovery = "RECOVERY_REQUIRED".equals(status);
        String hold = held ? "ACTIVE_RETAINED" : started > 0 ? "CLEARED" : "NOT_APPLICABLE";
        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("expectedOwnerCount", owners.owners().size() + 1);
        summary.put("receivedOwnerCount", started - unfinished + (done ? 1 : 0));
        summary.put("hasFailure", recovery);
        summary.put("legalHoldDecision", hold);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("deletionRequestId", id);
        data.put("status", status);
        data.put("requestedAt", instant(row.get("created_at")));
        data.put("executeAt", instant(row.get("execute_at")));
        data.put("coolingOffHours", COOLING_OFF_HOURS);
        data.put("sessionRevocationState", "REVOKED");
        data.put("receiptSummary", summary);
        data.put("legalHoldSummary", hold);
        data.put("recovery", recovery ? Map.of("state", "REQUIRED", "recoveryTaskRef", "recovery_" + id) : Map.of("state", "NONE"));
        return data;
    }

    private static String publicStatus(Map<String, Object> row) {
        return switch ((String) row.get("status")) {
            case "REQUESTED" -> "PENDING_COOLING_OFF";
            case "EXECUTED" -> "ANONYMIZED";
            default -> (String) row.get("status");
        };
    }

    private static String instant(Object value) {
        return (value instanceof Timestamp timestamp ? timestamp.toInstant()
                : ((java.time.LocalDateTime) value).toInstant(java.time.ZoneOffset.UTC)).toString();
    }

    private void record(PrincipalId principal, IamDecisionCode code) {
        try {
            audit.append(AuditDecision.of("iam." + code.wireValue() + ".v1", code, true, TenantScope.derive(principal),
                    Instant.now(clock), Set.of("account.deletion"), Set.of()));
        } catch (RuntimeException exception) {
            throw new IamPolicyException(IamDecisionCode.AUDIT_UNAVAILABLE, "iam.audit.unavailable");
        }
    }
}
