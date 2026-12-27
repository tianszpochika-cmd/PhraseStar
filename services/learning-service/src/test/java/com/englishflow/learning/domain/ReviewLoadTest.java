package com.englishflow.learning.domain;

import static com.englishflow.learning.domain.CurriculumSchedule.*;
import static org.junit.jupiter.api.Assertions.*;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;

class ReviewLoadTest {
    private static final Instant START=Instant.parse("2026-12-26T16:00:00Z");
    private static final Instant NOW=START.plusSeconds(43200);
    private static final List<Seed> POOL=new ArrayList<>();
    static {
        for (int i=1;i<=300;i++) POOL.add(new Seed(""+i,"item"+i,"lesson",1,
                i<=240?Skill.VOCABULARY:i<=270?Skill.BASIC_GRAMMAR:Skill.READING,Level.A1,i));
    }
    private static Day day(int minutes,List<State> states,MinuteSchedule.Snapshot pin) {
        return assemble("owner","foundation",Level.A1,minutes,START,NOW,POOL,
                List.of(),states,List.of(),Set.of(),true,pin);
    }
    private static List<State> queue(int due,int tomorrow) {
        var result=new ArrayList<State>();
        for(int i=0;i<due+tomorrow;i++) result.add(new State(POOL.get(i).id(),"lesson",1,1,"LEARNING",
                i<due ? START.minusSeconds(due-i) : START.plusSeconds(172799)));
        return result;
    }
    private static int newWords(Day day) {
        return (int)day.ready().stream().filter(t->t.revision()==1&&t.seed().skill()==Skill.VOCABULARY).count();
    }

    @Test void dayNinetyDoesNotDropAnyOfTheFortyFourOpeningReviewsOrAddAnotherWord() {
        var states=queue(44,0);
        var slate=day(45,states,null);
        var caps=slate.budget().snapshot().caps();
        assertEquals(88,caps.debt());
        assertEquals(32,caps.review());
        assertEquals(3,caps.days());
        assertEquals(28,slate.deferredCount());
        assertEquals(0,newWords(slate));
        assertTrue(slate.ready().stream().anyMatch(t->t.revision()==1));
        assertEquals(states.stream().limit(16).map(State::id).toList(),
                slate.ready().stream().filter(t->t.revision()>1).map(t->t.seed().id()).toList());
        assertEquals(states.stream().skip(16).map(State::due).toList(),slate.deferred().stream().map(Task::due).toList());
    }

    @Test void twoLanesShareRemainingHeadroomBeforeMidnightAndCannotRewriteAnExistingPin() {
        for (var minutes : List.of(15,30,45)) {
            int capacity=Math.ceilDiv(minutes*7,10)/2;
            var first=day(minutes,List.of(),null);
            assertTrue(newWords(first)>0);
            var tomorrow=queue(0,capacity);
            var limited=day(minutes,tomorrow,null);
            assertEquals(0,limited.budget().snapshot().caps().debt());
            assertEquals(0,newWords(limited));
            assertTrue(limited.ready().stream().allMatch(t->t.revision()==1));
            assertTrue(limited.budget().plannedMinutes()<=limited.budget().snapshot().caps().total());
            var otherId=tomorrow.stream().map(t->new State(""+(Integer.parseInt(t.id())+100),
                    t.course(),1,1,t.stage(),t.due())).toList();
            var restored=day(minutes,otherId,first.budget().snapshot());
            assertEquals(first,restored);
            var wrongPin=otherId.stream().map(t->new State(t.id(),t.course(),2,1,t.stage(),t.due())).toList();
            assertEquals(first,day(minutes,wrongPin,null));
            assertTrue(newWords(day(minutes,queue(0,capacity-1),null))<=1);
        }
    }

    @Test void fiveMinuteDayProtectsTomorrowButOneLaterCardDoesNotBlockFreshWordsForever() {
        assertEquals(0,newWords(day(5,queue(0,1),null)));
        var later=queue(0,3).stream().map(s->new State(s.id(),s.course(),s.version(),1,s.stage(),
                NOW.plusSeconds(2*86400L))).toList();
        assertEquals(1,newWords(day(5,later.subList(0,1),null)));
        assertEquals(0,newWords(day(5,later,null)));
    }

    @Test void continuousFiveMinuteCatchUpProtectsWordIntakeAndShowsWhyWithoutRewritingTheFirstDay() {
        var queue=queue(16,0);
        var first=day(5,queue,null);
        assertEquals(1,newWords(first));
        var yesterday=NOW.minusSeconds(86400);
        var recent=new History("1","item1","lesson",1,Skill.VOCABULARY,1,yesterday,yesterday,false);
        var next=assemble("owner","foundation",Level.A1,5,START,NOW,POOL,List.of(recent),
                queue,List.of(),Set.of(),true,null);
        assertEquals(0,newWords(next));
        assertEquals(2,next.ready().size());
        assertEquals(14,next.deferredCount());
        assertEquals(2,next.budget().snapshot().backlogRemainingAfterWindow());
        assertTrue(next.budget().snapshot().goalLightItemUnavailable());
        var pinned=assemble("owner","foundation",Level.A1,5,START,NOW,POOL,List.of(recent),
                queue,List.of(),Set.of(),true,first.budget().snapshot());
        assertEquals(first.budget(),pinned.budget());
    }

    @Test void evenOneDeferredReviewReservesSpaceBeforeTheCatchUpThreshold() {
        var day=day(45,queue(10,7),null);
        assertEquals(0,day.budget().snapshot().caps().days());
        assertEquals(1,day.deferredCount());
        assertEquals(0,newWords(day));
        assertTrue(day.ready().stream().anyMatch(t->t.revision()==1));
    }
}
