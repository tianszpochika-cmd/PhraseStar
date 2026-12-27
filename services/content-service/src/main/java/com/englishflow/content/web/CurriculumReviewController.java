package com.englishflow.content.web;

import java.util.Map;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Separate workload-only read. No practice, score or learner endpoint exposes this route. */
@RestController
@RequestMapping("/internal/v1/content/assessment-snapshots")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(prefix = "content.persistence", name = "mode", havingValue = "jdbc")
@ConditionalOnProperty(name = "content.curriculum.local.enabled", havingValue = "true")
public final class CurriculumReviewController {
    private final CurriculumExplanations explanations;

    CurriculumReviewController(CurriculumExplanations explanations) {
        this.explanations = explanations;
    }

    @PostMapping("/{contentVersionId}/review")
    public ResponseEntity<Map<String, Object>> review(Authentication authentication, @PathVariable long contentVersionId,
            @RequestBody(required = false) Map<String, Object> body) {
        if (!"assessment-service".equals(ContentHttpPrincipals.requirePlacementScore(authentication).subject())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "assessment workload required");
        }
        if (contentVersionId < 1) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid version");
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(explanations.review(contentVersionId, body));
    }
}
