package com.englishflow.gamification.domain;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Random;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

/** Server-side round construction, also used by the offline rules harness.
 * Never serialize a StudyChallenge into a learner response. */
public record StudyChallenge(String instruction, List<String> labels, List<String> words,
                             String expected, String correction, String lesson) {
    public interface Term {
        String lesson();
        String word();
        String meaning();
        String sentence();
    }

    public static final List<String> CODES = List.of("SENTENCE_TRAIN", "WORD_MATCH", "WORD_DEFENSE", "WORD_PUZZLE");
    public static final int SIZE = 3;

    public static StudyChallenge make(String code, List<? extends Term> group, Random random) {
        if (group.size() != 3) throw new IllegalArgumentException("three cards required");
        var card = group.getFirst();
        return switch (code) {
            case "SENTENCE_TRAIN" -> {
                String[] pieces = card.sentence().split(" +");
                int count = Math.min(5, pieces.length);
                if (count < 2) throw new IllegalArgumentException("incomplete sentence");
                List<String> chunks = new ArrayList<>();
                for (int i = 0; i < count; i++) {
                    chunks.add(String.join(" ", Arrays.copyOfRange(pieces, i * pieces.length / count,
                            (i + 1) * pieces.length / count)));
                }
                List<Integer> order = shuffled(count, random);
                yield new StudyChallenge("", order.stream().map(chunks::get).toList(), List.of(),
                        positions(order), card.sentence(), card.lesson());
            }
            case "WORD_MATCH" -> {
                List<Integer> order = shuffled(group.size(), random);
                String correction = group.stream().map(c -> c.word() + " " + c.meaning()).collect(Collectors.joining("，"));
                yield new StudyChallenge("", order.stream().map(i -> group.get(i).meaning()).toList(),
                        group.stream().map(Term::word).toList(), positions(order), correction, card.lesson());
            }
            case "WORD_DEFENSE" -> {
                int index = random.nextInt(group.size());
                var target = group.get(index);
                yield new StudyChallenge(target.meaning(), group.stream().map(Term::word).toList(), List.of(),
                        String.valueOf(index + 1), target.word() + " " + target.meaning(), target.lesson());
            }
            case "WORD_PUZZLE" -> {
                var letters = new ArrayList<>(List.of(card.word().split("")));
                Collections.shuffle(letters, random);
                if (String.join("", letters).equals(card.word())) Collections.rotate(letters, 1);
                yield new StudyChallenge(card.meaning(), List.copyOf(letters), List.of(),
                        card.word(), card.word(), card.lesson());
            }
            default -> throw new IllegalArgumentException("unknown game");
        };
    }

    private static List<Integer> shuffled(int count, Random random) {
        var order = IntStream.range(0, count).boxed().collect(Collectors.toCollection(ArrayList::new));
        Collections.shuffle(order, random);
        if (IntStream.range(0, count).allMatch(i -> i == order.get(i))) Collections.rotate(order, 1);
        return order;
    }

    private static String positions(List<Integer> order) {
        return IntStream.range(0, order.size()).mapToObj(i -> String.valueOf(order.indexOf(i) + 1))
                .collect(Collectors.joining(","));
    }
}
