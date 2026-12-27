package com.englishflow.gamification.domain;

import com.englishflow.gamification.domain.LocalGrowthRules.Award;
import com.englishflow.gamification.domain.LocalGrowthRules.DailyTask;
import com.englishflow.gamification.domain.LocalGrowthRules.Milestone;
import com.englishflow.gamification.domain.LocalGrowthRules.View;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class LocalGameMissionsTest {
    private static final LocalDate WEDNESDAY=LocalDate.of(2026,12,23);
    private static Award win(LocalDate day,String code,boolean revoked) {
        return new Award(day+":"+code,day.toString(),code,LocalGrowthRules.AWARD,revoked);
    }
    private static View view(LocalDate day,List<Award> ledger) {
        return LocalGrowthRules.project(day,0,LocalGrowthRules.Profile.initial(),ledger,List.of());
    }

    @Test
    void emptyOwnerStartsAtZeroAndFourDayRotationIsDeterministicAndBalanced() {
        var seen=new HashMap<String,Integer>();
        for (int i=0;i<4;i++) {
            var date=WEDNESDAY.plusDays(i);
            var empty=view(date,List.of());
            var missions=empty.missions();
            assertEquals(date.toString(),missions.studyDay());
            assertEquals("LOCAL_GAME_TASKS_V1",missions.policy());
            assertEquals(3,missions.weeklyTarget());
            assertEquals(3,missions.daily().size());
            assertEquals(3,missions.daily().stream().map(DailyTask::gameCode).distinct().count());
            assertFalse(missions.daily().stream().anyMatch(DailyTask::completed));
            assertTrue(missions.achievements().stream().allMatch(row->!row.earned() && row.progress()==0));
            assertTrue(empty.badges().isEmpty());
            assertEquals(0,empty.activeDays());
            assertEquals(0,empty.xp());
            assertEquals(missions,view(date,List.of()).missions());
            missions.daily().forEach(task->seen.merge(task.gameCode(),1,Integer::sum));
        }
        assertEquals(4,seen.size());
        StudyChallenge.CODES.forEach(code->assertEquals(3,seen.get(code)));
        assertEquals(view(WEDNESDAY,List.of()).missions().daily(),view(WEDNESDAY.plusDays(4),List.of()).missions().daily());
    }

    @Test
    void midnightInBeijingResetsTheDayAndMondayResetsTheWeekWithoutUndoingMilestones() {
        var midnight=Instant.parse("2026-12-27T16:00:00Z");
        var sunday=midnight.minusMillis(1).atZone(LocalGrowthRules.ZONE).toLocalDate();
        var monday=midnight.atZone(LocalGrowthRules.ZONE).toLocalDate();
        assertEquals(LocalDate.of(2026,12,27),sunday);
        assertEquals(sunday.plusDays(1),monday);
        var ledger=new ArrayList<Award>();
        for (String code:StudyChallenge.CODES) ledger.add(win(sunday,code,false));
        ledger.add(win(sunday.minusDays(1),StudyChallenge.CODES.getFirst(),false));
        ledger.add(win(sunday.minusDays(2),StudyChallenge.CODES.getFirst(),false));
        var before=view(sunday,ledger);
        assertEquals(3,before.activeDays());
        assertTrue(before.missions().daily().stream().allMatch(DailyTask::completed));
        assertEquals(List.of("FIRST","ALL_FOUR","THREE_DAYS"),before.badges());
        var after=view(monday,ledger);
        assertEquals(0,after.activeDays());
        assertEquals(0,after.thisWeek());
        assertEquals(monday.toString(),after.weekStart());
        assertFalse(after.missions().daily().stream().anyMatch(DailyTask::completed));
        assertEquals(before.badges(),after.badges());
        assertEquals(6*LocalGrowthRules.AWARD,after.xp());
    }

    @Test
    void revokingTheOnlyWinForTodayRecalculatesDayWeekAndBadgesWithoutASecondCredit() {
        var today=view(WEDNESDAY,List.of()).missions().daily().getFirst().gameCode();
        var other=StudyChallenge.CODES.stream().filter(code->!code.equals(today)).toList();
        var ledger=new ArrayList<Award>();
        ledger.add(win(WEDNESDAY.minusDays(2),other.get(0),false));
        ledger.add(win(WEDNESDAY.minusDays(1),other.get(1),false));
        ledger.add(win(WEDNESDAY.minusDays(1),other.get(2),false));
        ledger.add(win(WEDNESDAY,today,false));
        var total=view(WEDNESDAY,ledger);
        assertTrue(total.missions().daily().getFirst().completed());
        assertTrue(total.missions().achievements().stream().allMatch(Milestone::earned));
        assertEquals(3,total.activeDays());
        assertEquals(4*LocalGrowthRules.AWARD,total.xp());
        ledger.set(3,win(WEDNESDAY,today,true));
        var changed=view(WEDNESDAY,ledger);
        assertFalse(changed.missions().daily().getFirst().completed());
        assertEquals(2,changed.activeDays());
        assertEquals(List.of("FIRST"),changed.badges());
        assertEquals(List.of(1,3,2),changed.missions().achievements().stream().map(Milestone::progress).toList());
        assertEquals(3*LocalGrowthRules.AWARD,changed.xp());
        ledger.add(win(WEDNESDAY,today,false));
        assertThrows(IllegalArgumentException.class,()->view(WEDNESDAY,ledger));
    }

    @Test
    void progressUsesTheWholeCreditedLedgerBeforeTrimmingTwentyRecentRows() {
        var ledger=new ArrayList<Award>();
        for (int i=0;i<25;i++) ledger.add(win(WEDNESDAY.minusDays(i),StudyChallenge.CODES.getFirst(),false));
        for (String code:StudyChallenge.CODES.subList(1,4)) ledger.add(win(WEDNESDAY.minusDays(26),code,false));
        var result=view(WEDNESDAY,ledger);
        assertEquals(20,result.awards().size());
        assertEquals(1,result.awards().stream().map(Award::gameCode).distinct().count());
        assertEquals(List.of(1,4,3),result.missions().achievements().stream().map(Milestone::progress).toList());
        assertEquals(List.of("FIRST","ALL_FOUR","THREE_DAYS"),result.badges());
    }
}
