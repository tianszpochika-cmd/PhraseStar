package com.englishflow.analytics.domain;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.time.DayOfWeek;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import static com.englishflow.analytics.domain.StudyIntervals.*;

/**
 * L15/L16/L30. Offline-only adapter for the local practice timer. It accepts no identity,
 * assignment or permission. All files in a run describe one anonymous trial participant.
 */
public final class LocalStudyTime {
    private static final TenantScope TRIAL = new TenantScope("local-study-fixture");
    private static final Subject ANONYMOUS = new Subject(TRIAL, AnalyticsHash.sha256("single-device-group"));
    private static final Duration CONFIRMATION_LIMIT = Duration.ofSeconds(15);

    private LocalStudyTime() { }

    private static List<Window> readSessions(BufferedReader in, Instant through) throws Exception {
        var windows = new ArrayList<Window>();
        var session = new ArrayList<Signal>();
        String line;
        while ((line = in.readLine()) != null) {
            if (line.isEmpty()) {
                if (session.isEmpty()) throw new IllegalArgumentException();
                for (var window : confirmed(ANONYMOUS, session)) {
                    // The foreground emitter confirms every 10s and pauses after a missed 15s deadline.
                    if (Duration.between(window.start(), window.end()).compareTo(CONFIRMATION_LIMIT) > 0)
                        throw new IllegalArgumentException();
                    windows.add(window);
                }
                session.clear();
                continue;
            }
            var parts = line.split("\t", -1);
            if (parts.length != 3) throw new IllegalArgumentException();
            var at = Instant.parse(parts[1]);
            if (at.isAfter(through)) throw new IllegalArgumentException();
            session.add(new Signal(Long.parseLong(parts[0]), at, Kind.valueOf(parts[2])));
        }
        if (!session.isEmpty()) throw new IllegalArgumentException();
        return List.copyOf(windows);
    }

    private static String returning(Optional<DailyActivityMetrics.Ratio> ratio) {
        return ratio.filter(r -> r.denominator() > 0).map(r -> Boolean.toString(r.numerator() > 0)).orElse("null");
    }

    private static String daily(LocalDate day, Instant through, List<Window> windows) {
        String prefix = "{\"day\":\"" + day + "\",\"studyMillis\":";
        if (through.isBefore(day.plusDays(1).atStartOfDay(BEIJING).toInstant())) {
            long millis = dailyMillis(TRIAL, day, through, windows);
            return prefix + millis + ",\"active\":" + (millis > 0)
                    + ",\"closed\":false,\"returnD1\":null,\"returnD7\":null}";
        }
        var report = DailyActivityMetrics.calculate(TRIAL, day, through, windows, List.of());
        return prefix + report.studyMillis() + ",\"active\":" + (report.active() > 0)
                + ",\"closed\":true,\"returnD1\":" + returning(report.dayOne())
                + ",\"returnD7\":" + returning(report.daySeven()) + "}";
    }

    public static void main(String[] args) {
        try (var in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            if (args.length != 2) throw new IllegalArgumentException();
            LocalDate day = LocalDate.parse(args[0]);
            Instant through = Instant.parse(args[1]);
            var windows = readSessions(in, through);
            LocalDate monday = day.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
            var results = new ArrayList<String>();
            for (int offset = 0; offset < 7; offset++) results.add(daily(monday.plusDays(offset), through, windows));
            System.out.println("[" + String.join(",", results) + "]");
        } catch (Exception invalid) {
            // No raw session data is echoed to logs.
            System.err.println("Invalid timing signals or a foreground interval exceeds 15 seconds.");
            System.exit(2);
        }
    }
}
