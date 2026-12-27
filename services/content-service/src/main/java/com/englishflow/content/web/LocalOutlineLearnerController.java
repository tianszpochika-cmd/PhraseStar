package com.englishflow.content.web;

import java.util.Map;
import com.englishflow.content.application.ContentReadService;
import com.englishflow.content.domain.ContentAudience;
import com.englishflow.content.domain.ContentChannel;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/internal/v1/content/learner/curriculum/outline")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(prefix="content.persistence",name="mode",havingValue="jdbc")
@ConditionalOnProperty(name={"content.curriculum.local.enabled","content.outline.local.enabled"},havingValue="true")
public final class LocalOutlineLearnerController {
    private final LocalOutlineEditions editions;

    private final ContentReadService reads;
    private final VerifiedContentPrincipalFactory principals;
    private final PublishedCurriculum curriculum;

    LocalOutlineLearnerController(LocalOutlineEditions editions, ContentReadService reads,
            VerifiedContentPrincipalFactory principals, PublishedCurriculum curriculum) {
        this.editions=editions;
        this.reads=reads;
        this.principals=principals;
        this.curriculum=curriculum;
    }

    @GetMapping
    public ResponseEntity<Map<String,Object>> read(Authentication auth,
            @RequestParam(name="version",required=false) Integer version,
            @RequestParam(name="contentCode",required=false) String code) {
        ContentHttpPrincipals.requireLearnerRead(auth);
        if (code != null && code.startsWith("lab.practice.workbook.")) {
            var shelf = new java.util.LinkedHashMap<>(editions.learner(version, code));
            var read = reads.readByCodeResult(code, ContentAudience.LEARNER, ContentChannel.LEARNER,
                    null, false, principals.from(auth));
            if (!code.equals(read.contentCode())) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
            var projection = read.projection();
            var primary = curriculum.primaryQuestions(code, projection.versionId().value(),
                    projection.targetLevel(), ContentHttpController.items(projection));
            if (primary.isEmpty()) throw new ResponseStatusException(HttpStatus.GONE);
            shelf.put("workbook", Map.of("lesson",ContentHttpController.learnerProjection(read),
                    "primaryQuestions", primary));
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data",shelf));
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(Map.of("data",editions.learner(version,code)));
    }
}
