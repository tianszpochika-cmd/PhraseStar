package com.englishflow.content.web;

import com.englishflow.content.adapter.jdbc.JdbcContentIdempotency;
import com.englishflow.content.domain.ContentOperationException;
import java.time.Clock;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;

class CurriculumExplanationJdbcTest {
    private static final String CODE = "lab.practice.gate";
    private static final String KEY = "explanation-local-import";
    private static final String ENGLISH = "Her desk is next to mine.";
    private static final String STEM = "Her desk ___ next to mine.";
    private static final String CHINESE = "desk 为单数，使用 is。";
    private static final List<Map<String,String>> OPTIONS = List.of(
            Map.of("optionId", "a", "label", "is"), Map.of("optionId", "b", "label", "are"));
    private final ObjectMapper mapper = new ObjectMapper();
    private final JwtAuthenticationToken admin = jwt("editor", "access", List.of("content:write", "content:publish"));
    private final JwtAuthenticationToken assessment = jwt("assessment-service", "service", List.of("content:answer-rules:read"));
    private JdbcTemplate jdbc;
    private CurriculumExplanationAdminController editor;
    private CurriculumReviewController reader;
    private GradableAssessmentSnapshotController owner;
    private Map<String,Object> source;
    private Map<String,Object> request;

    @Test
    void directWorkbookQuestionsRequireTheExactQuestionAndCorrectChoice() {
        var question = new GradableAssessmentSnapshotController.ReviewQuestion(12L, "Which verb fits?",
                List.of(Map.of("optionId","a","label","is"),Map.of("optionId","b","label","are")),
                "a","digest",null);
        var course = new GradableAssessmentSnapshotController.ReviewCourse("snapshot","hash",
                Map.of(12L,question),Map.of("block-1","An unrelated sentence."));
        String code = "lab.practice.workbook.a1.1";
        String exact = "Which verb fits? — is";
        assertTrue(CurriculumExplanations.sourceMatches(code,course,question,exact));
        assertFalse(CurriculumExplanations.sourceMatches(code,course,question,"Which verb fits? — are"));
        assertFalse(CurriculumExplanations.sourceMatches(code,course,question,"Another question? — is"));
        assertFalse(CurriculumExplanations.sourceMatches(code,course,question,"An unrelated sentence."));
        assertFalse(CurriculumExplanations.sourceMatches(CODE,course,question,exact));
    }

    @BeforeEach
    void setUp() {
        var db = new DriverManagerDataSource("jdbc:h2:mem:notes_" + UUID.randomUUID() +
                ";MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", "");
        jdbc = new JdbcTemplate(db);
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V38__curriculum_explanations.sql")).execute(db);
        jdbc.execute("""
                CREATE TABLE content_idempotency_record (
                    scope VARCHAR(255), idempotency_key VARCHAR(128), request_fingerprint CHAR(64), status VARCHAR(24),
                    response_json VARCHAR(8192), recorded_at TIMESTAMP, PRIMARY KEY(scope, idempotency_key))
                """);
        jdbc.execute("""
                CREATE TABLE content_definition (
                    content_id VARCHAR(128) PRIMARY KEY, tenant_id VARCHAR(128), content_code VARCHAR(128),
                    content_epoch BIGINT, projection_version BIGINT, current_published_version_id BIGINT)
                """);
        jdbc.execute("""
                CREATE TABLE content_version (
                    content_version_id BIGINT PRIMARY KEY, content_id VARCHAR(128), status VARCHAR(32), payload_json VARCHAR(8000),
                    published_at TIMESTAMP, archived_at TIMESTAMP, copyright_status VARCHAR(32), rights_allows_learning BOOLEAN,
                    rights_source_code VARCHAR(128), rights_license_code VARCHAR(128), rights_permitted_channels VARCHAR(256),
                    rights_starts_at TIMESTAMP, rights_expires_at TIMESTAMP, authorization_evidence_ref VARCHAR(128),
                    editor VARCHAR(128), first_reviewer VARCHAR(128), final_reviewer VARCHAR(128), publisher VARCHAR(128))
                """);
        var payload = Map.of("targetLevel","A1","readingRuleSeal","a".repeat(64),
                "items",List.of(Map.of("itemCode", CODE + ".grammar", "displayOrder", 1,
                        "definition",Map.of("skill","BASIC_GRAMMAR","lessonOrder",1,"questionIds",List.of(111,222)))),
                "readingArticle",Map.of("blocks",List.of(Map.of("blockId","block-1","text","Her office is upstairs."))),
                "gradableQuestions",List.of(
                        Map.of("itemId",111,"stem", STEM,"options",OPTIONS,"answerRule",Map.of("correctOption","a")),
                        Map.of("itemId",222,"stem","They ___ upstairs.","options",OPTIONS,"answerRule",Map.of("correctOption","b"))));
        jdbc.update("INSERT INTO content_definition VALUES ('lesson','platform',?,1,1,123)", CODE);
        jdbc.update("""
                INSERT INTO content_version VALUES (123, 'lesson', 'PUBLISHED', ?, TIMESTAMP '2026-04-01 08:00:00',
                       NULL, 'ACTIVE', TRUE, 'LOCAL-SYNTHETIC-COURSE-V1', 'LOCAL-TEST-ONLY', '["LEARNER","ASSESSMENT"]',
                       NULL, NULL, 'synthetic-test-fixture', 'editor', 'first', 'final', 'publisher')
                """, mapper.writeValueAsString(payload));
        owner = new GradableAssessmentSnapshotController(jdbc, mapper);
        var environment = new MockEnvironment().withProperty("content.curriculum.local.enabled", "true");
        environment.setActiveProfiles("local-real");
        owner.configureCurriculum(environment);
        var idempotency = new JdbcContentIdempotency(jdbc, new TransactionTemplate(new DataSourceTransactionManager(db)),
                mapper, Clock.systemUTC());
        var store = new CurriculumExplanations(jdbc, owner, idempotency);
        editor = new CurriculumExplanationAdminController(store, new VerifiedContentPrincipalFactory());
        reader = new CurriculumReviewController(store);
        source = new LinkedHashMap<>(Map.of("itemId",111,"stem",STEM,"options",OPTIONS,"answerOptionId","a",
                "explanation", Map.of("zh-CN",CHINESE,"en-US",ENGLISH)));
        var course = owner.reviewCourse(123,CODE);
        request = new LinkedHashMap<>(Map.of("contentCode",CODE,"snapshotId",course.snapshotId(),
                "snapshotHash",course.snapshotHash(),"items",List.of(Map.of("itemId",111,
                        "ruleDigest",course.questions().get(111L).ruleDigest()))));
    }

    private Map<String,Object> annotated() {
        var second = Map.of("itemId",222,"stem","They ___ upstairs.","options",OPTIONS,"answerOptionId","b",
                "explanation",Map.of("zh-CN","复数用 are。","en-US","They are upstairs."));
        return Map.of("units",List.of(Map.of("contentCode",CODE,"contentVersionId",123,"items",List.of(second,source))));
    }

    @Test
    void workbookMultipleBlanksReadOldImmutableNotesAndRejectUnrelatedChanges() {
        String code="lab.practice.workbook.b1.35";
        String stem="Which verb fits both gaps? Anyone who ___ late ___ expected to call.";
        String complete="Which verb fits both gaps? Anyone who is late is expected to call.";
        String legacy="Which verb fits both gaps? Anyone who is late ___ expected to call.";
        jdbc.update("UPDATE content_definition SET content_code=?",code);
        String payload=jdbc.queryForObject("SELECT payload_json FROM content_version",String.class);
        jdbc.update("UPDATE content_version SET payload_json=?",payload.replace(CODE,code).replace(STEM,stem));
        var course=owner.reviewCourse(123,code);
        var item=course.questions().get(111L);
        assertTrue(CurriculumExplanations.sourceMatches(code,course,item,complete));
        assertFalse(CurriculumExplanations.sourceMatches(code,course,item,legacy));
        source.put("stem",stem);
        source.put("explanation",Map.of("zh-CN",CHINESE,"en-US",complete));
        var body=Map.<String,Object>of("units",List.of(Map.of("contentCode",code,"contentVersionId",123,
                "items",List.of(source,Map.of("itemId",222,"stem","They ___ upstairs.","options",OPTIONS,
                        "answerOptionId","b","explanation",Map.of("zh-CN","复数用 are。","en-US","They are upstairs."))))));
        editor.attach(admin,KEY,body);
        jdbc.update("UPDATE content_curriculum_explanation SET explanation_en=? WHERE item_id=111",legacy);
        var read=Map.<String,Object>of("contentCode",code,"snapshotId",course.snapshotId(),"snapshotHash",course.snapshotHash(),
                "items",List.of(Map.of("itemId",111,"ruleDigest",item.ruleDigest())));
        var row=(Map<?,?>)((List<?>)reader.review(assessment,123,read).getBody().get("items")).getFirst();
        assertEquals(source.get("explanation"),row.get("explanation"));
        assertEquals(Map.of("data",Map.of("units",1,"items",2,"inserted",0)),editor.attach(admin,KEY+"-again",body));
        assertEquals(legacy,jdbc.queryForObject("SELECT explanation_en FROM content_curriculum_explanation WHERE item_id=111",String.class));
        jdbc.update("UPDATE content_curriculum_explanation SET explanation_en='different' WHERE item_id=111");
        assertEquals(410,assertThrows(ResponseStatusException.class,()->reader.review(assessment,123,read)).getStatusCode().value());
    }

    @Test
    void exactVersionIsReplayableAndReadsOnlyTheRequestedSubset() {
        var old = owner.getB10AssessmentContentSnapshot(assessment,"123");
        assertEquals(410,assertThrows(ResponseStatusException.class,() -> reader.review(assessment,123,request))
                .getStatusCode().value());
        var receipt = editor.attach(admin,KEY,annotated());
        assertEquals(Map.of("data",Map.of("units",1,"items",2,"inserted",2)),receipt);
        assertEquals(receipt,editor.attach(admin,KEY,annotated()));
        assertEquals(Map.of("data",Map.of("units",1,"items",2,"inserted",0)),editor.attach(admin,KEY + "-2",annotated()));
        assertEquals(old,owner.getB10AssessmentContentSnapshot(assessment,"123"));
        assertFalse(old.toString().contains("answerOptionId"));
        assertFalse(old.toString().contains(CHINESE));
        var result = reader.review(assessment,123,request);
        assertTrue(result.getHeaders().getCacheControl().contains("no-store"));
        var entries = (List<?>) result.getBody().get("items");
        assertEquals(1,entries.size());
        var entry = (Map<?,?>) entries.getFirst();
        assertEquals(111L,entry.get("itemId"));
        assertEquals("a",entry.get("answerOptionId"));
        assertEquals(source.get("explanation"),entry.get("explanation"));
        assertFalse(entry.containsKey("stem"));
        source.put("explanation",Map.of("zh-CN","不同讲解。","en-US",ENGLISH));
        assertEquals(409,assertThrows(ResponseStatusException.class,() -> editor.attach(admin,KEY + "-3",annotated()))
                .getStatusCode().value());
    }

    @Test
    void staleOrUnexpectedMaterialRollsBackTheEntireBatch() {
        var correct = new LinkedHashMap<>(source);
        for (var field : Map.<String,Object>of("stem","Unrelated prompt","options",OPTIONS.reversed(),
                "answerOptionId","b","explanation", Map.of("zh-CN",CHINESE,"en-US","Wrong example.")).entrySet()) {
            source.put(field.getKey(),field.getValue());
            assertEquals(409,assertThrows(ResponseStatusException.class,() -> editor.attach(admin,KEY,annotated()))
                    .getStatusCode().value());
            source.put(field.getKey(),correct.get(field.getKey()));
            assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM content_curriculum_explanation",Integer.class));
        }
        source.put("role","publisher");
        assertEquals(400,assertThrows(ResponseStatusException.class,() -> editor.attach(admin,KEY,annotated()))
                .getStatusCode().value());
    }

    @Test
    void answerReadIsWorkloadOnlyAndRechecksEveryPinAndWithdrawal() {
        editor.attach(admin,KEY,annotated());
        var learner = jwt("learner","access",List.of("content.read"));
        assertEquals(403,assertThrows(ContentOperationException.class,() -> editor.attach(learner,KEY,annotated())).status());
        assertEquals(401,assertThrows(ResponseStatusException.class,() -> reader.review(null,123,request)).getStatusCode().value());
        for (var unauthorized : List.of(learner,admin,jwt("learning-service","service",List.of("content:answer-rules:read")))) {
            assertEquals(403,assertThrows(ResponseStatusException.class,() -> reader.review(unauthorized,123,request))
                    .getStatusCode().value());
        }
        var changed = new LinkedHashMap<>(request);
        changed.put("snapshotHash","0".repeat(64));
        assertEquals(409,assertThrows(ResponseStatusException.class,() -> reader.review(assessment,123,changed)).getStatusCode().value());
        changed.put("snapshotHash",request.get("snapshotHash"));
        changed.put("items",List.of(Map.of("itemId",111,"ruleDigest","0".repeat(64))));
        assertEquals(409,assertThrows(ResponseStatusException.class,() -> reader.review(assessment,123,changed)).getStatusCode().value());
        jdbc.update("UPDATE content_definition SET current_published_version_id = NULL");
        assertEquals(410,assertThrows(ResponseStatusException.class,() -> reader.review(assessment,123,request)).getStatusCode().value());
    }

    private static JwtAuthenticationToken jwt(String subject,String type,List<String> permissions) {
        Jwt jwt = Jwt.withTokenValue("test-token").header("alg","RS256").subject(subject)
                .claim("token_type",type).claim("service_id",subject).claim("tenant_id","platform")
                .claim("permissions",permissions).build();
        return new JwtAuthenticationToken(jwt,List.of(),subject);
    }
}
