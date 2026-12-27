package com.englishflow.assessment.domain;

import com.englishflow.assessment.domain.LocalSkillMaterials.Rule;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Every immutable original has a separate choice at D0, D1 and D7 in its own paper. */
public record LocalSkillRepairs(LocalSkillMaterials original,Bundle bundle) {
    public record Bundle(String version,String scope,List<List<Rule>> CET4,List<List<Rule>> CET6,
                         List<List<Rule>> checkpoint) {
        public Bundle {
            CET4=copy(CET4);
            CET6=copy(CET6);
            checkpoint=copy(checkpoint);
        }
        private static List<List<Rule>> copy(List<List<Rule>> value) {
            return value.stream().map(List::copyOf).toList();
        }
        List<List<Rule>> paper(String paper) {
            return switch (paper) {
                case "CET4" -> CET4;
                case "CET6" -> CET6;
                case "checkpoint" -> checkpoint;
                default -> throw invalid();
            };
        }
    }

    public LocalSkillRepairs {
        if (!"local-skills-repairs-v1".equals(bundle.version()) || !original.scope().equals(bundle.scope())) throw invalid();
        Set<String> seen = new HashSet<>();
        for (var group : original.papers().values()) for (Rule primary : group) seen.add(primary.stem().strip());
        for (var paper : original.papers().keySet()) {
            var groups = bundle.paper(paper);
            if (groups.size()!=4) throw invalid();
            for (int index=0;index<4;index++) {
                var primary = original.papers().get(paper).get(index);
                if (groups.get(index).size()!=3) throw invalid();
                for (var item : groups.get(index)) {
                    if (!primary.skill().equals(item.skill()) || !seen.add(item.stem().strip())) throw invalid();
                }
            }
        }
    }

    public Rule item(String paper,int question,int stage) { return bundle.paper(paper).get(question).get(stage); }

    public boolean matches(Rule rule,int option) {
        if (option<0 || option>=rule.options().size()) throw invalid();
        var question = new ContentSnapshot("local.skills.repairs",1,1,1,QuestionType.CHOICE,rule.visible(),
                Map.of("correctOption",Integer.toString(rule.options().indexOf(rule.reference()))),bundle.version(),1,true);
        return Boolean.TRUE.equals(new RuleScoringEngine().score(question,
                Map.of("selectedOptionKeys",List.of(Integer.toString(option)))).correct());
    }

    private static IllegalArgumentException invalid() { return new IllegalArgumentException("invalid repair edition"); }
}
