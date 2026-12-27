package com.englishflow.assessment.domain;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Closed projection. Never return the rest of the workload's material envelope. */
public record LocalSkillPhonetics(String scope, String setCode, List<Sound> items, List<Pair> pairs) {
    private static final Map<String,Long> COUNTS = Map.of(
            "MONOPHTHONG",12L, "DIPHTHONG",8L, "CONSONANT",24L, "TEACHING_VARIANT",4L);

    public LocalSkillPhonetics {
        if (!"LOCAL_SYNTHETIC_ONLY".equals(scope) || !"LOCAL_EN_48_V1".equals(setCode)
                || items.size() != 48 || pairs.isEmpty() || pairs.size() > 48) throw invalid();
        items = List.copyOf(items);
        pairs = List.copyOf(pairs);
        var ids = new HashSet<Integer>();
        var symbols = new HashSet<String>();
        var groups = new java.util.HashMap<String,Long>();
        for (var item : items) {
            if (item.phonemeId <= 0 || !ids.add(item.phonemeId) || !symbols.add(item.symbol)
                    || item.symbol.isBlank() || item.symbol.length() > 12
                    || !item.exampleWord.matches("[A-Za-z]{1,40}") || item.mouthProfile == null) throw invalid();
            groups.merge(item.group,1L,Long::sum);
        }
        if (!COUNTS.equals(groups)) throw invalid();
        var pairIds = new HashSet<Integer>();
        for (var pair : pairs) {
            if (pair.pairId < 1 || !pairIds.add(pair.pairId)
                    || pair.leftPhonemeId == pair.rightPhonemeId || !ids.contains(pair.leftPhonemeId)
                    || !ids.contains(pair.rightPhonemeId) || pair.leftWord.equalsIgnoreCase(pair.rightWord)
                    || !pair.leftWord.matches("[A-Za-z]{1,40}") || !pair.rightWord.matches("[A-Za-z]{1,40}")) throw invalid();
        }
    }

    public record Mouth(Double jawOpen, Double tongueHeight, Double lipRound, Boolean voicing) {
        public Mouth {
            if (voicing == null || !valid(jawOpen) || !valid(tongueHeight) || !valid(lipRound)) throw invalid();
        }
        private static boolean valid(Double value) { return value != null && value >= 0 && value <= 1; }
    }

    public record Sound(int phonemeId, String symbol, String exampleWord, String group, Mouth mouthProfile) {}
    public record Pair(int pairId, int leftPhonemeId, int rightPhonemeId, String leftWord, String rightWord) {}

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("invalid local phonetics edition");
    }
}
