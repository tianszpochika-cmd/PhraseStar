package com.englishflow.content.web;

import java.util.Map;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/internal/v1/content/admin-commands/curriculum/outline")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(prefix="content.persistence",name="mode",havingValue="jdbc")
@ConditionalOnProperty(name={"content.curriculum.local.enabled","content.outline.local.enabled"},havingValue="true")
public final class LocalOutlineAdminController {
    private final LocalOutlineEditions editions;
    private final VerifiedContentPrincipalFactory principals;

    LocalOutlineAdminController(LocalOutlineEditions editions,VerifiedContentPrincipalFactory principals) {
        this.editions=editions;
        this.principals=principals;
    }

    @GetMapping
    public ResponseEntity<Map<String,Object>> workspace(Authentication auth,
            @RequestParam(name="version",required=false) Integer version) {
        return ok(editions.workspace(principals.from(auth),version));
    }

    @PostMapping
    public ResponseEntity<Map<String,Object>> apply(Authentication auth,
            @RequestHeader(name="Idempotency-Key",required=false) String key,
            @RequestBody(required=false) Map<String,Object> body) {
        return ok(editions.command(principals.from(auth),key,body));
    }

    private static ResponseEntity<Map<String,Object>> ok(Map<String,Object> data) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data",data));
    }
}
