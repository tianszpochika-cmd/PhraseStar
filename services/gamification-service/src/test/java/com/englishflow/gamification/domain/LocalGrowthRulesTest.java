package com.englishflow.gamification.domain;

import com.englishflow.gamification.domain.LocalGrowthRules.Award;
import com.englishflow.gamification.domain.LocalGrowthRules.Profile;
import com.englishflow.gamification.domain.LocalGrowthRules.Rank;
import java.time.LocalDate;
import java.util.List;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class LocalGrowthRulesTest {
    private static final LocalDate TODAY = LocalDate.parse("2026-12-22");
    private static final Profile PILOT = new Profile("PILOT","ORBIT","2026-12-21","P-A1B2C3D4E5F6");
    private static final Rank SELF = new Rank(PILOT.alias(),60,true);

    private Award award(int daysAgo, int mode, boolean revoked) {
        String code = StudyChallenge.CODES.get(mode);
        String day = TODAY.minusDays(daysAgo).toString();
        return new Award(day + ":" + code, day, code, 30, revoked);
    }

    @Test
    void projectionsUseMondayAndCountEachDayOnce() {
        var ledger = List.of(award(0,0,false),award(1,1,false),award(2,2,false),award(2,3,false));
        var view = LocalGrowthRules.project(TODAY,4,PILOT,ledger,List.of(SELF));
        assertEquals(120,view.xp());
        assertEquals(2,view.level());
        assertEquals(3,view.streak());
        assertEquals(3,view.best());
        assertEquals(60,view.thisWeek());
        assertEquals(2,view.activeDays());
        assertEquals("2026-12-21",view.weekStart());
        assertEquals(List.of("SENTENCE_TRAIN"), view.today());
        assertEquals(List.of("FIRST","ALL_FOUR","THREE_DAYS"),view.badges());
        assertEquals("PILOT",view.outfit());
        assertEquals("ORBIT",view.room());
        assertEquals(List.of(SELF),view.ranking());
    }

    @Test
    void reversalKeepsTheReceiptButRemovesCreditAndLockedSelections() {
        var ledger = List.of(award(0,0,true),award(1,1,false),award(2,2,false),award(2,3,true));
        var view = LocalGrowthRules.project(TODAY,5,PILOT,ledger,List.of());
        assertEquals(4,view.awards().size());
        assertTrue(view.awards().getFirst().revoked());
        assertEquals(60,view.xp());
        assertEquals(2,view.streak());
        assertEquals(30,view.thisWeek());
        assertTrue(view.today().isEmpty());
        assertEquals(List.of("FIRST"),view.badges());
        assertEquals("STARTER",view.outfit());
        assertEquals("DESK",view.room());
        assertTrue(LocalGrowthRules.unlocked(view.outfits(),"RANGER",30));
        assertFalse(LocalGrowthRules.unlocked(view.outfits(),"RANGER",29));
        assertFalse(LocalGrowthRules.unlocked(view.rooms(),"RANGER",120));
    }

    @Test
    void enrollmentIsExplicitAndExpiresOnTheNextMonday() {
        var entries = List.of(award(0,2,false));
        var off = LocalGrowthRules.project(TODAY,0,Profile.initial(),entries,List.of(SELF));
        assertFalse(off.joined());
        assertTrue(off.ranking().isEmpty());
        var next = LocalGrowthRules.project(TODAY.plusDays(6),1,PILOT,entries,List.of(SELF));
        assertFalse(next.joined());
        assertTrue(next.ranking().isEmpty());
        assertEquals(0,next.streak());
        assertEquals(1,next.best());
        assertEquals(0,next.thisWeek());
        var malformed = new Profile("STARTER","DESK","2026-12-21","principal-id");
        assertFalse(malformed.joined(TODAY.minusDays(1)));
    }

    @Test
    void auditWindowDoesNotTruncateTheXpCalculation() {
        var ledger = IntStream.range(0,24).mapToObj(n -> award(n,0,false)).toList();
        var view = LocalGrowthRules.project(TODAY,0,Profile.initial(),ledger,List.of());
        assertEquals(720,view.xp());
        assertEquals(24,view.streak());
        assertEquals(20,view.awards().size());
    }

    @Test
    void rejectInvalidAwardsAndDuplicatedOrFutureDays() {
        assertThrows(IllegalArgumentException.class, () -> new Award("invalid",TODAY.toString(),"WORD_MATCH",99,false));
        assertThrows(IllegalArgumentException.class, () -> LocalGrowthRules.project(TODAY,0,PILOT,
                List.of(award(0,1,false),award(0,1,true)),List.of()));
        assertThrows(IllegalArgumentException.class, () -> LocalGrowthRules.project(TODAY,0,PILOT,
                List.of(award(-1,1,false)),List.of()));
    }
}
