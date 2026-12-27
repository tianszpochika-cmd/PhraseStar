package com.englishflow.learning.domain;

import com.englishflow.learning.application.PlanningInputAssembler;
import com.englishflow.learning.domain.CurriculumSchedule.*;
import java.time.Instant;
import java.util.*;

/** P1_DAILY_PLAN_V1, C4. Only the time estimates of whole, authorized activities
 * enter this budget. Measured study time is accounted for independently. */
public final class MinuteSchedule {
    public static final String POLICY="P1_DAILY_PLAN_V1";
    public static final String ESTIMATE="LOCAL_PRACTICE_MINUTES_V1";
    private MinuteSchedule() {}

    public record Caps(int quota, int total, int review, int goal, int rotation, int debt, int days) {
        public static Caps of(int minutes, int debt) {
            DailyQuotaMinutes.require(minutes);
            if (debt<0) throw new IllegalArgumentException("negative debt");
            int normal = minutes*2/5, total = Math.ceilDiv(minutes*11,10);
            boolean catchUp = debt>normal*2;
            int review = catchUp ? Math.ceilDiv(minutes*7,10) : normal;
            int goal = catchUp ? Math.ceilDiv(minutes,5) : normal;
            int rotation = catchUp ? Math.max(0,total-review-goal) : minutes-2*normal;
            return new Caps(minutes,total,review,goal,rotation,debt,
                    catchUp ? Math.clamp(Math.ceilDiv(debt,review),2,7) : 0);
        }
    }

    public record Choice(String id, String candidateId, String budgetLane, String primaryReasonCode,
                         int estimatedMinutes, String estimateVersion, long version, long revision,
                         String itemCode, String course, String verification) {
        public Choice {
            if (estimatedMinutes<1 || estimatedMinutes>45 || !ESTIMATE.equals(estimateVersion)) throw new IllegalArgumentException();
        }
        public void writeTo(Map<String,Object> target) {
            target.put("candidateId",candidateId);
            target.put("estimatedMinutes",estimatedMinutes);
            target.put("estimateVersion",estimateVersion);
            target.put("budgetLane",budgetLane);
            target.put("primaryReasonCode",primaryReasonCode);
        }
        boolean matches(Task t) {
            return verification==null && revision==t.revision() && version==t.seed().version()
                    && itemCode.equals(t.seed().itemCode()) && course.equals(t.seed().course());
        }
    }

    public record Suppression(String original,String winnerCandidateId,String suppressionReason) {}
    public record Snapshot(String policy, Caps caps, List<Choice> selected, List<Suppression> suppressed,
                           int backlogRemainingAfterWindow, boolean goalLightItemUnavailable) {
        public Snapshot {
            if (!POLICY.equals(policy)) throw new IllegalArgumentException("unrecognized daily policy");
            selected=List.copyOf(selected);
            suppressed=List.copyOf(suppressed);
            if (selected.stream().map(Choice::id).distinct().count()!=selected.size()) throw new IllegalArgumentException("duplicate logical item");
        }
    }
    public record Budget(Snapshot snapshot, int usedMinutes, int plannedMinutes) {
        public Map<String,Object> view() {
            var c=snapshot.caps;
            return Map.ofEntries(Map.entry("policyVersion",POLICY),Map.entry("mode",c.days>0?"CATCH_UP":"NORMAL"),
                    Map.entry("quotaMinutes",c.quota),Map.entry("totalCap",c.total),
                    Map.entry("reviewCap",c.review),Map.entry("goalCap",c.goal),Map.entry("rotationCap",c.rotation),
                    Map.entry("usedMinutes",usedMinutes),Map.entry("remainingMinutes",Math.max(0,c.total-usedMinutes)),
                    Map.entry("plannedMinutes",plannedMinutes),Map.entry("debtMinutes",c.debt),Map.entry("catchUpDays",c.days),
                    Map.entry("backlogRemainingAfterWindow",snapshot.backlogRemainingAfterWindow),
                    Map.entry("goalLightItemUnavailable",snapshot.goalLightItemUnavailable));
        }
    }

    private static String candidate(String id, long revision, String source) {
        return "daily_"+PlanningInputAssembler.sha256(id+"|"+revision+"|"+source);
    }
    private static int estimate(Skill skill, long revision, int quota) {
        if (revision>1) return 2;
        return switch (skill) {
            case VOCABULARY -> quota==5 ? 1 : 2;
            case BASIC_GRAMMAR -> quota==5 ? 2 : 3;
            // The trial shelf has one short passage with one evidence choice per activity.
            case READING -> quota==5 ? 2 : 5;
        };
    }
    private static Choice task(Task t,int quota,String lane,String reason) {
        var s=t.seed();
        return new Choice(s.id(),candidate(s.id(),t.revision(),s.course()+"|"+s.version()),lane,reason,
                estimate(s.skill(),t.revision(),quota),ESTIMATE,s.version(),t.revision(),s.itemCode(),s.course(),null);
    }
    private static Choice check(Check c) {
        long version=c.progress().version();
        return new Choice(c.original(),candidate(c.original(),version,c.target()),"REVIEW_REPAIR",
                c.started() ? "RESUME_SESSION" : c.progress().stage().name()+"_VERIFICATION",
                2,ESTIMATE,0,version,null,null,c.target());
    }

    private static String goalReason(String goal) {
        return switch(goal) {
            case "college_cet","cet_4_6" -> "GOAL_COLLEGE_CET";
            case "postgraduate","postgraduate_english" -> "GOAL_POSTGRADUATE_ENGLISH";
            case "workplace_daily" -> "GOAL_WORKPLACE_DAILY";
            default -> "GOAL_FOUNDATION";
        };
    }

    // Every first vocabulary result in SM2_Q03_V1 is due the next day.
    // Keep today's true debt and due dates independent of this admission
    // decision. Count whole tasks already carried forward and known arrivals
    // through the end of tomorrow, not a prediction of future answers.
    private static int wordRoom(Caps caps,List<State> states,int carried,Instant now) {
        if (caps.quota()==5) return Integer.MAX_VALUE; // separate two-day safeguard below
        var zone=LearningPeriodReport.LEARNING_DAY;
        var end=now.atZone(zone).toLocalDate().plusDays(2).atStartOfDay(zone).toInstant();
        long arrivals=states.stream().filter(s->s.reviews()>0 && s.due().isAfter(now) && s.due().isBefore(end)).count();
        // Once a whole review carries over, reserve half a catch-up day for
        // returning cards. This is an intake ceiling only; it cannot borrow
        // from or raise the current day's C4 review allowance.
        int minutes=Math.ceilDiv(caps.quota()*7,10);
        if(carried>0) minutes/=2;
        return (int)Math.max(0L,minutes/2-carried-arrivals);
    }

    // Five minutes leaves one regular review slot per day. Protect the next
    // day and a full three-day window (SM2's second interval), but do not
    // let one repeatedly missed card monopolize every later word admission.
    private static boolean shortDayFull(List<State> states,int debt,Instant now) {
        if (debt>0) return true;
        var zone=LearningPeriodReport.LEARNING_DAY;
        var date=now.atZone(zone).toLocalDate();
        var tomorrowEnd=date.plusDays(2).atStartOfDay(zone).toInstant();
        var windowEnd=date.plusDays(4).atStartOfDay(zone).toInstant();
        int occupied=0;
        for (var state:states) {
            if (state.reviews()<1) continue;
            if (state.due().isBefore(tomorrowEnd)) return true;
            if (state.due().isBefore(windowEnd) && ++occupied>=3) return true;
        }
        return false;
    }

    // In a five-minute catch-up the one-minute goal can only be a new
    // word. Repeating it daily while working down older cards makes the
    // queue grow even with perfect answers. Keep a returner's light goal,
    // then let the active learner recover before admitting more words.
    private static boolean recovering(Caps caps, List<History> history, Instant start) {
        if (caps.quota()!=5 || caps.days()==0) return false;
        Instant since=start.atZone(LearningPeriodReport.LEARNING_DAY).minusDays(7).toInstant();
        return history.stream().anyMatch(f->f.skill()==Skill.VOCABULARY && f.settled()!=null
                && f.settled().isBefore(start) && !f.settled().isBefore(since));
    }

    public static Day allocate(int quota, String goal, List<Task> resume, List<Task> reviews, List<Check> due,
                               List<Seed> fresh, List<History> history, Set<String> verifiedToday,
                               List<State> states, Instant start, Instant now, boolean hasContent, Snapshot pinned) {
        var finished = new LinkedHashMap<String,Integer>();
        verifiedToday.forEach(id->finished.put(id,2));
        boolean prior = !verifiedToday.isEmpty();
        for (var fact:history) {
            if (fact.settled()==null) continue;
            prior=true;
            if (!fact.settled().isBefore(start))
                finished.put(fact.id(),fact.skill()==null?5:estimate(fact.skill(),fact.revision(),quota));
        }
        int used = finished.values().stream().mapToInt(Integer::intValue).sum();
        var taskMap = new LinkedHashMap<String,Task>();
        resume.forEach(t->taskMap.put(t.seed().id(),t));
        reviews.forEach(t->taskMap.put(t.seed().id(),t));
        fresh.forEach(s->taskMap.putIfAbsent(s.id(),new Task(s,1,"NEW",start)));
        var checkMap = new LinkedHashMap<String,Check>();
        due.forEach(c->checkMap.put(c.original(),c));
        Snapshot snapshot=pinned;
        if (snapshot==null) {
            var choices = new ArrayList<Choice>();
            var suppressed = new ArrayList<Suppression>();
            int debt=reviews.size()*2+(int)due.stream().filter(c->!c.started()).count()*2;
            Caps caps=Caps.of(quota,debt);
            int left=Math.max(0,caps.total-used);
            for (var t:resume) {
                var item=task(t,quota,t.revision()>1?"REVIEW_REPAIR":"GOAL_NEW","RESUME_SESSION");
                if (item.estimatedMinutes<=left) {
                    choices.add(item); left-=item.estimatedMinutes;
                }
            }
            var reviewCandidates=new ArrayList<Choice>();
            for (var c:due) {
                var item=check(c);
                if (states.stream().anyMatch(s->s.id().equals(c.original()) && !s.due().isAfter(now)))
                    suppressed.add(new Suppression(c.original(),item.candidateId,"DELAY_VERIFICATION_DUE"));
                if (c.started() && item.estimatedMinutes<=left) {
                    choices.add(item); left-=item.estimatedMinutes;
                } else if (!c.started()) reviewCandidates.add(item);
            }
            for (var t:reviews) reviewCandidates.add(task(t,quota,"REVIEW_REPAIR",
                    t.due().isBefore(start)?"OVERDUE_HIGH_RISK":"DUE_TODAY"));
            int reviewLeft=Math.min(left,caps.review);
            int carried=reviewCandidates.size();
            for (var item:reviewCandidates) {
                if (item.estimatedMinutes>reviewLeft) continue;
                choices.add(item); reviewLeft-=item.estimatedMinutes; left-=item.estimatedMinutes;
                carried--;
            }
            // Only an empty review queue releases its spare budget, goal first.
            int goalLeft=caps.goal+(debt==0?reviewLeft:0);
            Set<String> chosen=new HashSet<>();
            var assigned=EnumSet.noneOf(Skill.class);
            for (var item:choices) {
                if (taskMap.containsKey(item.id)) assigned.add(taskMap.get(item.id).seed().skill());
            }
            // Rotate toward skills not already covered by today's reviews. Within
            // each group retain the owner/level/goal/weakness ordering.
            var goals = new ArrayList<>(fresh);
            boolean shortHorizon = quota==5 && shortDayFull(states,debt,now);
            goals.sort(Comparator.comparing(seed -> assigned.contains(seed.skill())
                    || shortHorizon && seed.skill()==Skill.VOCABULARY));
            int wordLimit=wordRoom(caps,states,carried,now);
            int goalRoom=Math.min(left,goalLeft);
            boolean otherGoal=goals.stream().anyMatch(seed->seed.skill()!=Skill.VOCABULARY
                    && estimate(seed.skill(),1,quota)<=goalRoom);
            boolean protecting=!choices.isEmpty() && recovering(caps,history,start);
            int words=0;
            for (var seed:goals) {
                if (quota==5 && seed.skill()==Skill.VOCABULARY && (protecting || !chosen.isEmpty())) continue;
                // Preserve a legal light goal even on a vocabulary-only shelf.
                if (seed.skill()==Skill.VOCABULARY && words>=wordLimit && (otherGoal || !chosen.isEmpty())) continue;
                var item=task(taskMap.get(seed.id()),quota,"GOAL_NEW",goalReason(goal));
                if (item.estimatedMinutes>goalLeft || item.estimatedMinutes>left) continue;
                if (seed.skill()==Skill.VOCABULARY) words++;
                choices.add(item); chosen.add(item.id); goalLeft-=item.estimatedMinutes; left-=item.estimatedMinutes;
                assigned.add(seed.skill());
                if (goalLeft==0) break;
            }
            boolean missingGoal=chosen.isEmpty() && caps.days>0;
            int rotationLeft=Math.min(left,caps.rotation+(debt==0?Math.max(0,goalLeft-caps.goal):0));
            // Cover missing skills first. Once all three are represented, don't
            // strand the entire 3/6/9 minute allocation on a longer plan.
            var rotation = new ArrayList<>(fresh);
            rotation.sort(Comparator.comparing(seed -> assigned.contains(seed.skill())));
            // When two full catch-up days cannot clear today's reviews, a
            // second source of new words can keep adding to the same queue.
            // Keep the goal lane and rotate grammar/reading where available.
            boolean limitNewWords = shortHorizon || caps.days() > 2;
            var candidates=new ArrayList<Choice>();
            // Both new-material lanes draw on the same room. Keep the existing
            // single-skill two-day rotation without filling both lanes with words.
            int rotationWords=Math.max(wordLimit-words,!otherGoal && caps.days()==2?1:0);
            for (var seed:rotation) {
                if (chosen.contains(seed.id()) || quota==5 && assigned.contains(seed.skill())
                        || (limitNewWords || rotationWords==0) && seed.skill()==Skill.VOCABULARY) continue;
                var item=task(taskMap.get(seed.id()),quota,"SKILL_ROTATION","SKILL_ROTATION");
                if (item.estimatedMinutes<=rotationLeft) {
                    candidates.add(item);
                    if (seed.skill()==Skill.VOCABULARY) rotationWords--;
                }
            }
            addRotation(choices,candidates,rotationLeft);
            int backlog = caps.days==7 ? Math.max(0,reviewCandidates.size()-7*(caps.review/2)) : 0;
            snapshot=new Snapshot(POLICY,caps,choices,suppressed,backlog,missingGoal);
        }
        if (snapshot.caps.quota!=quota) throw new IllegalArgumentException("quota changed");
        var ready = new ArrayList<Task>();
        var checks = new ArrayList<Check>();
        var chosen = new HashSet<String>();
        int planned=used;
        for (Choice item:snapshot.selected) {
            if (finished.containsKey(item.id) || planned+item.estimatedMinutes>snapshot.caps.total) continue;
            if (item.verification!=null) {
                Check active=checkMap.get(item.id);
                if (active==null || !item.verification.equals(active.target()) || item.revision!=active.progress().version()) continue;
                checks.add(active);
            } else {
                Task active=taskMap.get(item.id);
                if (active==null || !item.matches(active)) continue;
                ready.add(active);
            }
            chosen.add(item.id);
            planned+=item.estimatedMinutes;
        }
        var waiting = new ArrayList<Task>();
        for (var list:List.of(resume,reviews)) {
            for(var t:list) if(!chosen.contains(t.seed().id()) && !finished.containsKey(t.seed().id())) waiting.add(t);
        }
        var held=due.stream().filter(c->!chosen.contains(c.original())).toList();
        var resumedIds = new HashSet<String>();
        resume.forEach(t->resumedIds.add(t.seed().id()));
        ready.sort(Comparator.comparing(t->!resumedIds.contains(t.seed().id())));
        int restored=(int)ready.stream().filter(t->resumedIds.contains(t.seed().id())).count();
        return new Day(ready,waiting,finished.size(),prior,hasContent,checks,held,restored,new Budget(snapshot,used,planned));
    }

    // This lane contains only equally eligible fresh activities. Pick a stable
    // whole-task combination: e.g. two three-minute items can use six minutes
    // where a five-minute item would strand one. Earlier ranked items win ties.
    private static void addRotation(List<Choice> selected,List<Choice> ranked,int capacity) {
        if (capacity<1 || ranked.isEmpty()) return;
        int[][] best=new int[ranked.size()+1][capacity+1];
        for (int i=ranked.size()-1;i>=0;i--) {
            int cost=ranked.get(i).estimatedMinutes;
            for (int m=1;m<=capacity;m++) {
                best[i][m]=best[i+1][m];
                if (cost<=m) best[i][m]=Math.max(best[i][m],cost+best[i+1][m-cost]);
            }
        }
        for (int i=0;i<ranked.size() && capacity>0;i++) {
            Choice item=ranked.get(i);
            int cost=item.estimatedMinutes;
            if (cost<=capacity && cost+best[i+1][capacity-cost]==best[i][capacity]) {
                selected.add(item);
                capacity-=cost;
            }
        }
    }
}
