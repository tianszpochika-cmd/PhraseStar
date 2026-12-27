import com.englishflow.learning.domain.*;
import com.englishflow.learning.domain.CurriculumSchedule.*;
import java.io.*;
import java.time.*;
import java.util.*;

/** L39-01: no owner IDs, UI time, or write operations. Same explicit error pattern as the local course browser. */
public final class LocalBudgetReplay {
    public static void main(String[] args) throws Exception {
        List<Seed> pool=new ArrayList<>();
        try (var input=new BufferedReader(new InputStreamReader(System.in,java.nio.charset.StandardCharsets.UTF_8))) {
            String row;
            while ((row=input.readLine())!=null) {
                var col=row.split("\t");
                pool.add(new Seed(col[0],col[1],col[2],Long.parseLong(col[3]),Skill.valueOf(col[4]),
                        Level.valueOf(col[5]),Integer.parseInt(col[6])));
            }
        }
        if (pool.size()!=1449) throw new IllegalStateException("Expected the complete extended catalogue");
        for(int quota : List.of(5,15,30,45)) {
            var start=quota==5||quota==30 ? Level.A2:Level.A1;
            String goal=quota==5||quota==30 ? "foundation":"workplace_daily";
            for(int frequency:List.of(11,0,5)) run(pool,quota,start,goal,frequency);
        }
    }

    private static void run(List<Seed> pool,int quota,Level start,String goal,int frequency) {
        var history=new ArrayList<History>();
        var states=new LinkedHashMap<String,State>();
        var srs=new HashMap<String,SrsState>();
        var scope=LearningTenantScope.forPhaseOne("prn_budget_trial_001",1);
        var fresh=new HashSet<String>();
        var coverage=new EnumMap<Skill,Integer>(Skill.class);
        int reviews=0,peak=0,catchUps=0,minutes=0,overdue=0,finalDebt=0,blocked=0,weekDebt=0,over7=0;
        int[] checkpoints=new int[6];
        var origin=Instant.parse("2026-12-26T16:00:00Z");
        for(int index=1;index<=90;index++) {
            var day=origin.plusSeconds(86400L*(index-1));
            var now=day.plusSeconds(43200);
            var slate=CurriculumSchedule.assemble("lab-budget",goal,start,quota,day,now,
                    pool,history,List.copyOf(states.values()),List.of(),Set.of(),true,null);
            var budget=slate.budget();
            var caps=budget.snapshot().caps();
            if(slate.ready().isEmpty()||budget.plannedMinutes()>caps.total())throw new AssertionError("Invalid day");
            int debt=caps.debt();
            if(index%15==0)checkpoints[index/15-1]=debt;
            peak=Math.max(peak,debt);
            if(index>83)weekDebt+=debt;
            if(caps.days()>0)catchUps++;
            if(budget.snapshot().goalLightItemUnavailable())blocked++;
            finalDebt=debt;
            minutes+=budget.plannedMinutes();
            if(!slate.deferred().isEmpty()) {
                long wait=Duration.between(slate.deferred().getFirst().due(),now).toDays();
                overdue=Math.max(overdue,(int)wait);
                if(wait>=7)over7++;
            }
            int count=0;
            for(var task:slate.ready()){
                var seed=task.seed();
                if(task.revision()==1){
                    if(!fresh.add(seed.itemCode()))throw new AssertionError("Repeating new material");
                    coverage.merge(seed.skill(),1,Integer::sum);
                } else {
                    if(states.get(seed.id()).due().isAfter(now))throw new AssertionError("Review too early");
                    reviews++;
                }
                boolean missed=frequency>0&&(index+count)%frequency==0;
                history.add(new History(seed.id(),seed.itemCode(),seed.course(),seed.version(),seed.skill(),
                        task.revision(),now,now,missed));
                if(seed.skill()==Skill.VOCABULARY) {
                    long id=Long.parseLong(seed.id());
                    var before=srs.computeIfAbsent(seed.id(),ignored->SrsState.newState(id,scope,
                            LearningItemType.VOCAB,1,id,seed.version(),"Asia/Shanghai",now));
                    var after=before.apply(Sm2Scheduler.review(before,missed?0:3,ReviewConfidence.CERTAIN,now));
                    srs.put(seed.id(),after);
                    states.put(seed.id(),new State(seed.id(),seed.course(),seed.version(),task.revision(),
                            after.stage().name(),after.dueAt()));
                }
                count++;
            }
        }
        System.out.printf(Locale.ROOT,"quota=%d errorEvery=%d new=%d reviews=%d newMix=%s planned=%d catchups=%d missing=%d debt=%s maxDebt=%d lastDebt=%d lastWeekSum=%d oldestDeferred=%d daysWithWeekDelay=%d%n",
                quota,frequency,fresh.size(),reviews,coverage,minutes,catchUps,blocked,
                Arrays.toString(checkpoints),peak,finalDebt,weekDebt,overdue,over7);
    }
}
