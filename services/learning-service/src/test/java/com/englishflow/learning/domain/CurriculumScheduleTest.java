package com.englishflow.learning.domain;

import com.englishflow.learning.domain.CurriculumSchedule.Day;
import com.englishflow.learning.domain.CurriculumSchedule.History;
import com.englishflow.learning.domain.CurriculumSchedule.Level;
import com.englishflow.learning.domain.CurriculumSchedule.Seed;
import com.englishflow.learning.domain.CurriculumSchedule.Skill;
import com.englishflow.learning.domain.CurriculumSchedule.State;
import com.englishflow.learning.domain.CurriculumSchedule.Task;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import static org.junit.jupiter.api.Assertions.*;

class CurriculumScheduleTest {
    private static final Instant START = Instant.parse("2026-01-01T16:00:00Z");
    private static final String SUBJECT = "prn_curriculum_student_001";
    private static final List<Seed> POOL = pool();

    private static List<Seed> pool() {
        var seeds = new ArrayList<Seed>();
        for (int lesson = 0; lesson < 90; lesson++) {
            String course = "lab.practice.unit." + lesson;
            for (int i = 0; i < 7; i++) {
                var skill = i < 5 ? Skill.VOCABULARY : i == 5 ? Skill.BASIC_GRAMMAR : Skill.READING;
                seeds.add(new Seed(String.valueOf(61000001 + lesson * 100 + i * 3), course + ".skill." + i,
                        course, lesson + 2L, skill, Level.values()[lesson % 3], lesson * 100 + i + 1));
            }
        }
        return List.copyOf(seeds);
    }

    private static Day today(String subject, String goal, Level level, List<Seed> pool, List<History> history,
                             List<State> states) {
        return CurriculumSchedule.plan(subject, goal, level, 15, START, START.plusSeconds(1), pool, history, states);
    }

    private static History attempt(Task task, Instant start, Instant settled, boolean missed) {
        var seed = task.seed();
        return new History(seed.id(), seed.itemCode(), seed.course(), seed.version(), seed.skill(),
                task.revision(), start, settled, missed);
    }

    @Test
    void levelGoalAndPriorMistakesSelectAnEligibleSkillWithoutReorderingPrerequisites() {
        var first = today(SUBJECT, "foundation", Level.A1, POOL, List.of(), List.of());
        assertEquals(Skill.VOCABULARY, first.ready().getFirst().seed().skill());
        assertEquals(3, first.ready().stream().map(t -> t.seed().skill()).distinct().count());
        assertTrue(first.ready().stream().allMatch(t -> t.seed().course().equals("lab.practice.unit.0")));
        var sorted = new ArrayList<>(POOL);
        Collections.reverse(sorted);
        assertEquals(first, today(SUBJECT, "foundation", Level.A1, sorted, List.of(), List.of()));
        assertNotEquals(first, today(SUBJECT + "b", "foundation", Level.A1, POOL, List.of(), List.of()));
        var other = today(SUBJECT, "college_cet", Level.A2, POOL, List.of(), List.of());
        assertEquals(Skill.BASIC_GRAMMAR, other.ready().getFirst().seed().skill());
        assertTrue(other.ready().stream().allMatch(t -> t.seed().level() == Level.A2));
        var advanced = today(SUBJECT, "workplace_daily", Level.C1, POOL, List.of(), List.of());
        assertEquals(Level.B1, advanced.ready().getFirst().seed().level());
        var missed = attempt(advanced.ready().getFirst(), START.minusSeconds(180), START.minusSeconds(60), true);
        var weak = today(SUBJECT, "foundation", Level.A1, POOL, List.of(missed), List.of());
        assertEquals(Skill.READING, weak.ready().getFirst().seed().skill());
    }

    @Test
    void withdrawnReplacedAndAmbiguousContentCannotRetargetAnOpenAssignment() {
        var current = today(SUBJECT, "college_cet", Level.A1, POOL, List.of(), List.of()).ready().getFirst();
        History open = attempt(current, START, null, false);
        assertEquals(current, today(SUBJECT, "foundation", Level.A1, POOL, List.of(open), List.of()).ready().getFirst());
        var empty = today(SUBJECT, "foundation", Level.A1, List.of(), List.of(open), List.of());
        assertTrue(empty.ready().isEmpty());
        assertFalse(empty.hasContent());
        var seed = current.seed();
        Seed replacement = new Seed("981", seed.itemCode(), seed.course(), seed.version() + 1, seed.skill(), seed.level(), 1);
        assertTrue(today(SUBJECT, "foundation", Level.A1, List.of(replacement), List.of(open), List.of()).ready().isEmpty());
        assertThrows(IllegalArgumentException.class, () -> today(SUBJECT, "foundation", Level.A1,
                List.of(seed, replacement), List.of(), List.of()));
    }

    @Test
    void recoveryPrecedesOverdueReviewsAndTheOriginalDueInstantSurvivesDeferral() {
        var active = today(SUBJECT, "college_cet", Level.A1, POOL, List.of(), List.of()).ready().getFirst();
        List<State> states = POOL.stream().limit(5).map(seed -> new State(seed.id(), seed.course(), seed.version(),
                1, "LEARNING", START.minusSeconds(60))).toList();
        var day = today(SUBJECT, "foundation", Level.A1, POOL, List.of(attempt(active, START, null, false)), states);
        assertEquals(active, day.ready().getFirst());
        assertEquals(3, day.ready().size());
        assertEquals(3, day.deferred().size());
        assertTrue(day.deferred().stream().allMatch(t -> t.due().equals(START.minusSeconds(60))));
    }

    @ParameterizedTest
    @ValueSource(ints = {5, 15, 30, 45})
    void ninetyDaysNeverAllocateAnUnscheduledRepeatOrExceedTheDailyBudget(int quota) {
        var history = new ArrayList<History>();
        var states = new HashMap<String, State>();
        Set<String> firstVisits = new HashSet<>();
        var scope = LearningTenantScope.forPhaseOne(SUBJECT, 1);
        Map<String, SrsState> srs = new HashMap<>();
        int reviews = 0;
        for (int d = 0; d < 90; d++) {
            Instant day = START.plus(d, ChronoUnit.DAYS);
            Instant now = day.plusSeconds(600);
            Day schedule = CurriculumSchedule.plan(SUBJECT, "foundation", Level.A1, quota, day, now,
                    POOL, history, List.copyOf(states.values()));
            assertFalse(schedule.ready().isEmpty(), "day " + d);
            assertEquals(quota / 5, schedule.ready().size());
            Set<String> assigned = new HashSet<>();
            for (Task task : schedule.ready()) {
                var seed = task.seed();
                assertTrue(assigned.add(seed.id()));
                if (task.revision() == 1) {
                    assertTrue(firstVisits.add(seed.itemCode()));
                } else {
                    assertTrue(firstVisits.contains(seed.itemCode()));
                    assertFalse(states.get(seed.id()).due().isAfter(now));
                    reviews++;
                }
                boolean missed = (d + assigned.size()) % 11 == 0;
                history.add(attempt(task, now, now, missed));
                if (seed.skill() == Skill.VOCABULARY) {
                    long id = Long.parseLong(seed.id());
                    SrsState state = srs.computeIfAbsent(seed.id(), key -> SrsState.newState(id, scope,
                            LearningItemType.VOCAB, 1, id, seed.version(), "Asia/Shanghai", now));
                    var after = state.apply(Sm2Scheduler.review(state, missed ? 0 : 3, ReviewConfidence.CERTAIN, now));
                    srs.put(seed.id(), after);
                    states.put(seed.id(), new State(seed.id(), seed.course(), seed.version(), task.revision(),
                            after.stage().name(), after.dueAt()));
                }
                var next = CurriculumSchedule.plan(SUBJECT, "foundation", Level.A1, quota, day, now,
                        POOL, history, List.copyOf(states.values()));
                assertEquals(schedule.ready().stream().filter(t -> !assigned.contains(t.seed().id())).toList(),
                        next.ready(), "same-day owner reads must preserve other offers");
                assertEquals(assigned.size(), next.completed());
            }
            if (d == 13 || d == 29 || d == 89) assertTrue(firstVisits.size() > 3);
        }
        assertTrue(reviews > 0);
        assertTrue(firstVisits.size() >= 15);
        System.out.printf("curriculum schedule quota=%d days=90 fresh=%d reviews=%d%n", quota, firstVisits.size(), reviews);
    }
}
