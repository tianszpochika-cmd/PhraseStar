package com.englishflow.content.web;

import com.englishflow.content.domain.ContentOperationException;
import com.englishflow.content.domain.ContentPayloadHash;
import com.englishflow.content.domain.ContentRequestContext;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpHeaders;

/** Page only freshly authorized cards. The cursor binds the entire ordered
 * projection, since the largest epoch alone cannot detect all withdrawals. */
final class ContentCatalogPage {
    private ContentCatalogPage() {}

    static Map<String,Object> of(List<Map<String,Object>> cards, String audience, String type,
            String level, String locale, String cursor, Integer requested, HttpHeaders headers) {
        int size = requested == null ? 20 : requested;
        if (size < 1 || size > 100) throw badPage();
        String snapshot = ContentPayloadHash.sha256(Map.of("cards",cards,"audience",audience,
                "type",filter(type),"level",filter(level),"locale",filter(locale)));
        int start = 0;
        if (cursor != null) {
            if (!cursor.matches("cat1[.][1-9][0-9]{0,8}[.][0-9a-f]{64}")) throw badPage();
            start = Integer.parseInt(cursor.substring(5, cursor.indexOf('.',5)));
            if (start >= cards.size() || !token(snapshot,start).equals(cursor)) {
                throw ContentOperationException.conflict("CONTENT_CATALOG_CHANGED","refresh the catalog before continuing");
            }
        }
        int end = Math.min(cards.size(),start+size);
        String requestId = headers.getFirst("X-Request-Id");
        String traceId = headers.getFirst("X-Trace-Id");
        var fallback = ContentRequestContext.local();
        var meta = new LinkedHashMap<String,Object>();
        meta.put("requestId",requestId!=null && requestId.matches("[A-Za-z][A-Za-z0-9._-]{7,127}") ? requestId : fallback.requestId());
        meta.put("traceId",traceId!=null && traceId.matches("[a-f0-9]{32}") ? traceId : fallback.traceId());
        meta.put("apiVersion","v1");
        meta.put("schemaVersion","1.0.0");
        meta.put("serverTime",Instant.now().toString());
        meta.put("pageSize",size);
        meta.put("hasMore",end < cards.size());
        meta.put("nextCursor",end < cards.size() ? token(snapshot,end) : null);
        return Map.of("data",List.copyOf(cards.subList(start,end)),"meta",meta);
    }

    static boolean matches(Map<String,Object> row,String type,String level,String locale) {
        return accepts(type,row.get("contentType")) && accepts(level,row.get("targetLevel"))
                && accepts(locale,row.get("contentLocale"));
    }

    private static boolean accepts(String requested,Object value) {
        return filter(requested).isEmpty() || requested.equals(value);
    }

    private static String filter(String value) {
        return value == null || value.isBlank() ? "" : value;
    }

    private static String token(String snapshot,int next) {
        return "cat1."+next+"."+ContentPayloadHash.sha256(Map.of("snapshot",snapshot,"start",next));
    }

    private static ContentOperationException badPage() {
        return ContentOperationException.badRequest("CONTENT_CATALOG_PAGE_INVALID","invalid catalog cursor or page size");
    }
}
