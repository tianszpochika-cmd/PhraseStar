package com.englishflow.analytics.domain;

import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import static com.englishflow.analytics.domain.StudyIntervals.*;

/**
 * L30 offline aggregate from approved, pseudonymous facts. It does not register new event
 * definitions or write analytics tables. Callers must provide a complete assignment snapshot
 * and a common, server-derived exclusive watermark for all contributing sources.
 */
public final class DailyActivityMetrics {
    private DailyActivityMetrics() { }

    public record Assignment(Subject subject, UUID taskRef, LocalDate assignedFor, Instant completedAt) {
        public Assignment {
            Objects.requireNonNull(subject);
            Objects.requireNonNull(taskRef);
            Objects.requireNonNull(assignedFor);
            if (completedAt != null && completedAt.atZone(BEIJING).toLocalDate().isBefore(assignedFor)) {
                throw AnalyticsDomainException.rejected(AnalyticsErrorCode.PAYLOAD_VALUE_INVALID,
                        "completion precedes assignment");
            }
        }
    }

    private record AssignedKey(Subject subject, UUID taskRef) { }

    public record Ratio(long numerator, long denominator) {
        public Ratio {
            if (numerator < 0 || denominator < numerator) throw new IllegalArgumentException("invalid fraction");
        }
        public OptionalDouble fraction() {
            return denominator == 0 ? OptionalDouble.empty() : OptionalDouble.of(numerator / (double) denominator);
        }
    }

    public record Snapshot(TenantScope tenant, LocalDate day, Instant watermark, long active,
                           long studyMillis, Ratio completion, Optional<Ratio> dayOne, Optional<Ratio> daySeven) {
        /** Only counts leave the calculator. Preserve both parts of each fraction for independent checks. */
        public List<MetricProjection> projections() {
            var values = new LinkedHashMap<String, Long>();
            values.put("active", active);
            values.put("study_ms", studyMillis);
            values.put("scheduled", completion.denominator());
            values.put("completed", completion.numerator());
            dayOne.ifPresent(r -> values.put("returning_d1", r.numerator()));
            daySeven.ifPresent(r -> values.put("returning_d7", r.numerator()));
            String source = AnalyticsHash.sha256(day + "|" + watermark + "|" + values);
            return values.entrySet().stream().map(entry -> {
                var key = new MetricProjectionKey(tenant, "local.activity." + entry.getKey(),
                        "local.activity.v1", day, "all");
                var delta = new MetricDelta(tenant, key.metricId(), key.metricVersion(),
                        key.dimensionKey(), 1, entry.getValue(), watermark, source);
                return MetricProjection.empty(key, watermark).apply(delta, watermark);
            }).toList();
        }
    }

    private static boolean completed(Assignment task, LocalDate day, Instant watermark) {
        return task.completedAt() != null && task.completedAt().isBefore(watermark)
                && task.completedAt().atZone(BEIJING).toLocalDate().equals(day);
    }

    private static Optional<Ratio> retention(TenantScope tenant, Set<Subject> cohort, LocalDate date,
            Instant watermark, Collection<Window> windows, Collection<Assignment> assignments) {
        if (watermark.isBefore(date.plusDays(1).atStartOfDay(BEIJING).toInstant())) return Optional.empty();
        var active = new HashSet<>(bySubject(tenant, date, watermark, windows).keySet());
        for (var task : assignments) if (completed(task, date, watermark)) active.add(task.subject());
        active.retainAll(cohort);
        return Optional.of(new Ratio(active.size(), cohort.size()));
    }

    public static Snapshot calculate(TenantScope tenant, LocalDate day, Instant watermark,
                                     Collection<Window> windows, Collection<Assignment> assignments) {
        if (watermark.isBefore(day.plusDays(1).atStartOfDay(BEIJING).toInstant())) {
            throw AnalyticsDomainException.rejected(AnalyticsErrorCode.RECOMPUTE_RANGE_INVALID,
                    "base learning day has not closed");
        }
        var unique = new HashMap<AssignedKey, Assignment>();
        for (var task : assignments) {
            if (!task.subject().tenant().equals(tenant)) {
                throw AnalyticsDomainException.rejected(AnalyticsErrorCode.TENANT_SCOPE_INVALID,
                        "mixed assignment tenants");
            }
            var previous = unique.putIfAbsent(new AssignedKey(task.subject(), task.taskRef()), task);
            if (previous != null && !previous.equals(task)) {
                throw AnalyticsDomainException.rejected(AnalyticsErrorCode.DEDUPE_PAYLOAD_CONFLICT,
                        "ambiguous assignment snapshot");
            }
        }
        var byLearner = bySubject(tenant, day, watermark, windows);
        var active = new HashSet<>(byLearner.keySet());
        long scheduled = 0, done = 0;
        for (var task : unique.values()) {
            boolean completed = completed(task, day, watermark);
            if (completed) active.add(task.subject());
            if (day.equals(task.assignedFor())) {
                scheduled++;
                if (completed) done++;
            }
        }
        return new Snapshot(tenant, day, watermark, active.size(),
                byLearner.values().stream().reduce(0L, Math::addExact), new Ratio(done, scheduled),
                retention(tenant, active, day.plusDays(1), watermark, windows, unique.values()),
                retention(tenant, active, day.plusDays(7), watermark, windows, unique.values()));
    }
}
