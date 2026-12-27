package com.englishflow.gamification.local;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Clock;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import com.englishflow.gamification.local.PracticeJournal.Outfit;
import com.englishflow.gamification.local.PracticeJournal.Player;

/** Test source set only. The four release-gated games have no public route here. */
public final class LocalStudyGames {
    private final BufferedReader input;
    private final PrintStream out;
    private final PracticeJournal journal;
    private final List<PracticeRound.Card> cards;
    private final Clock clock;
    private final Random random;
    private Player player = Player.A;

    LocalStudyGames(BufferedReader input, PrintStream out, PracticeJournal journal,
                    List<PracticeRound.Card> cards, Clock clock, Random random) {
        this.input = input;
        this.out = out;
        this.journal = journal;
        this.cards = cards;
        this.clock = clock;
        this.random = random;
    }

    public static void main(String[] args) throws IOException {
        if (args.length != 2) throw new IllegalArgumentException("请使用 scripts/content/play-local-games.mjs");
        Path directory = Path.of(args[1]);
        try (FileChannel mutex = FileChannel.open(directory.resolve("practice.lock"),
                StandardOpenOption.WRITE, StandardOpenOption.CREATE, LinkOption.NOFOLLOW_LINKS);
             var lock = mutex.tryLock()) {
            if (lock == null) throw new IOException("本地演练已在其他窗口运行");
            var clock = Clock.systemUTC();
            var input = new BufferedReader(System.console() == null
                    ? new InputStreamReader(System.in, StandardCharsets.UTF_8) : System.console().reader());
            var journal = new PracticeJournal(directory.resolve("progress.properties"), clock);
            new LocalStudyGames(input, System.out, journal, PracticeRound.Card.load(Path.of(args[0])),
                    clock, new Random()).run();
        }
    }

    private String read() throws IOException {
        out.print("> ");
        out.flush();
        String raw = input.readLine();
        return raw == null ? "/q" : raw.strip().toLowerCase(Locale.ROOT);
    }

    void run() throws IOException {
        out.println("语学星 · 本机练习室    教研候选演练，不记入正式账号。");
        out.println("每局三题，答对两题通关。每种玩法每天只记一次练习经验，排行榜默认关闭。");
        while (true) {
            var stats = journal.summary(player);
            out.printf("%n%s  模拟学员 %s  |  %d XP  Lv.%d  连续 %d 天  最长 %d 天    %s%n",
                    stats.outfit().icon, player, stats.xp(), stats.level(), stats.streak(), stats.best(),
                    stats.badges().isEmpty() ? "" : String.join(" · ", stats.badges()));
            out.println("1 拼句小火车    2 单词消消乐    3 单词保卫战    4 拼图解谜");
            out.println("5 衣柜    6 匿名周榜    7 切换模拟学员    8 复习短文    0 退出");
            String command = read();
            switch (command) {
                case "0", "/q" -> { return; }
                case "1", "2", "3", "4" -> {
                    if (!play(PracticeRound.CODES.get(Integer.parseInt(command) - 1))) return;
                }
                case "5" -> wardrobe();
                case "6" -> leaderboard();
                case "7" -> player = player == Player.A ? Player.B : Player.A;
                case "8" -> study();
                default -> out.println("输入 0 到 8 选择操作。");
            }
        }
    }

    private boolean play(String code) throws IOException {
        PracticeRound round = new PracticeRound(player, code, cards, random, clock);
        out.println("输入答案，或 /p 暂停与继续，/r 重开，/b 返回，/q 退出。");
        while (!round.complete()) {
            if (round.expired()) break;
            if (round.paused()) out.println("已暂停。输入 /p 继续，累计最多暂停两分钟。");
            else out.printf("%n第 %d 题 / %d   %s%n", round.answered() + 1, PracticeRound.SIZE, round.prompt());
            String value = read();
            if ("/q".equals(value)) return false;
            if ("/b".equals(value)) return true;
            if ("/r".equals(value)) {
                round = new PracticeRound(player, code, cards, random, clock);
                out.println("已重开，本次从第一题开始。");
                continue;
            }
            if (round.expired()) break;
            if ("/p".equals(value)) {
                if (round.paused()) round.resume(); else round.pause();
            } else if (!round.paused() && !value.isBlank()) {
                PracticeRound.Feedback result = round.submit(value);
                out.printf("%s · %s    复习编号 %s%n", result.late() ? "超时" : result.correct() ? "正确" : "再练一次",
                        result.correction(), result.lesson().substring("local.en.".length()));
            }
        }
        if (!round.complete()) out.println("本局已超时，不计经验。");
        else {
            boolean awarded = journal.settle(player, round);
            out.printf("本局 %d/%d。%s%n", round.correct(), PracticeRound.SIZE,
                    awarded ? "已获得本地练习经验。" : round.passed() ? "今日已结算本玩法。" : "再试一次，或选 8 回顾原文。");
        }
        return true;
    }

    private void wardrobe() throws IOException {
        for (Outfit outfit : Outfit.values()) {
            out.printf("%d   %s %s    %d XP 解锁%n", outfit.ordinal() + 1, outfit.icon, outfit.label, outfit.required);
        }
        out.println("输入衣柜编号换装，直接回车返回。");
        String selected = read();
        if (selected.matches("[123]")) {
            out.println(journal.equip(player, Outfit.values()[Integer.parseInt(selected) - 1]) ? "已换装。" : "经验尚不足。");
        }
    }

    private void leaderboard() throws IOException {
        out.println("按北京时间周一清零。输入 + 参加，- 退出，直接回车只查看。");
        String selected = read();
        if (selected.equals("+") || selected.equals("-")) journal.participate(player, selected.equals("+"));
        List<PracticeJournal.Rank> ranks = journal.weekly(player);
        if (ranks.isEmpty()) out.println("本周还没有参加排名的练习记录。");
        for (int i = 0; i < ranks.size(); i++) {
            var entry = ranks.get(i);
            out.printf("%d  %s    %d XP%n", i + 1, entry.self() ? "我" : entry.alias(), entry.xp());
        }
    }

    private void study() throws IOException {
        out.println("输入作答反馈中的复习编号，直接回车随机复习。");
        String name = read();
        String lesson = name.isEmpty() ? cards.get(random.nextInt(cards.size())).lesson() : "local.en." + name;
        List<PracticeRound.Card> selected = cards.stream().filter(c -> c.lesson().equals(lesson)).toList();
        if (selected.isEmpty()) out.println("没有找到这节课，请核对编号。");
        else {
            selected.stream().map(card -> card.paragraph() + "\n" + card.translation()).distinct().forEach(out::println);
            out.println("本课词汇");
            selected.forEach(card -> out.println(card.word() + "  " + card.meaning()));
            out.println("句型示例");
            selected.stream().map(PracticeRound.Card::sentence).distinct().forEach(out::println);
        }
    }
}
