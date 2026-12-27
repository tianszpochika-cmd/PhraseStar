package com.englishflow.content.web;

import java.util.Map;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Bind an already released synthetic workbook. Never accepts article data or publishes a draft. */
@RestController
@RequestMapping("/internal/v1/content/admin-commands/curriculum")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = "content.persistence.mode", havingValue = "jdbc")
@ConditionalOnProperty(name = "content.local.reading.enabled", havingValue = "true")
public class LocalReadingBindingController {
    private final B9PublishedReadingBindingController owner;

    public LocalReadingBindingController(B9PublishedReadingBindingController owner) {
        this.owner = owner;
    }

    @PostMapping(path = "/bind-reading", consumes = "application/json", produces = "application/json")
    public ResponseEntity<Map<String, Object>> bindLocalCurriculumReading(
            Authentication authentication,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestHeader HttpHeaders headers,
            @RequestBody(required = false) Map<String, Object> body) {
        return owner.bind(authentication, idempotencyKey, headers, body, true);
    }
}
