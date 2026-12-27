package com.englishflow.content.web;

import java.util.Map;
import java.util.LinkedHashMap;
import org.springframework.http.HttpHeaders;
import com.englishflow.content.domain.ContentRequestContext;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/internal/v1/content/learner/lexicon/search")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(prefix="content.persistence",name="mode",havingValue="jdbc")
@ConditionalOnProperty(name="content.lexicon.local.enabled",havingValue="true")
public final class LocalLexiconLearnerController {
    private final PublishedLexicon lexicon;
    LocalLexiconLearnerController(PublishedLexicon lexicon) { this.lexicon=lexicon; }

    @GetMapping
    public ResponseEntity<Map<String,Object>> search(Authentication authentication,
            @RequestParam(required=false) String q, @RequestParam(required=false) String level,
            @RequestParam(required=false) String cursor, @RequestParam(defaultValue="20") int pageSize,
            @RequestParam(required=false) String vocabularyId, @RequestParam(required=false) Long revision,
            @RequestHeader HttpHeaders headers) {
        ContentHttpPrincipals.requireLearnerRead(authentication);
        var result=lexicon.search(q,level,cursor,pageSize,vocabularyId,revision);
        String request=headers.getFirst("X-Request-Id"),trace=headers.getFirst("X-Trace-Id");
        var fallback=ContentRequestContext.local();
        var meta=new LinkedHashMap<String,Object>();
        meta.put("requestId",request!=null && request.matches("[A-Za-z][A-Za-z0-9._-]{7,127}")?request:fallback.requestId());
        meta.put("traceId",trace!=null && trace.matches("[a-f0-9]{32}")?trace:fallback.traceId());
        meta.put("serverTime",java.time.Instant.now().toString());
        meta.put("apiVersion","v1");
        meta.put("schemaVersion","1.0.0");
        meta.put("pageSize",pageSize);
        meta.put("hasMore",result.containsKey("nextCursor"));
        meta.put("nextCursor",result.remove("nextCursor"));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data",result,"meta",meta));
    }
}
