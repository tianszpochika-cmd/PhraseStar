package com.englishflow.analytics.domain;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import static com.englishflow.analytics.domain.StudyIntervals.*;
import static com.englishflow.analytics.domain.StudyIntervals.Kind.*;
import static org.junit.jupiter.api.Assertions.*;

class StudyIntervalsTest {
    private final TenantScope tenant = new TenantScope("platform");
    private final Subject learner = new Subject(tenant, AnalyticsHash.sha256("demo.a"));
    private final LocalDate day = LocalDate.of(2026, 12, 25);
    private final Instant midnight = day.plusDays(1).atStartOfDay(BEIJING).toInstant();

    private Signal tick(int seq, Kind kind) {
        return new Signal(seq, midnight.plusSeconds(seq - 1), kind);
    }

    @Test void pauseAndFocusAreIndependentAndOnlyConfirmedTimeAccrues() {
        var events = List.of(tick(1, START_FOREGROUND), tick(2, PAUSE), tick(3, BLUR),
                tick(4, RESUME), tick(5, FOCUS), tick(6, BLUR), tick(7, PAUSE), tick(8, FOCUS),
                tick(9, RESUME), tick(10, HEARTBEAT));
        assertEquals(List.of(
                new Window(learner, midnight, midnight.plusSeconds(1)),
                new Window(learner, midnight.plusSeconds(4), midnight.plusSeconds(5)),
                new Window(learner, midnight.plusSeconds(8), midnight.plusSeconds(9))
        ), confirmed(learner, events));
        assertTrue(confirmed(learner, List.of(tick(1, START_FOREGROUND))).isEmpty());
    }

    @Test void offlineReorderingDeduplicatesButConflictingFactsFailClosed() {
        var started = tick(1, START_FOREGROUND);
        var stop = tick(2, STOP);
        assertEquals(confirmed(learner, List.of(started, stop)), confirmed(learner, List.of(stop, started, stop)));
        assertEquals(AnalyticsErrorCode.DEDUPE_PAYLOAD_CONFLICT, assertThrows(AnalyticsDomainException.class, () ->
                confirmed(learner, List.of(started, stop, tick(2, BLUR)))).code());
        assertThrows(AnalyticsDomainException.class, () -> confirmed(learner, List.of(started, tick(3, STOP))));
        assertThrows(AnalyticsDomainException.class, () -> confirmed(learner, List.of(started, stop, tick(3, FOCUS))));
        assertThrows(AnalyticsDomainException.class, () ->
                confirmed(learner, List.of(started, new Signal(2, midnight.minusSeconds(1), STOP))));
    }

    @Test void overlapIsMergedPerSubjectAcrossTabsAndSplitAtBeijingMidnight() {
        var other = new Subject(tenant, AnalyticsHash.sha256("demo.b"));
        var spanning = new Window(learner, midnight.minusSeconds(10), midnight.plusSeconds(10));
        var overlap = new Window(learner, midnight.minusSeconds(5), midnight.plusSeconds(15));
        var parallel = new Window(other, midnight.minusSeconds(3), midnight.plusSeconds(1));
        var windows = List.of(overlap, spanning, parallel, overlap);
        assertEquals(13_000, dailyMillis(tenant, day, midnight.plusSeconds(60), windows));
        assertEquals(16_000, dailyMillis(tenant, day.plusDays(1), midnight.plusSeconds(60), windows));
        assertEquals(6_000, dailyMillis(tenant, day.plusDays(1), midnight.plusSeconds(5), windows));
        assertEquals(0, dailyMillis(tenant, day.plusDays(1), midnight, windows));
    }

    @Test void subMillisecondPrecisionDoesNotDropTimeBeforeMerging() {
        var windows = IntStream.range(0, 10).mapToObj(i -> new Window(learner,
                midnight.plusNanos(i * 100_000L), midnight.plusNanos((i + 1) * 100_000L))).toList();
        assertEquals(1, dailyMillis(tenant, day.plusDays(1), midnight.plusSeconds(1), windows));
    }

    @Test void rawIdentityAndTenantMismatchCannotEnterTiming() {
        assertEquals(AnalyticsErrorCode.RAW_PII_REJECTED, assertThrows(AnalyticsDomainException.class,
                () -> new Subject(tenant, "test@example.invalid")).code());
        assertFalse(learner.toString().contains(learner.digest()));
        var window = new Window(learner, midnight.minusSeconds(5), midnight);
        assertThrows(AnalyticsDomainException.class, () ->
                dailyMillis(new TenantScope("other"), day, midnight, List.of(window)));
        assertThrows(AnalyticsDomainException.class, () -> new Window(learner, midnight, midnight));
    }
}
