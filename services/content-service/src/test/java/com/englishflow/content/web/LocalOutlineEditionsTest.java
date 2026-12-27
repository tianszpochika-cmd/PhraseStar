package com.englishflow.content.web;

import com.englishflow.content.adapter.jdbc.JdbcContentIdempotency;
import com.englishflow.content.domain.ContentActor;
import com.englishflow.content.domain.ContentOperationException;
import java.sql.Connection;
import java.time.Clock;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class LocalOutlineEditionsTest {
    private final ObjectMapper mapper=new ObjectMapper();
    private final ContentActor author=actor("author","content:write"), first=actor("first","content:review:first"),
            last=actor("final","content:review:final"),publisher=actor("publisher","content:publish");
    private final LocalOutlineSources sources=mock(LocalOutlineSources.class);
    private final Map<String,LocalOutlineSources.Source> active=new HashMap<>();
    private LocalOutlineEditions api;
    private Connection keep;
    private JdbcTemplate jdbc;
    private int revision;

    @BeforeEach
    void setup() throws Exception {
        var db=new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL","sa","");
        keep=db.getConnection();
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V39__local_outline.sql")).populate(keep);
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V42__local_outline_program.sql")).populate(keep);
        jdbc=new JdbcTemplate(db);
        jdbc.execute("""
                CREATE TABLE content_idempotency_record(
                    scope VARCHAR(255), idempotency_key VARCHAR(128), request_fingerprint CHAR(64),
                    status VARCHAR(24), response_json VARCHAR(8192), recorded_at TIMESTAMP,
                    PRIMARY KEY(scope, idempotency_key))
                """);
        for(int i=0;i<90;i++) {
            String code="lab.practice.unit"+i;
            String level=List.of("A1","A2","B1").get(i/30);
            var skills=new ArrayList<Map<String,Object>>();
            for(int n=0;n<7;n++) {
                int q=i*21+n*3+1;
                skills.add(Map.of("itemCode",code+".skill."+(n+1),"dimension",n<5?"VOCABULARY":n==5?"BASIC_GRAMMAR":"READING",
                        "label","word"+n,"questionIds",List.of(""+q,""+(q+1),""+(q+2)),"evidenceBlocks",List.of("block-1")));
            }
            active.put(code,new LocalOutlineSources.Source(code,level,i+1,""+(i+300),"Unit "+i,"goal","d".repeat(64),skills,List.of("Evidence.")));
        }
        when(sources.current()).thenReturn(active);
        reconnect();
    }

    private void reconnect() {
        var tx=new TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource()));
        api=new LocalOutlineEditions(jdbc,mapper,sources,new JdbcContentIdempotency(jdbc,tx,mapper,Clock.systemUTC()),tx);
    }

    @AfterEach
    void close() throws Exception { if(keep!=null) keep.close(); }

    @Test
    void checksAllFourActorsAndPreservesEarlierPublicationOnRestoreAndRollback() {
        Map<String,Object> firstBook=seed();
        String key=UUID.randomUUID().toString();
        var save=Map.<String,Object>of("action","SAVE","version",0,"expectedRevision",0,"book",firstBook);
        var receipt=api.command(author,key,save);
        revision++;
        reconnect();
        assertEquals(receipt,api.command(author,key,save));
        assertEquals(409,failure(() -> api.command(author,UUID.randomUUID().toString(),save)));
        assertEquals(404,failure(() -> api.learner(null,null)));
        change(author,"SUBMIT",1);
        assertEquals(403,failure(() -> change(actor("author","content:review:first"),"APPROVE_FIRST",1)));
        change(first,"APPROVE_FIRST",1);
        assertEquals(403,failure(() -> change(actor("first","content:review:final"),"APPROVE_FINAL",1)));
        change(last,"APPROVE_FINAL",1);
        assertEquals(403,failure(() -> change(actor("author","content:publish"),"PUBLISH",1)));
        change(publisher,"PUBLISH",1);
        var shelf=api.learner(1,"lab.practice.unit0");
        assertTrue(shelf.toString().contains("Evidence."));
        assertFalse(shelf.toString().contains("questionIds"));
        change(author,"RESTORE",1);
        assertEquals(1,api.learner(null,null).get("version"));
        assertEquals(409,failure(() -> change(publisher,"PUBLISH",2)));
        change(author,"SUBMIT",2);
        change(first,"APPROVE_FIRST",2);
        change(last,"APPROVE_FINAL",2);
        change(publisher,"PUBLISH",2);
        assertEquals(409,failure(() -> api.learner(1,"lab.practice.unit0")));
        change(publisher,"ROLLBACK",1);
        assertEquals(shelf,api.learner(1,"lab.practice.unit0"));
        assertEquals(firstBook,api.workspace(author,1).get("book"));
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM content_local_outline_version",Integer.class));
        active.remove("lab.practice.unit0");
        assertEquals(409,failure(() -> api.learner(null,null)));
        assertEquals(409,failure(() -> change(author,"RESTORE",2)));
        change(publisher,"WITHDRAW",1);
        assertEquals(404,failure(() -> api.learner(null,null)));
    }

    @Test
    void rejectsCyclesMissingPrerequisitesChangesToSourceQuestionsAndSelfGrantedRights() {
        for(String bad : List.of("lab.practice.unit0","lab.practice.unit1","lab.practice.unknown")) {
            var copy=seed();
            firstUnit(copy).put("prerequisites",List.of(bad));
            assertEquals(400,failure(() -> LocalOutlineSources.validate(copy,active)));
        }
        var changed=seed();
        firstUnit(changed).put("skills",List.of());
        assertEquals(409,failure(() -> LocalOutlineSources.validate(changed,active)));
        var extra=seed();
        firstUnit(extra).put("allowsLearning",true);
        assertEquals(400,failure(() -> LocalOutlineSources.validate(extra,active)));
        var wrong=seed();
        firstUnit(wrong).put("sourceVersion","301");
        assertEquals(409,failure(() -> LocalOutlineSources.validate(wrong,active)));
    }

    private void change(ContentActor actor,String action,int version) {
        api.command(actor,UUID.randomUUID().toString(),Map.of("action",action,"version",version,"expectedRevision",revision));
        revision++;
    }

    private static LocalOutlinePrograms.Material material(String code,String version,String level,String kind){
        return new LocalOutlinePrograms.Material(code,version,"a".repeat(64),"Title","Goal",level,kind,0);
    }

    private static Map<String,Object> link(LocalOutlinePrograms.Material source, List<String> prerequisites){
        return new HashMap<>(Map.of("contentCode",source.contentCode(),"sourceVersion",source.sourceVersion(),
                "sourceDigest",source.sourceDigest(),"title","Title","goal","Goal","minutes",15,
                "prerequisites",prerequisites));
    }
    private static Map<String,Object> course(List<Map<String,Object>> lessons) {
        return Map.of("courses",List.of(Map.of("courseId","course_one","title","Course","goal","Goal",
                "chapters",List.of(Map.of("chapterId","chapter_first","label","First","level","A1","lessons",lessons)))));
    }

    @Test void programBindsTheExactSourcesWithoutReplacingHistoricalOrDisclosingPrivateMaterial() {
        var base=material("lab.practice.unit0","300","A1","BASE");
        var extra=material("lab.practice.workbook.a1.1","500","A1","WORKBOOK");
        var available=new HashMap<>(Map.of(base.contentCode(),base,extra.contentCode(),extra));
        when(sources.catalog(active)).thenReturn(available);
        var firstLesson=link(base,List.of());
        var second=link(extra,List.of(base.contentCode()));
        var program=course(List.of(firstLesson,second));
        var input=Map.<String,Object>of("version",0,"expectedRevision",0,"action","SAVE","book",seed(),"program",program);
        String key=UUID.randomUUID().toString();
        var receipt=api.command(author,key,input);
        revision++;
        assertNotNull(receipt.get("programDigest"));
        reconnect();
        assertEquals(receipt,api.command(author,key,input));
        assertEquals(program,api.workspace(author,1).get("program"));
        assertEquals(409,failure(()->api.command(author,UUID.randomUUID().toString(),Map.of(
                "version",1,"expectedRevision",1,"action","SAVE","book",seed()))));
        change(author,"SUBMIT",1);
        change(first,"APPROVE_FIRST",1);
        change(last,"APPROVE_FINAL",1);
        change(publisher,"PUBLISH",1);
        var view=api.learner(1,base.contentCode());
        assertNotNull(view.get("program"));
        assertFalse(view.toString().contains("sourceDigest"));
        assertFalse(view.toString().contains("questionIds"));
        assertEquals(404,failure(()->api.learner(1,"lab.practice.unit1")));
        change(author,"RESTORE",1);
        assertEquals(program,api.workspace(author,2).get("program"));
        available.remove(extra.contentCode());
        assertEquals(404,failure(()->api.learner(null,null)));
        assertEquals(404,failure(()->change(author,"SUBMIT",2)));
        available.put(extra.contentCode(),extra);
        jdbc.update("DELETE FROM content_local_outline_program WHERE version_no=1");
        assertEquals(409,failure(()->api.learner(null,null)));
        change(publisher,"WITHDRAW",1);
    }

    @Test void programsRejectMisorderedForeignDuplicatedAndForgedSources() {
        var base=material("lab.practice.unit0","300","A1","BASE");
        var extra=material("lab.practice.workbook.a1.1","500","A1","WORKBOOK");
        var available=Map.of(base.contentCode(),base,extra.contentCode(),extra);
        var first=link(base,List.of());
        var second=link(extra,List.of(base.contentCode()));
        assertEquals(400,failure(()->LocalOutlinePrograms.validateProgram(course(List.of(second,first)),available,false,null)));
        assertEquals(400,failure(()->LocalOutlinePrograms.validateProgram(course(List.of(first,first)),available,false,null)));
        for(var invalid:Map.of("sourceVersion","12","sourceDigest","f".repeat(64),"minutes",0,"allowsLearning",true).entrySet()){
            var bad=new HashMap<>(first);
            bad.put(invalid.getKey(),invalid.getValue());
            assertThrows(ContentOperationException.class,()->LocalOutlinePrograms.validateProgram(course(List.of(bad)),available,false,null));
        }
    }

    @SuppressWarnings("unchecked")
    private Map<String,Object> seed() {
        return mapper.readValue(mapper.writeValueAsString(LocalOutlineSources.seed(active)),Map.class);
    }

    @SuppressWarnings("unchecked")
    private static Map<String,Object> firstUnit(Map<String,Object> book) {
        var chapter=(Map<?,?>)((List<?>)book.get("chapters")).getFirst();
        return (Map<String,Object>)((List<?>)chapter.get("lessons")).getFirst();
    }

    private static int failure(Runnable command) { return assertThrows(ContentOperationException.class,command::run).status(); }
    private static ContentActor actor(String name,String permission) {
        return new ContentActor(name,"platform",Set.of(),Set.of(permission),false);
    }
}
