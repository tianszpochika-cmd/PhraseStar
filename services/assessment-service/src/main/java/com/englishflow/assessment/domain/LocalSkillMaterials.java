package com.englishflow.assessment.domain;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/** A single local edition, verified against the content workload on each read. */
public record LocalSkillMaterials(String version, String scope, List<String> dictation, List<List<String>> writing,
                                  Map<String,List<Rule>> papers) {
    public static final String VERSION = "local-skills-v1";
    private static final Pattern WORD = Pattern.compile("[a-z]+(?:'[a-z]+)*");
    private static final Set<String> SKILLS = Set.of("vocabulary","grammar","reading");
    private static final RuleScoringEngine SCORER = new RuleScoringEngine();

    public LocalSkillMaterials {
        if (!VERSION.equals(version) || !"LOCAL_SYNTHETIC_ONLY".equals(scope)
                || dictation.size() != 3 || writing.size() != 3
                || !papers.keySet().equals(Set.of("CET4","CET6","checkpoint"))) throw invalid();
        dictation = List.copyOf(dictation);
        writing = writing.stream().map(List::copyOf).toList();
        if (dictation.stream().anyMatch(LocalSkillMaterials::invalidText)
                || writing.stream().anyMatch(group -> group.isEmpty() || group.size() > 5
                || group.stream().anyMatch(LocalSkillMaterials::invalidText))) throw invalid();
        var immutable = new java.util.LinkedHashMap<String,List<Rule>>();
        Set<String> stems = new HashSet<>();
        for (var entry : papers.entrySet()) {
            var sheet = List.copyOf(entry.getValue());
            if (sheet.size() != 4 || sheet.stream().anyMatch(q -> !stems.add(q.stem()))) throw invalid();
            immutable.put(entry.getKey(),sheet);
        }
        papers = Map.copyOf(immutable);
    }

    public record Rule(String skill, String stem, List<String> options, String reference) {
        public Rule {
            options = List.copyOf(options);
            if (!SKILLS.contains(skill) || stem.isBlank() || stem.length() > 1024
                    || options.size() != 3 || new HashSet<>(options).size() != 3
                    || options.stream().anyMatch(LocalSkillMaterials::invalidText) || !options.contains(reference)) {
                throw invalid();
            }
        }

        public Map<String,Object> visible() {
            return Map.of("skill",skill,"stem",stem,"options",options);
        }
    }

    private static boolean invalidText(String value) {
        return value == null || value.isBlank() || value.length() > 512;
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("invalid local skill edition");
    }

    public String digest() {
        return SafePayloads.digest(List.of(version,dictation,writing,papers));
    }

    /** Match the browser's word boundaries. This is reference matching, not an essay quality score. */
    private static String words(String text) {
        String normalized = Normalizer.normalize(text,Normalizer.Form.NFKC).toLowerCase(Locale.ROOT).replace('’','\'');
        return String.join(" ", WORD.matcher(normalized).results().map(match -> match.group()).toList());
    }

    public boolean matches(String activity, int index, String response) {
        List<String> accepted = activity.equals("DICTATION") ? List.of(dictation.get(index)) : writing.get(index);
        var snapshot = new ContentSnapshot("local.skills." + activity.toLowerCase(Locale.ROOT),1,index + 1,index + 1,
                QuestionType.DICTATION, Map.of(), Map.of("acceptedAnswers",accepted.stream().map(LocalSkillMaterials::words).toList()),
                version,1,true);
        return Boolean.TRUE.equals(SCORER.score(snapshot,Map.of("text",words(response))).correct());
    }

    public Map<String,Object> grade(String paper, List<Integer> selections) {
        var rules = papers.get(paper);
        int correct = 0;
        Set<String> weak = new LinkedHashSet<>();
        List<Map<String,Object>> review = new ArrayList<>();
        for (int i = 0; i < rules.size(); i++) {
            Rule rule = rules.get(i);
            int choice = selections.get(i);
            var snapshot = new ContentSnapshot("local.skills." + paper,1,i+1,i+1,QuestionType.CHOICE,
                    rule.visible(),Map.of("correctOption",Integer.toString(rule.options().indexOf(rule.reference()))),
                    version,1,true);
            boolean ok = choice >= 0 && Boolean.TRUE.equals(SCORER.score(snapshot,
                    Map.of("selectedOptionKeys",List.of(Integer.toString(choice)))).correct());
            if (ok) correct++; else weak.add(rule.skill());
            review.add(Map.of("skill",rule.skill(),"stem",rule.stem(),"reference",rule.reference(),"correct",ok));
        }
        return Map.of("correct",correct,"total",4,"weak",List.copyOf(weak),"review",List.copyOf(review));
    }
}
