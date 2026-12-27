package com.englishflow.content.web;

import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** A fixed supplemental edition. Only its own exercises are returned, never the source workbook's question bank. */
@RestController
@RequestMapping("/internal/v1/content/local-grammar-materials")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = {"assessment.local.grammar.enabled", "content.curriculum.local.enabled"}, havingValue = "true")
@ConditionalOnProperty(name = "content.persistence.mode", havingValue = "jdbc")
public final class LocalGrammarMaterialController {
    private static final String VERSION = "local-grammar-v1";
    private static final String QUERY = """
            SELECT c.content_id,c.content_code,c.current_published_version_id,
                   v.content_version_id,v.status,v.published_at,v.archived_at,
                   v.copyright_status,v.rights_allows_learning,v.rights_source_code,v.rights_license_code,
                   v.rights_permitted_channels,v.rights_starts_at,v.rights_expires_at,v.authorization_evidence_ref,
                   v.editor,v.first_reviewer,v.final_reviewer,v.publisher,
                   v.payload_json->>'$.items[0].displayText' AS grammar_point,v.payload_json->>'$.targetLevel' AS level_code
              FROM content_definition c JOIN content_version v ON v.content_id=c.content_id
               AND c.current_published_version_id=v.content_version_id
             WHERE c.tenant_id='platform' AND c.kind='COURSE_UNIT' AND c.locale='en-US'
               AND c.content_code LIKE 'lab.practice.workbook.%' AND v.status='PUBLISHED'
               AND v.rights_source_code='LOCAL-SYNTHETIC-COURSE-V1' AND v.rights_license_code='LOCAL-TEST-ONLY'
               AND v.payload_json->>'$.items[0].definition.skill'='BASIC_GRAMMAR'
               AND JSON_CONTAINS(v.rights_permitted_channels, '"ASSESSMENT"')
               AND JSON_CONTAINS(v.rights_permitted_channels, '"LEARNER"')
            """;
    private final JdbcTemplate jdbc;
    private final GradableAssessmentSnapshotController owner;
    private final Edition edition;

    record Edition(String version, String scope, List<Topic> topics) {}
    record Topic(String topicCode, String kind, String cefrLevel, String contentCode, String point,
                 String sourceRef, List<Map<String, Object>> exercises) {}

    public LocalGrammarMaterialController(JdbcTemplate jdbc, GradableAssessmentSnapshotController owner,
                                          ObjectMapper mapper) throws IOException {
        this.jdbc = jdbc;
        this.owner = owner;
        try (var stream = new ClassPathResource(VERSION + ".json").getInputStream()) {
            this.edition = mapper.readValue(stream, Edition.class);
        }
        var keys = new HashSet<String>();
        if (!VERSION.equals(edition.version) || !"LOCAL_SYNTHETIC_ONLY".equals(edition.scope)
                || edition.topics.size()!=36 || edition.topics.stream().anyMatch(topic ->
                    !keys.add(topic.topicCode) || topic.exercises.size()!=3
                    || !topic.sourceRef.matches("local-test-only:synthetic:[a-f0-9]{64}"))) {
            throw new IllegalStateException("invalid local grammar edition");
        }
    }

    @GetMapping("/{version}")
    public ResponseEntity<Map<String, Object>> getLocalGrammarMaterials(
            Authentication authentication, @PathVariable String version) {
        if (!"assessment-service".equals(ContentHttpPrincipals.requirePlacementScore(authentication).subject())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        if (!VERSION.equals(version)) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        var rows = new HashMap<String, Map<String,Object>>();
        for (var row : jdbc.queryForList(QUERY)) {
            if (rows.put(String.valueOf(row.get("content_code")),row)!=null) {
                throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
            }
        }
        var now = Instant.now();
        var released = new ArrayList<Map<String,Object>>();
        for (Topic topic : edition.topics) {
            var row = rows.get(topic.contentCode);
            if (row==null || !topic.point.equals(row.get("grammar_point"))
                    || !topic.cefrLevel.equals(row.get("level_code"))
                    || !topic.sourceRef.equals(row.get("authorization_evidence_ref"))) continue;
            long pin = ((Number)row.get("content_version_id")).longValue();
            try {
                owner.requireGradable(row,pin,now);
            } catch (ResponseStatusException denied) {
                if (denied.getStatusCode()==HttpStatus.FORBIDDEN || denied.getStatusCode()==HttpStatus.GONE) continue;
                throw denied;
            }
            released.add(Map.of("contentVersionId",pin,"contentCode",topic.contentCode,"point",topic.point,
                    "kind",topic.kind,"cefrLevel",topic.cefrLevel,"topicCode",topic.topicCode,"exercises",topic.exercises));
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data",Map.of(
                "version",edition.version,"scope",edition.scope,"topics",released)));
    }
}
