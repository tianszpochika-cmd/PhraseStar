package com.englishflow.content.web;

import com.englishflow.content.domain.ContentActor;
import com.englishflow.content.port.ContentIdempotencyPort;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class PublishedLexiconTest {
    private final ObjectMapper mapper=new ObjectMapper();
    private final PublishedLexicon lexicon=new PublishedLexicon(mock(JdbcTemplate.class),mapper);
    private final String key="lv_"+LocalLexiconMaterial.hash("trial-en|office").substring(0,32);
    private Map<String,Object> source() {
        var row=new LinkedHashMap<String,Object>();
        row.put("vocabularyId",key);
        row.put("word","office");row.put("meaningCn","办公室");row.put("level","A1");row.put("partOfSpeech","NOUN");
        row.put("examples",List.of(Map.of("en","An office.","cn","一间办公室。"),Map.of("en","The office is here.","cn","办公室在这里。")));
        row.put("collocations",List.of(Map.of("text","a small office","meaningCn","一间小办公室")));
        for(String name:List.of("forms","derivations","synonyms","confusables")) row.put(name,List.of());
        return row;
    }
    @Test void contentAndIndexMustAgreeAndOnlyClosedDisplayFieldsAreReadable() {
        var row=source();
        var json=mapper.writeValueAsString(row);
        assertEquals(row,lexicon.entry(json,key,"office","A1"));
        for(String field:row.keySet()) {
            var missing=source();
            missing.remove(field);
            reject(missing);
        }
        for(var tamper:Map.<String,Object>of(
                "word","officer","level","B2","vocabularyId","lv_"+"a".repeat(32),"forms",List.of(3),
                "definitionEn","","answerRule","private","partOfSpeech","NOUN\nextra",
                "collocations",List.of(Map.of("text","word","meaningCn","词","note","invalid")),
                "examples",List.of(Map.of("en","Only one","cn","一个"))).entrySet()) {
            var broken=source();
            broken.put(tamper.getKey(),tamper.getValue());
            reject(broken);
        }
        assertThrows(ResponseStatusException.class,()->lexicon.entry(json,key,"office","B2"));
        assertThrows(ResponseStatusException.class,()->lexicon.entry("{",key,"office","A1"));
        assertThrows(ResponseStatusException.class,()->lexicon.entry("null",key,"office","A1"));
    }
    private void reject(Map<String,Object> value) {
        var json=mapper.writeValueAsString(value);
        assertEquals(503,assertThrows(ResponseStatusException.class,()->lexicon.entry(json,key,"office","A1"))
                .getStatusCode().value());
    }
    @Test void cursorCannotBeReusedAfterVersionOrFilterChange() {
        var token=PublishedLexicon.token(1,"off","A1",key);
        assertEquals(token,PublishedLexicon.token(1,"off","A1",key));
        assertNotEquals(token,PublishedLexicon.token(2,"off","A1",key));
        assertNotEquals(token,PublishedLexicon.token(1,"on","A1",key));
        assertNotEquals(token,PublishedLexicon.token(1,"off","B1",key));
        assertEquals(400,assertThrows(ResponseStatusException.class,
                ()->lexicon.search("%",null,null,20,null,null)).getStatusCode().value());
        assertEquals(400,assertThrows(ResponseStatusException.class,
                ()->lexicon.search(null,null,null,101,null,null)).getStatusCode().value());
    }
    @Test void actorRoleAloneCannotInspectOrPublishLocalCopies() {
        var factory=mock(VerifiedContentPrincipalFactory.class);
        var caller=mock(Authentication.class);
        when(factory.from(caller)).thenReturn(new ContentActor("test.editor","platform",Set.of("content-editor","content-publisher"),Set.of(),false));
        var controller=new LocalLexiconAdminController(lexicon,factory,mock(ContentIdempotencyPort.class));
        assertEquals(403,assertThrows(ResponseStatusException.class,()->controller.read(caller)).getStatusCode().value());
        assertEquals(403,assertThrows(ResponseStatusException.class,()->controller.change(caller,"valid-request-key",Map.of())).getStatusCode().value());
    }
}
