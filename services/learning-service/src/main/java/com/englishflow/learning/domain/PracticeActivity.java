package com.englishflow.learning.domain;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Collection;
import java.util.Comparator;

/** P1_SESSION_V1: the only timestamps are accepted server times. Never interpolate across
 * an offline transition, an unobserved heartbeat gap, or a closed foreground gate. */
public final class PracticeActivity {
    public static final String POLICY = "P1_SESSION_V1";
    public static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");
    public static final int MAX_GAP_SECONDS = 15;
    private static final int IDLE_SECONDS = 60;

    private PracticeActivity() {}

    public enum Kind { INTERACTION, HEARTBEAT, BLUR, PAUSE, OFFLINE, STOP }

    public record Decision(Kind kind, long acceptedMs, Long interactionMs, int creditedSeconds) {
        public Window window() {
            long end = acceptedMs - Math.floorMod(acceptedMs, 1000L);
            return new Window(end - creditedSeconds * 1000L, end);
        }
    }

    public record Window(long fromMs, long toMs) {
        public Window {
            if (toMs < fromMs) throw new IllegalArgumentException("reversed time window");
        }
    }

    public static Decision decide(Decision previous, Kind kind, Instant now) {
        return decide(previous, kind, now, false);
    }

    /** A lost reply is looked up before calling this method. If the original
     * request never arrived, there is no trusted foreground interval to credit. */
    public static Decision decide(Decision previous, Kind kind, Instant now, boolean recover) {
        long at = now.toEpochMilli();
        if (previous == null) {
            if (kind != Kind.INTERACTION) throw new IllegalArgumentException("an interaction is required");
            return new Decision(kind, at, recover ? null : Long.valueOf(at), 0);
        }
        if (previous.kind == Kind.STOP || previous.acceptedMs > at)
            throw new IllegalArgumentException("closed or out of order");
        if (recover) return new Decision(kind, at, null, 0);
        long gap = at - previous.acceptedMs;
        boolean eligible = previous.interactionMs != null && kind != Kind.OFFLINE
                && gap <= MAX_GAP_SECONDS * 1000L && at - previous.interactionMs <= IDLE_SECONDS * 1000L;
        Long focus = switch (kind) {
            case INTERACTION -> Long.valueOf(at);
            case HEARTBEAT -> eligible ? previous.interactionMs : null;
            default -> null;
        };
        // Round down; only whole observed seconds count. Never add a quota estimate.
        return new Decision(kind, at, focus, eligible ? Math.toIntExact(gap / 1000L) : 0);
    }

    /** Union half-open credited intervals before aggregating multiple tabs and devices. */
    public static long seconds(Collection<Window> windows, LocalDate start, LocalDate end) {
        long from = start.atStartOfDay(ZONE).toInstant().toEpochMilli();
        long until = end.atStartOfDay(ZONE).toInstant().toEpochMilli();
        if (until <= from) throw new IllegalArgumentException("invalid calendar period");
        long watermark = from;
        long total = 0;
        for (Window window : windows.stream().sorted(Comparator.comparingLong(Window::fromMs)).toList()) {
            long upper = Math.min(until, window.toMs);
            long lower = Math.max(watermark, window.fromMs);
            if (upper <= lower) continue;
            total += upper - lower;
            watermark = upper;
        }
        return total / 1000;
    }
}
