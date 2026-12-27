package com.englishflow.notification.localreview;

import static com.englishflow.notification.localreview.LocalReviewWire.*;

import com.englishflow.notification.adapter.jdbc.JdbcNotificationConsentStore;
import com.englishflow.notification.adapter.jdbc.JdbcNotificationFactStore;
import com.englishflow.notification.application.RequestMetadata;
import com.englishflow.notification.application.TrustedEventApplicationService;
import com.englishflow.notification.domain.NotificationAccessPolicy;
import com.englishflow.notification.domain.NotificationCategory;
import com.englishflow.notification.domain.NotificationChannel;
import com.englishflow.notification.domain.NotificationFrequencyPolicy;
import com.englishflow.notification.domain.NotificationMessage;
import com.englishflow.notification.domain.NotificationPrincipalContext;
import com.englishflow.notification.domain.TrustedEventAllowlist;
import com.englishflow.notification.domain.TrustedEventEnvelope;
import com.englishflow.notification.domain.TrustedEventProcessingStatus;
import com.englishflow.notification.domain.TrustedEventRule;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.ZoneId;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

/** ADR-0037. No listener or HTTP route is mounted. Only an isolated test
 * schema can host this adapter; the regular delivery workers stay detached. */
public final class LocalReviewDelivery {
    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).build();
    private static final String TEMPLATE = "learning.review.due";
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final JdbcNotificationFactStore messages;
    private final JdbcNotificationConsentStore consents;
    private final TrustedEventApplicationService events;
    private final NotificationAccessPolicy access = new NotificationAccessPolicy();
    private final String run;
    private final Set<String> synthetic;
    private final Clock clock;

    public LocalReviewDelivery(JdbcTemplate jdbc, TransactionTemplate tx, String run, Set<String> synthetic,
                               TrustedEventApplicationService events, Clock clock) {
        if (!run.matches("[a-f0-9]{16}") || synthetic.isEmpty()
                || !("notification_review_test_" + run).equals(jdbc.queryForObject("SELECT DATABASE()",String.class))) {
            throw new IllegalArgumentException("isolated notification test schema required");
        }
        this.jdbc = jdbc;
        this.tx = tx;
        this.run = run;
        this.clock = clock;
        this.synthetic = Set.copyOf(synthetic);
        this.events = events;
        this.messages = new JdbcNotificationFactStore(jdbc,JSON);
        this.consents = new JdbcNotificationConsentStore(jdbc);
    }

    public static TrustedEventAllowlist allowlist() {
        return new TrustedEventAllowlist(List.of(new TrustedEventRule(
                constant("Due.eventName"),constant("Due.schema"),1,constant("Due.aggregateType"),
                TEMPLATE,TEMPLATE,"v1",NotificationChannel.IN_APP,"zh-CN",
                Set.of("queueItemId","queueVersion","verificationStage"),Duration.ZERO,true)));
    }

    public String authorizationJson(String raw) {
        Check check = JSON.readValue(raw, Check.class);
        requireOwner(check.principalId());
        return JSON.writeValueAsString(new Consent(check.eventId(),check.sourceDigest(),clock.instant(),permission(check)));
    }

    private String permission(Check check) {
        // The standalone follow-up rehearsal has no separate SRS opt-in.
        if ("SRS".equals(check.verificationStage())) return "DECLINED";
        String owner = check.principalId();
        if (!consents.findConsent(check.tenantId(),owner,NotificationChannel.IN_APP).orElse(false)) return "DECLINED";
        var preference = messages.findPreference(check.tenantId(),owner,NotificationCategory.REVIEW,
                NotificationChannel.IN_APP).orElse(null);
        if (preference == null || !preference.enabled()
                || preference.frequencyPolicy()!=NotificationFrequencyPolicy.IMMEDIATE) return "DECLINED";
        return preference.dndWindow().contains(clock.instant().atZone(ZoneId.of("Asia/Shanghai")).toLocalTime())
                ? "QUIET" : "AUTHORIZED";
    }

    /** Callers must acknowledge the offset only after this method commits.
     * A transient error leaves no receipt, so the same event can be retried. */
    public String consume(NotificationPrincipalContext worker, String message, Function<String,String> verifier) {
        Due event = JSON.readValue(message, Due.class);
        access.requireTrustedEventConsumer(worker, event.payload().tenantId());
        Check check = request(event);
        String eligibility = checkOwner(check, verifier);
        if ("STALE".equals(eligibility)) return "STALE";
        return tx.execute(status -> {
            String permission = lockPermission(check);
            if ("QUIET".equals(permission)) return "QUIET";
            jdbc.update("""
                    INSERT INTO notification_local_review_delivery
                     (run_id,event_id,tenant_id,principal_id,queue_item_id,queue_version,event_json,decision,updated_at)
                    VALUES (?,?,?,?,?,?,?,'PROCESSING',?) ON DUPLICATE KEY UPDATE event_id=event_id
                    """,run,event.eventId(),check.tenantId(),check.principalId(),check.queueItemId(),check.queueVersion(),
                    JSON.writeValueAsString(event), Timestamp.from(clock.instant()));
            var row = jdbc.queryForMap("""
                    SELECT event_json, decision FROM notification_local_review_delivery
                     WHERE run_id=? AND tenant_id=? AND principal_id=? AND queue_item_id=? AND queue_version=? FOR UPDATE
                    """,run,check.tenantId(),check.principalId(),check.queueItemId(),check.queueVersion());
            if (!event.equals(JSON.readValue(String.valueOf(row.get("event_json")),Due.class))) {
                throw new IllegalArgumentException("queue version already bound to another event");
            }
            if (!"PROCESSING".equals(row.get("decision"))) return "DUPLICATE";
            if (!"AUTHORIZED".equals(permission) || !"ACTIVE".equals(eligibility)) {
                return record(event, "AUTHORIZED".equals(permission) ? eligibility : permission, null);
            }
            var envelope = new TrustedEventEnvelope(event.eventId(),event.eventName(),event.schema(),event.version(),
                    event.occurredAt(),event.aggregateType(),event.aggregateId(),event.actorId(),event.traceId(),
                    event.requestId(),event.schemaVersion(),event.dedupeKey(),check.tenantId(),check.principalId(),
                    Map.of("queueItemId",check.queueItemId(),"queueVersion",String.valueOf(check.queueVersion()),
                            "verificationStage",event.payload().verificationStage()));
            var result = events.consume(worker,envelope,new RequestMetadata(event.requestId(),event.traceId()));
            if (result.status()!=TrustedEventProcessingStatus.QUEUED || result.messageId()==null) {
                throw new IllegalStateException("notification queue did not commit");
            }
            return record(event, "APPLIED", result.messageId());
        });
    }

    /** A revocation observed after delivery remains terminal even if consent
     * is later granted again. Suppression never deletes the audit trail. */
    public Optional<NotificationMessage> visible(NotificationPrincipalContext recipient, String eventId,
                                                  Function<String,String> verifier) {
        access.requirePermission(recipient,"notification.read");
        requireOwner(recipient.principalId());
        var rows = jdbc.queryForList("""
                SELECT event_json, notification_id FROM notification_local_review_delivery
                 WHERE run_id=? AND tenant_id=? AND principal_id=? AND event_id=? AND decision='APPLIED'
                """,run,recipient.tenantId(),recipient.principalId(),eventId);
        if (rows.isEmpty()) return Optional.empty();
        var row = rows.getFirst();
        Due event = JSON.readValue(String.valueOf(row.get("event_json")),Due.class);
        Check check = request(event);
        String eligibility = checkOwner(check,verifier);
        return tx.execute(status -> {
            String permission = lockPermission(check);
            if ("QUIET".equals(permission)) return Optional.empty();
            if (!"AUTHORIZED".equals(permission) || !"ACTIVE".equals(eligibility)) {
                record(event,"AUTHORIZED".equals(permission) ? eligibility : permission, String.valueOf(row.get("notification_id")));
                return Optional.empty();
            }
            var current = jdbc.queryForList("""
                    SELECT notification_id FROM notification_local_review_delivery
                     WHERE run_id=? AND event_id=? AND decision='APPLIED' FOR UPDATE
                    """,String.class,run,eventId);
            return current.isEmpty() ? Optional.empty() :
                    messages.findMessage(recipient.tenantId(),recipient.principalId(),current.getFirst());
        });
    }

    private String record(Due event, String decision, String id) {
        jdbc.update("""
                UPDATE notification_local_review_delivery SET decision=?, notification_id=?, updated_at=?
                 WHERE run_id=? AND event_id=? AND decision IN ('PROCESSING','APPLIED')
                """,decision,id,Timestamp.from(clock.instant()),run,event.eventId());
        return decision;
    }

    private String lockPermission(Check check) {
        jdbc.queryForList("""
                SELECT granted FROM notification_consent_fact
                 WHERE tenant_id=? AND principal_id=? AND channel='IN_APP' FOR UPDATE
                """,check.tenantId(),check.principalId());
        jdbc.queryForList("""
                SELECT enabled FROM notification_preference
                 WHERE tenant_id=? AND principal_id=? AND category='REVIEW' AND channel='IN_APP' FOR UPDATE
                """,check.tenantId(),check.principalId());
        return permission(check);
    }

    private String checkOwner(Check check, Function<String,String> verifier) {
        var reply = JSON.readValue(verifier.apply(JSON.writeValueAsString(check)), Eligibility.class);
        if (!check.eventId().equals(reply.eventId()) || !check.sourceDigest().equals(reply.sourceDigest())
                || Duration.between(reply.checkedAt(),clock.instant()).abs().compareTo(Duration.ofSeconds(30)) > 0
                || Set.of("UNAVAILABLE","NOT_DUE").contains(reply.status())) {
            throw new IllegalStateException("cannot verify current learning state");
        }
        return reply.status();
    }

    private Check request(Due event) {
        requireOwner(event.payload().principalId());
        return checkFor(event);
    }

    static Check checkFor(Due event) {
        Payload p = event.payload();
        if (!p.queueItemId().equals(event.aggregateId()) || event.occurredAt().isBefore(p.dueAt())
                || !event.dedupeKey().equals(p.queueItemId()+":"+p.queueVersion())) {
            throw new IllegalArgumentException("invalid due event");
        }
        try {
            String digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(JSON.writeValueAsString(event).getBytes(StandardCharsets.UTF_8)));
            return new Check(event.eventId(),p.tenantId(),p.principalId(),p.queueItemId(),p.queueVersion(),
                    p.sourceDigest(),digest,p.verificationStage());
        } catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    private void requireOwner(String owner) {
        if (!synthetic.contains(owner)) throw new SecurityException("not an experimental owner");
    }
}
