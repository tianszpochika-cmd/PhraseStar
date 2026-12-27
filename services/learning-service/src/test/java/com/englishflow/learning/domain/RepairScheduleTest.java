package com.englishflow.learning.domain;

import com.englishflow.learning.domain.RepairSchedule.Calendar;
import com.englishflow.learning.domain.RepairSchedule.Progress;
import com.englishflow.learning.domain.RepairSchedule.Stage;
import com.englishflow.learning.domain.RepairSchedule.Workflow;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class RepairScheduleTest {
    private static final Instant FRIDAY = Instant.parse("2026-12-25T04:20:00Z");
    private static final Calendar STUDY = new Calendar("Asia/Shanghai", List.of(1, 3, 5));

    private static Progress open() {
        return new Progress(Workflow.REVIEW_QUEUE, Stage.IMMEDIATE_REPAIR, STUDY, null, 1).open(FRIDAY);
    }

    @Test
    void firstConfiguredDayThenSevenDaysAfterTheActualLatePass() {
        var d1 = open().settle("FULL", FRIDAY, List.of());
        assertEquals(Workflow.DELAY_VERIFY_D1, d1.state());
        assertEquals(LocalDate.parse("2026-12-26"), d1.due().nominalDueLocalDate());
        assertEquals(LocalDate.parse("2026-12-28"), d1.due().scheduledDueLocalDate());
        assertEquals(Instant.parse("2026-12-28T04:20:00Z"), d1.due().dueAt());
        Instant early = d1.due().dueAt().minusNanos(1);
        assertThrows(IllegalStateException.class, () -> d1.open(early));
        assertThrows(IllegalStateException.class, () -> d1.settle("FULL", early, List.of()));
        var late = Instant.parse("2026-12-29T08:30:00Z");
        var d7 = d1.open(late).settle("FULL", late, List.of());
        assertEquals(Workflow.DELAY_VERIFY_D7, d7.state());
        assertEquals(LocalDate.parse("2027-01-05"), d7.due().nominalDueLocalDate());
        assertEquals(LocalDate.parse("2027-01-06"), d7.due().scheduledDueLocalDate());
        assertEquals(Instant.parse("2027-01-06T08:30:00Z"), d7.due().dueAt());
        assertFalse(d7.isDue(d7.due().dueAt().minusSeconds(1)));
        var completed = d7.settle("FULL", d7.due().dueAt(),
                List.of(LocalDate.parse("2026-12-25"), LocalDate.parse("2026-12-29")));
        assertEquals(Workflow.MASTERED, completed.state());
        assertFalse(completed.isDue(d7.due().dueAt().plusSeconds(1)));
        assertNull(completed.due());
        assertEquals(4L, completed.version());
    }

    @Test
    void delayedFailureAndInsufficientOrRepeatedEvidenceReopenTheOriginalRepair() {
        assertEquals(Workflow.REVIEW_QUEUE, open().settle("ZERO", FRIDAY, List.of()).state());
        var d1 = open().settle("FULL", FRIDAY, List.of());
        var retry = d1.settle("ZERO", d1.due().dueAt(), List.of());
        assertEquals(Workflow.REOPENED, retry.state());
        assertEquals(Workflow.LEARNING, retry.open(d1.due().dueAt()).state());
        var d7 = d1.settle("FULL", d1.due().dueAt(), List.of());
        var now = d7.due().dueAt();
        assertEquals(Workflow.REOPENED, d7.settle("ZERO", now, List.of()).state());
        assertEquals(Workflow.REOPENED, d7.settle("FULL", now, List.of()).state());
        var sameDate = LocalDate.parse("2026-12-25");
        assertEquals(Workflow.REOPENED, d7.settle("FULL", now, List.of(sameDate, sameDate)).state());
        assertThrows(IllegalArgumentException.class, () -> d7.settle("PASSED", now, List.of()));
    }

    @Test
    void weeklyCalendarAndDstFollowTheServerTimePolicy() {
        assertThrows(IllegalArgumentException.class, () -> new Calendar("UTC", List.of()));
        assertThrows(IllegalArgumentException.class, () -> new Calendar("UTC", List.of(1, 1)));
        var calendar = new Calendar("America/New_York", List.of(7));
        assertEquals(Instant.parse("2026-03-08T07:00:00Z"),
                calendar.dueAfter(Instant.parse("2026-03-07T07:30:00Z"), Stage.D1).dueAt());
        assertEquals(Instant.parse("2026-11-01T05:30:00Z"),
                calendar.dueAfter(Instant.parse("2026-10-31T05:30:00Z"), Stage.D1).dueAt());
    }
}
