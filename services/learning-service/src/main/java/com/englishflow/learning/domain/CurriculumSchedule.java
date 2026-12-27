package com.englishflow.learning.domain;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Ranking for the explicitly enabled local curriculum. Only the content owner
 * can supply eligible items. No scheduling decision changes a review due date. */
public final class CurriculumSchedule {
    private CurriculumSchedule() {}

    public enum Skill { VOCABULARY, BASIC_GRAMMAR, READING }
    public enum Level { A1, A2, B1, B2, C1, C2 }

    public record Seed(String id, String itemCode, String course, long version,
                       Skill skill, Level level, int order) {
        public Seed {
            if (id == null || !id.matches("[1-9][0-9]{0,14}") || itemCode == null || itemCode.isBlank()
                    || itemCode.length() > 256 || course == null || course.isBlank() || course.length() > 128
                    || version < 1 || skill == null || level == null || order < 1) {
                throw new IllegalArgumentException("invalid curriculum seed");
            }
        }

        public Map<String, Object> ref() {
            return Map.of("contentCode", course, "contentVersionId", version, "questionItemId", id);
        }
    }

    /** Facts are scoped to a verified owner before entering the policy. */
    public record History(String id, String itemCode, String course, long version,
                          Skill skill, long revision, Instant started, Instant settled, boolean missed) {}
    public record State(String id, String course, long version, long reviews, String stage, Instant due) {}
    public record Task(Seed seed, long revision, String stage, Instant due) {}
    public record Check(String original, String target, RepairSchedule.Progress progress, boolean started) {}
    public record Day(List<Task> ready, List<Task> deferred, int completed, boolean everCompleted,
                      boolean hasContent, List<Check> checks, List<Check> postponed, int resumeCount,
                      MinuteSchedule.Budget budget) {
        public Day(List<Task> ready, List<Task> deferred, int completed, boolean everCompleted,
                   boolean hasContent, List<Check> checks, List<Check> postponed, int resumeCount) {
            this(ready,deferred,completed,everCompleted,hasContent,checks,postponed,resumeCount,null);
        }
        public Day {
            ready = List.copyOf(ready);
            deferred = List.copyOf(deferred);
            checks = List.copyOf(checks);
            postponed = List.copyOf(postponed);
        }
        public int availableCount() { return ready.size() + checks.size(); }
        public int deferredCount() { return deferred.size() + postponed.size(); }
    }

    /** A grade affects the *next* day's skill priorities. Within the current day,
     * settling any one task must leave the other already offered tasks actionable. */
    public static Day plan(String subject, String goal, Level start, int minutes, Instant dayStart, Instant now,
                           List<Seed> eligible, List<History> history, List<State> states) {
        return plan(subject, goal, start, minutes, dayStart, now, eligible, history, states, List.of(), Set.of());
    }

    public static Day plan(String subject, String goal, Level start, int minutes, Instant dayStart, Instant now,
                           List<Seed> eligible, List<History> history, List<State> states,
                           List<Check> verification, Set<String> verifiedToday) {
        return assemble(subject, goal, start, minutes, dayStart, now, eligible, history, states,
                verification, verifiedToday, false, null);
    }

    public static Day assemble(String subject, String goal, Level start, int minutes, Instant dayStart, Instant now,
                               List<Seed> eligible, List<History> history, List<State> states,
                               List<Check> verification, Set<String> verifiedToday,
                               boolean minuteMode, MinuteSchedule.Snapshot selected) {
        int capacity = DailyQuotaMinutes.require(minutes) / ReviewBudget.MINUTES_PER_ITEM;
        Map<String, Seed> byId = new HashMap<>();
        var logical = new HashSet<String>();
        for (var seed : eligible) {
            if (byId.put(seed.id(), seed) != null || !logical.add(seed.itemCode())) {
                throw new IllegalArgumentException("ambiguous curriculum seed");
            }
        }
        var consumed = new HashSet<String>();
        var occupied = new HashSet<String>();
        var weakness = new EnumMap<Skill, Integer>(Skill.class);
        var pending = new HashMap<String, History>();
        int completed = verifiedToday.size();
        int completedReviews = verifiedToday.size();
        boolean everCompleted = completed > 0;
        var seenToday = new HashSet<>(verifiedToday);
        for (var fact : history) {
            occupied.add(fact.id());
            if (fact.itemCode() != null) consumed.add(fact.itemCode());
            if (fact.settled() == null) {
                pending.put(fact.id(), fact);
                continue;
            }
            everCompleted = true;
            if (!fact.settled().isBefore(dayStart)) {
                seenToday.add(fact.id());
                completed++;
                if (fact.revision() > 1) completedReviews++;
            } else if (fact.skill() != null) {
                weakness.merge(fact.skill(), fact.missed() ? 2 : -1, Integer::sum);
            }
        }
        var resume = new ArrayList<Task>();
        var reviews = new ArrayList<Task>();
        var dueChecks = new LinkedHashMap<String, Check>();
        // A future verification may become due after the first open. A previously
        // pinned SRS item remains actionable. The verification keeps its original
        // dueAt and competes on the next plan, without a synthetic completion.
        Set<String> sealedReviewIds = new HashSet<>();
        if (minuteMode && selected!=null) for (var choice:selected.selected()) {
            if (choice.verification()==null && choice.revision()>1) sealedReviewIds.add(choice.id());
        }
        verification.stream().filter(check -> check.progress().due() != null && check.progress().isDue(now))
                .filter(check -> !sealedReviewIds.contains(check.original()) || check.started())
                .filter(check -> !seenToday.contains(check.original()) && !pending.containsKey(check.original()))
                .sorted(Comparator.comparing(Check::started).reversed()
                        .thenComparing(check -> check.progress().due().dueAt()).thenComparing(Check::target))
                .forEach(check -> dueChecks.putIfAbsent(check.original(), check));
        occupied.addAll(dueChecks.keySet());
        occupied.addAll(verifiedToday);
        for (var state : states) {
            occupied.add(state.id());
            if (dueChecks.containsKey(state.id()) || verifiedToday.contains(state.id())) continue;
            Seed seed = byId.get(state.id());
            if (seed == null || seed.skill() != Skill.VOCABULARY || !seed.course().equals(state.course())
                    || seed.version() != state.version() || state.due().isAfter(now)) continue;
            var current = pending.remove(state.id());
            var task = new Task(seed, state.reviews() + 1, state.stage(), state.due());
            if (current != null && matches(current, task)) resume.add(task);
            else if (state.reviews() > 0) reviews.add(task);
            else resume.add(task); // An interrupted first open may already have committed its SRS pin.
        }
        for (var fact : pending.values()) {
            var seed = byId.get(fact.id());
            if (seed == null || seed.skill() == Skill.VOCABULARY) continue;
            Task task = new Task(seed, 1, "NEW", fact.started());
            if (matches(fact, task)) resume.add(task);
        }
        Comparator<Task> due = Comparator.comparing(Task::due).thenComparing(t -> t.seed().id());
        resume.sort(due);
        reviews.sort(due);
        if (minuteMode) {
            List<Seed> fresh = ordered(subject,goal,start,weakness,eligible).stream()
                    .filter(seed->!occupied.contains(seed.id()) && !consumed.contains(seed.itemCode())).toList();
            // A retired course or a different published version cannot reserve
            // capacity for tomorrow. Keep the original SRS facts untouched.
            var currentStates = states.stream().filter(s -> {
                Seed seed=byId.get(s.id());
                return seed!=null && seed.skill()==Skill.VOCABULARY && s.version()==seed.version()
                        && s.course().equals(seed.course());
            }).toList();
            return MinuteSchedule.allocate(minutes,goal,resume,reviews,List.copyOf(dueChecks.values()),fresh,
                    history,verifiedToday,currentStates,dayStart,now,!eligible.isEmpty() || !dueChecks.isEmpty(),selected);
        }

        var ready = new ArrayList<Task>();
        var deferred = new ArrayList<Task>();
        int slots = Math.max(0, capacity - completed);
        int reviewCount = completedReviews;
        for (Task task : resume) {
            if (ready.size() < slots) {
                ready.add(task);
                if (task.revision() > 1) reviewCount++;
            } else deferred.add(task);
        }
        // The JDBC loop has whole five-minute slots. An overdue item must still
        // be eligible for the smallest plan. The cap grows only under backlog.
        int resumeCount = ready.size();
        int normal = minutes * 2 / 5;
        int debt = (reviewCount + reviews.size() + dueChecks.size()) * ReviewBudget.MINUTES_PER_ITEM;
        int limit = debt > normal * 2 ? Math.ceilDiv(minutes * 7, 10) : normal;
        int reviewSlots = Math.max(1, limit / ReviewBudget.MINUTES_PER_ITEM);
        var checks = new ArrayList<Check>();
        var postponed = new ArrayList<Check>();
        for (Check check : dueChecks.values()) {
            if (ready.size() + checks.size() < slots && (check.started() || reviewCount < reviewSlots)) {
                checks.add(check);
                reviewCount++;
            } else postponed.add(check);
        }
        slots -= checks.size();
        for (Task task : reviews) {
            if (ready.size() < slots && reviewCount < reviewSlots) {
                ready.add(task);
                reviewCount++;
            } else deferred.add(task);
        }
        for (Seed seed : ordered(subject, goal, start, weakness, eligible)) {
            if (ready.size() == slots) break;
            if (!occupied.contains(seed.id()) && !consumed.contains(seed.itemCode())) {
                ready.add(new Task(seed, 1, "NEW", dayStart));
            }
        }
        return new Day(ready, deferred, completed, everCompleted, !eligible.isEmpty() || !dueChecks.isEmpty(),
                checks, postponed, resumeCount);
    }

    private static boolean matches(History fact, Task task) {
        var seed = task.seed();
        return fact.revision() == task.revision() && seed.course().equals(fact.course())
                && seed.version() == fact.version() && seed.itemCode().equals(fact.itemCode())
                && seed.skill() == fact.skill();
    }

    private static List<Seed> ordered(String subject, String goal, Level start,
                                      Map<Skill, Integer> weakness, List<Seed> seeds) {
        var skills = new ArrayList<>(switch (goal) {
            case "college_cet", "cet_4_6" -> List.of(Skill.BASIC_GRAMMAR, Skill.READING, Skill.VOCABULARY);
            case "postgraduate", "postgraduate_english" -> List.of(Skill.READING, Skill.BASIC_GRAMMAR, Skill.VOCABULARY);
            case "workplace_daily" -> List.of(Skill.READING, Skill.VOCABULARY, Skill.BASIC_GRAMMAR);
            default -> List.of(Skill.VOCABULARY, Skill.BASIC_GRAMMAR, Skill.READING);
        });
        skills.sort(Comparator.comparingInt(skill -> -Math.max(0, weakness.getOrDefault(skill, 0))));
        var lessons = new LinkedHashMap<String, Map<Skill, List<Seed>>>();
        var order = Comparator.comparingInt((Seed s) -> rank(start, s.level()))
                .thenComparingInt(Seed::order).thenComparing(Seed::id);
        seeds.stream().sorted(order).forEach(seed -> lessons
                .computeIfAbsent(seed.course(), k -> new EnumMap<>(Skill.class))
                .computeIfAbsent(seed.skill(), k -> new ArrayList<>()).add(seed));
        var result = new ArrayList<Seed>();
        for (var lesson : lessons.values()) {
            // Preserve lesson order. Vary equivalent words *within* the lesson
            // by owner, without daily randomness or changing a session's pin.
            var vocab = lesson.get(Skill.VOCABULARY);
            if (vocab != null) Collections.rotate(vocab, Math.floorMod(subject.hashCode(), vocab.size()));
            for (int index = 0; ; index++) {
                int count = result.size();
                for (Skill skill : skills) {
                    var items = lesson.get(skill);
                    if (items != null && index < items.size()) result.add(items.get(index));
                }
                if (result.size() == count) break;
            }
        }
        return result;
    }

    private static int rank(Level start, Level level) {
        // Progress upward from the verified baseline. If the exact level is
        // absent (e.g. B2 in an A1-B1 trial), start at the nearest lower level.
        int distance = level.ordinal() - start.ordinal();
        return distance >= 0 ? distance : Level.values().length - distance;
    }
}
