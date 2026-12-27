package com.englishflow.assessment.web;

import static org.junit.jupiter.api.Assertions.*;
import com.englishflow.assessment.web.B10AssessmentJdbcController.OwnerItem;
import com.englishflow.assessment.web.B10AssessmentJdbcController.OwnerReading;
import java.sql.Connection;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

class WorkbookResumeTest {
    private static final String CODE="lab.practice.workbook.a1.1";
    private static final String LEARNER="prn_learner0000000001";
    private static final String PEER="prn_learner0000000002";
    private final ObjectMapper mapper=new ObjectMapper();
    private final MockEnvironment env=new MockEnvironment().withProperty("assessment.protected-reading.enabled","true");
    private Connection keep;
    private JdbcTemplate jdbc;
    private B10AssessmentJdbcController controller;
    private OwnerReading snapshot;
    private int seq;

    @BeforeEach void init() throws Exception {
        var ds=new DriverManagerDataSource("jdbc:h2:mem:"+UUID.randomUUID()+";MODE=MySQL","sa","");
        keep=ds.getConnection();
        jdbc=new JdbcTemplate(ds);
        jdbc.execute("""
                CREATE TABLE b10_assessment_session (
                 session_id VARCHAR(128) PRIMARY KEY,principal_id VARCHAR(128),tenant_id VARCHAR(64),mode VARCHAR(24),
                 status VARCHAR(24), content_code VARCHAR(128), content_version_id BIGINT,
                 alternative_content_version_id BIGINT,alternative_content_code VARCHAR(128),
                 owner_snapshot_ref VARCHAR(128),content_epoch BIGINT,snapshot_hash VARCHAR(64),
                 idempotency_key VARCHAR(192),started_at BIGINT,expires_at TIMESTAMP,items_json VARCHAR(4096),
                 attempt_count INT,last_attempt_id VARCHAR(128),last_report_id VARCHAR(128))
                """);
        var items=new ArrayList<OwnerItem>();
        for(int i=0;i<12;i++)items.add(new OwnerItem(901+i,i,"private stem",List.of(),"r"+i,i<9?"GRAMMAR":"READING"));
        snapshot=new OwnerReading(2024,CODE,1,"snap_reading_2024","abc",items);
        controller=new B10AssessmentJdbcController(jdbc,mapper,"http://127.0.0.1:9"){
            @Override OwnerReading protectedReading(long version,String code){return snapshot;}
        };
        env.setActiveProfiles("local-real");
        controller.configureWorkbookResume(env);
    }
    @AfterEach void cleanup() throws Exception {keep.close();}

    private JwtAuthenticationToken actor(String subject,boolean content) {
        var jwt=Jwt.withTokenValue("fixture").header("alg","RS256").subject(subject)
            .claim("tenant_id","platform").claim("roles",List.of("learner"))
            .claim("permissions",content?List.of("assessment.session.read","content.read"):List.of("assessment.session.read"))
            .claim("adult_gate","PASSED").claim("consent_state","GRANTED").build();
        return new JwtAuthenticationToken(jwt,List.of(),subject);
    }

    private String add(String subject,int index,String key,boolean done) {
        String id="asess_"+UUID.randomUUID().toString().replace("-","");
        var item=Map.of("itemId",901+index,"itemType",index<9?"GRAMMAR":"READING","ruleDigest","r"+index,
            "stem","private stem","options",List.of(Map.of("optionId","a","label","hidden")));
        jdbc.update("""
                INSERT INTO b10_assessment_session VALUES (?,?, 'platform','PRACTICE',?,?,2024,
                NULL,NULL,'snap_reading_2024',1,'abc',?,?,NULL,?,?,?,?)
                """,id,subject,done?"ASSESSED":"IN_PROGRESS",CODE,key,++seq,mapper.writeValueAsString(List.of(item)),
                done?1:0,done?"attempt":null,done?"report":null);
        return id;
    }

    @SuppressWarnings("unchecked")
    private List<String> read(String subject) {
        var response=controller.workbookResume(actor(subject,true),CODE,2024);
        assertEquals("no-store",response.getHeaders().getCacheControl());
        var envelope=response.getBody();
        assertNotNull(envelope);
        var body=(Map<?,?>)envelope.get("data");
        assertEquals(java.util.Set.of("contentCode","contentVersionId","sessions"),body.keySet());
        assertFalse(envelope.toString().contains("hidden"));
        return (List<String>)body.get("sessions");
    }

    @Test void scopedAcrossDevicesAndNeverReturnsACompleteRound(){
        String root=add(LEARNER,0,"workbook-open-first",true);
        String next=add(LEARNER,3,"workbook-open-next-"+root+"-1",false);
        add(LEARNER,1,"learn_assign_00000000000000000000000000000000",true);
        assertEquals(List.of(),read(PEER));
        assertEquals(List.of(root,next),read(LEARNER));
        jdbc.update("UPDATE b10_assessment_session SET status='ASSESSED',attempt_count=1,last_report_id='r',last_attempt_id='a' WHERE session_id=?",next);
        String third=add(LEARNER,6,"workbook-open-next-"+root+"-2",true);
        assertEquals(List.of(root,next,third),read(LEARNER));
        add(LEARNER,9,"workbook-open-next-"+root+"-3",true);
        assertTrue(read(LEARNER).isEmpty());
        String restarted=add(LEARNER,0,"workbook-open-restart",false);
        assertEquals(List.of(restarted),read(LEARNER));
        assertEquals(6,jdbc.queryForObject("SELECT COUNT(*) FROM b10_assessment_session",Integer.class));
    }

    @Test void partialForeignReorderedOrStaleReferencesAreNotJoined(){
        add(LEARNER,0,"workbook-open-primary",true);
        add(LEARNER,3,"workbook-open-next-unrelated-1",false);
        assertTrue(read(LEARNER).isEmpty());
        add(LEARNER,0,"workbook-open-second",true);
        add(LEARNER,6,"workbook-open-third",false);
        assertTrue(read(LEARNER).isEmpty());
        add(LEARNER,0,"workbook-open-fourth",true);
        add(LEARNER,1,"workbook-open-variant",false);
        assertTrue(read(LEARNER).isEmpty());
        jdbc.update("UPDATE b10_assessment_session SET content_epoch=10");
        assertTrue(read(LEARNER).isEmpty());
    }

    @Test void staleVersionMissingContentRightsAndDisabledProfilesAreRejected(){
        var who=actor(LEARNER,true);
        assertEquals(403,assertThrows(ResponseStatusException.class,()->controller.workbookResume(
          actor(LEARNER,false),CODE,2024)).getStatusCode().value());
        assertEquals(409,assertThrows(ResponseStatusException.class,()->controller.workbookResume(who,CODE,2025)).getStatusCode().value());
        assertEquals(400,assertThrows(ResponseStatusException.class,()->controller.workbookResume(who,"other",2024)).getStatusCode().value());
        env.setActiveProfiles("local-real","prod");
        controller.configureWorkbookResume(env);
        assertEquals(404,assertThrows(ResponseStatusException.class,()->controller.workbookResume(who,CODE,2024)).getStatusCode().value());
    }
}
