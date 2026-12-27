package com.englishflow.assessment.adapter.jdbc;

import com.englishflow.assessment.domain.LocalGrammarMaterials;
import com.englishflow.assessment.domain.LocalGrammarMaterials.*;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;

class JdbcLocalGrammarTest {
    private final String owner="learner-grammar";
    private final ObjectMapper mapper=new ObjectMapper();
    private JdbcTemplate jdbc;
    private Connection connection;
    private LocalGrammarMaterials source;
    private final Instant now=Instant.parse("2026-12-11T00:00:00Z");
    private JdbcLocalGrammar store;

    @BeforeEach void prepare() throws SQLException {
        var db=new DriverManagerDataSource("jdbc:h2:mem:grammar_"+UUID.randomUUID()+";MODE=MySQL","sa","");
        connection=db.getConnection();
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V16__local_grammar.sql")).populate(connection);
        jdbc=new JdbcTemplate(db);
        source=edition(8);
        store=load(0);
    }
    @AfterEach void close() throws SQLException { connection.close(); }
    private JdbcLocalGrammar load(int days) {
        return new JdbcLocalGrammar(jdbc,Clock.fixed(now.plusSeconds(days*86400L),ZoneOffset.UTC),()->source);
    }
    private static LocalGrammarMaterials edition(long pin) {
        List<Topic> topics=new ArrayList<>();
        for(Kind kind:Kind.values()) {
            List<Rule> tasks=new ArrayList<>();
            for(int i=0;i<3;i++) {
                List<Option> options=switch(kind) {
                    case CHOICE,DISTINCTION,REORDER -> List.of(new Option("a","Walk"),new Option("b","I"),new Option("c","home"));
                    default -> null;
                };
                List<String> accepted=switch(kind) {
                    case CHOICE,DISTINCTION -> List.of("b");
                    case REORDER -> List.of("b a c");
                    default -> List.of("went","walked");
                };
                if(kind==Kind.ERROR_CORRECTION)accepted=List.of("went");
                tasks.add(new Rule("I [go] yesterday "+i,options,accepted,"protected explanation "+i,Category.VERB_FORM));
            }
            topics.add(new Topic("a1-"+kind.name().replace("_","").toLowerCase(java.util.Locale.ROOT),
                    kind.name(),"A1","Simple past","lab.practice.workbook.a1.2",pin,tasks));
        }
        return new LocalGrammarMaterials(LocalGrammarMaterials.VERSION,"LOCAL_SYNTHETIC_ONLY",topics);
    }
    private Map<String,Object> operation(String action,int revision) {
        return Map.of("action",action,"topicCode","a1-fillblank","contentVersionId",8,"expectedRevision",revision);
    }
    private Map<String,Object> answer(int revision,String text) {
        var command=new java.util.LinkedHashMap<>(operation("ANSWER",revision));
        command.put("answer",Map.of("text",text));
        return command;
    }
    private static String key() {return UUID.randomUUID().toString();}
    private static void deny(int code,Runnable action) {
        assertEquals(code,assertThrows(ResponseStatusException.class,action::run).getStatusCode().value());
    }
    private Map<?,?> current() { return (Map<?,?>)store.read(owner).get("current"); }
    private Map<?,?> topic() {
        var all=(List<?>)store.read(owner).get("topics");
        return all.stream().map(row->(Map<?,?>)row).filter(row->"a1-fillblank".equals(row.get("topicCode"))).findFirst().orElseThrow();
    }

    @Test void sixRulesCheckExactStructuredAnswers() {
        for(Topic topic:source.topics()) {
            Kind kind=Kind.valueOf(topic.kind());
            for(int index=0;index<3;index++) {
                Map<String,Object> right=switch(kind) {
                    case CHOICE,DISTINCTION -> Map.of("selectedOptionId","b");
                    case REORDER -> Map.of("orderedTokenIds",List.of("b","a","c"));
                    default -> Map.of("text","  WENT.  ");
                };
                Map<String,Object> wrong=switch(kind) {
                    case CHOICE,DISTINCTION -> Map.of("selectedOptionId","a");
                    case REORDER -> Map.of("orderedTokenIds",List.of("a","b","c"));
                    default -> Map.of("text","went with another phrase");
                };
                assertTrue(topic.score(index,right).correct());
                assertFalse(topic.score(index,wrong).correct());
                assertEquals(List.of("VERB_FORM"),topic.score(index,wrong).errorCauseCandidates());
            }
            assertThrows(IllegalArgumentException.class,()->topic.score(0,Map.of("text","went","score",1)));
            if(kind==Kind.REORDER)assertThrows(IllegalArgumentException.class,
                    ()->topic.score(0,Map.of("orderedTokenIds",List.of("a","a","b"))));
        }
    }

    @Test void retryDoesNotRegradeOrLeakRulesAndSuspendedSessionResumes() throws Exception {
        store.command(owner,key(),operation("OPEN",0));
        assertEquals("QUESTION",load(0).read(owner).get("phase"));
        String before=mapper.writeValueAsString(store.read(owner));
        assertFalse(before.contains("protected explanation") || before.contains("accepted") || before.contains("went"));
        String commandKey=key();
        var command=answer(1,"walked");
        Callable<Map<String,Object>> write=()->store.command(owner,commandKey,command);
        try(var executor=Executors.newFixedThreadPool(3)) {
            var calls=executor.invokeAll(List.of(write,write,write));
            for(var call:calls)assertEquals(calls.getFirst().get(),call.get());
        }
        assertEquals(1L,topic().get("answered"));
        assertEquals(1L,topic().get("correct"));
        assertEquals("IDLE",store.read("other").get("phase"));
        assertEquals(0L,store.read("other").get("revision"));
        deny(409,()->store.command(owner,key(),command));
        deny(409,()->store.command(owner,commandKey,answer(1,"went")));
        store.command(owner,key(),operation("NEXT",2));
        store.command(owner,key(),operation("OPEN",3));
        assertEquals(2L,store.command(owner,commandKey,command).get("revision"));
        assertFalse(mapper.writeValueAsString(store.read(owner)).contains("protected explanation"));
        assertEquals(4L,store.read(owner).get("revision"));
        assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM assessment_local_grammar_operation WHERE action_code='ANSWER'",Integer.class));
    }

    @Test void errorsReceiveDifferentVariantsAtImmediateTomorrowAndWeekBoundaries() {
        store.command(owner,key(),operation("OPEN",0));
        store.command(owner,key(),answer(1,"wrong"));
        assertEquals("IMMEDIATE",topic().get("reviewStage"));
        assertEquals("VERB_FORM",((Map<?,?>)current().get("feedback")).get("errorCategory"));
        store.command(owner,key(),operation("NEXT",2));
        deny(409,()->store.command(owner,key(),operation("OPEN",3)));
        store.command(owner,key(),operation("REVIEW",3));
        assertTrue(current().toString().contains("yesterday 1"));
        store.command(owner,key(),answer(4,"went"));
        assertEquals("NEXT_DAY",topic().get("reviewStage"));
        store.command(owner,key(),operation("NEXT",5));
        deny(409,()->store.command(owner,key(),operation("REVIEW",6)));
        store=load(1);
        store.command(owner,key(),operation("REVIEW",6));
        assertTrue(current().toString().contains("yesterday 2"));
        store.command(owner,key(),answer(7,"went"));
        store.command(owner,key(),operation("NEXT",8));
        assertEquals("WEEK",topic().get("reviewStage"));
        deny(409,()->load(6).command(owner,key(),operation("REVIEW",9)));
        store=load(7);
        store.command(owner,key(),operation("REVIEW",9));
        store.command(owner,key(),answer(10,"went"));
        assertEquals("COMPLETED",topic().get("reviewStage"));
        assertEquals(4L,topic().get("answered"));
        assertEquals(3L,topic().get("correct"));
    }

    @Test void staleOrSubstitutedMaterialsCannotAuthorizeEvenAnOldReplay() {
        String open=key();
        store.command(owner,open,operation("OPEN",0));
        var forged=new java.util.LinkedHashMap<>(answer(1,"went"));
        forged.put("clientScore",1);
        deny(400,()->store.command(owner,key(),forged));
        deny(400,()->store.command(owner,key(),answer(1,"")));
        source=edition(9);
        assertEquals("IDLE",store.read(owner).get("phase"));
        deny(409,()->store.command(owner,open,operation("OPEN",0)));
        deny(409,()->store.command(owner,key(),answer(1,"went")));
        source=new LocalGrammarMaterials(LocalGrammarMaterials.VERSION,"LOCAL_SYNTHETIC_ONLY",List.of());
        assertTrue(((List<?>)store.read(owner).get("topics")).isEmpty());
        deny(404,()->store.command(owner,open,operation("OPEN",0)));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM assessment_local_grammar_topic",Integer.class));
    }
}
