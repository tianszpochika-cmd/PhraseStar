package com.englishflow.analytics.domain;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.*;

/**
 * Pure L15 calculations over already accepted timing facts. No client timestamps are authorized
 * here. Intervals are half-open and never extend beyond the last confirmed signal.
 */
public final class StudyIntervals {
    public static final ZoneId BEIJING = ZoneId.of("Asia/Shanghai");

    private StudyIntervals() { }

    /** A tenant-scoped, irreversible reference from the trusted source, never a raw account. */
    public record Subject(TenantScope tenant, String digest) {
        public Subject {
            Objects.requireNonNull(tenant);
            if (digest == null || !digest.matches("[0-9a-f]{64}")) {
                throw AnalyticsDomainException.rejected(AnalyticsErrorCode.RAW_PII_REJECTED,
                        "study timing requires a pseudonymous subject");
            }
        }

        @Override public String toString() { return "Subject[redacted]"; }
    }

    public enum Kind { START_FOREGROUND, HEARTBEAT, PAUSE, RESUME, BLUR, FOCUS, STOP }

    /** Sequence is local to one recording session. Offline replays reuse their original sequence. */
    public record Signal(long sequence, Instant at, Kind kind) {
        public Signal {
            if (sequence < 1) throw invalid();
            Objects.requireNonNull(at);
            Objects.requireNonNull(kind);
        }
    }

    public record Window(Subject subject, Instant start, Instant end) {
        public Window {
            Objects.requireNonNull(subject);
            if (start == null || end == null || !end.isAfter(start)) throw invalid();
        }
    }

    private static AnalyticsDomainException invalid() {
        return AnalyticsDomainException.rejected(AnalyticsErrorCode.PAYLOAD_VALUE_INVALID,
                "invalid or incomplete study timeline");
    }

    /** Supply one device/session at a time. A gap requires replay of missing facts, never guessed time. */
    public static List<Window> confirmed(Subject subject, Collection<Signal> signals) {
        Objects.requireNonNull(subject);
        var ordered = new TreeMap<Long, Signal>();
        for (Signal signal : signals) {
            var duplicate = ordered.putIfAbsent(signal.sequence(), signal);
            if (duplicate != null && !duplicate.equals(signal)) {
                throw AnalyticsDomainException.rejected(AnalyticsErrorCode.DEDUPE_PAYLOAD_CONFLICT,
                        "study signal changed on replay");
            }
        }
        var windows = new ArrayList<Window>();
        boolean focused = false, playing = false, ended = false;
        long sequence = 0;
        Instant last = null;
        for (Signal signal : ordered.values()) {
            if (ended || signal.sequence() != ++sequence
                    || (last == null) != (signal.kind() == Kind.START_FOREGROUND)
                    || (last != null && signal.at().isBefore(last))) throw invalid();
            if (playing && focused && signal.at().isAfter(last)) {
                windows.add(new Window(subject, last, signal.at()));
            }
            switch (signal.kind()) {
                case START_FOREGROUND -> { focused = true; playing = true; }
                case HEARTBEAT -> { }
                case PAUSE -> playing = false;
                case RESUME -> playing = true;
                case BLUR -> focused = false;
                case FOCUS -> focused = true;
                case STOP -> ended = true;
            }
            last = signal.at();
        }
        return List.copyOf(windows);
    }

    /** Clipping each window at both local midnights splits cross-day intervals without double counting. */
    static Map<Subject, Long> bySubject(TenantScope tenant, LocalDate day, Instant watermark,
                                        Collection<Window> windows) {
        Instant from = day.atStartOfDay(BEIJING).toInstant();
        Instant midnight = day.plusDays(1).atStartOfDay(BEIJING).toInstant();
        Instant to = watermark.isBefore(midnight) ? watermark : midnight;
        var grouped = new HashMap<Subject, List<Window>>();
        for (Window w : windows) {
            if (!w.subject().tenant().equals(tenant)) {
                throw AnalyticsDomainException.rejected(AnalyticsErrorCode.TENANT_SCOPE_INVALID,
                        "mixed study window tenants");
            }
            Instant start = w.start().isBefore(from) ? from : w.start();
            Instant end = w.end().isAfter(to) ? to : w.end();
            if (start.isBefore(end)) {
                grouped.computeIfAbsent(w.subject(), ignored -> new ArrayList<>())
                        .add(new Window(w.subject(), start, end));
            }
        }
        var totals = new HashMap<Subject, Long>();
        grouped.forEach((subject, ranges) -> {
            ranges.sort(Comparator.comparing(Window::start));
            Instant cursor = from;
            Duration total = Duration.ZERO;
            for (Window w : ranges) {
                if (!w.end().isAfter(cursor)) continue;
                Instant start = w.start().isAfter(cursor) ? w.start() : cursor;
                total = total.plus(Duration.between(start, w.end()));
                cursor = w.end();
            }
            if (total.toMillis() > 0) totals.put(subject, total.toMillis());
        });
        return totals;
    }

    public static long dailyMillis(TenantScope tenant, LocalDate day, Instant watermark, Collection<Window> windows) {
        return bySubject(tenant, day, watermark, windows).values().stream().reduce(0L, Math::addExact);
    }
}
