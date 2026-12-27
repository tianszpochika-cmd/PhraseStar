package com.englishflow.gamification.local;

import com.englishflow.gamification.domain.GameCatalog;
import com.englishflow.gamification.local.PracticeJournal.Outfit;
import com.englishflow.gamification.local.PracticeJournal.Player;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import java.util.Random;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.*;

class LocalStudyGamesTest {
    @TempDir Path temp;
    private final MutableClock clock = new MutableClock();
    private final List<PracticeRound.Card> deck = List.of("map", "ticket", "camera", "pen", "book", "bottle",
            "plate", "lamp", "chair").stream().map(w -> new PracticeRound.Card("local.en." + w, w, "gloss-" + w,
            "Find the " + w + ".", "Read about " + w, "学习 " + w)).toList();

    private PracticeJournal journal() throws Exception {
        return new PracticeJournal(temp.resolve("test.properties"), clock);
    }

    private PracticeRound round(Player player, int mode) {
        return new PracticeRound(player, PracticeRound.CODES.get(mode), deck, new Random(73 + mode), clock);
    }

    // The exercise rig sees only the prompt. Reconstruct a submission using the synthetic vocabulary.
    private static String solve(PracticeRound round) {
        String[] lines = round.prompt().split("\n");
        if ("WORD_PUZZLE".equals(round.code())) return lines[0].split("gloss-")[1].split("”")[0];
        List<String> options = Arrays.stream(lines[lines.length - 1].split("    ")).map(s -> s.substring(3)).toList();
        return switch (round.code()) {
            case "SENTENCE_TRAIN" -> {
                int start = options.indexOf("Find") + 1;
                int middle = options.indexOf("the") + 1;
                yield "" + start + middle + (6 - start - middle);
            }
            case "WORD_MATCH" -> Arrays.stream(lines[1].split("    ")).map(w -> "" + (options.indexOf("gloss-" + w) + 1))
                    .collect(Collectors.joining());
            case "WORD_DEFENSE" -> "" + (options.indexOf(lines[0].split("gloss-")[1].split("”")[0]) + 1);
            default -> throw new AssertionError("unsupported mode");
        };
    }

    private PracticeRound won(Player player, int mode) {
        PracticeRound current = round(player, mode);
        for (int i = 0; i < PracticeRound.SIZE; i++) assertTrue(current.submit(solve(current)).correct());
        assertTrue(current.complete());
        assertTrue(current.passed());
        assertThrows(IllegalStateException.class, () -> current.submit("again"));
        return current;
    }

    @Test
    void fourRealPromptsAreSolvableAndAwardAtMostOnceWithoutEnablingTheCatalog() throws Exception {
        var store = journal();
        assertFalse(store.equip(Player.A, Outfit.PILOT));
        for (int i = 0; i < PracticeRound.CODES.size(); i++) {
            var current = won(Player.A, i);
            assertFalse(GameCatalog.find(current.code()).orElseThrow().enabled());
            assertFalse(store.settle(Player.B, current));
            assertTrue(store.settle(Player.A, current));
            assertFalse(store.settle(Player.A, current));
            assertFalse(store.settle(Player.A, won(Player.A, i)));
        }
        assertEquals(120, store.summary(Player.A).xp());
        assertEquals(2, store.summary(Player.A).level());
        assertTrue(store.summary(Player.A).badges().contains("四项全能"));
        assertTrue(store.equip(Player.A, Outfit.PILOT));
        assertEquals(Outfit.PILOT, journal().summary(Player.A).outfit());
        assertEquals(Outfit.STARTER, journal().summary(Player.B).outfit());
    }

    @Test
    void malformedAnswersIncompleteRoundsAndLongTermRegistryCodesCannotEarnXp() throws Exception {
        var store = journal();
        assertThrows(IllegalArgumentException.class, () -> new PracticeRound(Player.A, "GRAMMAR_BLASTER",
                deck, new Random(), clock));
        for (int i = 0; i < 4; i++) {
            var current = round(Player.A, i);
            assertFalse(store.settle(Player.A, current));
            while (!current.complete()) assertFalse(current.submit("{\"score\":999,\"xp\":999}").correct());
            assertFalse(store.settle(Player.A, current));
        }
        assertEquals(0, store.summary(Player.A).xp());
    }

    @Test
    void wallTimeLimitsAndCumulativePausesUseTheOwnerClock() {
        PracticeRound current = round(Player.A, 2);
        current.pause();
        assertThrows(IllegalStateException.class, () -> current.submit("1"));
        clock.advance(60);
        current.resume();
        assertTrue(current.submit(solve(current)).correct());
        String answer = solve(current);
        clock.advance(21);
        assertTrue(current.submit(answer).late());
        current.pause();
        clock.advance(61);
        assertTrue(current.expired());
        assertThrows(IllegalStateException.class, current::resume);
        PracticeRound restarted = round(Player.A, 0);
        assertEquals(0, restarted.answered());
        clock.advance(601);
        assertThrows(IllegalStateException.class, restarted::prompt);
    }

    @Test
    void mondayRotationPrivacyMissedDaysAndRevocationAreReconciled() throws Exception {
        var store = journal();
        PracticeRound sunday = won(Player.A, 0);
        assertTrue(store.settle(Player.A, sunday));
        assertTrue(store.weekly(Player.B).isEmpty());
        store.participate(Player.A, true);
        assertEquals(List.of(new PracticeJournal.Rank("匿名学员", 30, false)), store.weekly(Player.B));
        clock.advance(86400);
        assertTrue(store.weekly(Player.B).isEmpty());
        assertFalse(store.settle(Player.A, sunday));
        assertTrue(store.settle(Player.A, won(Player.A, 0)));
        assertTrue(store.equip(Player.A, Outfit.RANGER));
        clock.advance(86400);
        assertTrue(store.settle(Player.A, won(Player.A, 0)));
        assertTrue(store.summary(Player.A).badges().contains("连续三天"));
        assertEquals(60, store.summary(Player.A).thisWeek());
        assertTrue(store.equip(Player.A, Outfit.PILOT));
        assertTrue(store.revoke(Player.A, LocalDate.of(2026, 12, 28), sunday.code()));
        assertFalse(store.revoke(Player.A, LocalDate.of(2026, 12, 28), sunday.code()));
        assertEquals(30, store.summary(Player.A).thisWeek());
        assertEquals(1, store.summary(Player.A).streak());
        assertEquals(Outfit.STARTER, store.summary(Player.A).outfit());
        store.participate(Player.A, false);
        assertTrue(journal().weekly(Player.A).isEmpty());
        clock.advance(172800);
        assertEquals(0, store.summary(Player.A).streak());
    }

    @Test
    void interactiveConsoleRestartsEachModeAndReturnsToStudyWithoutPersistingSubmittedText() throws Exception {
        StringBuilder commands = new StringBuilder();
        for (int mode = 1; mode <= 4; mode++) commands.append(mode).append("\n/r\nwrong\nwrong\nwrong\n");
        commands.append("8\nmap\n0\n");
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        var input = new BufferedReader(new StringReader(commands.toString()));
        new LocalStudyGames(input, new PrintStream(bytes, true, StandardCharsets.UTF_8),
                journal(), deck, clock, new Random(7)).run();
        String result = bytes.toString(StandardCharsets.UTF_8);
        assertEquals(4, result.split("已重开", -1).length - 1);
        assertEquals(4, result.split("本局 0/3", -1).length - 1);
        assertTrue(result.contains("Read about map"));
        assertEquals(0, journal().summary(Player.A).xp());
    }

    private static final class MutableClock extends Clock {
        private Instant now = Instant.parse("2026-12-27T09:00:00Z");
        @Override public ZoneId getZone() { return ZoneId.of("UTC"); }
        @Override public Clock withZone(ZoneId zone) { return Clock.fixed(now, zone); }
        @Override public Instant instant() { return now; }
        void advance(long seconds) { now = now.plus(Duration.ofSeconds(seconds)); }
    }
}
