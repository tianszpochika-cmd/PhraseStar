package com.englishflow.iam;

import com.englishflow.iam.domain.AccountRecord;
import com.englishflow.iam.domain.AccountStatus;
import com.englishflow.iam.domain.AuditDecision;
import com.englishflow.iam.domain.IamPolicyException;
import com.englishflow.iam.domain.IamTransactionRunner;
import com.englishflow.iam.domain.InMemoryAccountStore;
import com.englishflow.iam.domain.PlatformAdminGrantService;
import com.englishflow.iam.domain.PlatformAdminGrantService.Outcome;
import com.englishflow.iam.domain.PrincipalId;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class PlatformAdminGrantServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-24T00:00:00Z");
    private static final Clock CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);
    private final InMemoryAccountStore accounts = new InMemoryAccountStore();
    private final List<AuditDecision> audits = new ArrayList<>();
    private final PlatformAdminGrantService grants =
            new PlatformAdminGrantService(accounts, audits::add, CLOCK, IamTransactionRunner.direct());

    @Test
    void grantsOnlyTheConfiguredExistingAccountAndOnlyOnce() {
        save("owner@example.com", AccountStatus.ACTIVE);
        save("learner@example.com", AccountStatus.ACTIVE);

        assertEquals(Outcome.NOT_CONFIGURED, grants.grant(" "));
        assertEquals(Outcome.ACCOUNT_MISSING, grants.grant("missing@example.com"));
        assertEquals(Outcome.GRANTED, grants.grant("Owner@Example.com"));
        assertEquals(Outcome.ALREADY_GRANTED, grants.grant("owner@example.com"));

        Set<String> granted = accounts.findByIdentifier("owner@example.com").orElseThrow().permissions();
        assertTrue(granted.contains("learning.plan.read"), "existing permissions stay");
        assertTrue(granted.containsAll(PlatformAdminGrantService.PERMISSIONS));
        assertTrue(granted.stream().noneMatch(p -> p.startsWith("iam.policy.") && !p.equals("iam.policy.read")));
        assertEquals(Set.of("learning.plan.read"),
                accounts.findByIdentifier("learner@example.com").orElseThrow().permissions());
        assertEquals(1, audits.size());
    }

    @Test
    void aDisabledAccountOrAFailedAuditGrantsNothing() {
        save("off@example.com", AccountStatus.DISABLED);
        assertEquals(Outcome.ACCOUNT_MISSING, grants.grant("off@example.com"));

        save("owner@example.com", AccountStatus.ACTIVE);
        PlatformAdminGrantService unaudited = new PlatformAdminGrantService(accounts,
                decision -> { throw new IllegalStateException("audit unavailable"); }, CLOCK, IamTransactionRunner.direct());
        assertThrows(IamPolicyException.class, () -> unaudited.grant("owner@example.com"));
        assertEquals(Set.of("learning.plan.read"),
                accounts.findByIdentifier("owner@example.com").orElseThrow().permissions());
    }

    private void save(String identifier, AccountStatus status) {
        accounts.save(new AccountRecord(PrincipalId.random(), identifier, "hash", Set.of("learner"),
                Set.of("learning.plan.read"), status, 0, null, NOW, NOW));
    }
}
