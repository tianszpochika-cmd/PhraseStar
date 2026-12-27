package com.englishflow.gamification.domain;

import com.englishflow.gamification.application.LevelPolicy;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** L15-02/03: projections of server-confirmed local rounds. No production rewards or paid items. */
public final class LocalGrowthRules {
    private LocalGrowthRules() {}

    public static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");
    public static final int AWARD = new CompletionRuleCatalog().localPracticeXp();
    public record Unlock(String item, int requiredXp) {}
    public static final List<Unlock> OUTFITS = List.of(
            new Unlock("STARTER", 0), new Unlock("RANGER", AWARD), new Unlock("PILOT", 3 * AWARD));
    public static final List<Unlock> ROOMS = List.of(
            new Unlock("DESK", 0), new Unlock("GARDEN", AWARD), new Unlock("ORBIT", 3 * AWARD));

    public record Profile(String outfit, String room, String week, String alias) {
        public static Profile initial() { return new Profile("STARTER", "DESK", "", ""); }
        public boolean joined(LocalDate monday) {
            return monday.toString().equals(week) && alias != null && alias.matches("P-[A-F0-9]{12}");
        }
        public Profile withoutUnavailableItems(long xp) {
            return new Profile(unlocked(OUTFITS, outfit, xp) ? outfit : "STARTER",
                    unlocked(ROOMS, room, xp) ? room : "DESK", week, alias);
        }
    }

    public record Award(String awardId, String day, String gameCode, int xp, boolean revoked) {
        public Award {
            if (!StudyChallenge.CODES.contains(gameCode) || xp != AWARD ||
                    !awardId.equals(day + ":" + gameCode)) throw new IllegalArgumentException("invalid practice award");
        }
    }
    public record Rank(String alias, long xp, boolean self) {}
    public record DailyTask(String gameCode, boolean completed) {}
    public record Milestone(String code, int progress, int target, boolean earned) {
        private static Milestone of(String code, int value, int goal) {
            return new Milestone(code, Math.min(value, goal), goal, value >= goal);
        }
    }
    public record Missions(String studyDay, String policy, List<DailyTask> daily, int weeklyTarget,
                           List<Milestone> achievements) {}
    public record View(long revision, long xp, int level, int streak, int best, long thisWeek, String weekStart,
                       int activeDays, List<String> today, List<String> badges, String outfit, String room,
                       List<Unlock> outfits, List<Unlock> rooms, List<Award> awards, boolean joined, List<Rank> ranking,
                       Missions missions) {}

    // Rotate three of the four modes on the same Beijing calendar as the
    // first-win ledger. This projection does not mint or claim another award.
    private static Missions missions(LocalDate day, Set<String> cleared, int activeDays, int modes, int longest) {
        var daily=new ArrayList<DailyTask>(3);
        int first=Math.floorMod(day.toEpochDay(),StudyChallenge.CODES.size());
        for (int i=0;i<3;i++) {
            String code=StudyChallenge.CODES.get((first+i)%StudyChallenge.CODES.size());
            daily.add(new DailyTask(code,cleared.contains(code)));
        }
        return new Missions(day.toString(),"LOCAL_GAME_TASKS_V1",List.copyOf(daily),3,
                List.of(Milestone.of("FIRST",activeDays,1), Milestone.of("ALL_FOUR",modes,4),
                        Milestone.of("THREE_DAYS",longest,3)));
    }

    public static boolean unlocked(List<Unlock> items, String item, long xp) {
        return items.stream().anyMatch(option -> option.item().equals(item) && xp >= option.requiredXp());
    }
    public static LocalDate monday(LocalDate today) {
        return today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
    }

    public static View project(LocalDate now, long revision, Profile profile, List<Award> ledger, List<Rank> board) {
        LocalDate monday = monday(now);
        Set<LocalDate> active = new HashSet<>();
        Set<String> modes = new HashSet<>(), seen = new HashSet<>(), today = new HashSet<>();
        long xp = 0, weekly = 0;
        for (Award entry : ledger) {
            LocalDate day = LocalDate.parse(entry.day());
            if (day.isAfter(now) || !seen.add(entry.awardId())) throw new IllegalArgumentException("invalid award history");
            if (entry.revoked()) continue;
            xp += entry.xp();
            active.add(day);
            modes.add(entry.gameCode());
            if (day.equals(now)) today.add(entry.gameCode());
            if (!day.isBefore(monday)) weekly += entry.xp();
        }
        StreakProjection streak = StreakProjection.from(ZONE, active);
        int current = streak.latestActiveDate() == null || streak.latestActiveDate().isBefore(now.minusDays(1))
                ? 0 : streak.currentStreak();
        Missions missions=missions(now,today,active.size(),modes.size(),streak.longestStreak());
        var badges=missions.achievements().stream().filter(Milestone::earned).map(Milestone::code).toList();
        Profile safe = profile.withoutUnavailableItems(xp);
        boolean joined = safe.joined(monday);
        return new View(revision, xp, LevelPolicy.levelFor(xp), current, streak.longestStreak(), weekly,
                monday.toString(), (int) active.stream().filter(day -> !day.isBefore(monday)).count(),
                StudyChallenge.CODES.stream().filter(today::contains).toList(), List.copyOf(badges),
                safe.outfit(), safe.room(), OUTFITS, ROOMS,
                ledger.stream().sorted(Comparator.comparing(Award::awardId).reversed()).limit(20).toList(),
                joined, joined ? board.stream().limit(10).toList() : List.of(),missions);
    }
}
