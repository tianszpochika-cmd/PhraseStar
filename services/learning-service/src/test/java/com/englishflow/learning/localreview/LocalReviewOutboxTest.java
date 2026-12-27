package com.englishflow.learning.localreview;

import com.englishflow.learning.localreview.LocalReviewOutbox.Access;
import com.englishflow.learning.localreview.LocalReviewWire.Payload;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class LocalReviewOutboxTest {
    private static final Instant DUE=Instant.parse("2026-12-28T03:00:00Z");
    private static final String OWNER="11111111-1111-1111-1111-111111111111";
    private static final String QUEUE="rq_"+"a".repeat(32);
    private static final String SOURCE="c".repeat(64);
    private static final Payload D1=new Payload("platform",OWNER,QUEUE,2,"D1",DUE,SOURCE);

    @Test
    void aCompletedRoundIsStaleEvenIfTheNextRoundIsNotYetDue() {
        var nextWeek=new Payload("platform",OWNER,QUEUE,3,"D7",DUE.plus(7,ChronoUnit.DAYS),"d".repeat(64));
        assertEquals("STALE",LocalReviewOutbox.checkState(D1,nextWeek,DUE,()->fail("wrong round")));
        assertEquals("STALE",LocalReviewOutbox.checkState(D1,nextWeek,nextWeek.dueAt(),()->fail("wrong round")));
        assertEquals("NOT_DUE",LocalReviewOutbox.checkState(nextWeek,nextWeek,DUE,()->fail("too early")));
        assertEquals("ACTIVE",LocalReviewOutbox.checkState(nextWeek,nextWeek,nextWeek.dueAt(),()->Access.ACTIVE));
    }

    @Test
    void recheckBindsOwnerQueueVersionStageDeadlineAndSourceBeforeAuthorization() {
        for (Payload changed : new Payload[]{
                new Payload("platform","22222222-2222-2222-2222-222222222222",QUEUE,2,"D1",DUE,SOURCE),
                new Payload("platform",OWNER,"rq_"+"b".repeat(32),2,"D1",DUE,SOURCE),
                new Payload("platform",OWNER,QUEUE,3,"D1",DUE,SOURCE),
                new Payload("platform",OWNER,QUEUE,2,"D7",DUE,SOURCE),
                new Payload("platform",OWNER,QUEUE,2,"D1",DUE.plusSeconds(60),SOURCE),
                new Payload("platform",OWNER,QUEUE,2,"D1",DUE,"d".repeat(64))}) {
            assertEquals("STALE",LocalReviewOutbox.checkState(D1,changed,DUE,()->fail("unbound candidate")));
        }
    }

    @Test
    void currentRoundRetainsStrictNotDueAndAllEligibilityOutcomes() {
        for (Payload expected : new Payload[]{null,D1}) {
            assertEquals("NOT_DUE",LocalReviewOutbox.checkState(expected,D1,DUE.minusNanos(1),()->fail("too early")));
            for (Access result : Access.values()) {
                assertEquals(result.name(),LocalReviewOutbox.checkState(expected,D1,DUE,()->result));
            }
            assertThrows(IllegalStateException.class,()->LocalReviewOutbox.checkState(expected,D1,DUE,
                    ()->{ throw new IllegalStateException("unavailable"); }));
        }
    }
}
