package com.englishflow.content.web;

import static org.junit.jupiter.api.Assertions.*;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

class LocalPracticeContentTest {
    @Test void clipsHaveSeparateStableScopesAndNoFreeTextInput() throws Exception {
        var content=new LocalPracticeContent(null,new ObjectMapper(),null);
        assertEquals("leaf",content.sourceText("SOUND","60101"));
        assertEquals("ship",content.sourceText("PAIR","60201:left"));
        assertEquals("sheep",content.sourceText("PAIR","60201:right"));
        assertEquals("1411b5d2cbee733f214e8144d68da392577ea964bb32345d0653c9f26dda3549",
                LocalPracticeContent.clip("SOUND","60101","leaf").get("clipId"));
        var line=content.sourceText("REFERENCE","0");
        assertEquals("63a0a6ed0fec649554017eb036635478cd5ca8193b02e01f3af076ecbf8d3f45",
                LocalPracticeContent.clip("REFERENCE","0",line).get("clipId"));
        assertNotEquals(LocalPracticeContent.clip("SOUND","60101","leaf"),LocalPracticeContent.clip("WORD","60101","leaf"));
        assertThrows(ResponseStatusException.class,()->content.sourceText("REFERENCE","3"));
        assertThrows(ResponseStatusException.class,()->content.sourceText("COURSE","../file"));
    }
    @Test void writingWorkshopHasEighteenPromptsEvenWhenTheCourseShelfIsEmpty() throws Exception {
        var db=new JdbcTemplate() {
            @Override public List<Map<String,Object>> queryForList(String sql,Object... args) { return List.of(); }
        };
        var content=new LocalPracticeContent(db,new ObjectMapper(),null);
        var source=content.source(null);
        assertEquals(List.of(),source.get("courses"));
        var rows=(List<?>)source.get("writing");
        assertEquals(18,rows.size());
        for(var item:rows) {
            var row=(Map<?,?>)item;
            assertTrue(((List<?>)row.get("references")).size()>=2);
            assertTrue(row.get("promptPin").toString().matches("[a-f0-9]{64}"));
        }
        assertThrows(ResponseStatusException.class,()->content.source("lab.practice.withdrawn"));
    }
}
