package com.englishflow.content.application;

import com.englishflow.content.domain.ContentItem;
import com.englishflow.content.domain.ContentOperationException;
import com.englishflow.content.domain.ItemAvailability;
import com.englishflow.content.port.ContentItemRepository;
import java.text.Normalizer;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/** Checks the ordinary row author's structured exercise format, not the sealed assessment bank. */
final class ContentItemRules {
    private ContentItemRules() {}

    static void validate(ContentItemRepository repository, String pack, String kind, String id,
                         String stem, Map<String,Object> fields) {
        if (!Set.of("QUESTION","EXERCISE").contains(kind) || !fields.containsKey("questionType")) return;
        String type=String.valueOf(fields.get("questionType"));
        if (stem.isBlank() || stem.length()>2048) throw invalid();
        if (fields.containsKey("difficulty") && (!(fields.get("difficulty") instanceof Integer n) || n<1 || n>5)) throw invalid();
        switch(type) {
            case "CHOICE" -> {
                var options=strings(fields.get("options"),2,8,true);
                if (!(fields.get("answerIndex") instanceof Integer n) || n<0 || n>=options.size()) throw invalid();
            }
            case "REORDER" -> strings(fields.get("wordBank"),2,30,false);
            case "FILL_BLANK","CORRECTION","TRANSFORM" -> strings(fields.get("acceptedAnswers"),1,100,true);
            default -> throw invalid();
        }
        var variants=strings(fields.getOrDefault("variantIds",List.of()),0,20,true);
        if (!(fields.getOrDefault("variantVersions",List.of()) instanceof List<?> versions)
                || versions.size()!=variants.size()) throw invalid();
        for (int i=0;i<variants.size();i++) {
            var linked=reference(repository,pack,(String)variants.get(i),versions.get(i));
            if (linked.itemId().equals(id) || !linked.kind().equals(kind) || normalize(linked.stem()).equals(normalize(stem))
                    || !(fields.get("skill") instanceof String skill) || skill.isBlank()
                    || !type.equals(linked.fields().getOrDefault("questionType","CHOICE"))) throw invalid();
            for(String key:List.of("skill","cefr","difficulty")) {
                if (!Objects.equals(fields.get(key),linked.fields().get(key))) throw invalid();
            }
        }
        if (fields.containsKey("passageId") || fields.containsKey("passageVersion") || fields.containsKey("evidenceBlockId")) {
            var source=reference(repository,pack,String.valueOf(fields.get("passageId")),fields.get("passageVersion"));
            if (!source.kind().equals("PASSAGE") || !(fields.get("evidenceBlockId") instanceof String block)
                    || !block.matches("block-[1-9][0-9]{0,2}")) throw invalid();
            var paragraphs=strings(source.fields().get("paragraphs"),1,100,false);
            if (Integer.parseInt(block.substring(6))>paragraphs.size())throw invalid();
        }
    }

    private static ContentItem reference(ContentItemRepository repository,String pack,String id,Object pin) {
        var target=repository.findById(id).orElseThrow(ContentItemRules::invalid);
        if (!id.equals(target.itemId()) || !pack.equals(target.packCode()) || !"platform".equals(target.tenantId())
                || target.availability()==ItemAvailability.ARCHIVED || !(pin instanceof Integer || pin instanceof Long)
                || target.stateVersion()!=((Number)pin).longValue()) throw invalid();
        return target;
    }

    private static List<?> strings(Object value,int min,int max,boolean distinct) {
        if (!(value instanceof List<?> values) || values.size()<min || values.size()>max) throw invalid();
        var seen=new HashSet<String>();
        for(Object element:values) {
            if (!(element instanceof String text) || text.isBlank() || text.length()>4096
                    || distinct && !seen.add(normalize(text))) throw invalid();
        }
        return values;
    }

    private static String normalize(String text) {
        return Normalizer.normalize(text,Normalizer.Form.NFKC).toLowerCase(Locale.ROOT).trim().replaceAll("\\s+"," ");
    }

    private static ContentOperationException invalid() {
        return ContentOperationException.badRequest("ITEM_STRUCTURE_INVALID","check question, answer, linked item versions and paragraph");
    }
}
