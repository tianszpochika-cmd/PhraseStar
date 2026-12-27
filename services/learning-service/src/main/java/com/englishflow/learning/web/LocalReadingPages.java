package com.englishflow.learning.web;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/** Cursor metadata remains separate from reader and library business data. */
final class LocalReadingPages {
    private LocalReadingPages() {}

    static Map<String, Object> page(Object data, int pageSize, String nextCursor) {
        String request = null;
        String trace = null;
        if (RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes scope) {
            request = scope.getRequest().getHeader("X-Request-Id");
            trace = scope.getRequest().getHeader("X-Trace-Id");
        }
        var meta = new LinkedHashMap<String, Object>();
        meta.put("requestId", request != null && request.matches("[a-zA-Z][a-zA-Z0-9._-]{7,127}")
                ? request : "local-" + UUID.randomUUID());
        meta.put("traceId", trace != null && trace.matches("[0-9a-f]{32}") ? trace : UUID.randomUUID().toString().replace("-", ""));
        meta.put("serverTime", Instant.now().toString());
        meta.put("apiVersion", "v1");
        meta.put("schemaVersion", "1.0.0");
        meta.put("pageSize", pageSize);
        meta.put("hasMore", nextCursor != null);
        meta.put("nextCursor", nextCursor);
        return Map.of("data", data, "meta", meta);
    }
}
