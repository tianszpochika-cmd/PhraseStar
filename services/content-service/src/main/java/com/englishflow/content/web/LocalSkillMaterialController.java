package com.englishflow.content.web;

import java.io.IOException;
import java.util.Map;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** Local editor-owned immutable edition. Its private rules never enter the learner catalog or the gateway. */
@RestController
@RequestMapping("/internal/v1/content/local-skill-materials")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = "assessment.local.skills.enabled", havingValue = "true")
public final class LocalSkillMaterialController {
    private final ObjectMapper mapper;
    private LocalPracticeContent exercises;

    @org.springframework.beans.factory.annotation.Autowired(required=false)
    void setExercises(LocalPracticeContent exercises) { this.exercises=exercises; }

    public LocalSkillMaterialController(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    public ResponseEntity<Map<String, Object>> get(Authentication authentication, @PathVariable String version) {
        return get(authentication,version,null);
    }

    public ResponseEntity<Map<String,Object>> get(Authentication authentication,String version,String include) {
        return get(authentication,version,include,null);
    }

    @GetMapping("/{version}")
    public ResponseEntity<Map<String, Object>> get(Authentication authentication, @PathVariable String version,
            @RequestParam(required = false) String include,@RequestParam(required = false) String courseCode) {
        if (!"assessment-service".equals(ContentHttpPrincipals.requirePlacementScore(authentication).subject())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "assessment workload required");
        }
        if (!"local-skills-v1".equals(version)) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        if (include != null && !"phonetics".equals(include) && !"repairs".equals(include) && !"practice".equals(include)
                || courseCode!=null && !"practice".equals(include)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        try (var input = new ClassPathResource("local-skills/local-skills-v1.json").getInputStream()) {
            var edition = mapper.readTree(input);
            if (!(edition instanceof tools.jackson.databind.node.ObjectNode material)
                    || !version.equals(edition.path("version").asString())
                    || !"LOCAL_SYNTHETIC_ONLY".equals(edition.path("scope").asString())) {
                throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
            }
            if ("practice".equals(include)) {
                if(exercises==null) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
                material.set("practice",mapper.valueToTree(exercises.source(courseCode)));
            } else if ("repairs".equals(include)) {
                try (var stream = new ClassPathResource("local-skills/repair-v1.json").getInputStream()) {
                    var repairs = mapper.readTree(stream);
                    if (!"local-skills-repairs-v1".equals(repairs.path("version").asString())
                            || !"LOCAL_SYNTHETIC_ONLY".equals(repairs.path("scope").asString())) {
                        throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
                    }
                    material.set("repairs",repairs);
                }
            } else if ("phonetics".equals(include)) {
                try (var inputSounds = new ClassPathResource("local-skills/phonetics-v1.json").getInputStream()) {
                    var sounds = mapper.readTree(inputSounds);
                    if (!"LOCAL_SYNTHETIC_ONLY".equals(sounds.path("scope").asString())
                            || !"LOCAL_EN_48_V1".equals(sounds.path("setCode").asString())
                            || sounds.path("items").size() != 48 || sounds.path("pairs").isEmpty()) {
                        throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
                    }
                    material.set("phonetics",sounds);
                }
            }
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data",edition));
        } catch (IOException unavailable) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
    }
}
