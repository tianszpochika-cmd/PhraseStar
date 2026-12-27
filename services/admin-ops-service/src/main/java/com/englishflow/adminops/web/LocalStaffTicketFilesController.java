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
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/internal/v1/admin-ops/tickets/{ticketId}/local-files")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="local.support.files.enabled",havingValue="true")
public final class LocalStaffTicketFilesController {
    private final LocalTicketFiles files;

    public LocalStaffTicketFilesController(LocalTicketFiles files) {
        this.files = files;
    }

    @GetMapping
    public ResponseEntity<Map<String,Object>> read(Authentication authentication,@PathVariable String ticketId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(Map.of("data",files.read(authentication,ticketId,true)));
    }
}
