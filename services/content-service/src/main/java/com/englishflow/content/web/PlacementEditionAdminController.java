package com.englishflow.content.web;

import com.englishflow.content.adapter.jdbc.JdbcPlacementEditions;
import java.util.Map;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Private editor surface. Never expose the authoring DTOs on public or learner reads. */
@RestController
@RequestMapping("/internal/v1/content/admin-commands/placement/editions")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(prefix = "content.persistence", name = "mode", havingValue = "jdbc")
@ConditionalOnProperty(name = "content.placement.local.enabled", havingValue = "true")
public final class PlacementEditionAdminController {
    private final JdbcPlacementEditions editions;
    private final VerifiedContentPrincipalFactory principals;

    public PlacementEditionAdminController(JdbcPlacementEditions editions, VerifiedContentPrincipalFactory principals) {
        this.editions = editions;
        this.principals = principals;
    }

    @GetMapping
    public ResponseEntity<Map<String, Object>> workspace(Authentication authentication,
            @RequestParam(required = false) Long version) {
        return response(editions.workspace(principals.from(authentication), version));
    }

    @PostMapping
    public ResponseEntity<Map<String, Object>> command(Authentication authentication,
            @RequestHeader(name = "Idempotency-Key", required = false) String key,
            @RequestBody(required = false) Map<String, Object> body) {
        return response(editions.command(principals.from(authentication), key, body));
    }

    private static ResponseEntity<Map<String, Object>> response(Map<String, Object> data) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data", data));
    }
}
