package com.englishflow.iam.domain;

import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.Objects;
import java.util.Set;

/**
 * Gives one account, named only in server configuration, what a single platform administrator needs:
 * read every console page, and write, simple-review and publish content. The person registers the
 * account first and keeps its password; this class never creates accounts.
 *
 * <p>IAM policy control and manual recovery approval are left out: both need a second person.</p>
 */
public final class PlatformAdminGrantService {
    public static final Set<String> PERMISSIONS = Set.of(
            "admin.dashboard.read", "admin.content.read", "admin.content.write", "admin.content.publish",
            "content:write", "content:publish", "admin.learner.read", "admin.commerce.read",
            "admin.audit.read", "admin.release.read", "admin.moderation.read", "admin.risk.read",
            "admin.support.read", "support.ticket.read", "support.ticket.manage",
            "admin.recovery.read", "iam.policy.read");

    public enum Outcome { NOT_CONFIGURED, ACCOUNT_MISSING, ALREADY_GRANTED, GRANTED }

    private final AccountStore accounts;
    private final AuditFactPort audit;
    private final Clock clock;
    private final IamTransactionRunner transactions;

    public PlatformAdminGrantService(AccountStore accounts, AuditFactPort audit, Clock clock,
                                     IamTransactionRunner transactions) {
        this.accounts = Objects.requireNonNull(accounts, "accounts");
        this.audit = Objects.requireNonNull(audit, "audit");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.transactions = Objects.requireNonNull(transactions, "transactions");
    }

    public Outcome grant(String identifier) {
        if (identifier == null || identifier.isBlank()) return Outcome.NOT_CONFIGURED;
        return transactions.execute(() -> grantWithinTransaction(identifier));
    }

    private Outcome grantWithinTransaction(String identifier) {
        AccountRecord current = accounts.findByIdentifier(identifier).orElse(null);
        if (current == null || current.status() == AccountStatus.DISABLED
                || current.status() == AccountStatus.DELETED) return Outcome.ACCOUNT_MISSING;
        if (current.permissions().containsAll(PERMISSIONS)) return Outcome.ALREADY_GRANTED;
        Set<String> permissions = new LinkedHashSet<>(current.permissions());
        permissions.addAll(PERMISSIONS);
        try {
            audit.append(AuditDecision.of("iam.platform_admin.granted.v1", IamDecisionCode.POLICY_ACTIVATED,
                    true, TenantScope.derive(current.principalId()), Instant.now(clock),
                    Set.of("platform.admin"), Set.of()));
        } catch (RuntimeException exception) {
            throw new IamPolicyException(IamDecisionCode.AUDIT_UNAVAILABLE, "iam.audit.unavailable");
        }
        accounts.replace(current.withPermissions(permissions));
        return Outcome.GRANTED;
    }
}
