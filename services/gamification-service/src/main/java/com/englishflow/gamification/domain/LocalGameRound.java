package com.englishflow.gamification.domain;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;

/** Only the randomization seed and progress are durable. Rebuild each round from the
 * same version of the synthetic deck. A changed deck never changes a question in play. */
public record LocalGameRound(String sessionId, String gameCode, String deckVersion, long seed,
                             State state, int seq, int position, int correct, long started, long wave,
                             long pausedAt, long pausedMillis, boolean lastCorrect, boolean late, int xp) {
    public enum State { RUNNING, PAUSED, FEEDBACK, FINISHED, ABANDONED }
    public record Card(String lesson, String word, String meaning, String sentence) implements StudyChallenge.Term {}
    private static final int SIZE = StudyChallenge.SIZE;
    private static final long WAVE_MS = 20000;

    public static LocalGameRound start(String sessionId, String code, String version, long seed, long now) {
        if (!StudyChallenge.CODES.contains(code)) throw new IllegalArgumentException("unsupported game");
        return new LocalGameRound(sessionId,code,version,seed,State.RUNNING,1,1,0,now,now,0,0,false,false,0);
    }

    public boolean over(long now) {
        var rule = GameCatalog.find(gameCode).orElseThrow();
        long pause = pausedMillis + (state == State.PAUSED ? Math.max(0,now-pausedAt) : 0);
        return state == State.FINISHED || state == State.ABANDONED ||
                pause > Duration.ofMinutes(rule.pauseLimitMinutes()).toMillis() ||
                now-started-pause > Duration.ofMinutes(rule.maxMinutes()).toMillis();
    }

    public boolean passed() {
        var rule = GameCatalog.find(gameCode).orElseThrow();
        return state == State.FINISHED && position == SIZE && correct*100 >= rule.passAccuracyPercent()*SIZE;
    }

    private StudyChallenge current(List<Card> source) {
        var deck = new ArrayList<>(source);
        var random = new Random(seed);
        Collections.shuffle(deck, random);
        Set<String> lessons = new HashSet<>(), words = new HashSet<>(), meanings = new HashSet<>();
        List<Card> group = new ArrayList<>();
        int offset = (position-1)*3;
        int seen = 0;
        for (var card : deck) {
            if (lessons.contains(card.lesson) || words.contains(card.word) || meanings.contains(card.meaning)) continue;
            lessons.add(card.lesson);
            words.add(card.word);
            meanings.add(card.meaning);
            if (seen++ >= offset) group.add(card);
            if (group.size() == 3) {
                // Reconstruct the same deck after a restart, but draw a distinct sub-seed
                // for each position so the three questions do not share a permutation.
                long questionSeed = 0;
                for (int i=0; i<position; i++) questionSeed = random.nextLong();
                return StudyChallenge.make(gameCode,group,new Random(questionSeed));
            }
        }
        throw new IllegalStateException("deck has too few distinct cards");
    }

    public LocalGameRound move(String action, String answer, long now, List<Card> deck) {
        if (now < started || state == State.ABANDONED || state == State.FINISHED) throw conflict();
        if ("ABANDON".equals(action)) return changed(State.ABANDONED, position,correct,wave,0,pausedMillis,false,false);
        if (over(now)) throw conflict();
        return switch(action) {
            case "PAUSE" -> {
                if (state != State.RUNNING) throw conflict();
                yield changed(State.PAUSED,position,correct,wave,now,pausedMillis,false,false);
            }
            case "RESUME" -> {
                if (state != State.PAUSED || now<pausedAt) throw conflict();
                long pause = now-pausedAt;
                yield changed(State.RUNNING,position,correct,wave+pause,0,pausedMillis+pause,false,false);
            }
            case "ANSWER" -> {
                if (state != State.RUNNING || now<wave) throw conflict();
                var question = current(deck);
                if ("WORD_PUZZLE".equals(gameCode)) {
                    if (!answer.matches("[a-z]{1,64}")) throw new IllegalArgumentException("spelling required");
                } else {
                    int count = "WORD_DEFENSE".equals(gameCode) ? 1 : question.labels().size();
                    var tokens = answer.split(",",-1);
                    var choices = new HashSet<String>();
                    if (tokens.length != count) throw new IllegalArgumentException("incomplete response");
                    for (var token : tokens) if (!token.matches("[1-9]") ||
                            Integer.parseInt(token)>question.labels().size() || !choices.add(token))
                        throw new IllegalArgumentException("invalid choice");
                }
                boolean timeout = "WORD_DEFENSE".equals(gameCode) && now-wave > WAVE_MS;
                // Distinct positions may carry identical words (e.g. two "the" chunks).
                // Validate the permutation above, then grade the reconstructed sentence.
                boolean matches = "SENTENCE_TRAIN".equals(gameCode)
                        ? java.util.Arrays.stream(answer.split(",")).map(Integer::parseInt)
                                .map(i -> question.labels().get(i-1)).collect(java.util.stream.Collectors.joining(" "))
                                .equals(question.correction())
                        : answer.equals(question.expected());
                boolean right = !timeout && matches;
                yield changed(State.FEEDBACK,position,correct+(right?1:0),wave,0,pausedMillis,right,timeout);
            }
            case "NEXT" -> {
                if (state != State.FEEDBACK) throw conflict();
                yield position == SIZE
                        ? changed(State.FINISHED,position,correct,wave,0,pausedMillis,lastCorrect,late)
                        : changed(State.RUNNING,position+1,correct,now,0,pausedMillis,false,false);
            }
            default -> throw new IllegalArgumentException("unknown action");
        };
    }

    private static IllegalStateException conflict() { return new IllegalStateException("game state changed"); }

    private LocalGameRound changed(State status,int nextPosition,int score,long startWave,long pauseStart,
                                   long paused,boolean right,boolean timedOut) {
        return new LocalGameRound(sessionId,gameCode,deckVersion,seed,status,seq+1,nextPosition,score,
                started,startWave,pauseStart,paused,right,timedOut,0);
    }

    public LocalGameRound awarded(int amount) {
        if (!passed() || xp != 0 || amount <= 0) throw conflict();
        return new LocalGameRound(sessionId,gameCode,deckVersion,seed,state,seq,position,correct,started,
                wave,pausedAt,pausedMillis,lastCorrect,late,amount);
    }

    public Map<String,Object> view(List<Card> deck, long now) {
        Map<String,Object> data = new LinkedHashMap<>();
        data.put("sessionId",sessionId);
        data.put("gameCode",gameCode);
        State shown = state!=State.FINISHED && over(now) ? State.ABANDONED : state;
        data.put("state",shown.name());
        data.put("seq",seq);
        data.put("total",SIZE);
        data.put("position",position);
        data.put("correct",correct);
        if (shown == State.RUNNING) {
            var q = current(deck);
            Map<String,Object> body = new LinkedHashMap<>();
            body.put("itemCode", q.lesson());
            body.put("instruction",q.instruction());
            body.put("labels",q.labels());
            if (!q.words().isEmpty()) body.put("words",q.words());
            if ("WORD_DEFENSE".equals(gameCode)) body.put("remainingMs",Math.max(0, WAVE_MS-(now-wave)));
            data.put("challenge", body);
        }
        if (shown == State.FEEDBACK) data.put("feedback", Map.of("correct",lastCorrect,
                "late",late,"correction",current(deck).correction()));
        if (shown == State.FINISHED) {
            data.put("passed",passed());
            data.put("xp",xp);
        }
        return data;
    }
}
