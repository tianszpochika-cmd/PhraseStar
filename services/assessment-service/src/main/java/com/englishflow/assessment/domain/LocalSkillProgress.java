package com.englishflow.assessment.domain;

import com.englishflow.assessment.domain.AssessmentMistake.MistakeStatus;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Rebuild the bounded local skill view from ordered V15 receipts. No formal course or SRS IDs are minted. */
public final class LocalSkillProgress {
    private static final List<MistakeStatus> STAGES = List.of(MistakeStatus.PENDING_RETRY,
            MistakeStatus.DELAY_VERIFY_D1,MistakeStatus.DELAY_VERIFY_D7,MistakeStatus.MASTERED);
    private static final long DAY=86_400_000L;
    private final LocalSkillRepairs materials;
    private final String digest;
    private final Map<String,Totals> totals=new LinkedHashMap<>();
    private final Map<String,Mistake> mistakes=new LinkedHashMap<>();
    private int exams,expired,dictations,matches,writings,repairs,repairMatches;
    private int repeats,shadows,again;
    private long revision;

    public LocalSkillProgress(LocalSkillRepairs materials) {
        this.materials=materials;
        digest=materials.original().digest();
    }

    private static final class Totals {
        final String paper,skill;
        int correct,total,unanswered,unclassified;
        Totals(String paper,String skill) { this.paper=paper;this.skill=skill; }
        Map<String,Object> view() {
            return Map.of("paper",paper,"skill",skill,"correct",correct,"total",total,
                    "unanswered",unanswered,"unclassified",unclassified);
        }
    }

    private final class Mistake {
        final String paper,skill;
        final int question;
        int wrong,stage;
        String last;
        long next;
        Mistake(String paper,int question,String skill) { this.paper=paper;this.question=question;this.skill=skill; }
        void failed(String id,long at) { wrong++;stage=0;next=at;last=id; }
        boolean due(long now) { return stage<3 && next<=now; }
        LocalSkillMaterials.Rule rule() { return materials.item(paper,question,stage); }
        String reference() {
            // This public pin contains only public information and the prior attempt identity, never the answer.
            return SafePayloads.digest(List.of(materials.bundle().version(),paper,question,stage,last,rule().visible()));
        }
        Map<String,Object> view(long now,boolean available) {
            var data=new LinkedHashMap<String,Object>();
            data.put("paper",paper);
            data.put("question",question);
            data.put("skill",skill);
            data.put("wrongCount",wrong);
            data.put("state",STAGES.get(stage).name());
            data.put("due",due(now));
            if (stage<3) data.put("nextAt",next);
            if (available && due(now)) {
                data.put("variantRef",reference());
                data.put("exercise",rule().visible());
            }
            return data;
        }
    }

    public static boolean isReflection(Map<String,Object> row) {
        return row.keySet().equals(java.util.Set.of("attemptId","activity","completedAt","materialVersion","exerciseIndex","reflection"))
                && row.get("attemptId") instanceof String id && id.matches("skill_[a-f0-9]{32}")
                && LocalSkillMaterials.VERSION.equals(row.get("materialVersion"))
                && row.get("completedAt") instanceof Number time && time.longValue()>0
                && row.get("exerciseIndex") instanceof Integer index && index>=0 && index<3
                && ("REPEAT".equals(row.get("activity")) || "SHADOW".equals(row.get("activity")))
                && ("again".equals(row.get("reflection")) || "done".equals(row.get("reflection")));
    }

    public void accept(long sequence,String id,String activity,long at,Map<String,Object> receipt) {
        if (sequence<=revision || !id.equals(receipt.get("attemptId")) || !activity.equals(receipt.get("activity"))
                || !(receipt.get("completedAt") instanceof Number time) || time.longValue()!=at
                || !LocalSkillMaterials.VERSION.equals(receipt.get("materialVersion"))) throw invalid();
        revision=sequence;
        switch (activity) {
            case "DICTATION" -> { dictations++; if (flag(receipt,"matched")) matches++; }
            case "WRITING" -> writings++;
            case "REPEAT","SHADOW" -> {
                if (!isReflection(receipt)) throw invalid();
                if (activity.equals("REPEAT")) repeats++; else shadows++;
                if ("again".equals(receipt.get("reflection"))) again++;
            }
            case "CET4","CET6","checkpoint" -> exam(id,activity,at,receipt);
            case "REPAIR" -> {
                var detail=mistakes.get(receipt.get("paper")+"|"+receipt.get("question"));
                if (detail==null || !detail.due(at) || !detail.reference().equals(receipt.get("variantRef"))
                        || !SafePayloads.digest(detail.rule()).equals(receipt.get("rulePin"))) throw invalid();
                repairs++;
                if (flag(receipt,"matched")) {
                    detail.last=id;
                    detail.stage++;
                    // Same spacing as AssessmentMistake. Only the next distinct variant can advance a stage.
                    detail.next=at+(detail.stage==1 ? DAY : 7*DAY);
                    repairMatches++;
                } else detail.failed(id,at);
            }
            default -> throw invalid();
        }
    }

    private void exam(String id,String paper,long at,Map<String,Object> receipt) {
        if (flag(receipt,"expired")) {expired++;return;}
        if (!(receipt.get("review") instanceof List<?> review) || review.size()!=4
                || receipt.containsKey("materialPin") && !digest.equals(receipt.get("materialPin"))) throw invalid();
        if (receipt.containsKey("answered") && (!(receipt.get("answered") instanceof String mask)
                || !mask.matches("[01]{4}"))) throw invalid();
        String answered=(String)receipt.get("answered");
        int correct=0;
        for (int index=0;index<4;index++) {
            var rule=materials.original().papers().get(paper).get(index);
            if (!(review.get(index) instanceof Map<?,?> row) || !rule.skill().equals(row.get("skill"))
                    || !rule.stem().equals(row.get("stem")) || !rule.reference().equals(row.get("reference"))) throw invalid();
            var total=totals.computeIfAbsent(paper+"|"+rule.skill(),ignored -> new Totals(paper,rule.skill()));
            total.total++;
            // Old local records lack a response mask. Never assume an omitted answer was an attempted mistake.
            if (flag(row,"correct")) {
                if (answered!=null && answered.charAt(index)=='0') throw invalid();
                total.correct++;
                correct++;
            } else if (answered==null) total.unclassified++;
            else if (answered.charAt(index)=='0') total.unanswered++;
            else {
                int item=index;
                var mistake=mistakes.computeIfAbsent(paper+"|"+index,ignored -> new Mistake(paper,item,rule.skill()));
                mistake.failed(id,at);
            }
        }
        if (!Integer.valueOf(correct).equals(receipt.get("correct")) || !Integer.valueOf(4).equals(receipt.get("total"))) throw invalid();
        exams++;
    }

    public Map<String,Object> repair(String paper,int question,String variantRef,int option,long now) {
        var mistake=mistakes.get(paper+"|"+question);
        if (mistake==null || !mistake.due(now) || !mistake.reference().equals(variantRef)) return null;
        var rule=mistake.rule();
        return new LinkedHashMap<>(Map.of("paper",paper,"question",question,"variantRef",variantRef,
                "matched",materials.matches(rule,option),"rulePin",SafePayloads.digest(rule)));
    }

    public Map<String,Object> view(long now,String activePaper) {
        var result=new LinkedHashMap<String,Object>();
        result.put("serverNow",now);
        result.put("exams",exams);
        result.put("expired",expired);
        result.put("dictations",dictations);
        result.put("dictationMatches",matches);
        result.put("writings",writings);
        if (repeats+shadows>0) result.put("speaking",Map.of("repeat",repeats,"shadow",shadows,"again",again));
        result.put("repairs",repairs);
        result.put("repairMatches",repairMatches);
        result.put("skills",totals.values().stream().map(Totals::view).toList());
        var visible=new ArrayList<Map<String,Object>>();
        for (var mistake : mistakes.values()) {
            if (!mistake.paper.equals(activePaper)) visible.add(mistake.view(now,activePaper==null));
        }
        result.put("mistakes",visible);
        return result;
    }

    private static boolean flag(Map<?,?> row,String name) {
        if (row.get(name) instanceof Boolean value) return value;
        throw invalid();
    }
    private static IllegalArgumentException invalid() { return new IllegalArgumentException("invalid local skill history"); }
}
