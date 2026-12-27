package com.englishflow.content.web;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;

class LocalSkillMaterialControllerTest {
    private final LocalSkillMaterialController controller = new LocalSkillMaterialController(new ObjectMapper());

    @Test
    void threeDistinctChoicesForEverySkillStayBehindTheWorkloadGuard() {
        var actor=token("assessment-service","service");
        var base=(JsonNode)controller.get(actor,"local-skills-v1").getBody().get("data");
        assertFalse(base.has("repairs"));
        var data=(JsonNode)controller.get(actor,"local-skills-v1","repairs").getBody().get("data");
        var repairs=data.path("repairs");
        assertEquals("local-skills-repairs-v1",repairs.path("version").asString());
        var seen=new java.util.HashSet<String>();
        for (String paper:List.of("CET4","CET6","checkpoint")) {
            for(int i=0;i<4;i++) {
                var original=base.path("papers").path(paper).path(i);
                assertTrue(seen.add(original.path("stem").asString()));
                var group=repairs.path(paper).path(i);
                assertEquals(3,group.size());
                for(var rule:group) {
                    assertEquals(original.path("skill"),rule.path("skill"));
                    assertTrue(seen.add(rule.path("stem").asString()));
                    var options=new java.util.HashSet<String>();
                    for(var option:rule.path("options")) options.add(option.asString());
                    assertEquals(3,options.size());
                    assertTrue(options.contains(rule.path("reference").asString()));
                }
            }
        }
        assertEquals(48,seen.size());
        assertEquals(403,assertThrows(ResponseStatusException.class,
                () -> controller.get(token("learner","access"),"local-skills-v1","repairs")).getStatusCode().value());
    }

    @Test
    void editionIsFixedAndOnlyVisibleToTheAssessmentWorkload() {
        var actor = token("assessment-service", "service");
        var response = controller.get(actor, "local-skills-v1");
        assertTrue(response.getHeaders().getCacheControl().contains("no-store"));
        var data = (JsonNode) response.getBody().get("data");
        assertEquals(3, data.path("dictation").size());
        assertEquals(3, data.path("writing").size());
        assertFalse(data.has("phonetics"));
        var full = (JsonNode)controller.get(actor,"local-skills-v1","phonetics").getBody().get("data");
        var phonetics = full.path("phonetics");
        assertEquals("LOCAL_SYNTHETIC_ONLY",phonetics.path("scope").asString());
        assertEquals("LOCAL_EN_48_V1",phonetics.path("setCode").asString());
        assertEquals(48,phonetics.path("items").size());
        assertEquals(17,phonetics.path("pairs").size());
        assertEquals(400,assertThrows(ResponseStatusException.class,
                () -> controller.get(actor,"local-skills-v1","other")).getStatusCode().value());
        for (String paper : List.of("CET4","CET6","checkpoint")) {
            var sheet = data.path("papers").path(paper);
            assertEquals(4, sheet.size());
            for (var item : sheet) {
                int matches = 0;
                for (var option : item.path("options")) if (option.equals(item.get("reference"))) matches++;
                assertEquals(1,matches);
            }
        }
        assertEquals(404,assertThrows(ResponseStatusException.class,() -> controller.get(actor,"latest")).getStatusCode().value());
        assertEquals(401,assertThrows(ResponseStatusException.class,() -> controller.get(null,"local-skills-v1")).getStatusCode().value());
        for (var denied : List.of(token("learning-service","service"), token("assessment-service","access"))) {
            assertEquals(403,assertThrows(ResponseStatusException.class,
                    () -> controller.get(denied,"local-skills-v1")).getStatusCode().value());
        }
    }

    private static JwtAuthenticationToken token(String subject,String type) {
        var jwt = Jwt.withTokenValue("test-token").subject(subject).header("alg","RS256")
                .claim("tenant_id","platform").claim("service_id",subject).claim("token_type",type)
                .claim("permissions",List.of("content:answer-rules:read")).build();
        return new JwtAuthenticationToken(jwt,List.of(),subject);
    }
}
