package com.englishflow.gamification.local;

import com.englishflow.gamification.domain.GameCatalog;
import com.englishflow.gamification.domain.StudyChallenge;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Objects;
import java.util.Random;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

/** Offline exercise harness. Challenge answers stay here, never in the player-facing prompt. */
final class PracticeRound {
    static final List<String> CODES = StudyChallenge.CODES;
    static final int SIZE = StudyChallenge.SIZE;
    private static final Duration DEFENSE_WAVE = Duration.ofSeconds(20);

    record Card(String lesson, String word, String meaning, String sentence, String paragraph, String translation)
            implements StudyChallenge.Term {
        Card {
            if (!lesson.startsWith("local.en.") || !word.matches("[a-z]+") || meaning.isBlank() || sentence.isBlank()) {
                throw new IllegalArgumentException("题单字段不完整");
            }
        }

        static List<Card> load(Path file) throws IOException {
            try (var lines = Files.lines(file)) {
                return lines.map(line -> {
                    String[] parts = line.split("\\t", -1);
                    if (parts.length != 6) throw new IllegalArgumentException("题单格式错误");
                    return new Card(parts[0], parts[1], parts[2], parts[3], parts[4], parts[5]);
                }).toList();
            }
        }
    }

    record Feedback(boolean correct, boolean late, String correction, String lesson) {}
    private record Challenge(String text, String expected, String explanation, String lesson) {}
    private final GameCatalog.GameDefinition game;
    private final PracticeJournal.Player player;
    private final Clock clock;
    private final List<Challenge> challenges;
    private final Instant roundStart;
    private Instant completedAt;
    private Instant waveStart;
    private Instant pausedAt;
    private Duration pauseTime = Duration.ZERO;
    private int answered;
    private int correct;

    PracticeRound(PracticeJournal.Player player, String code, List<Card> deck, Random random, Clock clock) {
        if (!CODES.contains(code) || deck.size() < SIZE * 3) throw new IllegalArgumentException("未开放的游戏或题单不足");
        this.player = Objects.requireNonNull(player);
        game = GameCatalog.find(code).orElseThrow();
        this.clock = Objects.requireNonNull(clock);
        List<Card> cards = new ArrayList<>(deck);
        Collections.shuffle(cards, random);
        var lessons = new java.util.HashSet<String>();
        cards.removeIf(card -> !lessons.add(card.lesson()));
        if (cards.size() < SIZE * 3) throw new IllegalArgumentException("需要不同的课程");
        List<Challenge> questions = new ArrayList<>();
        for (int i = 0; i < SIZE; i++) {
            List<Card> group = cards.subList(i * 3, i * 3 + 3);
            questions.add(prompt(code, group, random));
        }
        challenges = List.copyOf(questions);
        roundStart = waveStart = clock.instant();
    }

    private static String menu(List<String> entries) {
        return IntStream.range(0, entries.size()).mapToObj(i -> (i + 1) + ". " + entries.get(i))
                .collect(Collectors.joining("    "));
    }

    private static Challenge prompt(String code, List<Card> group, Random random) {
        StudyChallenge q = StudyChallenge.make(code, group, random);
        String text = switch (code) {
            case "SENTENCE_TRAIN" -> "拼句小火车 · 按原句顺序输入车厢编号\n" + menu(q.labels());
            case "WORD_MATCH" -> "单词消消乐 · 按英文顺序写出三个释义编号\n"
                    + String.join("    ", q.words()) + "\n" + menu(q.labels());
            case "WORD_DEFENSE" -> "单词保卫战 · 20 秒内选出“" + q.instruction() + "”对应的单词\n" + menu(q.labels());
            case "WORD_PUZZLE" -> "拼图解谜 · 把字母拼成表示“" + q.instruction() + "”的单词\n"
                    + String.join("  ", q.labels());
            default -> throw new IllegalArgumentException("未知玩法");
        };
        return new Challenge(text, q.expected().replace(",", ""), q.correction(), q.lesson());
    }

    String code() { return game.gameCode(); }
    PracticeJournal.Player player() { return player; }
    Instant completedAt() { return completedAt; }
    int answered() { return answered; }
    int correct() { return correct; }
    boolean paused() { return pausedAt != null; }
    boolean complete() { return answered == challenges.size(); }

    boolean expired() {
        Instant now = clock.instant();
        Duration totalPause = pauseTime.plus(paused() ? Duration.between(pausedAt, now) : Duration.ZERO);
        return totalPause.compareTo(Duration.ofMinutes(game.pauseLimitMinutes())) > 0 ||
                Duration.between(roundStart, now).minus(totalPause).compareTo(Duration.ofMinutes(game.maxMinutes())) > 0;
    }

    boolean passed() {
        // Incomplete sessions and fabricated completion commands can never grant practice XP.
        return complete() && correct * 100 >= game.passAccuracyPercent() * answered &&
                answered * 100 >= game.passCompletionPercent() * challenges.size();
    }

    String prompt() {
        ensurePlayable();
        return challenges.get(answered).text();
    }

    void pause() {
        ensurePlayable();
        pausedAt = clock.instant();
    }

    void resume() {
        if (!paused() || expired()) throw new IllegalStateException("暂停已结束");
        Duration length = Duration.between(pausedAt, clock.instant());
        waveStart = waveStart.plus(length);
        pauseTime = pauseTime.plus(length);
        pausedAt = null;
    }

    Feedback submit(String input) {
        ensurePlayable();
        Challenge current = challenges.get(answered++);
        boolean late = code().equals("WORD_DEFENSE") && Duration.between(waveStart, clock.instant()).compareTo(DEFENSE_WAVE) > 0;
        boolean accepted = !late && current.expected().equalsIgnoreCase(input.trim().replace(" ", ""));
        if (accepted) correct++;
        waveStart = clock.instant();
        if (complete()) completedAt = waveStart;
        return new Feedback(accepted, late, current.explanation(), current.lesson());
    }

    private void ensurePlayable() {
        if (paused() || complete() || expired()) throw new IllegalStateException("当前回合不可作答");
    }
}
