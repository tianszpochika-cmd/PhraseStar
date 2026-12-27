package com.englishflow.gamification.local;

import com.englishflow.gamification.application.LevelPolicy;
import com.englishflow.gamification.domain.CompletionRuleCatalog;
import com.englishflow.gamification.domain.StreakProjection;
import com.englishflow.gamification.domain.TrustedCompletionEvent;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Clock;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Properties;
import java.util.Set;

/** Isolated synthetic actors only. No IAM user, broker, service ledger, currency or real entitlement. */
final class PracticeJournal {
    enum Player { A, B }
    enum Outfit {
        STARTER(0, "初学者", "(•‿•)"), RANGER(30, "星际旅人", "☆(•‿•)"), PILOT(90, "领航员", "★(•‿•)★");
        final int required;
        final String label;
        final String icon;
        Outfit(int required, String label, String icon) {
            this.required = required;
            this.label = label;
            this.icon = icon;
        }
    }
    record Summary(long xp, int level, int streak, int best, long thisWeek, List<String> badges, Outfit outfit) {}
    record Rank(String alias, long xp, boolean self) {}

    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");
    private static final CompletionRuleCatalog RULES = new CompletionRuleCatalog();
    private final Clock clock;
    private final Path file;
    private Properties entries;

    PracticeJournal(Path file, Clock clock) throws IOException {
        this.clock = clock;
        this.file = file;
        this.entries = new Properties();
        if (Files.exists(file, LinkOption.NOFOLLOW_LINKS)) {
            if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) throw new IOException("本地练习记录须为普通文件");
            try (InputStream data = Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
                entries.load(data);
            }
        }
    }

    private LocalDate today() { return LocalDate.now(clock.withZone(ZONE)); }

    // The same local actor and mode earn at most once per study day. Never accept an XP amount.
    boolean settle(Player who, PracticeRound round) throws IOException {
        if (!round.passed() || round.player() != who) return false;
        String key = awardKey(who, round.completedAt().atZone(ZONE).toLocalDate(), round.code());
        if (entries.containsKey(key)) return false;
        save(key, "earned");
        return true;
    }

    boolean revoke(Player who, LocalDate date, String code) throws IOException {
        String key = awardKey(who, date, code);
        if (!"earned".equals(entries.getProperty(key))) return false;
        save(key, "revoked");
        return true;
    }

    private static String awardKey(Player who, LocalDate date, String code) {
        if (!PracticeRound.CODES.contains(code)) throw new IllegalArgumentException("游戏未开放");
        return "award:" + who + ":" + date + ":" + code;
    }

    private static long practiceXp(String key, Player player, LocalDate date) {
        // A local fixture for the existing assessment practice rule, never sent to an event consumer.
        var fixture = new TrustedCompletionEvent("assessment-service", key, "local-practice",
                TrustedCompletionEvent.SCHEMA_VERSION, date.atStartOfDay(ZONE).toInstant(),
                "practice-" + player, key, TrustedCompletionEvent.RULE_VERSION, "assessment.practice.completed.v1");
        return RULES.forEvent(fixture).xpDelta();
    }

    Summary summary(Player who) {
        LocalDate now = today();
        LocalDate monday = now.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        Set<LocalDate> active = new HashSet<>();
        Set<String> modes = new HashSet<>();
        long xp = 0;
        long weekly = 0;
        for (String key : entries.stringPropertyNames()) {
            if (!key.startsWith("award:" + who + ":") || !"earned".equals(entries.getProperty(key))) continue;
            String[] data = key.split(":");
            LocalDate date = LocalDate.parse(data[2]);
            if (date.isAfter(now) || data.length != 4 || !key.equals(awardKey(who, date, data[3]))) {
                throw new IllegalStateException("本地练习记录无效");
            }
            active.add(date);
            modes.add(data[3]);
            long amount = practiceXp(key, who, date);
            xp += amount;
            if (!date.isBefore(monday)) weekly += amount;
        }
        var streak = StreakProjection.from(ZONE, active);
        int current = streak.latestActiveDate() == null || streak.latestActiveDate().isBefore(now.minusDays(1))
                ? 0 : streak.currentStreak();
        List<String> badges = new ArrayList<>();
        if (!active.isEmpty()) badges.add("首次通关");
        if (modes.size() == PracticeRound.CODES.size()) badges.add("四项全能");
        if (streak.longestStreak() >= 3) badges.add("连续三天");
        Outfit chosen = Outfit.valueOf(entries.getProperty("outfit:" + who, Outfit.STARTER.name()));
        return new Summary(xp, LevelPolicy.levelFor(xp), current, streak.longestStreak(), weekly,
                List.copyOf(badges), xp < chosen.required ? Outfit.STARTER : chosen);
    }

    boolean equip(Player who, Outfit option) throws IOException {
        if (summary(who).xp() < option.required) return false;
        save("outfit:" + who, option.name());
        return true;
    }

    void participate(Player who, boolean enabled) throws IOException {
        save("ranking:" + who, Boolean.toString(enabled));
    }

    List<Rank> weekly(Player viewer) {
        List<Rank> result = new ArrayList<>();
        for (Player player : Player.values()) {
            if (!Boolean.parseBoolean(entries.getProperty("ranking:" + player))) continue;
            long xp = summary(player).thisWeek();
            if (xp > 0) result.add(new Rank("匿名学员", xp, viewer == player));
        }
        result.sort(Comparator.comparingLong(Rank::xp).reversed());
        return List.copyOf(result);
    }

    private void save(String key, String value) throws IOException {
        Properties next = new Properties();
        next.putAll(entries);
        next.setProperty(key, value);
        Path snapshot = Files.createTempFile(file.getParent(), "practice-", ".tmp");
        try {
            try (OutputStream data = Files.newOutputStream(snapshot)) {
                next.store(data, "PhraseStar local practice only. No real account data.");
            }
            Files.move(snapshot, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            entries = next;
        } finally {
            Files.deleteIfExists(snapshot);
        }
    }
}
