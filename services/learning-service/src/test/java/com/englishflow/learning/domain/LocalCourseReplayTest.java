package com.englishflow.learning.domain;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import static com.englishflow.learning.domain.DailyAllocation.*;
import static com.englishflow.learning.domain.DailyAllocation.Priority.*;
import static org.junit.jupiter.api.Assertions.*;

/** Replays synthetic answers and the current editorial order, with no database or learner writes. */
@EnabledIfSystemProperty(named="local.course.preview", matches=".+")
class LocalCourseReplayTest {
    @Test void replayAllDurations() throws Exception {
        var lessons = Files.readAllLines(Path.of(System.getProperty("local.course.preview")));
        assertEquals(90, lessons.size());
        for (int budget : List.of(5,15,30,45)) {
            var scope = LearningTenantScope.forPhaseOne("prn_localcourse0000001",budget);
            var started = LocalDate.parse("2026-12-01").atTime(9,0).atZone(ZoneId.of("Asia/Shanghai"));
            var states = new LinkedHashMap<String,SrsState>();
            var used = new HashSet<String>();
            int reviewCount = 0, catchUp = 0, maxDeferred = 0;
            for (int index = 0; index < lessons.size(); index++) {
                var row = lessons.get(index).split("\\t");
                var now = started.plusDays(index).toInstant();
                assertTrue(used.add(row[0]));
                var candidates = new ArrayList<Candidate>();
                var byId = new HashMap<String,Long>();
                for (var entry : states.entrySet()) {
                    var state = entry.getValue();
                    candidates.add(new Candidate(entry.getKey(), SRS_OVERDUE_OR_DUE, 1, state.dueAt(),
                            state.lapseCount(), 1, state.lastReviewedAt(), "DUE_TODAY"));
                }
                int words = budget == 5 ? 1 : budget == 15 ? 3 : 5;
                for (int i = 1; i <= words; i++) {
                    String word = row[i];
                    assertFalse(states.containsKey(word));
                    byId.put(word,index*10L+i);
                    candidates.add(new Candidate(word,GOAL_CRITICAL,1,null,0,2,null,"GOAL_WORD"));
                }
                // One light grammar task also lets a short plan progress without adding new review debt.
                candidates.add(new Candidate(row[6],GOAL_CRITICAL,1,null,0,3,null,"GOAL_GRAMMAR"));
                candidates.add(new Candidate(row[7],NEW_CORE,1,null,0,1,null,"SKILL_ROTATION"));
                var plan = allocate(budget,now,candidates);
                assertEquals(plan,allocate(budget,now,candidates.reversed()));
                assertTrue(plan.usedMinutes() <= budget);
                assertTrue(plan.today().stream().anyMatch(c -> c.priority() == GOAL_CRITICAL));
                if (plan.catchUp()) catchUp++;
                maxDeferred = Math.max(maxDeferred,plan.deferred().size());
                for (var candidate : plan.today()) {
                    if (candidate.review()) reviewCount++;
                    String id = candidate.id();
                    var state = states.get(id);
                    if (state == null && byId.containsKey(id)) {
                        long key = byId.get(id);
                        state = SrsState.newState(key,scope,LearningItemType.VOCAB,1,key,1,"Asia/Shanghai",now);
                    }
                    if (state == null) continue;
                    assertFalse(state.dueAt().isAfter(now));
                    int grade = (state.itemId()+index)%11==0 ? 0 : 3;
                    var score = Sm2Scheduler.review(state,grade,ReviewConfidence.CERTAIN,now);
                    if (grade == 0) assertEquals(1,score.intervalDays());
                    states.put(id,state.apply(score));
                }
                if (index==13 || index==29 || index==89) {
                    assertTrue(reviewCount>0);
                    System.out.printf("COURSE minutes=%d days=%d units=%d newWords=%d reviews=%d catchUpDays=%d maxDeferred=%d%n",
                            budget,index+1,used.size(),states.size(),reviewCount,catchUp,maxDeferred);
                }
            }
        }
    }
}
