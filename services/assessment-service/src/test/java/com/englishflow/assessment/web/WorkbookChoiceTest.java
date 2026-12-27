package com.englishflow.assessment.web;

import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

class WorkbookChoiceTest {
    // Independent Web Crypto/Node vector. Deliberately use a different field order on the wire.
    private final Map<String,Object> answer=Map.of("selectedOptionIds",List.of("b"),"sequence",0,
            "responseType","CHOICE","itemId",73642L,"responseDigest","65b0dd64acf9a35b93ab3d6ea361fe7d1e05ee6539174ca5b3fd92d01565c586");
    private final Map<String,Object> body=Map.of("expectedStateVersion",1,"submissionId","sub_workbook456",
            "items",List.of(answer),"submissionDigest","a65bb0ca55e73cc90e3e1e87d108c663496add42013042cc4da780354feee6d5");
    @Test void contractChoiceUsesThePinnedGraderWithoutClientScore() {
        var choice=WorkbookChoice.verify(body);
        assertEquals(body.get("submissionDigest"),choice.digest());
        assertEquals(List.of(Map.of("itemId",73642L,"sequence",0,
                "response",Map.of("responseType","CHOICE","selectedOptionIds",List.of("b")))),choice.submissions());
        assertTrue(WorkbookChoice.isFlat(body,List.of(answer)));
        assertFalse(WorkbookChoice.isFlat(Map.of(),choice.submissions()));
    }
    @Test void immutableOneItemOnly() {
        for(String field:List.of("itemId","selectedOptionIds","responseDigest","responseType","sequence")) {
            var row=new LinkedHashMap<>(answer);
            row.remove(field);
            reject("items",List.of(row));
        }
        for(var entry:Map.<String,Object>of("score",1,"response",Map.of(),"itemId",73642.0,"sequence",1,
                "selectedOptionIds",List.of("a"),"responseDigest","0".repeat(64)).entrySet()) {
            var row=new LinkedHashMap<>(answer);
            row.put(entry.getKey(),entry.getValue());
            reject("items",List.of(row));
        }
        reject("items",List.of(answer,answer));
        reject("items",List.of(answer,"extra"));
        reject("submissionDigest","a".repeat(64));
        reject("scoreBucket","FULL");
        reject("clientEventId","");
        reject("expectedStateVersion",0);
    }
    private void reject(String key,Object value) {
        var altered=new LinkedHashMap<>(body);
        altered.put(key,value);
        assertEquals(400,assertThrows(ResponseStatusException.class,
                ()->WorkbookChoice.verify(altered)).getStatusCode().value());
    }
}
