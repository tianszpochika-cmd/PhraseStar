package com.englishflow.commerce.adapter.http;

import com.englishflow.commerce.application.LocalCommerceSandbox;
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
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/internal/v1/commerce/admin/local-sandbox")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = {"commerce.local.sandbox.enabled","commerce.security.resource-server-enabled"}, havingValue = "true")
public final class LocalCommerceAdminController {
    private final LocalCommerceSandbox sandbox;
    private final LocalSandboxAccess access;

    public LocalCommerceAdminController(LocalCommerceSandbox sandbox, LocalSandboxAccess access) {
        this.sandbox = sandbox;
        this.access = access;
    }

    @GetMapping
    public ResponseEntity<Map<String,Object>> read(Authentication authentication) {
        var actor = access.verify(authentication,true);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data",sandbox.read(actor,true)));
    }

    @PostMapping
    public ResponseEntity<Map<String,Object>> apply(Authentication authentication,
            @RequestHeader(name = "Idempotency-Key",required = false) String key,
            @RequestBody(required = false) Map<String,Object> command) {
        var actor = access.verify(authentication,true);
        var result = sandbox.apply(actor,true,key,command);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data",result));
    }
}
