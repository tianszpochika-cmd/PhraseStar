package com.englishflow.assessment.domain;

import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** One explicitly named grammar task and two reserved repair tasks per point. */
public record LocalGrammarMaterials(String version, String scope, List<Topic> topics) {
    public static final String VERSION = "local-grammar-v1";
    private static final RuleScoringEngine ENGINE = new RuleScoringEngine();
    public enum Kind { CHOICE, FILL_BLANK, ERROR_CORRECTION, TRANSFORM, REORDER, DISTINCTION }
    public enum Category { AGREEMENT, VERB_FORM, WORD_ORDER, TENSE_ASPECT, MEANING, STRUCTURE }
    public record Option(String id, String label) {
        public Option { require(id.matches("[a-z][0-9]{0,2}") && !label.isBlank() && label.length()<=160); }
    }

    public LocalGrammarMaterials {
        require(VERSION.equals(version) && "LOCAL_SYNTHETIC_ONLY".equals(scope) && topics.size()<=36);
        topics=List.copyOf(topics);
        var seen=new HashSet<String>();
        for (var topic:topics) require(seen.add(topic.topicCode));
    }

    public record Topic(String topicCode, String kind, String cefrLevel, String point, String contentCode,
                        long contentVersionId, List<Rule> exercises) {
        public Topic {
            require(topicCode.matches("[abc][12]-[a-z]+") && cefrLevel.matches("[ABC][12]") && contentVersionId>0
                    && topicCode.startsWith(cefrLevel.toLowerCase(Locale.ROOT)+"-")
                    && contentCode.matches("lab[.]practice[.]workbook[.]"+cefrLevel.toLowerCase(Locale.ROOT)+"[.][1-9][0-9]?")
                    && !point.isBlank() && point.length()<=160
                    && exercises.size()==GrammarReadingPack.required(GrammarReadingPack.Kind.GRAMMAR));
            exercises=List.copyOf(exercises);
            var prompts=new HashSet<String>();
            for (var rule:exercises) {
                rule.validate(Kind.valueOf(kind));
                require(prompts.add(rule.prompt));
            }
        }
        public String digest() {
            return SafePayloads.digest(List.of(VERSION,topicCode,kind,point,contentCode,contentVersionId,
                    exercises.stream().map(rule->List.of(rule.prompt,rule.accepted,rule.errorCategory.name(),
                        rule.explanation,rule.options.stream().map(o->List.of(o.id,o.label)).toList())).toList()));
        }
        public ScoringResult score(int index, Map<String,Object> answer) {
            require(index>=0 && index<exercises.size());
            Rule rule=exercises.get(index);
            QuestionType type;
            Map<String,Object> grading;
            Map<String,Object> attempt;
            switch (Kind.valueOf(kind)) {
                case CHOICE, DISTINCTION -> {
                    require(answer.keySet().equals(Set.of("selectedOptionId")) && rule.ids().contains(answer.get("selectedOptionId")));
                    type=QuestionType.CHOICE;
                    grading=Map.of("correctOptionKeys",rule.accepted);
                    attempt=Map.of("selectedOptionKeys",List.of(answer.get("selectedOptionId")));
                }
                case REORDER -> {
                    require(answer.keySet().equals(Set.of("orderedTokenIds")) && answer.get("orderedTokenIds") instanceof List<?>);
                    var ordered=(List<?>)answer.get("orderedTokenIds");
                    require(ordered.size()==rule.options.size() && new HashSet<>(ordered).equals(new HashSet<>(rule.ids())));
                    type=QuestionType.DRAG_SORTER;
                    grading=Map.of("answerKeyOrder",List.of(rule.accepted.getFirst().split(" ")));
                    attempt=Map.of("orderedTokenIds",ordered);
                }
                case ERROR_CORRECTION -> {
                    String replacement=response(answer);
                    type=QuestionType.ERROR_CORRECTION;
                    grading=correction(normalize(rule.accepted.getFirst()));
                    attempt=correction(replacement);
                }
                case FILL_BLANK, TRANSFORM -> {
                    String value=response(answer);
                    // A transformation is a constrained whole-sentence blank, never a loose contains() test.
                    type=QuestionType.FILL_BLANK;
                    grading=Map.of("acceptedAnswers",Map.of("field",rule.accepted.stream().map(LocalGrammarMaterials::normalize).toList()));
                    attempt=Map.of("blanks",List.of(Map.of("blankId","field","text",value)));
                }
                default -> throw new IllegalArgumentException("unsupported grammar task");
            }
            var fields=new java.util.LinkedHashMap<>(grading);
            fields.put("errorCategory",rule.errorCategory.name());
            var snapshot=new ContentSnapshot(contentCode,contentVersionId,index+1L,index+1L,type,
                    Map.of("prompt",rule.prompt),fields,VERSION,1,true);
            var result=ENGINE.score(snapshot,attempt);
            if (result.correct()==null) throw new IllegalStateException("unscored rule");
            return result;
        }
    }

    public record Rule(String prompt, List<Option> options, List<String> accepted, String explanation, Category errorCategory) {
        public Rule {
            options=options==null ? List.of() : List.copyOf(options);
            accepted=List.copyOf(accepted);
            require(!prompt.isBlank() && prompt.length()<=640 && !explanation.isBlank() && explanation.length()<=512
                && errorCategory!=null && !accepted.isEmpty() && accepted.size()<=6
                && accepted.stream().allMatch(value -> !value.isBlank() && value.length()<=320));
        }
        List<String> ids() { return options.stream().map(Option::id).toList(); }
        void validate(Kind kind) {
            require(options.size()<=20 && options.size()==new HashSet<>(ids()).size()
                    && options.stream().map(Option::label).distinct().count()==options.size());
            switch (kind) {
                case CHOICE, DISTINCTION -> require(options.size()>=2 && accepted.size()==1 && ids().contains(accepted.getFirst()));
                case REORDER -> {
                    var order=List.of(accepted.getFirst().split(" "));
                    require(options.size()>=3 && accepted.size()==1 && order.size()==options.size()
                        && new HashSet<>(order).equals(new HashSet<>(ids())) && !order.equals(ids()));
                }
                case ERROR_CORRECTION -> require(options.isEmpty() && accepted.size()==1 && prompt.matches(".*\\[[^]]+].*"));
                case FILL_BLANK, TRANSFORM -> require(options.isEmpty());
            }
        }
        public Map<String,Object> visible() {
            return options.isEmpty()?Map.of("prompt",prompt):Map.of("prompt",prompt,"options",options);
        }
        public String example(Kind kind) {
            return switch (kind) {
                case CHOICE, DISTINCTION -> label(accepted.getFirst());
                case REORDER -> String.join(" ",java.util.Arrays.stream(accepted.getFirst().split(" ")).map(this::label).toList());
                default -> accepted.getFirst();
            };
        }
        private String label(String id) {
            return options.stream().filter(o->o.id.equals(id)).findFirst().orElseThrow().label;
        }
    }

    private static String response(Map<String,Object> answer) {
        require(answer.keySet().equals(Set.of("text")) && answer.get("text") instanceof String);
        String text=(String)answer.get("text");
        require(text.length()<=320 && text.matches("[A-Za-z0-9 ,.'?!’“”-]+") && text.matches(".*[a-zA-Z].*"));
        return normalize(text);
    }
    private static String normalize(String text) {
        return text.trim().toLowerCase(Locale.ROOT).replace('’','\'').replaceAll(" +"," ").replaceFirst("[.]$","");
    }
    private static Map<String,Object> correction(String replacement) {
        return Map.of("selectedSpanIds",List.of("marked"),"replacements",Map.of("marked",replacement));
    }
    private static void require(boolean ok) {
        if (!ok) throw new IllegalArgumentException("invalid grammar edition or response");
    }
}
