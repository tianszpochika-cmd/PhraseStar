package com.englishflow.assessment.web;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

class AssessmentAdminControllerTest {
    private static final String SUBJECT = "prn_learner-trail-000001";
    private final List<String> queries = new ArrayList<>();
    private final AssessmentAdminController controller = new AssessmentAdminController(new JdbcTemplate() {
        @Override
        public List<Map<String, Object>> queryForList(String sql, Object... args) {
            assertArrayEquals(new Object[]{"platform",SUBJECT},args);
            queries.add(sql);
            if (sql.contains("p1_placement_result"))
                return List.of(Map.of("resultKind","ASSESSED","aggregateScore","80","referenceLevel","B1"));
            if (sql.contains("b10_assessment_report"))
                return List.of(Map.of("practiceMode","PRACTICE","scoreBucket","FULL","masterySignal","MASTERED"));
            return List.of();
        }
    });

    private static JwtAuthenticationToken actor(String tenant,String permission) {
        Jwt token = Jwt.withTokenValue("synthetic").header("typ","JWT").subject("prn_support-lab-000001")
                .claim("tenant_id",tenant).claim("roles",List.of("learner"))
                .claim("permissions",List.of(permission)).build();
        return new JwtAuthenticationToken(token,List.of());
    }

    @Test void readUsesOnlyBoundLearnerAndExportsNoAnswerOrRawPlacementEvidence() {
        var result = controller.assessments(SUBJECT,actor("platform","admin.assessment.read"),new HttpHeaders());
        assertNotNull(result.getBody());
        var data=(Map<?,?>)result.getBody().get("data");
        assertEquals(SUBJECT,data.get("subjectId"));
        assertEquals(1,((List<?>)data.get("placements")).size());
        assertEquals(1,((List<?>)data.get("practiceReports")).size());
        assertEquals(List.of(),data.get("reports"));
        assertEquals(5,queries.size());
        assertTrue(queries.stream().allMatch(sql->sql.contains("tenant_id")&&sql.contains("LIMIT")));
        String sql=String.join(" ",queries);
        for (String field : List.of("referenceLevel", "aggregateScore")) {
            String projection = "COALESCE(result_json->>'$." + field + "', report_json->>'$." + field + "')";
            assertTrue(sql.contains(projection),field);
            sql = sql.replace(projection, "");
        }
        for(String excluded:List.of("SELECT *","items_json","answers_json","result_json","report_json","answer_hash",
                "evidence_json","pin_json","response_digest","selected_option_id","answer_rule_pin_json"))
            assertFalse(sql.contains(excluded),excluded);
        assertTrue(sql.contains("s.principal_id=r.principal_id")&&sql.contains("s.tenant_id=r.tenant_id"));
    }

    @Test void deniedOrUnscopedRequestsNeverReadActivity() {
        assertEquals(401,assertThrows(ResponseStatusException.class,()->
                controller.assessments(SUBJECT,null,new HttpHeaders())).getStatusCode().value());
        for(var denied:List.of(actor("other","admin.assessment.read"),actor("platform","admin.learner.read"))) {
            assertEquals(403,assertThrows(ResponseStatusException.class,()->
                    controller.assessments(SUBJECT,denied,new HttpHeaders())).getStatusCode().value());
        }
        assertEquals(400,assertThrows(ResponseStatusException.class,()->
                controller.assessments("invalid",actor("platform","admin.assessment.read"),new HttpHeaders())).getStatusCode().value());
        assertTrue(queries.isEmpty());
    }
}
