package com.englishflow.content.web;

import com.englishflow.content.adapter.jdbc.JdbcContentItemRepository;
import com.englishflow.content.domain.ContentActor;
import com.englishflow.content.domain.ContentItem;
import com.englishflow.content.domain.ContentOperationException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;

class ContentItemRevisionJdbcTest {
    private static String migration(String name) throws Exception {
        try (var stream=ContentItemRevisionJdbcTest.class.getResourceAsStream("/db/migration/"+name+".sql")) {
            assertNotNull(stream);
            String sql=new String(stream.readAllBytes(),java.nio.charset.StandardCharsets.UTF_8);
            return sql.substring(sql.indexOf("CREATE TABLE"),sql.indexOf(" ENGINE="))
                    .replace(" JSON "," VARCHAR(16000) ");
        }
    }

    @Test void concurrentSnapshotsDoNotOverwriteAndOnlyEditorsSeeHistory() throws Exception {
        var source=new DriverManagerDataSource("jdbc:h2:mem:"+UUID.randomUUID()+";MODE=MySQL","sa","");
        // H2 binds CHECK ... IN to its DDL connection. Keep that connection
        // alive as in PlacementEditionJdbcTest while using independent writers.
        try (var keep=source.getConnection(); var ddl=keep.createStatement()) {
            var jdbc=new JdbcTemplate(source);
            ddl.execute(migration("V17__create_content_item_and_schedule"));
            String trail=new String(getClass().getResourceAsStream("/db/migration/V31__review_trail_columns.sql").readAllBytes(),
                    java.nio.charset.StandardCharsets.UTF_8);
            for(String line:trail.lines().filter(line->line.startsWith("ALTER TABLE content_item ")).toList())ddl.execute(line);
            ddl.execute(migration("V40__content_item_revisions"));
            var mapper=new ObjectMapper();
            var items=new JdbcContentItemRepository(jdbc,mapper);
            var revisions=new ContentItemRevisionController(jdbc,mapper,new VerifiedContentPrincipalFactory());
            var editor=new ContentActor("test-editor","platform",Set.of(),
                    Set.of("admin.content.read","admin.content.write","content:write"),false);
            var reader=new ContentActor("test-reviewer","platform",Set.of(),
                    Set.of("admin.content.read","content:review:first"),false);
            var fields=Map.<String,Object>of("options",List.of("one","two"),"answerIndex",1,
                    "legacy", Map.of("nested","editorial data"));
            var item=ContentItem.create("q-1","platform","TEST","QUESTION","First",fields,null,null,"test-editor",Instant.now());
            assertFalse(ContentItemRevisionController.currentFields(item,reader).containsKey("answerIndex"));
            assertEquals(fields,ContentItemRevisionController.currentFields(item,editor));
            items.save(item);
            var winner=items.findById("q-1").orElseThrow();
            var stale=items.findById("q-1").orElseThrow();
            winner.applyUpsert("Second",winner.fields(),"test-editor",Instant.now());
            stale.applyUpsert("Ignored",stale.fields(),"another-editor",Instant.now());
            items.save(winner);
            assertThrows(ContentOperationException.class,()->items.save(stale));
            assertEquals("Second",items.findById("q-1").orElseThrow().stem());
            assertEquals(fields,items.findById("q-1").orElseThrow().fields());
            var headers=new org.springframework.http.HttpHeaders();
            assertThrows(ContentOperationException.class,()->revisions.page(reader,"TEST","q-1",null,1,headers));
            assertThrows(ContentOperationException.class,()->revisions.page(editor,"OTHER","q-1",null,1,headers));
            var current=revisions.page(editor,"TEST","q-1",null,null,headers);
            var history=(List<?>)((Map<?,?>)current.get("data")).get("versions");
            assertEquals(2,history.size());
            var original=(Map<?,?>)history.getLast();
            assertEquals("First",original.get("stem"));
            assertEquals(true,original.get("withheld"));
            assertFalse(((Map<?,?>)original.get("fields")).containsKey("legacy"));
            var page=revisions.page(editor,"TEST","q-1",null,1,headers);
            String cursor=(String)((Map<?,?>)page.get("meta")).get("nextCursor");
            assertNotNull(cursor);
            var older=revisions.page(editor,"TEST","q-1",cursor,1,headers);
            assertEquals(List.of(original),((Map<?,?>)older.get("data")).get("versions"));
            assertEquals(false,((Map<?,?>)older.get("meta")).get("hasMore"));
            assertThrows(ContentOperationException.class,()->revisions.page(editor,"TEST","q-1",cursor,2,headers));
            assertThrows(ContentOperationException.class,()->revisions.page(editor,"TEST","q-1",null,101,headers));
            assertThrows(ContentOperationException.class,()->revisions.page(editor,"TEST","q-1","bad",1,headers));
            items.save(ContentItem.create("q-2","platform","TEST","QUESTION","Other",fields,null,null,"test-editor",Instant.now()));
            assertThrows(ContentOperationException.class,()->revisions.page(editor,"TEST","q-2",cursor,1,headers));
            var peer=new ContentActor("test-peer","platform",Set.of(),editor.permissions(),false);
            assertThrows(ContentOperationException.class,()->revisions.page(peer,"TEST","q-1",cursor,1,headers));
            jdbc.execute("DROP TABLE content_item_revision");
            winner.submit("test-editor",Instant.now());
            assertEquals(1,ContentItemRevisionController.currentFields(winner,reader).get("answerIndex"));
            assertFalse(ContentItemRevisionController.currentFields(winner,reader).containsKey("legacy"));
            var publisher=new ContentActor("test-publisher","platform",Set.of(),Set.of("content:publish"),false);
            assertFalse(ContentItemRevisionController.currentFields(winner,publisher).containsKey("answerIndex"));
            assertThrows(org.springframework.dao.DataAccessException.class,()->items.save(winner));
            assertEquals(2L,items.findById("q-1").orElseThrow().stateVersion());
        }
    }
}
