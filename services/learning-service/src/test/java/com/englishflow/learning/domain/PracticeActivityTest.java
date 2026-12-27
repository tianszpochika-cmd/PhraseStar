package com.englishflow.learning.domain;

import static com.englishflow.learning.domain.PracticeActivity.*;
import static com.englishflow.learning.domain.PracticeActivity.Kind.*;
import static org.junit.jupiter.api.Assertions.*;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;

class PracticeActivityTest {
    private static final Instant START = Instant.parse("2026-12-26T15:59:55.300Z");
    private static final LocalDate DAY = LocalDate.of(2026, 12, 26);

    @Test
    void reconnectNeverCreatesTimeEvenInsideTheFifteenSecondWindow() {
        var start = decide(null, INTERACTION, START);
        assertNull(decide(null, INTERACTION, START, true).interactionMs());
        for (Kind kind : Kind.values()) {
            var recovered = decide(start, kind, START.plusSeconds(9), true);
            assertEquals(0, recovered.creditedSeconds());
            assertNull(recovered.interactionMs());
            if (kind == STOP) {
                assertThrows(IllegalArgumentException.class, () -> decide(recovered, INTERACTION, START.plusSeconds(10), true));
            } else {
                assertEquals(0, decide(recovered, INTERACTION, START.plusSeconds(10)).creditedSeconds());
            }
        }
    }

    @Test
    void noTimeFromAnOpenPageOrAClosedGate() {
        assertThrows(IllegalArgumentException.class, () -> decide(null, HEARTBEAT, START));
        var start = decide(null, INTERACTION, START);
        assertEquals(0, start.creditedSeconds());
        for (Kind interrupt : List.of(BLUR, PAUSE, OFFLINE)) {
            var closed = decide(start, interrupt, START.plusMillis(3600));
            assertEquals(interrupt == OFFLINE ? 0 : 3, closed.creditedSeconds());
            assertEquals(0, decide(closed, HEARTBEAT, START.plusSeconds(5)).creditedSeconds());
            var resume = decide(closed, INTERACTION, START.plusSeconds(10));
            assertEquals(0, resume.creditedSeconds());
            assertEquals(2, decide(resume, STOP, START.plusSeconds(12)).creditedSeconds());
        }
        var end = decide(start, STOP, START.plusSeconds(4));
        assertThrows(IllegalArgumentException.class, () -> decide(end, INTERACTION, START.plusSeconds(5)));
        assertThrows(IllegalArgumentException.class, () -> decide(start, BLUR, START.minusMillis(1)));
    }

    @Test
    void idleAndSleepCannotRestartWithoutInteraction() {
        var first = decide(null, INTERACTION, START);
        var gap = decide(first, HEARTBEAT, START.plusMillis(15001));
        assertEquals(0, gap.creditedSeconds());
        assertEquals(0, decide(gap, HEARTBEAT, START.plusSeconds(20)).creditedSeconds());
        var last = first;
        for (int i = 1; i <= 4; i++) {
            last = decide(last, HEARTBEAT, START.plusSeconds(15L * i));
            assertEquals(15, last.creditedSeconds());
        }
        assertEquals(0, decide(last, HEARTBEAT, START.plusSeconds(61)).creditedSeconds());
    }

    @Test
    void duplicateOverlappingDevicesSplitAtBeijingMidnight() {
        var one = decide(decide(null, INTERACTION, START), HEARTBEAT, START.plusSeconds(9)).window();
        var two = decide(decide(null, INTERACTION, START.plusSeconds(3)), STOP, START.plusSeconds(12)).window();
        var windows = List.of(two, one, two);
        assertEquals(5, seconds(windows, DAY, DAY.plusDays(1)));
        assertEquals(7, seconds(windows, DAY.plusDays(1), DAY.plusDays(2)));
        assertEquals(12, seconds(windows, DAY, DAY.plusDays(2)));
    }

    @Test
    void sharePreviewTracksTimeWithoutCountingAdditionalAttempts() {
        var original = LearningPeriodReport.compose("learner", "DAILY", DAY, DAY.plusDays(1), List.of(
                new LearningPeriodReport.Activity("test", START, "NEW", true, null, "ACTIVE")), START);
        var updated = LearningPeriodReport.withStudyTime(original, 8);
        assertEquals(8000L, updated.get("activeMillis"));
        assertEquals(1, updated.get("newItems"));
        assertNotEquals(original.get("digest"), updated.get("digest"));
        assertNotEquals(LearningPeriodReport.previewDigest(original), LearningPeriodReport.previewDigest(updated));
        assertNull(original.get("activeMillis"));
    }
}
