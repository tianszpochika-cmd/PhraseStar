package com.englishflow.content.web;

import com.englishflow.content.domain.ContentIdempotencyKey;
import com.englishflow.content.domain.ContentPayloadHash;
import com.englishflow.content.port.ContentIdempotencyPort;
import java.util.Map;
import java.util.Set;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/internal/v1/content/admin-commands/curriculum/lexicon")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(prefix="content.persistence",name="mode",havingValue="jdbc")
@ConditionalOnProperty(name="content.lexicon.local.enabled",havingValue="true")
public final class LocalLexiconAdminController {
    private final PublishedLexicon lexicon;
    private final VerifiedContentPrincipalFactory principals;
    private final ContentIdempotencyPort commands;

    LocalLexiconAdminController(PublishedLexicon lexicon, VerifiedContentPrincipalFactory principals,
                                ContentIdempotencyPort commands) {
        this.lexicon=lexicon;
        this.principals=principals;
        this.commands=commands;
    }

    @GetMapping
    public ResponseEntity<Map<String,Object>> read(Authentication auth) {
        var actor=principals.from(auth);
        if (actor.servicePrincipal() || !"platform".equals(actor.tenantId())
                || Set.of("content:write","content:review:first","content:review:final","content:publish")
                    .stream().noneMatch(actor::hasPermission)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        return reply(lexicon.current());
    }

    @PostMapping
    public ResponseEntity<Map<String,Object>> change(Authentication auth,
            @RequestHeader(name="Idempotency-Key",required=false) String key,
            @RequestBody(required=false) Map<String,Object> body) {
        var actor=principals.from(auth);
        if(actor.servicePrincipal() || !"platform".equals(actor.tenantId()) || !actor.hasPermission("content:publish")) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        if(key==null || !key.matches("[A-Za-z0-9._:-]{16,128}") || body==null
                || !body.keySet().equals(Set.of("action","expectedRevision","sourceDigest"))
                || !(body.get("action") instanceof String action)
                || !Set.of("PUBLISH_TRIAL","WITHDRAW_TRIAL").contains(action)
                || !(body.get("expectedRevision") instanceof Integer revision) || revision<0
                || !LocalLexiconMaterial.SOURCE.equals(body.get("sourceDigest"))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        String author=ContentPayloadHash.sha256(Map.of("scope","local-lexicon","subject",actor.subjectId()));
        return reply(commands.executeMap("local-lexicon:"+author,
                new ContentIdempotencyKey(ContentPayloadHash.sha256(Map.of("key",key))),
                ContentPayloadHash.sha256(body),()->lexicon.change(revision,action.equals("PUBLISH_TRIAL"),author)));
    }

    private ResponseEntity<Map<String,Object>> reply(Map<String,Object> data) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data",data));
    }
}
