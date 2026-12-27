package com.englishflow.learning.domain;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Objects;

/** BC-048/051. All dates, stages and eligibility are server derived.
 * This workflow is separate from vocabulary SRS and global mastery. */
public final class RepairSchedule {
    public static final String RULE = "P1_MISTAKE_REPAIR_V1";

    private RepairSchedule() {}

    public enum Stage { IMMEDIATE_REPAIR, D1, D7 }
    public enum Workflow { REVIEW_QUEUE, LEARNING, DELAY_VERIFY_D1, DELAY_VERIFY_D7, MASTERED, REOPENED }
    public enum Availability { ACTIVE, WAITING_FOR_CONTENT, BLOCKED_BY_RIGHTS }

    public record Calendar(String timezoneId, List<Integer> weeklyStudyDays) {
        public Calendar {
            ZoneId.of(timezoneId);
            weeklyStudyDays = List.copyOf(weeklyStudyDays);
            if (weeklyStudyDays.isEmpty() || weeklyStudyDays.stream().anyMatch(day -> day < 1 || day > 7)
                    || weeklyStudyDays.stream().distinct().count() != weeklyStudyDays.size()) {
                throw new IllegalArgumentException("invalid configured study days");
            }
        }

        public Due dueAfter(Instant acceptedAt, Stage nextStage) {
            int days = switch (nextStage) {
                case D1 -> 1;
                case D7 -> 7;
                default -> throw new IllegalArgumentException("only delayed checks have a due date");
            };
            var zone = ZoneId.of(timezoneId);
            var source = acceptedAt.atZone(zone);
            var nominal = source.toLocalDate().plusDays(days);
            var scheduled = nominal;
            while (!weeklyStudyDays.contains(scheduled.getDayOfWeek().getValue())) scheduled = scheduled.plusDays(1);
            var dueAt = Sm2Scheduler.resolveLocalTime(scheduled.atTime(source.toLocalTime()), zone);
            return new Due(nominal, scheduled, dueAt);
        }
    }

    public record Due(LocalDate nominalDueLocalDate, LocalDate scheduledDueLocalDate, Instant dueAt) {
        public Due {
            Objects.requireNonNull(dueAt);
            if (scheduledDueLocalDate.isBefore(nominalDueLocalDate)) {
                throw new IllegalArgumentException("shifted verification cannot precede the nominal date");
            }
        }
    }

    /** Evidence is supplied only from successful owner-verified, same-pin,
     * same-cycle settlements. A completed legacy repair has no such snapshot. */
    public record Progress(Workflow state, Stage stage, Calendar calendar, Due due, long version) {
        public Progress {
            Objects.requireNonNull(state);
            Objects.requireNonNull(stage);
            Objects.requireNonNull(calendar);
            boolean pending = state == Workflow.DELAY_VERIFY_D1 || state == Workflow.DELAY_VERIFY_D7;
            Stage expected = switch (state) {
                case DELAY_VERIFY_D1 -> Stage.D1;
                case DELAY_VERIFY_D7, MASTERED -> Stage.D7;
                default -> Stage.IMMEDIATE_REPAIR;
            };
            if (version < 1 || expected != stage || pending != (due != null)) {
                throw new IllegalArgumentException("invalid verification snapshot");
            }
        }

        public boolean isDue(Instant now) {
            return state != Workflow.MASTERED && (due == null || !now.isBefore(due.dueAt()));
        }

        public Progress open(Instant now) {
            if (!isDue(now)) throw new IllegalStateException("verification is not due");
            return stage == Stage.IMMEDIATE_REPAIR
                    ? new Progress(Workflow.LEARNING, stage, calendar, null, version) : this;
        }

        /** Only FULL/3 or ZERO/0 is accepted by the verified one-question
         * assessment loop. Three qualifying dates therefore score exactly 100. */
        public Progress settle(String scoreBucket, Instant now, List<LocalDate> priorPasses) {
            if (!isDue(now) || stage == Stage.IMMEDIATE_REPAIR && state != Workflow.LEARNING) {
                throw new IllegalStateException("verification not opened or not yet due");
            }
            if (!"FULL".equals(scoreBucket) && !"ZERO".equals(scoreBucket)) {
                throw new IllegalArgumentException("unknown verified outcome");
            }
            if ("ZERO".equals(scoreBucket)) {
                return restart(stage == Stage.IMMEDIATE_REPAIR ? Workflow.REVIEW_QUEUE : Workflow.REOPENED);
            }
            return switch (stage) {
                case IMMEDIATE_REPAIR -> new Progress(Workflow.DELAY_VERIFY_D1, Stage.D1, calendar,
                        calendar.dueAfter(now, Stage.D1), version + 1);
                case D1 -> new Progress(Workflow.DELAY_VERIFY_D7, Stage.D7, calendar,
                        calendar.dueAfter(now, Stage.D7), version + 1);
                case D7 -> {
                    LocalDate today = now.atZone(ZoneId.of(calendar.timezoneId())).toLocalDate();
                    boolean eligible = priorPasses.size() == 2 && priorPasses.get(0).isBefore(priorPasses.get(1))
                            && priorPasses.get(1).isBefore(today);
                    yield eligible ? new Progress(Workflow.MASTERED, Stage.D7, calendar, null, version + 1)
                            : restart(Workflow.REOPENED);
                }
            };
        }

        private Progress restart(Workflow next) {
            return new Progress(next, Stage.IMMEDIATE_REPAIR, calendar, null, version + 1);
        }
    }
}
