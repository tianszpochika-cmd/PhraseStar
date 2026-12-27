package com.englishflow.adminops.web;

import com.englishflow.adminops.support.LocalTicketFiles;
import java.util.Map;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/internal/v1/admin-ops/support/tickets/{ticketId}/local-files")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="local.support.files.enabled",havingValue="true")
public final class LocalTicketFilesController {
    private final LocalTicketFiles files;

    public LocalTicketFilesController(LocalTicketFiles files) {
        this.files = files;
    }

    @GetMapping
    public ResponseEntity<Map<String,Object>> read(Authentication authentication,@PathVariable String ticketId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(Map.of("data",files.read(authentication,ticketId,false)));
    }

    @PostMapping
    public ResponseEntity<Map<String,Object>> apply(Authentication authentication,@PathVariable String ticketId,
            @RequestHeader(name="Idempotency-Key",required=false) String key,@RequestBody(required=false) Map<String,Object> body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(Map.of("data",files.apply(authentication,ticketId,key,body)));
    }
}
