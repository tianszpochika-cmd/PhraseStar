package com.englishflow.content.web;

import java.util.Map;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Only an aggregate receipt is returned to an editor. */
@RestController
@RequestMapping("/internal/v1/content/admin-commands/curriculum/explanations")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(prefix = "content.persistence", name = "mode", havingValue = "jdbc")
@ConditionalOnProperty(name = "content.curriculum.local.enabled", havingValue = "true")
public final class CurriculumExplanationAdminController {
    private final CurriculumExplanations explanations;
    private final VerifiedContentPrincipalFactory principals;

    CurriculumExplanationAdminController(CurriculumExplanations explanations, VerifiedContentPrincipalFactory principals) {
        this.explanations = explanations;
        this.principals = principals;
    }

    @PostMapping
    public Map<String, Object> attach(Authentication authentication,
            @RequestHeader(name = "Idempotency-Key", required = false) String key,
            @RequestBody(required = false) Map<String, Object> body) {
        return Map.of("data", explanations.attach(principals.from(authentication), key, body));
    }
}
