package com.englishflow.analytics.domain;

import com.englishflow.analytics.adapter.memory.InMemoryAnalyticsProjectionStore;
import com.englishflow.analytics.application.AnalyticsQueryService;
import com.englishflow.analytics.security.AnalyticsPrincipalResolver;
import com.englishflow.analytics.web.AnalyticsController;

import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import static com.englishflow.analytics.domain.DailyActivityMetrics.*;
import static com.englishflow.analytics.domain.StudyIntervals.*;
import static org.junit.jupiter.api.Assertions.*;

class DailyActivityMetricsTest {
    private final TenantScope tenant = new TenantScope("platform");
    private final Subject a = new Subject(tenant, AnalyticsHash.sha256("fixture-a"));
    private final Subject b = new Subject(tenant, AnalyticsHash.sha256("fixture-b"));
    private final Subject c = new Subject(tenant, AnalyticsHash.sha256("fixture-c"));
    private final Subject d = new Subject(tenant, AnalyticsHash.sha256("fixture-d"));
    private final LocalDate day = LocalDate.of(2026, 12, 25);
    private final Instant start = day.atStartOfDay(BEIJING).toInstant();
    private final Instant cutoff = day.plusDays(8).atStartOfDay(BEIJING).toInstant();

    private Snapshot sample(Instant watermark) {
        var completed = new Assignment(b, UUID.randomUUID(), day, start.plusSeconds(12));
        return calculate(tenant, day, watermark, List.of(
                new Window(a, start.minusSeconds(10), start.plusSeconds(20)),
                new Window(a, start.plusSeconds(10), start.plusSeconds(30)),
                new Window(c, start.plusSeconds(5), start.plusSeconds(18)),
                new Window(d, start.plusSeconds(90_000), start.plusSeconds(90_010)),
                new Window(a, cutoff.minusSeconds(20), cutoff.plusSeconds(6))),
                List.of(completed, completed, new Assignment(c, UUID.randomUUID(), day, null),
                        new Assignment(a, UUID.randomUUID(), day, start.plusSeconds(86_400)),
                        new Assignment(c, UUID.randomUUID(), day.plusDays(7), cutoff.minusSeconds(30))));
    }

    @Test void uniqueUsersAndAssignedTasksHaveDifferentDenominators() {
        var report = sample(cutoff);
        // A and C timed study, B completed a task. D started the next day and never joins this cohort.
        assertEquals(3, report.active());
        assertEquals(43_000, report.studyMillis());
        assertEquals(new Ratio(1, 3), report.completion());
        assertEquals(new Ratio(1, 3), report.dayOne().orElseThrow());
        assertEquals(new Ratio(2, 3), report.daySeven().orElseThrow());
        assertEquals(cutoff, report.watermark());
    }

    @Test void noDenominatorAndUnfinishedObservationWindowsAreDistinct() {
        var empty = calculate(tenant, day, cutoff, List.of(), List.of());
        assertEquals(0, empty.active());
        assertTrue(empty.completion().fraction().isEmpty());
        assertTrue(empty.dayOne().orElseThrow().fraction().isEmpty());
        var partial = sample(cutoff.minusMillis(1));
        assertTrue(partial.dayOne().isPresent());
        assertTrue(partial.daySeven().isEmpty());
        assertEquals(5, partial.projections().size());
        assertThrows(AnalyticsDomainException.class, () -> sample(start.plusSeconds(4)));
    }

    @Test void inconsistentOrForeignTaskSnapshotsAreRejected() {
        var task = new Assignment(a, UUID.randomUUID(), day, null);
        var mismatch = new Assignment(a, task.taskRef(), day, start);
        assertThrows(AnalyticsDomainException.class, () -> calculate(tenant, day, cutoff, List.of(), List.of(task, mismatch)));
        assertThrows(AnalyticsDomainException.class, () ->
                calculate(new TenantScope("other"), day, cutoff, List.of(), List.of(task)));
    }

    @Test void aggregateReplacementIsRepeatableAndOnlyReadableByAuthorizedTenant() {
        var store = new InMemoryAnalyticsProjectionStore();
        var report = sample(cutoff);
        report.projections().forEach(store::replaceProjection);
        report.projections().forEach(store::replaceProjection);
        var controller = new AnalyticsController(null, new AnalyticsQueryService(store), null, new AnalyticsPrincipalResolver());
        var request = new MockHttpServletRequest("GET", "/internal/v1/analytics/metrics");
        String date = day.toString();
        Object rows = controller.query(caller("platform", true), null, null, date, date, request).get("data");
        assertEquals(6, ((List<?>) rows).size());
        assertFalse(rows.toString().contains(a.digest()));
        assertEquals(List.of(), store.query(new AnalyticsQuery(new TenantScope("other"), List.of(), day, day, null)));
        assertEquals(AnalyticsErrorCode.FORBIDDEN, assertThrows(AnalyticsDomainException.class, () ->
                controller.query(caller("other", true), null, null, date, date, request)).code());
        assertEquals(AnalyticsErrorCode.FORBIDDEN, assertThrows(AnalyticsDomainException.class, () ->
                controller.query(caller("platform", false), null, null, date, date, request)).code());
    }

    private JwtAuthenticationToken caller(String scope, boolean permitted) {
        Jwt jwt = Jwt.withTokenValue("fixture-only").header("alg", "RS256").subject("synthetic-staff")
                .issuedAt(start).expiresAt(cutoff).claim("tenant_id", scope)
                .claim("permissions", permitted ? List.of("analytics.read") : List.of()).build();
        return new JwtAuthenticationToken(jwt, Set.of(), jwt.getSubject());
    }
}
