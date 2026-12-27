import com.englishflow.assessment.domain.AssessmentMistake;
import com.englishflow.assessment.domain.AssessmentPrincipal;
import com.englishflow.learning.domain.DailyAllocation;
import com.englishflow.learning.domain.LearningItemType;
import com.englishflow.learning.domain.LearningTenantScope;
import com.englishflow.learning.domain.ReviewConfidence;
import com.englishflow.learning.domain.Sm2Scheduler;
import com.englishflow.learning.domain.SrsState;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static com.englishflow.learning.domain.DailyAllocation.Priority.*;

/** Offline adapter. Uses the existing owner algorithms, with no Spring context, credentials or broker. */
public final class TrialRules {
    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");
    private final LearningTenantScope scope;
    private final AssessmentPrincipal owner;
    private final Map<String, SrsState> reviews = new LinkedHashMap<>();
    private final Map<String, AssessmentMistake> mistakes = new LinkedHashMap<>();
    private final Set<String> receipts = new HashSet<>();
    private Instant last;

    TrialRules(String alias) {
        if (!alias.matches("trial-[0-9]{3,6}")) throw new IllegalArgumentException("invalid alias");
        String id = "prn_local_trial_" + alias;
        scope = LearningTenantScope.forPhaseOne(id, LearningTenantScope.stableUserIdFor(id));
        owner = AssessmentPrincipal.authenticated(id, scope.tenantId());
    }

    private static Instant at(String date) {
        return LocalDate.parse(date).atTime(9, 0).atZone(ZONE).toInstant();
    }

    private static String date(Instant instant) {
        return instant.atZone(ZONE).toLocalDate().toString();
    }

    private void event(String[] row) {
        // E, sequential receipt, receipt id, local date, skill, category, task type, result
        Instant time = at(row[3]);
        if (Integer.parseInt(row[1]) != receipts.size() + 1 || !receipts.add(row[2])
                || (last != null && time.isBefore(last)) || !Set.of("0", "1").contains(row[7])) {
            throw new IllegalArgumentException("out-of-order or duplicate trial receipt");
        }
        last = time;
        String skill = row[4];
        boolean correct = "1".equals(row[7]);
        boolean verification = row[6].equals("VERIFY");
        AssessmentMistake current = mistakes.get(skill);
        if (verification && (current == null || current.nextActionAt().isAfter(time)
                || current.mistakeStatus() == AssessmentMistake.MistakeStatus.MASTERED)) {
            throw new IllegalArgumentException("verification not due");
        }
        if (!correct) {
            if (current == null) {
                long id = receipts.size();
                mistakes.put(skill, new AssessmentMistake(id, owner, id, id, row[5], "local-choice-v1",
                        "synthetic-" + id, time));
            } else current.mergeWrong(time, row[5]);
        } else if (verification) {
            switch (current.mistakeStatus()) {
                case PENDING_RETRY, REOPENED -> current.markD0Corrected(time);
                case DELAY_VERIFY_D1 -> current.markD1Passed(time);
                case DELAY_VERIFY_D7 -> current.markD7Passed(time);
                default -> throw new IllegalStateException("invalid delayed check");
            }
        }
        if (!row[5].equals("VOCABULARY")) return;
        long id = receipts.size();
        var state = reviews.computeIfAbsent(skill, ignored ->
                SrsState.newState(id, scope, LearningItemType.VOCAB, 1, id, 1, ZONE.getId(), time));
        // Same-day correction is not a second spaced review. A due verification may also cover a due word.
        if (state.dueAt().isAfter(time)) {
            if (!verification) throw new IllegalArgumentException("word is not due");
            return;
        }
        var decision = Sm2Scheduler.review(state, correct ? 3 : 0, ReviewConfidence.CERTAIN, time);
        reviews.put(skill, state.apply(decision));
    }

    private void project(String[] command, List<DailyAllocation.Candidate> candidates) {
        Instant now = at(command[1]);
        if (last != null && now.isBefore(last)) throw new IllegalArgumentException("trial clock cannot go backwards");
        for (var entry : mistakes.entrySet()) {
            var m = entry.getValue();
            String id = entry.getKey();
            System.out.println("M\t" + id + "\t" + m.mistakeStatus() + "\t" + date(m.nextActionAt())
                    + "\t" + m.wrongCount());
            if (m.mistakeStatus() == AssessmentMistake.MistakeStatus.MASTERED || m.nextActionAt().isAfter(now)) continue;
            var priority = m.mistakeStatus() == AssessmentMistake.MistakeStatus.PENDING_RETRY
                    ? MISTAKE_REPAIR : DELAY_VERIFICATION_DUE;
            candidates.add(new DailyAllocation.Candidate("verify:" + id, priority, 1, m.nextActionAt(),
                    m.wrongCount(), 1, m.lastErrorAt(), m.mistakeStatus().name()));
        }
        for (var entry : reviews.entrySet()) {
            String id = entry.getKey();
            var state = entry.getValue();
            System.out.println("S\t" + id + "\t" + date(state.dueAt()) + "\t" + state.intervalDays() + "\t" + state.stateVersion());
            var m = mistakes.get(id);
            if (m != null && m.mistakeStatus() != AssessmentMistake.MistakeStatus.MASTERED && !m.nextActionAt().isAfter(now)) continue;
            candidates.add(new DailyAllocation.Candidate("srs:" + id, SRS_OVERDUE_OR_DUE, 1, state.dueAt(),
                    state.lapseCount(), 1, state.lastReviewedAt(), "REVIEW"));
        }
        var plan = DailyAllocation.allocate(Integer.parseInt(command[2]), now, candidates);
        System.out.println("PLAN\t" + plan.usedMinutes() + "\t" + plan.catchUp() + "\t" + plan.deferred().size()
                + "\t" + Sm2Scheduler.ALGORITHM_VERSION);
        for (var item : plan.today()) System.out.println("T\t" + item.id());
        System.out.println(".");
    }

    public static void main(String[] args) throws Exception {
        try (var mutex = FileChannel.open(Path.of(args[1]), StandardOpenOption.WRITE,
                StandardOpenOption.CREATE, LinkOption.NOFOLLOW_LINKS);
             var lock = mutex.tryLock();
             var reader = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            if (lock == null) throw new IllegalStateException("trial already open");
            var rules = new TrialRules(args[0]);
            var candidates = new ArrayList<DailyAllocation.Candidate>();
            System.out.println("READY");
            String line;
            while ((line = reader.readLine()) != null) {
                String[] row = line.split("\t", -1);
                switch (row[0]) {
                    case "E" -> rules.event(row);
                    case "N" -> candidates.add(new DailyAllocation.Candidate(row[1],
                            DailyAllocation.Priority.valueOf(row[2]), Integer.parseInt(row[3]), null,
                            0, Integer.parseInt(row[4]), null, "EDITORIAL"));
                    case "P" -> {
                        rules.project(row, candidates);
                        candidates.clear();
                    }
                    default -> throw new IllegalArgumentException("unknown trial request");
                }
            }
        }
    }
}
