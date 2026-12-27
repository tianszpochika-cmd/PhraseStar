package com.englishflow.content.web;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

class PublishedCurriculumTest {
    private static final String CODE = "lab.practice.gate";
    private static final List<Long> IDS = List.of(11L, 12L, 13L);

    @Test
    void onlyCurrentMatchedWorkbookPrimariesLeaveTheOwner() {
        String code = "lab.practice.workbook.a1.1";
        var groups = new java.util.ArrayList<PublishedCurriculum.Group>();
        var items = new java.util.ArrayList<Map<String,Object>>();
        for (int i = 1; i <= 5; i++) {
            String key = code + ".skill." + i;
            long id = 10L * i;
            groups.add(new PublishedCurriculum.Group(code, 104L, key, "READING", "A1",
                    600+i, List.of(id, id+1, id+2)));
            items.add(Map.of("itemCode", key, "displayOrder", i, "stimulusRef", "ignored"));
            if (i >= 4) {
                var list = PublishedCurriculum.workbookQuestions(code,104L,"A1",items,groups);
                assertEquals(i, list.size());
                for (int j=1; j<=i; j++) assertEquals(Map.of("itemCode",code+".skill."+j,
                        "questionItemId",Long.toString(j*10L)), list.get(j-1));
            }
        }
        assertThrows(ResponseStatusException.class,()->PublishedCurriculum.workbookQuestions(code,103L,"A1",items,groups));
        assertThrows(ResponseStatusException.class,()->PublishedCurriculum.workbookQuestions(code,104L,"B1",items,groups));
        assertThrows(ResponseStatusException.class,()->PublishedCurriculum.workbookQuestions(CODE,104L,"A1",items,groups));
        assertThrows(ResponseStatusException.class,()->PublishedCurriculum.workbookQuestions(code,104L,"A1",items.reversed(),groups));
        assertThrows(ResponseStatusException.class,()->PublishedCurriculum.workbookQuestions(code,104L,"A1",items,groups.subList(0,4)));
        items.set(2, items.getFirst());
        assertThrows(ResponseStatusException.class,()->PublishedCurriculum.workbookQuestions(code,104L,"A1",items,groups));
    }
    private static Map<String, Object> variant(long version, String stage) {
        return PublishedCurriculum.selectVariant(CODE, version, "SAME_PUBLISHED_SKILL", IDS, 11L, stage);
    }

    @Test
    void delayedVariantIsDistinctAndVersionBound() {
        var first = variant(72L, "IMMEDIATE_REPAIR");
        var tomorrow = variant(72L, "D1");
        assertEquals(4, variant(72L, null).size());
        assertEquals("12", first.get("questionItemId"));
        assertEquals("13", tomorrow.get("questionItemId"));
        assertEquals("12", variant(72L, "D7").get("questionItemId"));
        assertEquals(first.get("variantCatalogDigest"), tomorrow.get("variantCatalogDigest"));
        assertNotEquals(first.get("variantCatalogDigest"), variant(73L, "D1").get("variantCatalogDigest"));
        assertThrows(ResponseStatusException.class, () -> PublishedCurriculum.selectVariant(
                CODE, 1L, "SAME_PUBLISHED_SKILL", List.of(11L,11L), 11L, "D1"));
    }

    @Test
    void skillCannotAuthorizeAnotherQuestionsTypeOrInventAnItem() {
        var questions = IDS.stream().map(id->Map.<String,Object>of("itemId", id)).toList();
        Map<String,Object> item = Map.of("itemCode", CODE+".skill.6", "displayOrder", 6,
                "definition", Map.of("lessonOrder", 1, "skill", "BASIC_GRAMMAR", "questionIds", IDS));
        var result = PublishedCurriculum.itemTypes(CODE, 88L, Map.of("items", List.of(item), "targetLevel","A1"),questions);
        assertEquals(Map.of(11L,"GRAMMAR",12L,"GRAMMAR",13L,"GRAMMAR"),result);
        assertThrows(ResponseStatusException.class,()->PublishedCurriculum.itemTypes(CODE,88L,
                Map.of("items",List.of(item)), questions.subList(0,2)));
        assertThrows(ResponseStatusException.class,()->PublishedCurriculum.itemTypes(CODE,88L,
                Map.of("items",List.of(item,item)), questions));
    }
}
