package com.englishflow.content.web;

import com.englishflow.content.domain.ContentOperationException;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import static org.junit.jupiter.api.Assertions.*;

class ContentCatalogPageTest {
    private final List<Map<String,Object>> cards = IntStream.range(0,200)
            .mapToObj(i->Map.<String,Object>of("contentCode","lab.practice.workbook.a1."+i,
                    "contentVersionId",i+1,"targetLevel","A1","contentLocale","en-US","contentType","COURSE_UNIT"))
            .toList();

    private Map<String,Object> page(int n, String cursor, Integer size) {
        return ContentCatalogPage.of(cards.subList(0,n),"public",null,null,null,cursor,size,new HttpHeaders());
    }

    private static Map<?,?> meta(Map<String,Object> result) {
        assertEquals(java.util.Set.of("data","meta"),result.keySet());
        return (Map<?,?>)result.get("meta");
    }

    @Test void canonicalPagesCoverAnExactMultipleAndNoPhantomPage() {
        var first=page(200,null,100);
        assertEquals(cards.subList(0,100),first.get("data"));
        assertEquals(true,meta(first).get("hasMore"));
        String token=(String)meta(first).get("nextCursor");
        assertEquals(token,meta(page(200,null,100)).get("nextCursor"));
        var last=page(200,token,100);
        assertEquals(cards.subList(100,200),last.get("data"));
        assertNull(meta(last).get("nextCursor"));
        assertEquals(false,meta(last).get("hasMore"));
        assertEquals(20,meta(page(0,null,null)).get("pageSize"));
        assertEquals(List.of(),page(0,null,1).get("data"));
        assertEquals(20,((List<?>)page(21,null,null).get("data")).size());
    }

    @Test void rejectsInvalidWindowsAndOldOrDifferentCollections() {
        for(int size:List.of(0,101,-2))
            assertEquals(400,assertThrows(ContentOperationException.class,()->page(200,null,size)).status());
        assertEquals(400,assertThrows(ContentOperationException.class,()->page(200,"invalid",20)).status());
        String token=(String)meta(page(200,null,20)).get("nextCursor");
        assertEquals(409,assertThrows(ContentOperationException.class,()->page(199,token,20)).status());
        assertEquals(409,assertThrows(ContentOperationException.class,()->ContentCatalogPage.of(cards,
                "learner:platform",null,null,null,token,20,new HttpHeaders())).status());
        assertEquals(409,assertThrows(ContentOperationException.class,()->ContentCatalogPage.of(cards,
                "public",null,"A1",null,token,20,new HttpHeaders())).status());
        assertTrue(ContentCatalogPage.matches(cards.getFirst(),"COURSE_UNIT","A1","en-US"));
        assertFalse(ContentCatalogPage.matches(cards.getFirst(),null,"C2","en-US"));
    }
}
