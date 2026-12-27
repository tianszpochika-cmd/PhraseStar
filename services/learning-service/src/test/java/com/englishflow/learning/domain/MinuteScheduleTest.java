package com.englishflow.learning.domain;

import com.englishflow.learning.domain.CurriculumSchedule.*;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class MinuteScheduleTest {
    private static final Instant START = Instant.parse("2026-12-25T16:00:00Z");
    private static final Instant NOW = START.plusSeconds(300);
    private static final List<Seed> POOL = new ArrayList<>();
    static {
        for (int n=1;n<=90;n++) {
            for (int i=1;i<=7;i++) {
                String id = String.valueOf(100*n+i);
                POOL.add(new Seed(id,"i"+id,"l"+n,n,
                        i<=5?Skill.VOCABULARY:i==6?Skill.BASIC_GRAMMAR:Skill.READING, Level.A1,100*n+i));
            }
        }
    }

    private static Day plan(int quota, List<Seed> seeds, List<History> history, List<State> states,
                            MinuteSchedule.Snapshot pin) {
        return CurriculumSchedule.assemble("test-owner","foundation",Level.A1,quota,START,NOW,
                seeds,history,states,List.of(),Set.of(),true,pin);
    }

    @Test
    void thresholdEqualityStaysNormalAndExcessProtectsGoal() {
        for (int minutes : List.of(5,15,30,45)) {
            int normal=minutes*2/5;
            var caps=MinuteSchedule.Caps.of(minutes,2*normal);
            assertEquals(0,caps.days());
            assertEquals(normal,caps.review());
            assertEquals(minutes,caps.review()+caps.goal()+caps.rotation());
            var more=MinuteSchedule.Caps.of(minutes,2*normal+1);
            assertEquals(Math.ceilDiv(minutes*7,10),more.review());
            assertEquals(Math.ceilDiv(minutes,5),more.goal());
            assertEquals(2,more.days());
            var heavy=MinuteSchedule.Caps.of(minutes,500);
            assertEquals(7,heavy.days());
            assertEquals(Math.ceilDiv(minutes*11,10),heavy.review()+heavy.goal()+heavy.rotation());
        }
    }

    @Test
    void smallDayHasNewMaterialEvenWithDebtAndNeverSplitsAnOversizeItem() {
        var states=POOL.stream().filter(s->s.skill()==Skill.VOCABULARY).limit(20)
                .map(s->new State(s.id(),s.course(),s.version(),1,"LEARNING",START)).toList();
        var day=plan(5,POOL,List.of(),states,null);
        var budget=day.budget();
        assertEquals(4,budget.snapshot().caps().review());
        assertEquals(2,day.ready().stream().filter(t->t.revision()>1).count());
        assertTrue(day.ready().stream().anyMatch(t->t.revision()==1));
        assertEquals(18,day.deferredCount());
        assertTrue(budget.snapshot().backlogRemainingAfterWindow()>0);
        var none=plan(5,POOL.stream().filter(s->s.skill()!=Skill.VOCABULARY
                || states.stream().anyMatch(st->st.id().equals(s.id()))).toList(),List.of(),states,null);
        assertTrue(none.budget().snapshot().goalLightItemUnavailable());
        assertEquals(2,none.ready().size());
    }

    @Test
    void fourBudgetsRunForNinetyDaysWithActualReviewIntervalsAndCrossDeviceRecovery() {
        for (int quota : List.of(5,15,30,45)) {
            var history = new ArrayList<History>();
            var states = new LinkedHashMap<String,State>();
            var srs = new HashMap<String,SrsState>();
            var scope = LearningTenantScope.forPhaseOne("prn_minute_budget_student_001", 1);
            var fresh = new HashSet<String>();
            var coverage = new EnumMap<Skill,Integer>(Skill.class);
            int repeats = 0;
            for (int index=0;index<90;index++) {
                Instant day = START.plusSeconds(86400L*index);
                Instant now = day.plusSeconds(36000);
                var slate = CurriculumSchedule.assemble("test-owner","foundation",Level.A1,quota,day,now,
                        POOL,history,List.copyOf(states.values()),List.of(),Set.of(),true,null);
                assertFalse(slate.ready().isEmpty(),"no activity for "+quota+" on day "+index);
                var budget = slate.budget();
                assertEquals(0,budget.usedMinutes());
                assertTrue(budget.plannedMinutes()<=budget.snapshot().caps().total());
                assertEquals(slate.ready().size(),budget.snapshot().selected().size());
                int used=0;
                for (Task task:slate.ready()) {
                    var seed=task.seed();
                    if (task.revision()==1) {
                        assertTrue(fresh.add(seed.itemCode()),"repeated new item");
                        coverage.merge(seed.skill(),1,Integer::sum);
                    }
                    else {
                        assertFalse(states.get(seed.id()).due().isAfter(now));
                        assertTrue(fresh.contains(seed.itemCode()));
                        repeats++;
                    }
                    boolean missed=(index+used)%11==0;
                    history.add(new History(seed.id(),seed.itemCode(),seed.course(),seed.version(),seed.skill(),
                            task.revision(),now,now,missed));
                    if (seed.skill()==Skill.VOCABULARY) {
                        long id=Long.parseLong(seed.id());
                        var initial=srs.computeIfAbsent(seed.id(),ignored->SrsState.newState(id,scope,
                                LearningItemType.VOCAB,1,id,seed.version(),"Asia/Shanghai",now));
                        var after=initial.apply(Sm2Scheduler.review(initial,missed?0:3,ReviewConfidence.CERTAIN,now));
                        srs.put(seed.id(),after);
                        states.put(seed.id(),new State(seed.id(),seed.course(),seed.version(),task.revision(),
                                after.stage().name(),after.dueAt()));
                    }
                    used+=budget.snapshot().selected().stream().filter(c->c.id().equals(seed.id()))
                            .findFirst().orElseThrow().estimatedMinutes();
                }
                var updated=CurriculumSchedule.assemble("test-owner","foundation",Level.A1,quota,day,now,
                        POOL,history,List.copyOf(states.values()),List.of(),Set.of(),true,budget.snapshot());
                assertEquals(used,updated.budget().usedMinutes());
                assertEquals(used,updated.budget().plannedMinutes());
                assertEquals(0,updated.availableCount(),"new assignment after the sealed day was complete");
            }
            assertTrue(repeats>0 && fresh.size()>3);
            System.out.printf("C4 quota=%d days=90 fresh=%d repeats=%d mix=%s%n",quota,fresh.size(),repeats,coverage);
            for (var skill:Skill.values()) assertTrue(coverage.getOrDefault(skill,0)>=3,
                    "repeated exposure needed in every learning dimension, including short plans");
        }
    }

    @Test
    void aThirdCatchUpDayProtectsTomorrowWithoutChangingTheSealedQueue() {
        var vocab=POOL.stream().filter(s->s.skill()==Skill.VOCABULARY).toList();
        var states=vocab.stream().limit(33).map(seed->new State(seed.id(),seed.course(),
                seed.version(),1,"LEARNING",START)).toList();
        // The 33rd word has already been learned. It must not also appear
        // as revision 1 in the earlier selection.
        var earlier=new ArrayList<>(states.subList(0,32));
        var next=vocab.get(32);
        earlier.add(new State(next.id(),next.course(),next.version(),1,"LEARNING",NOW.plusSeconds(60)));
        var two=plan(45,vocab,List.of(),earlier,null).budget().snapshot();
        assertEquals(2,two.caps().days());
        assertTrue(two.selected().stream().anyMatch(c->"SKILL_ROTATION".equals(c.budgetLane())));
        var three=plan(45,vocab,List.of(),states,null);
        var restricted=three.budget().snapshot();
        assertEquals(3,restricted.caps().days());
        assertEquals(32,restricted.caps().review());
        assertEquals(16,three.ready().stream().filter(t->t.revision()>1).count());
        assertEquals(17,three.deferredCount());
        assertTrue(restricted.selected().stream().anyMatch(c->"GOAL_NEW".equals(c.budgetLane())));
        assertFalse(restricted.selected().stream().anyMatch(c->"SKILL_ROTATION".equals(c.budgetLane())),
                "do not create a second lane of new vocabulary during an extended backlog");
        var mixed=plan(45,POOL,List.of(),states,null);
        var rotation=mixed.budget().snapshot().selected().stream()
                .filter(c->"SKILL_ROTATION".equals(c.budgetLane())).toList();
        assertFalse(rotation.isEmpty());
        assertTrue(rotation.stream().allMatch(c->vocab.stream().noneMatch(word->word.id().equals(c.id()))));
        assertTrue(mixed.budget().plannedMinutes()<=50);
        // Older sealed schedules may still include a word in both new lanes.
        // Neither its cost nor its membership can change mid-session.
        var existing=new MinuteSchedule.Snapshot(two.policy(),restricted.caps(),two.selected(),
                two.suppressed(),two.backlogRemainingAfterWindow(),two.goalLightItemUnavailable());
        var restored=plan(45,vocab,List.of(),states,existing);
        assertEquals(existing,restored.budget().snapshot());
        assertEquals(existing.selected().size(),restored.ready().size());
        assertTrue(restored.ready().stream().noneMatch(t->t.seed().equals(next)));
        assertTrue(restored.deferred().stream().anyMatch(t->t.seed().equals(next)));
    }

    @Test
    void laterDueVerificationDoesNotDisplaceAFrozenSrsOrShareItsCredit() {
        var seed=POOL.getFirst();
        var scheduled = new State(seed.id(),seed.course(),seed.version(),1,"LEARNING",START);
        var pinned=plan(15,POOL,List.of(),List.of(scheduled),null).budget().snapshot();
        var day=java.time.LocalDate.of(2026,12,26);
        var progress=new RepairSchedule.Progress(RepairSchedule.Workflow.DELAY_VERIFY_D1,RepairSchedule.Stage.D1,
                new RepairSchedule.Calendar("Asia/Shanghai",List.of(1,2,3,4,5,6,7)),
                new RepairSchedule.Due(day,day,NOW),2);
        var check=new Check(seed.id(),"repair-check",progress,false);
        var same=CurriculumSchedule.assemble("test-owner","foundation",Level.A1,15,START,NOW,POOL,
                List.of(),List.of(scheduled),List.of(check),Set.of(),true,pinned);
        assertEquals(seed,same.ready().getFirst().seed());
        assertEquals(2,same.ready().getFirst().revision());
        assertTrue(same.checks().isEmpty());
        var done=new History(seed.id(),seed.itemCode(),seed.course(),seed.version(),seed.skill(),2,NOW,NOW,false);
        var next=CurriculumSchedule.assemble("test-owner","foundation",Level.A1,15,START.plusSeconds(86400),
                NOW.plusSeconds(86400),POOL,List.of(done),List.of(scheduled),List.of(check),Set.of(),true,null);
        assertEquals(List.of(check),next.checks());
        assertFalse(next.ready().stream().anyMatch(task->task.seed().equals(seed)));
        assertEquals(1,next.budget().snapshot().suppressed().size());
    }

    @Test
    void allSkillsInGoalLaneDoNotCancelRotationOnLongerDays() {
        for (int minutes:List.of(15,30,45)) {
            var plan=plan(minutes,POOL,List.of(),List.of(),null);
            var selected=plan.budget().snapshot().selected();
            int rotation=selected.stream().filter(item->item.budgetLane().equals("SKILL_ROTATION"))
                    .mapToInt(MinuteSchedule.Choice::estimatedMinutes).sum();
            assertTrue(rotation>0 && rotation<=minutes/5);
            assertTrue(plan.budget().plannedMinutes()>=minutes-1);
        }
    }

    @Test
    void sealedOrderAndCostSurviveInterruptionAndRecheckRights() {
        for (int minutes : List.of(5,15,30,45)) {
            var before=plan(minutes,POOL,List.of(),List.of(),null);
            var pinned=before.budget().snapshot();
            var chosen=before.ready().getFirst().seed();
            var started=new History(chosen.id(),chosen.itemCode(),chosen.course(),chosen.version(),chosen.skill(),
                    1,NOW,null,false);
            var srs=new State(chosen.id(),chosen.course(),chosen.version(),0,"NEW",START);
            var resume=plan(minutes,POOL,List.of(started),List.of(srs),pinned);
            assertEquals(chosen.id(),resume.ready().getFirst().seed().id());
            assertEquals(1,resume.resumeCount());
            var completed=new History(chosen.id(),chosen.itemCode(),chosen.course(),chosen.version(),chosen.skill(),
                    1,NOW,NOW.plusMillis(1),true);
            var after=plan(minutes,POOL,List.of(completed),List.of(),pinned);
            assertEquals(pinned.selected().getFirst().estimatedMinutes(),after.budget().usedMinutes());
            assertEquals(before.budget().plannedMinutes(),after.budget().plannedMinutes());
            assertTrue(after.budget().plannedMinutes()<=Math.ceilDiv(minutes*11,10));
            assertEquals(before.ready().size()-1,after.ready().size());
            var gone=plan(minutes,List.of(),List.of(),List.of(),pinned);
            assertEquals(0,gone.availableCount());
            assertFalse(gone.hasContent());
        }
    }
}
