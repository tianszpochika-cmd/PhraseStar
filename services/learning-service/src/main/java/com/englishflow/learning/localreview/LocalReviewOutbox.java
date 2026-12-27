package com.englishflow.learning.localreview;

import static com.englishflow.learning.localreview.LocalReviewWire.*;

import com.englishflow.learning.application.PlanningInputAssembler;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.function.BiConsumer;
import java.util.function.Function;
import java.util.function.Supplier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

/** ADR-0037 test-only adapter. No component registration, default topic, shared
 * relay query or cross-schema lookup. Eligibility comes from an owner port. */
public final class LocalReviewOutbox {
    public enum Access { ACTIVE, WITHDRAWN, REVOKED, UNAVAILABLE }
    public interface Policy {
        Access check(String owner, String contentCode, long contentVersion, String sourceQuestion, String catalogDigest);
    }

    private record Source(String reference, String target, String attempt, String rule, String stage, String state,
                          int version, Instant due, String question, String code, long contentVersion, String catalog) {}

    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).build();
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;
    private final String run;
    private final Set<String> synthetic;
    private final Policy policy;
    private final Clock clock;
    private final LocalReviewChannel active;
    private final LocalSrsQueue srs;

    public LocalReviewOutbox(JdbcTemplate jdbc, TransactionTemplate transactions, String run,
                             Set<String> synthetic, Policy policy, Clock clock) {
        this(jdbc,transactions,run,synthetic,policy,clock,null,null);
    }

    LocalReviewOutbox(JdbcTemplate jdbc, TransactionTemplate transactions, String run,
                      Set<String> synthetic, Policy policy, Clock clock, LocalReviewChannel active, LocalSrsQueue srs) {
        if (!run.matches("[a-f0-9]{16}") || synthetic.isEmpty()
                || !(active==null ? "learning_review_test_" + run : "learning_service")
                    .equals(jdbc.queryForObject("SELECT DATABASE()",String.class))) {
            throw new IllegalArgumentException("isolated learning test schema required");
        }
        this.active = active;
        this.srs = srs;
        this.jdbc = jdbc;
        this.transactions = transactions;
        this.run = run;
        this.synthetic = Set.copyOf(synthetic);
        this.policy = java.util.Objects.requireNonNull(policy);
        this.clock = clock;
    }

    /** Repeated scans of the same assignment produce one outbox row. No HTTP
     * request may supply the verification stage, date, principal or score. */
    public String issue(String owner, String target, Function<String,String> consentBoundary) {
        checkOwner(owner);
        Source candidate = latest(owner, target, false);
        if (!"ACTIVE".equals(eligibility(owner, candidate))) return null;
        return issue(owner,payload(owner,candidate),consentBoundary,()->{
            Source locked = latest(owner,target,true);
            return candidate.equals(locked) && "ACTIVE".equals(eligibility(owner,locked)) ? locked.reference() : null;
        });
    }

    String issueSrs(String owner,Function<String,String> consentBoundary) {
        checkOwner(owner);
        if (srs==null || active==null || !srs.hasReviews()) return null;
        var candidate=srs.first(false);
        if(candidate==null) return null;
        return issue(owner,srs.payload(candidate),consentBoundary,
                ()->candidate.equals(srs.first(true)) ? candidate.reference() : null);
    }

    private String issue(String owner,Payload payload,Function<String,String> consentBoundary,Supplier<String> lockSource) {
        String trace = UUID.randomUUID().toString().replace("-", "");
        Due event = new Due(UUID.randomUUID().toString(), constant("Due.eventName"), constant("Due.schema"), 1,
                clock.instant(), constant("Due.aggregateType"), payload.queueItemId(), constant("Due.actorId"), trace,
                "req_" + trace, constant("Due.schemaVersion"), payload.queueItemId() + ":" + payload.queueVersion(), payload);
        var decision = JSON.readValue(consentBoundary.apply(JSON.writeValueAsString(request(event))), Consent.class);
        if (!event.eventId().equals(decision.eventId()) || !payload.sourceDigest().equals(decision.sourceDigest())
                || !"AUTHORIZED".equals(decision.status())) return null;
        return transactions.execute(status -> {
            String reference=lockSource.get();
            if(reference==null) return null;
            jdbc.update("""
                    INSERT INTO learning_local_review_outbox
                    (run_id,event_id,tenant_id,principal_id,practice_ref,queue_item_id,queue_version,event_json,status,created_at)
                    VALUES (?,?,?,?,?,?,?,?,'PENDING',?) ON DUPLICATE KEY UPDATE event_id=event_id
                    """, run, event.eventId(), payload.tenantId(), owner, reference, payload.queueItemId(),
                    payload.queueVersion(), JSON.writeValueAsString(event), Timestamp.from(event.occurredAt()));
            return jdbc.queryForObject("""
                    SELECT event_id FROM learning_local_review_outbox
                     WHERE run_id=? AND tenant_id=? AND principal_id=? AND queue_item_id=? AND queue_version=?
                    """,String.class, run,payload.tenantId(),owner,payload.queueItemId(),payload.queueVersion());
        });
    }

    /** Acknowledgement is required before marking a publish successful. A
     * failed broker call leaves PENDING; replay is always deduplicated downstream. */
    public boolean publish(String eventId, BiConsumer<String,String> sendAndAwaitAck) {
        var rows = jdbc.queryForList("""
                SELECT event_json FROM learning_local_review_outbox WHERE run_id=? AND event_id=? AND status='PENDING'
                """,String.class, run, eventId);
        if (rows.isEmpty()) return false;
        Due event = JSON.readValue(rows.getFirst(), Due.class);
        String valid = recheck(request(event));
        if ("UNAVAILABLE".equals(valid)) return false;
        if (!"ACTIVE".equals(valid)) {
            jdbc.update("""
                    UPDATE learning_local_review_outbox SET status='CANCELLED'
                     WHERE run_id=? AND event_id=? AND status='PENDING'
                    """, run, eventId);
            return false;
        }
        sendAndAwaitAck.accept(event.aggregateId(), JSON.writeValueAsString(event));
        return jdbc.update("""
                UPDATE learning_local_review_outbox SET status='PUBLISHED',published_at=?
                 WHERE run_id=? AND event_id=? AND status='PENDING'
                """,Timestamp.from(clock.instant()),run,eventId) == 1;
    }

    public String recheckJson(String raw) {
        Check check = JSON.readValue(raw, Check.class);
        return JSON.writeValueAsString(new Eligibility(check.eventId(),check.sourceDigest(),
                active==null ? clock.instant() : Instant.now(),recheck(check)));
    }

    private String recheck(Check check) {
        if (active!=null && !active.alias().equals(check.principalId())) throw new SecurityException("wrong local scope");
        String principal = active==null ? check.principalId() : synthetic.iterator().next();
        checkOwner(principal);
        var rows = jdbc.queryForList("""
                SELECT o.event_json, o.practice_ref, p.target_id FROM learning_local_review_outbox o
                  JOIN learning_verified_practice p ON p.practice_ref=o.practice_ref
                   AND p.principal_id=o.principal_id AND p.tenant_id=o.tenant_id
                 WHERE o.run_id=? AND o.event_id=? AND o.tenant_id=? AND o.principal_id=?
                   AND o.queue_item_id=? AND o.queue_version=? AND o.status <> 'CANCELLED'
                """,run,check.eventId(),check.tenantId(),principal,check.queueItemId(),check.queueVersion());
        if (rows.size()!=1) return "STALE";
        Due event = JSON.readValue(String.valueOf(rows.getFirst().get("event_json")),Due.class);
        if (!request(event).equals(check)) return "STALE";
        if ("SRS".equals(check.verificationStage())) {
            return srs==null ? "STALE" : srs.recheck(event.payload(),
                    String.valueOf(rows.getFirst().get("practice_ref")),clock.instant());
        }
        Source current = latest(principal,String.valueOf(rows.getFirst().get("target_id")),false);
        return eligibility(principal,current,event.payload());
    }

    private Source latest(String owner, String target, boolean lock) {
        var rows = jdbc.query("""
                SELECT practice_ref,target_id,attempt_id,repair_outcome_json->>'$.policy' AS policy,
                       repair_outcome_json->>'$.progress.stage' AS verification_stage,
                       repair_outcome_json->>'$.progress.state' AS workflow_state,
                       repair_outcome_json->>'$.progress.version' AS queue_version,
                       repair_outcome_json->>'$.progress.due.dueAt' AS due_at,
                       repair_context_json->>'$.sourceQuestionId' AS source_question,
                       content_code,content_version_id,repair_context_json->>'$.variantCatalogDigest' AS catalog
                  FROM learning_verified_practice
                 WHERE tenant_id='platform' AND principal_id=? AND practice_kind='REPAIR' AND target_id=?
                 ORDER BY target_version DESC LIMIT 1
                """ + (lock ? " FOR UPDATE" : ""), (rs,i) -> {
            String due = rs.getString("due_at");
            return new Source(rs.getString("practice_ref"),rs.getString("target_id"),rs.getString("attempt_id"),
                    rs.getString("policy"),rs.getString("verification_stage"),rs.getString("workflow_state"),
                    rs.getInt("queue_version"),due==null ? null : Instant.parse(due),rs.getString("source_question"),
                    rs.getString("content_code"),rs.getLong("content_version_id"),rs.getString("catalog"));
        },owner,target);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private String eligibility(String owner, Source source) {
        return eligibility(owner,source,null);
    }

    private String eligibility(String owner, Source source, Payload expected) {
        if (source == null || source.due()==null || source.attempt()==null || source.version()<1
                || !"P1_MISTAKE_REPAIR_V1".equals(source.rule()) || source.catalog()==null
                || !source.catalog().matches("[0-9a-f]{64}") || source.question()==null
                || !source.question().matches("[1-9][0-9]{0,14}") || !source.code().startsWith("lab.practice.")
                || !Set.of("D1","D7").contains(source.stage())
                || !("DELAY_VERIFY_" + source.stage()).equals(source.state())) return "STALE";
        return checkState(expected,payload(owner,source),clock.instant(),
                () -> policy.check(owner,source.code(),source.contentVersion(),source.question(),source.catalog()));
    }

    static String checkState(Payload expected, Payload current, Instant now, Supplier<Access> policy) {
        // A future D7 belongs to a different verification round. Its deadline
        // must never turn a completed D1 reminder into a transient failure.
        if (expected!=null && !expected.equals(current)) return "STALE";
        if (now.isBefore(current.dueAt())) return "NOT_DUE";
        return policy.get().name();
    }

    private Payload payload(String owner, Source source) {
        String queue = "rq_" + hash(run + "|" + owner + "|" + source.target()).substring(0,32);
        String digest = hash(String.join("|",queue, source.question(), String.valueOf(source.contentVersion()),
                source.catalog(), source.attempt(),source.reference()));
        return new Payload("platform",active==null ? owner : active.alias(),queue,source.version(),source.stage(),source.due(),digest);
    }

    private static Check request(Due event) {
        Payload p = event.payload();
        return new Check(event.eventId(),p.tenantId(),p.principalId(),p.queueItemId(),p.queueVersion(),
                p.sourceDigest(),hash(JSON.writeValueAsString(event)),p.verificationStage());
    }

    private void checkOwner(String owner) {
        if (!synthetic.contains(owner)) throw new SecurityException("not an experimental owner");
    }

    private static String hash(String value) { return PlanningInputAssembler.sha256(value); }
}
