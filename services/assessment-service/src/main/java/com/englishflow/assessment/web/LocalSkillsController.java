package com.englishflow.assessment.web;

import com.englishflow.assessment.adapter.jdbc.JdbcLocalSkills;
import com.englishflow.assessment.adapter.content.HttpLocalSkillMaterials;
import java.util.Map;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** No Phase 1 default route. Learner identity and eligibility always come from verified IAM claims. */
@RestController
@RequestMapping("/internal/v1/assessment/local-skills")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = {"assessment.local.skills.enabled", "assessment.persistence.enabled"}, havingValue = "true")
@EnableScheduling
public class LocalSkillsController {
    private final JdbcLocalSkills skills;
    private final HttpLocalSkillMaterials materials;

    public LocalSkillsController(JdbcLocalSkills skills, HttpLocalSkillMaterials materials) {
        this.skills = skills;
        this.materials = materials;
    }

    public ResponseEntity<Map<String,Object>> read(Authentication authentication,String include) {
        return read(authentication,include,null);
    }

    @GetMapping
    public ResponseEntity<Map<String,Object>> read(Authentication authentication,
            @RequestParam(required = false) String include,@RequestParam(required=false) String courseCode) {
        var actor = AssessmentHttpPrincipals.require(authentication,"assessment.session.read");
        if ("practice".equals(include)) return reply(skills.practice(actor.subject(),courseCode));
        if (courseCode!=null) throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST);
        if ("progress".equals(include)) return reply(skills.progress(actor.subject()));
        if (include != null && !"phonetics".equals(include)) {
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST);
        }
        var result = new java.util.LinkedHashMap<>(skills.read(actor.subject()));
        if (include != null) result.put("phonetics", materials.phonetics());
        return reply(result);
    }

    @PostMapping
    public ResponseEntity<Map<String,Object>> command(Authentication authentication,
            @RequestHeader(name = "Idempotency-Key", required = false) String key,
            @RequestBody(required = false) Map<String,Object> body) {
        var actor = AssessmentHttpPrincipals.require(authentication,"assessment.session.write");
        return reply(skills.command(actor.subject(),key,body));
    }

    @Scheduled(fixedDelay = 5000, initialDelay = 5000)
    public void settleExpired() {
        skills.settleExpired();
    }

    private static ResponseEntity<Map<String,Object>> reply(Map<String,Object> data) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data",data));
    }
}
