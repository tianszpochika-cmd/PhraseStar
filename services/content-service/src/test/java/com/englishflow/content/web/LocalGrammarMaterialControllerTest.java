package com.englishflow.content.web;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;

class LocalGrammarMaterialControllerTest {
    private static final String VERSION="local-grammar-v1";
    private final ObjectMapper mapper=new ObjectMapper();

    private static JwtAuthenticationToken token(String subject,String type) {
        var jwt=Jwt.withTokenValue("synthetic").subject(subject).header("alg","RS256")
                .claim("tenant_id","platform").claim("service_id",subject).claim("token_type",type)
                .claim("permissions",List.of("content:answer-rules:read")).build();
        return new JwtAuthenticationToken(jwt,List.of(),subject);
    }

    @Test void onlyLiveAuthorizedPinsCanProvideExercisesToTheAssessmentWorkload() throws Exception {
        var rows=new ArrayList<Map<String,Object>>();
        var seen=new HashSet<String>();
        try(var stream=new ClassPathResource(VERSION+".json").getInputStream()) {
            for(var topic:mapper.readTree(stream).path("topics")) {
                var item=new LinkedHashMap<String,Object>();
                String code=topic.path("contentCode").asString();
                long pin=300L+rows.size();
                item.put("content_id",code);
                item.put("content_code",code);
                item.put("current_published_version_id",pin);
                item.put("content_version_id",pin);
                item.put("published_at",Instant.parse("2025-06-01T00:00:00Z"));
                item.put("status","PUBLISHED");
                item.put("copyright_status","ACTIVE");
                item.put("rights_allows_learning",true);
                item.put("rights_source_code","LOCAL-SYNTHETIC-COURSE-V1");
                item.put("rights_license_code","LOCAL-TEST-ONLY");
                item.put("rights_permitted_channels",List.of("LEARNER","ASSESSMENT"));
                item.put("authorization_evidence_ref",topic.path("sourceRef").asString());
                item.put("grammar_point",topic.path("point").asString());
                item.put("level_code",topic.path("cefrLevel").asString());
                for(String role:List.of("editor","first_reviewer","final_reviewer","publisher"))item.put(role,"synthetic-"+role);
                rows.add(item);
                for(var rule:topic.path("exercises")) {
                    assertTrue(seen.add(rule.path("prompt").asString()));
                    assertFalse(rule.path("explanation").asString().isBlank());
                    assertTrue(rule.path("accepted").size()>0);
                }
            }
        }
        assertEquals(108,seen.size());
        var jdbc=new JdbcTemplate(){
            @Override public List<Map<String,Object>> queryForList(String sql){return rows;}
        };
        var owner=new GradableAssessmentSnapshotController(jdbc,mapper);
        var env=new MockEnvironment().withProperty("content.curriculum.local.enabled","true");
        env.setActiveProfiles("local-real");
        owner.configureCurriculum(env);
        var api=new LocalGrammarMaterialController(jdbc,owner,mapper);
        var service=token("assessment-service","service");
        assertEquals(401,assertThrows(ResponseStatusException.class,()->api.getLocalGrammarMaterials(null,VERSION)).getStatusCode().value());
        assertEquals(404,assertThrows(ResponseStatusException.class,()->api.getLocalGrammarMaterials(service,"latest")).getStatusCode().value());
        for(var actor:List.of(token("assessment-service","access"),token("learning-service","service"))) {
            assertEquals(403,assertThrows(ResponseStatusException.class,()->api.getLocalGrammarMaterials(actor,VERSION)).getStatusCode().value());
        }
        var first=api.getLocalGrammarMaterials(service,VERSION);
        assertTrue(first.getHeaders().getCacheControl().contains("no-store"));
        var material=mapper.valueToTree(first.getBody()).path("data");
        assertEquals(36,material.path("topics").size());
        assertFalse(material.toString().contains("sourceRef"));
        rows.get(0).put("status","WITHDRAWN");
        rows.get(1).put("authorization_evidence_ref","different-source");
        rows.get(2).put("current_published_version_id",900L);
        rows.get(3).put("rights_allows_learning",false);
        rows.get(4).put("grammar_point","changed");
        assertEquals(31,mapper.valueToTree(api.getLocalGrammarMaterials(service,VERSION).getBody()).path("data").path("topics").size());
    }
}
