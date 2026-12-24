package com.englishflow.learner.privacy;

import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

import tools.jackson.databind.json.JsonMapper;

/**
 * A person's copy of their own data (ADR-0033): collect a part from every owning service, put the parts into one
 * file, let its owner download it, and remove it when it expires.
 */
public final class PrivacyExportService {
    private static final int ATTEMPTS_BEFORE_RECOVERY = 5;
    private static final Duration GRANT_VALID_FOR = Duration.ofMinutes(5);
    private static final String POLICY_VERSION = "adr-0033-v1";
    private static final Logger LOG = LoggerFactory.getLogger(PrivacyExportService.class);

    public interface Owners {
        List<String> names();
        /** The owner's answer as JSON: receiptId, outcome, artifactDigest and the rows. Throws when it did not answer. */
        Fragment collect(String owner, String principalId);
        /** True once for a password confirmation made for this purpose. Throws when IAM did not answer. */
        boolean confirmedAgain(String reference, String principalId);
    }

    public record Fragment(String receiptId, String outcome, String artifactDigest, String tablesJson) { }
    public record File(byte[] body, String name) { }
    public enum Refusal { REAUTHENTICATION_REQUIRED, NOT_READY, EXPIRED }

    public static final class Refused extends RuntimeException {
        private final Refusal refusal;
        public Refused(Refusal refusal) { super(refusal.name()); this.refusal = refusal; }
        public Refusal refusal() { return refusal; }
    }

    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;
    private final Owners owners;
    private final Clock clock;
    private final Duration validFor;
    private final JsonMapper json = JsonMapper.builder().build();

    public PrivacyExportService(JdbcTemplate jdbc, TransactionTemplate transactions, Owners owners, Clock clock, Duration validFor) {
        this.jdbc = Objects.requireNonNull(jdbc, "jdbc");
        this.transactions = Objects.requireNonNull(transactions, "transactions");
        this.owners = Objects.requireNonNull(owners, "owners");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.validFor = Objects.requireNonNull(validFor, "validFor");
    }

    public Map<String, Object> request(String principal, String tenant, String reference, String idempotencyKey) {
        String existing = "SELECT * FROM learner_privacy_export WHERE tenant_id = ? AND principal_id = ?"
                + " AND (idempotency_key = ? OR status IN ('REQUESTED', 'COLLECTING', 'ASSEMBLING', 'RECOVERY_REQUIRED'))"
                + " ORDER BY idempotency_key = ? DESC, requested_at DESC LIMIT 1";
        Optional<Map<String, Object>> open = first(existing, tenant, principal, idempotencyKey, idempotencyKey);
        if (open.isPresent()) return view(open.get());
        if (!owners.confirmedAgain(reference, principal)) throw new Refused(Refusal.REAUTHENTICATION_REQUIRED);
        String id = "pex_" + UUID.randomUUID().toString().replace("-", "");
        Instant now = Instant.now(clock);
        transactions.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO learner_privacy_export (export_id, principal_id, tenant_id, status, idempotency_key,"
                    + " requested_at, expires_at) VALUES (?, ?, ?, 'COLLECTING', ?, ?, ?)", id, principal, tenant, idempotencyKey,
                    Timestamp.from(now), Timestamp.from(now.plus(validFor)));
            for (String owner : owners.names()) {
                jdbc.update("INSERT INTO learner_privacy_export_owner (export_id, principal_id, owner_service, next_attempt_at)"
                        + " VALUES (?, ?, ?, ?)", id, principal, owner, Timestamp.from(now));
            }
        });
        return view(find(principal, tenant, id).orElseThrow());
    }

    public Optional<Map<String, Object>> current(String principal, String tenant) {
        return first("SELECT * FROM learner_privacy_export WHERE tenant_id = ? AND principal_id = ? ORDER BY requested_at DESC LIMIT 1",
                tenant, principal).map(this::view);
    }

    public Optional<Map<String, Object>> status(String principal, String tenant, String id) {
        return find(principal, tenant, id).map(this::view);
    }

    public Optional<Map<String, Object>> receipt(String principal, String tenant, String id) {
        return find(principal, tenant, id).map(row -> {
            String status = status(row);
            if (List.of("REQUESTED", "COLLECTING", "ASSEMBLING").contains(status)) throw new Refused(Refusal.NOT_READY);
            List<Map<String, Object>> receipts = jdbc.query("SELECT * FROM learner_privacy_export_owner WHERE export_id = ?"
                    + " AND status = 'DONE' ORDER BY owner_service", (rs, index) -> {
                Map<String, Object> receipt = new LinkedHashMap<>();
                receipt.put("ownerService", rs.getString("owner_service"));
                receipt.put("receiptId", rs.getString("receipt_id"));
                receipt.put("taskVersion", 1);
                receipt.put("outcome", rs.getString("outcome"));
                receipt.put("artifactDigest", rs.getString("artifact_digest"));
                receipt.put("legalHoldDecision", "CLEARED");
                receipt.put("completedAt", rs.getTimestamp("completed_at").toInstant().toString());
                return receipt;
            }, id);
            Map<String, Object> data = new LinkedHashMap<>();
            data.put("exportId", id);
            data.put("status", "DOWNLOAD_ISSUED".equals(status) ? "READY" : status);
            data.put("aggregateDigest", row.get("file_digest") == null
                    ? "sha256:" + sha256(json.writeValueAsBytes(receipts)) : row.get("file_digest"));
            data.put("ownerReceipts", receipts);
            data.put("issuedAt", Instant.now(clock).toString());
            return data;
        });
    }

    /** One use, five minutes. Asking again with the same key returns the same grant while it is still good. */
    public Optional<Map<String, Object>> grant(String principal, String tenant, String id, String idempotencyKey) {
        return find(principal, tenant, id).map(row -> {
            requireFile(row);
            Instant now = Instant.now(clock);
            Optional<Map<String, Object>> previous = first("SELECT * FROM learner_privacy_export_grant WHERE export_id = ? AND idempotency_key = ?",
                    id, idempotencyKey);
            if (previous.isPresent() && (previous.get().get("used_at") != null || !instant(previous.get().get("expires_at")).isAfter(now))) {
                throw new Refused(Refusal.EXPIRED);
            }
            String grant = previous.map(value -> (String) value.get("grant_id")).orElse("grant_" + UUID.randomUUID().toString().replace("-", ""));
            Instant until = previous.map(value -> instant(value.get("expires_at"))).orElse(now.plus(GRANT_VALID_FOR));
            if (previous.isEmpty()) {
                jdbc.update("INSERT INTO learner_privacy_export_grant (grant_id, export_id, principal_id, idempotency_key, expires_at)"
                        + " VALUES (?, ?, ?, ?, ?)", grant, id, principal, idempotencyKey, Timestamp.from(until));
                jdbc.update("UPDATE learner_privacy_export SET status = 'DOWNLOAD_ISSUED' WHERE export_id = ? AND status = 'READY'", id);
            }
            Map<String, Object> data = new LinkedHashMap<>();
            data.put("exportId", id);
            data.put("downloadUrl", "/api/v1/privacy/exports/" + id + "/files/" + grant);
            data.put("expiresAt", until.toString());
            data.put("oneTime", true);
            data.put("cacheControl", "no-store");
            return data;
        });
    }

    public Optional<File> download(String principal, String tenant, String id, String grant) {
        return find(principal, tenant, id).map(row -> {
            requireFile(row);
            Timestamp now = Timestamp.from(Instant.now(clock));
            if (jdbc.update("UPDATE learner_privacy_export_grant SET used_at = ? WHERE grant_id = ? AND export_id = ? AND principal_id = ?"
                    + " AND used_at IS NULL AND expires_at > ?", now, grant, id, principal, now) != 1) throw new Refused(Refusal.EXPIRED);
            byte[] body = jdbc.queryForObject("SELECT file_body FROM learner_privacy_export WHERE export_id = ?", byte[].class, id);
            if (body == null) throw new Refused(Refusal.EXPIRED);
            return new File(body, "phrasestar-data-" + instant(row.get("requested_at")).toString().substring(0, 10) + ".json");
        });
    }

    /** One round of background work: expire, collect what is due, assemble what is complete. */
    public void runDue() {
        Instant now = Instant.now(clock);
        for (String id : jdbc.queryForList("SELECT export_id FROM learner_privacy_export WHERE status <> 'EXPIRED' AND expires_at <= ? LIMIT 50",
                String.class, Timestamp.from(now))) {
            guarded(id, () -> transactions.executeWithoutResult(status -> {
                jdbc.update("UPDATE learner_privacy_export SET status = 'EXPIRED', file_body = NULL WHERE export_id = ?", id);
                jdbc.update("DELETE FROM learner_privacy_export_grant WHERE export_id = ?", id);
                jdbc.update("UPDATE learner_privacy_export_owner SET fragment_json = NULL WHERE export_id = ?", id);
                jdbc.update("DELETE FROM learner_privacy_export_owner WHERE export_id = ? AND status = 'PENDING'", id);
            }));
        }
        for (Map<String, Object> task : jdbc.queryForList("SELECT export_id, principal_id, owner_service, attempts"
                + " FROM learner_privacy_export_owner WHERE status = 'PENDING' AND next_attempt_at <= ? ORDER BY next_attempt_at LIMIT 50",
                Timestamp.from(now))) {
            guarded((String) task.get("export_id"), () -> collect(task));
        }
        for (String id : jdbc.queryForList("SELECT e.export_id FROM learner_privacy_export e"
                + " WHERE e.status IN ('REQUESTED', 'COLLECTING', 'ASSEMBLING', 'RECOVERY_REQUIRED') AND NOT EXISTS"
                + " (SELECT 1 FROM learner_privacy_export_owner o WHERE o.export_id = e.export_id AND o.status <> 'DONE') LIMIT 20", String.class)) {
            guarded(id, () -> transactions.executeWithoutResult(status -> assemble(id)));
        }
    }

    private void collect(Map<String, Object> task) {
        String id = (String) task.get("export_id");
        String owner = (String) task.get("owner_service");
        int attempts = ((Number) task.get("attempts")).intValue() + 1;
        Instant now = Instant.now(clock);
        String key = " WHERE export_id = ? AND owner_service = ? AND status = 'PENDING'";
        if (jdbc.update("UPDATE learner_privacy_export_owner SET attempts = ?, next_attempt_at = ?" + key + " AND attempts = ?",
                attempts, Timestamp.from(now.plus(Duration.ofMinutes(2))), id, owner, attempts - 1) != 1) return;
        try {
            Fragment fragment = owners.collect(owner, (String) task.get("principal_id"));
            jdbc.update("UPDATE learner_privacy_export_owner SET status = 'DONE', receipt_id = ?, outcome = ?, artifact_digest = ?,"
                    + " fragment_json = ?, completed_at = ?" + key, fragment.receiptId(), fragment.outcome(), fragment.artifactDigest(),
                    fragment.tablesJson(), Timestamp.from(Instant.now(clock)), id, owner);
        } catch (RuntimeException failure) {
            LOG.warn("privacy export {}: {} did not answer (attempt {}): {}", id, owner, attempts, failure.getClass().getSimpleName());
            jdbc.update("UPDATE learner_privacy_export_owner SET next_attempt_at = ?" + key,
                    Timestamp.from(now.plus(Duration.ofMinutes(Math.min(60, 1L << Math.min(attempts, 6))))), id, owner);
            if (attempts >= ATTEMPTS_BEFORE_RECOVERY) {
                jdbc.update("UPDATE learner_privacy_export SET status = 'RECOVERY_REQUIRED' WHERE export_id = ? AND status = 'COLLECTING'", id);
            }
        }
    }

    private void assemble(String id) {
        Map<String, Object> row = jdbc.queryForMap("SELECT export_id, principal_id, status, requested_at FROM learner_privacy_export"
                + " WHERE export_id = ? FOR UPDATE", id);
        if (List.of("READY", "DOWNLOAD_ISSUED", "EXPIRED").contains((String) row.get("status"))) return;
        Map<String, Object> parts = new LinkedHashMap<>();
        jdbc.query("SELECT owner_service, fragment_json FROM learner_privacy_export_owner WHERE export_id = ? ORDER BY owner_service",
                result -> { parts.put(result.getString(1), json.readTree(result.getString(2) == null ? "{}" : result.getString(2))); }, id);
        Map<String, Object> file = new LinkedHashMap<>();
        file.put("说明", "这是语学星保存的、与你的账号有关的数据。按服务和数据表分组，时间均为 UTC。没有列出的服务没有你的数据。密码和题目答案规则不在其中。");
        file.put("exportId", id);
        file.put("accountId", row.get("principal_id"));
        file.put("requestedAt", instant(row.get("requested_at")).toString());
        Instant now = Instant.now(clock);
        file.put("createdAt", now.toString());
        parts.values().removeIf(value -> value instanceof tools.jackson.databind.JsonNode node && node.isEmpty());
        file.put("services", parts);
        byte[] body = json.writerWithDefaultPrettyPrinter().writeValueAsBytes(file);
        jdbc.update("UPDATE learner_privacy_export SET status = 'READY', ready_at = ?, expires_at = ?, file_digest = ?, file_body = ?"
                + " WHERE export_id = ?", Timestamp.from(now), Timestamp.from(now.plus(validFor)), "sha256:" + sha256(body), body, id);
        jdbc.update("UPDATE learner_privacy_export_owner SET fragment_json = NULL WHERE export_id = ?", id);
    }

    private void requireFile(Map<String, Object> row) {
        String status = status(row);
        if ("EXPIRED".equals(status)) throw new Refused(Refusal.EXPIRED);
        if (!"READY".equals(status) && !"DOWNLOAD_ISSUED".equals(status)) throw new Refused(Refusal.NOT_READY);
    }

    private Optional<Map<String, Object>> find(String principal, String tenant, String id) {
        return first("SELECT export_id, principal_id, status, requested_at, expires_at, file_digest FROM learner_privacy_export"
                + " WHERE export_id = ? AND tenant_id = ? AND principal_id = ?", id, tenant, principal);
    }

    private Optional<Map<String, Object>> first(String sql, Object... arguments) {
        return jdbc.queryForList(sql, arguments).stream().findFirst();
    }

    private Map<String, Object> view(Map<String, Object> row) {
        String id = (String) row.get("export_id");
        String status = status(row);
        boolean recovery = "RECOVERY_REQUIRED".equals(status);
        Integer received = jdbc.queryForObject("SELECT COUNT(*) FROM learner_privacy_export_owner WHERE export_id = ? AND status = 'DONE'",
                Integer.class, id);
        boolean available = "READY".equals(status) || "DOWNLOAD_ISSUED".equals(status);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("exportId", id);
        data.put("status", status);
        data.put("scope", "ACCOUNT_AND_LEARNER_DATA");
        data.put("requestedAt", instant(row.get("requested_at")).toString());
        data.put("expiresAt", instant(row.get("expires_at")).toString());
        data.put("policyVersion", POLICY_VERSION);
        data.put("receiptSummary", Map.of("expectedOwnerCount", owners.names().size(), "receivedOwnerCount", received,
                "hasFailure", recovery, "legalHoldDecision", "NOT_APPLICABLE"));
        data.put("download", Map.of("availability", available ? "AVAILABLE" : "EXPIRED".equals(status) ? "EXPIRED" : "NOT_READY",
                "oneTime", true, "cacheControl", "no-store"));
        data.put("recovery", recovery ? Map.of("state", "REQUIRED", "recoveryTaskRef", "recovery_" + id) : Map.of("state", "NONE"));
        return data;
    }

    /** The background round may be a few seconds behind; the clock decides. */
    private String status(Map<String, Object> row) {
        return instant(row.get("expires_at")).isAfter(Instant.now(clock)) ? (String) row.get("status") : "EXPIRED";
    }

    private static Instant instant(Object value) {
        return value instanceof Timestamp timestamp ? timestamp.toInstant()
                : ((java.time.LocalDateTime) value).toInstant(java.time.ZoneOffset.UTC);
    }

    private void guarded(String id, Runnable work) {
        try { work.run(); }
        catch (RuntimeException failure) { LOG.error("privacy export {} did not advance", id, failure); }
    }

    private static String sha256(byte[] value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value)); }
        catch (java.security.NoSuchAlgorithmException missing) { throw new IllegalStateException("SHA-256 is required", missing); }
    }
}
