package com.englishflow.commerce;

import com.englishflow.commerce.application.CommerceCommands.*;
import com.englishflow.commerce.application.ports.AuditPort;
import com.englishflow.commerce.application.security.CommerceAccessPolicy;
import com.englishflow.commerce.domain.*;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import static com.englishflow.commerce.CommerceTestFixtures.*;

/**
 * A disposable owner instance, compiled from test sources only. The exercise deliberately has
 * no HTTP, JDBC, broker, production principal, provider configuration or renewal scheduler.
 */
public final class LocalCommerceLab {
    private record Batch(String tenant, String subject, String id) { }
    private record Issue(Instant until, int size, List<String> hashes) { }
    record CodeSummary(String reference, ActivationCodeStatus state, Instant expiresAt) { }

    final Bundle owner = new Bundle(PaymentGate.sandbox());
    private final CommerceAccessPolicy policy = new CommerceAccessPolicy();
    private final Map<Batch, Issue> batches = new HashMap<>();
    // One-time distribution inbox in the isolated exercise; raw codes never go to stdout.
    private final Map<String, String> inbox = new HashMap<>();
    private final Duration term;

    LocalCommerceLab(Duration demoTerm) {
        if (demoTerm.isZero() || demoTerm.isNegative()) throw new IllegalArgumentException("Invalid fixture term");
        term = demoTerm;
        owner.seedCatalog();
    }

    // Membership check only. The rights and adult gates stay separate and are never bypassed.
    boolean membershipAllows(CommercePrincipal principal, String course) {
        var grants = owner.service.listEntitlements(principal);
        if ("open-sample".equals(course)) return true;
        if (!"vip-sample".equals(course)) return false;
        Instant at = owner.clock.now();
        return grants.stream().anyMatch(grant ->
            SKU.equals(grant.skuId()) && "PRO_MONTHLY".equals(grant.entitlementCode())
                && grant.status() == EntitlementStatus.ACTIVE && !at.isBefore(grant.activeFrom())
                && at.isBefore(grant.activeFrom().plus(term))
                && (grant.expiresAt() == null || at.isBefore(grant.expiresAt())));
    }

    private Batch batch(CommercePrincipal actor, String key) {
        policy.requireStaff(actor, "commerce:activation:write");
        if (key == null || !key.matches("[a-zA-Z0-9_-]{8,60}"))
            throw CommerceException.bad("BATCH_KEY_INVALID", "Choose a valid batch key");
        return new Batch(actor.tenantId(), actor.subjectId(), key);
    }

    synchronized List<CodeSummary> issue(CommercePrincipal actor, String key, int count, Instant until) {
        var batch = batch(actor, key);
        var previous = batches.get(batch);
        if (previous != null) {
            if (previous.size() != count || !previous.until().equals(until))
                throw CommerceException.conflict("BATCH_KEY_REUSED", "Another batch already used this key");
            return summary(actor, key);
        }
        if (count < 1 || count > 100) throw CommerceException.bad("BATCH_SIZE_INVALID", "Expected 1 to 100 codes");
        List<String> hashes = new ArrayList<>();
        for (int index = 0; index < count; index++) {
            var receipt = owner.service.issueActivationCode(actor,
                    new IssueActivationCode(SKU, until), "local.issue." + key + "." + index);
            String hash = owner.verifier.payloadHash(receipt.code());
            hashes.add(hash);
            inbox.put(hash, receipt.code());
        }
        batches.put(batch, new Issue(until, count, List.copyOf(hashes)));
        return summary(actor, key);
    }

    private List<String> find(CommercePrincipal actor, String key) {
        var issued = batches.get(batch(actor, key));
        if (issued == null) throw CommerceException.notFound("BATCH_MISSING", "Unknown batch");
        return issued.hashes();
    }

    synchronized String distribute(CommercePrincipal actor, String key, int index) {
        var hashes = find(actor, key);
        if (index < 0 || index >= hashes.size()) throw CommerceException.bad("BATCH_INDEX", "Unknown position");
        var hash = hashes.get(index);
        var code = current(actor, hash);
        if (code.status() != ActivationCodeStatus.AVAILABLE || !inbox.containsKey(hash))
            throw CommerceException.conflict("CODE_NOT_DISTRIBUTABLE", "Code already handed out or invalid");
        return inbox.remove(hash);
    }

    private ActivationCode current(CommercePrincipal actor, String hash) {
        var code = owner.store.findActivationCode(actor.tenantId(), hash).orElseThrow();
        if (code.status() == ActivationCodeStatus.AVAILABLE && !code.expiresAt().isAfter(owner.clock.now())) {
            code = code.expire(owner.clock.now());
            record(actor, code);
        }
        return code;
    }

    private void record(CommercePrincipal actor, ActivationCode code) {
        owner.store.saveActivationCode(code);
        inbox.remove(code.codeHash());
        owner.audit.append(new AuditPort.AuditRecord(UUID.randomUUID().toString(), actor.tenantId(),
                actor.subjectId(), "local.activation." + code.status(), "ACTIVATION_CODE",
                code.codeHash().substring(0, 12), code.status().name(), owner.clock.now(), Map.of()));
    }

    synchronized List<CodeSummary> summary(CommercePrincipal actor, String key) {
        return find(actor, key).stream().map(hash -> {
            var code = current(actor, hash);
            return new CodeSummary(hash.substring(0, 12), code.status(), code.expiresAt());
        }).toList();
    }

    synchronized void revokeAvailable(CommercePrincipal actor, String key) {
        // Serialize with redemption on the same application instance.
        synchronized (owner.service) {
            for (String hash : find(actor, key)) {
                var code = current(actor, hash);
                if (code.status() == ActivationCodeStatus.AVAILABLE) record(actor, code.revoke(owner.clock.now()));
            }
        }
    }

    public static void main(String[] args) {
        LocalCommerceLab lab = new LocalCommerceLab(Duration.ofDays(30));
        var service = lab.owner.service;
        var buyer = user();
        String order = lab.owner.openOrder("order-key", "payment-key");
        boolean pending = lab.membershipAllows(buyer, "vip-sample");
        var paid = paymentCallback(lab.owner.sandbox, order, "pay-ok", AMOUNT, "SUCCESS");
        service.receivePaymentCallback(paid);
        boolean replay = service.receivePaymentCallback(paid).replayed();
        boolean active = lab.membershipAllows(buyer, "vip-sample");
        var refund = service.requestRefund(buyer, new RequestRefund(order, "LOCAL_DRILL"), "refund-key");
        service.receiveRefundCallback(refundCallback(lab.owner.sandbox, refund.refundId(), "refund-ok", AMOUNT, "SUCCESS"));
        var ledger = service.reconcileOrder(staff(), order);
        boolean revoked = !lab.membershipAllows(buyer, "vip-sample");
        lab.issue(staff(), "lab-batch", 2, NOW.plusSeconds(600));
        var code = new RedeemActivationCode(lab.distribute(staff(), "lab-batch", 0));
        service.redeemActivationCode(buyer, code, "redeem-key");
        lab.revokeAvailable(staff(), "lab-batch");
        var states = lab.summary(staff(), "lab-batch").stream().map(CodeSummary::state).toList();
        boolean activated = lab.membershipAllows(buyer, "vip-sample");
        lab.owner.clock.set(NOW.plus(Duration.ofDays(30)));
        boolean expired = !lab.membershipAllows(buyer, "vip-sample");
        if (pending || !replay || !active || !revoked || !activated || !expired
                || !states.equals(List.of(ActivationCodeStatus.REDEEMED, ActivationCodeStatus.REVOKED))
                || !"MATCH".equals(ledger.state()) || ledger.paidAmountMinor() != AMOUNT || ledger.refundedAmountMinor() != AMOUNT)
            throw new IllegalStateException("Local commerce check failed");
        System.out.printf(Locale.ROOT,
                "{\"provider\":\"SANDBOX\",\"storage\":\"memory\",\"paidMinor\":%d,\"refundedMinor\":%d," +
                "\"replay\":%b,\"purchaseGranted\":%b,\"refundRevoked\":%b,\"codeGranted\":%b,\"expired\":%b," +
                "\"reconciliation\":\"%s\",\"outbox\":%d,\"audit\":%d}%n",
                ledger.paidAmountMinor(), ledger.refundedAmountMinor(), replay, active, revoked, activated, expired,
                ledger.state(), lab.owner.outbox.events().size(), lab.owner.audit.records().size());
    }
}
