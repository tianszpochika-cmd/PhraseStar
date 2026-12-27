package com.englishflow.learning.domain;

import org.junit.jupiter.api.Test;
import java.time.Instant;
import java.util.*;
import static com.englishflow.learning.domain.DailyAllocation.*;
import static com.englishflow.learning.domain.DailyAllocation.Priority.*;
import static org.junit.jupiter.api.Assertions.*;

class DailyAllocationTest {
    static final Instant NOW = Instant.parse("2026-12-24T04:00:00Z");

    static Candidate item(String id, Priority tier, int minutes, Instant due) {
        return new Candidate(id,tier,minutes,due,0,0,null,tier.name());
    }

    @Test void normalSplitAndNoEarlyReviewOrOptionalCharge() {
        var review = item("r",SRS_OVERDUE_OR_DUE,6,NOW);
        var goal = item("g",GOAL_CRITICAL,6,null);
        var extra = item("m",NEW_CORE,3,null);
        var pool = List.of(extra,item("future",SRS_OVERDUE_OR_DUE,1,NOW.plusSeconds(1)),
                item("game",OPTIONAL,1,null),goal,review);
        var plan = allocate(15,NOW,pool);
        assertEquals(List.of(review,goal,extra), plan.today());
        assertEquals(15,plan.usedMinutes());
        assertEquals(plan,allocate(15,NOW,pool.reversed()));
        assertThrows(IllegalArgumentException.class, () -> allocate(10,NOW,pool));
        assertThrows(IllegalArgumentException.class, () -> allocate(15,NOW,List.of(review,review)));
    }

    @Test void lateReviewsStayDueAndACatchUpDayStillHasAGoal() {
        var backlog = new ArrayList<Candidate>();
        backlog.add(item("target",GOAL_CRITICAL,1,null));
        for (int i=0; i<12; ++i) backlog.add(item("old"+i,SRS_OVERDUE_OR_DUE,1,NOW.minusSeconds(i)));
        backlog.add(item("verify",DELAY_VERIFICATION_DUE,1,NOW));
        var plan = allocate(5,NOW,backlog);
        assertTrue(plan.catchUp());
        assertEquals(5,plan.catchUpDays());
        assertEquals(3,plan.reviewLimit());
        assertEquals(List.of("verify","old11","old10","target"),plan.today().stream().map(Candidate::id).toList());
        assertEquals(10,plan.deferred().size());
        assertEquals(NOW.minusSeconds(9),plan.deferred().getFirst().dueAt());
    }

    @Test void noDebtReturnsReservedTimeToLearning() {
        var pool = List.of(item("x",GOAL_CRITICAL,2,null),item("y",GOAL_CRITICAL,2,null),
                item("rotation",NEW_CORE,1,null));
        assertEquals(5,allocate(5,NOW,pool).usedMinutes());
        assertEquals(0,allocate(5,NOW,List.of()).usedMinutes());
    }

    @Test void catchUpRetainsOneLightGoalEvenWhenSeveralWouldFit() {
        var pool = new ArrayList<Candidate>();
        for (int i=0; i<13; i++) pool.add(item("due"+i,SRS_OVERDUE_OR_DUE,1,NOW));
        pool.add(item("second",GOAL_CRITICAL,1,null));
        pool.add(item("first",GOAL_CRITICAL,1,null));
        var result = allocate(15,NOW,pool);
        assertTrue(result.catchUp());
        assertEquals(List.of("first"), result.today().stream()
                .filter(row -> row.priority()==GOAL_CRITICAL).map(Candidate::id).toList());
    }
}
