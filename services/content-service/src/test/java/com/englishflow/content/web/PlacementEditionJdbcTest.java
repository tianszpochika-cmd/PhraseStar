package com.englishflow.content.web;

import com.englishflow.content.adapter.jdbc.JdbcContentIdempotency;
import com.englishflow.content.adapter.jdbc.JdbcContentRepository;
import com.englishflow.content.adapter.jdbc.JdbcPlacementEditions;
import com.englishflow.content.domain.ContentOperationException;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Clock;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;

class PlacementEditionJdbcTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final JwtAuthenticationToken admin = staff("platform", "content:write", "content:publish");
    private final JwtAuthenticationToken learner = jwt("learner-1", "platform", List.of("learner"), List.of("content.read"));
    private final JwtAuthenticationToken service = jwt("assessment-service", "platform", List.of(), List.of("content:answer-rules:read"));
    private final String digest = "a".repeat(64);
    private JdbcTemplate jdbc;
    private JdbcPlacementEditions store;
    private PlacementEditionAdminController editor;
    private PlacementBankSealedController bank;
    private Connection migration;

    @BeforeEach
    void setup() throws SQLException {
        var source = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL","sa","");
        jdbc = new JdbcTemplate(source);
        // H2 binds the CHECK ... IN comparator to the DDL connection. Keep that connection
        // alive while independent transactions exercise the unchanged MySQL migration.
        migration = source.getConnection();
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V37__placement_editions.sql")).populate(migration);
        jdbc.execute("CREATE TABLE content_version_id_sequence(id BIGINT AUTO_INCREMENT PRIMARY KEY)");
        jdbc.execute("INSERT INTO content_version_id_sequence VALUES (266100)");
        jdbc.execute("""
                CREATE TABLE content_idempotency_record(
                    scope VARCHAR(255), idempotency_key VARCHAR(128), request_fingerprint CHAR(64),
                    status VARCHAR(24), response_json VARCHAR(8192), recorded_at TIMESTAMP,
                    PRIMARY KEY(scope, idempotency_key))
                """);
        reconnect();
    }

    @AfterEach
    void close() throws SQLException {
        if (migration != null) migration.close();
    }

    private void reconnect() {
        var tx = new TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource()));
        store = new JdbcPlacementEditions(jdbc, mapper, tx, new JdbcContentRepository(jdbc, mapper, tx),
                new JdbcContentIdempotency(jdbc, tx, mapper, Clock.systemUTC()));
        editor = new PlacementEditionAdminController(store, new VerifiedContentPrincipalFactory());
        bank = new PlacementBankSealedController(jdbc, mapper);
        bank.setPlacementEditions(store);
    }

    @Test
    void immutableRevisionsAndReplaySurviveReconnectAndChangingTheActiveVersion() {
        assertFalse(workspace(null).containsKey("selected"));
        var original = save(0, 0, items("a"));
        var receipt = send(original, "first");
        assertEquals("DRAFT", receipt.get("status"));
        assertTrue(store.active().isEmpty());
        assertEquals(404, assertThrows(ContentOperationException.class, () -> store.forContent(266101)).status());
        release(1, 1);
        var first = data(bank.draw(learner, "A2", "DAILY_ENGLISH", digest));
        long firstContent = ((Number) first.get("contentVersionId")).longValue();
        long item = ((Number) questions(first).getFirst().get("itemId")).longValue();
        assertEquals(1L, bank.placementEditionEpoch(firstContent));
        send(save(4, 1, items("b")), "second");
        assertEquals(first, data(bank.draw(learner, "A2", "DAILY_ENGLISH", digest)));
        release(5, 2);
        var second = data(bank.draw(learner, "A2", "DAILY_ENGLISH", digest));
        assertNotEquals(firstContent, second.get("contentVersionId"));
        assertNotEquals(item, questions(second).getFirst().get("itemId"));
        reconnect();
        assertEquals(mapper.writeValueAsString(new java.util.TreeMap<>(receipt)),
                mapper.writeValueAsString(new java.util.TreeMap<>(send(original, "first"))));
        assertEquals(8L, workspace(1L).get("revision"));
        assertEquals("ARCHIVED", selected(1L).get("status"));
        assertEquals(items("a"), selected(1L).get("items"));
        assertEquals("FULL", data(bank.score(service, Map.of("itemId", item, "selectedOptionId", "a"))).get("outcome"));
        assertEquals("ZERO", data(bank.score(service, Map.of("itemId", item, "selectedOptionId", "b"))).get("outcome"));
        assertEquals("a", questions(data(bank.review(service, firstContent))).getFirst().get("answerOptionId"));
        send(action("ROLLBACK", 8, 1), "rollback");
        assertEquals(first, data(bank.draw(learner, "A2", "DAILY_ENGLISH", digest)));
        send(action("WITHDRAW", 9, 1), "withdraw");
        assertEquals(0L, workspace(null).get("activeVersion"));
        assertTrue(store.active().isEmpty());
        assertEquals("FULL", data(bank.score(service, Map.of("itemId", item, "selectedOptionId", "a"))).get("outcome"));
        assertEquals(10, jdbc.queryForObject("SELECT COUNT(*) FROM content_placement_action", Integer.class));
    }

    @Test
    void deterministicGoalAndDifficultyDrawIsSealedAndBoundToTheLearner() {
        var pool = items("a");
        send(save(0, 0, pool), "first");
        release(1, 1);
        var first = data(bank.draw(learner, "A1", "DAILY_ENGLISH", digest));
        assertEquals(first, data(bank.draw(learner, "A1", "DAILY_ENGLISH", digest)));
        assertNotEquals(first, data(bank.draw(learner, "A1", "DAILY_ENGLISH", "b".repeat(64))));
        assertNotEquals(first, data(bank.draw(jwt("learner-2", "platform", List.of("learner"), List.of("content.read")),
                "A1", "DAILY_ENGLISH", digest)));
        assertEquals(10, questions(first).size());
        Set<Long> ids = new HashSet<>();
        for (var question : questions(first)) {
            assertEquals(Set.of("itemId","itemCode","itemType","dimension","displayOrder","stem","options","contentVersionId"),
                    question.keySet());
            assertTrue(ids.add(((Number) question.get("itemId")).longValue()));
            assertTrue(question.get("stem").toString().startsWith("A"));
        }
        assertTrue(questions(first).getFirst().get("stem").toString().endsWith("0"));
        var alternative = data(bank.draw(learner, "B1", "EXAM", digest));
        assertTrue(questions(alternative).getFirst().get("stem").toString().startsWith("B1"));
        assertTrue(questions(alternative).getFirst().get("stem").toString().endsWith("1"));
        String body = mapper.writeValueAsString(first);
        assertFalse(body.contains("explanation") || body.contains("correctOption") || body.contains("skill"));
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(ResponseStatusException.class,
                () -> bank.review(learner, ((Number) first.get("contentVersionId")).longValue())).getStatusCode());
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(ResponseStatusException.class,
                () -> bank.score(learner, Map.of("itemId", ids.iterator().next(), "selectedOptionId", "a"))).getStatusCode());
    }

    @Test
    void malformedDraftOrInsufficientCoverageCannotEnterReviewAndCannotDiscardThePriorPayload() {
        var partial = items("a").subList(0, 3);
        send(save(0, 0, partial), "partial");
        assertEquals(422, assertThrows(ContentOperationException.class, () -> send(action("SUBMIT",1,1),"submit")).status());
        var invalid = items("a");
        for (String field : List.of("correctOption", "explanation", "level", "options", "dimension", "actor")) {
            var broken = new ArrayList<>(invalid);
            var changed = new LinkedHashMap<>(invalid.getFirst());
            changed.put(field, "bogus");
            broken.set(0, changed);
            assertEquals(422, assertThrows(ContentOperationException.class, () -> send(save(1, 1, broken), field)).status());
        }
        invalid.add(invalid.getFirst());
        assertEquals(422, assertThrows(ContentOperationException.class, () -> send(save(1,1,invalid), "repeat")).status());
        assertEquals(1L, workspace(null).get("revision"));
        assertEquals(partial, selected(1L).get("items"));
        assertEquals(1, jdbc.queryForObject("SELECT COUNT(*) FROM content_idempotency_record", Integer.class));
    }

    @Test
    void rightsChecksPrecedeReplayAndConflictsAreAtomic() {
        var request = save(0, 0, items("a"));
        send(request, "original");
        for (var denied : List.of(learner, staff("other", "content:write"), staff("platform","admin.content.read"))) {
            assertEquals(403, assertThrows(ContentOperationException.class, () -> editor.workspace(denied, null)).status());
            assertEquals(403, assertThrows(ContentOperationException.class,
                    () -> editor.command(denied, key("original"), request)).status());
        }
        assertEquals(409, assertThrows(ContentOperationException.class,
                () -> send(save(1,1,items("b")), "original")).status());
        assertEquals(409, assertThrows(ContentOperationException.class, () -> send(request,"stale")).status());
        assertEquals(409, assertThrows(ContentOperationException.class,
                () -> send(action("PUBLISH",1,1), "early")).status());
        send(action("SUBMIT",1,1), "submit");
        assertEquals(403, assertThrows(ContentOperationException.class,
                () -> editor.command(staff("platform","content:write"), key("approve"), action("APPROVE",2,1))).status());
        send(action("REJECT",2,1), "reject");
        assertEquals("REJECTED", selected(1L).get("status"));
        assertEquals(409, assertThrows(ContentOperationException.class,
                () -> send(action("PUBLISH",3,1), "rejected")).status());
        assertTrue(store.active().isEmpty());
    }

    @Test
    void onlyOneConcurrentSaveCanCommitAgainstARevision() throws Exception {
        var ready = new CountDownLatch(2);
        var go = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var futures = List.of("a", "b").stream().map(option -> executor.submit(() -> {
                ready.countDown();
                go.await(5, TimeUnit.SECONDS);
                try {
                    send(save(0,0,items(option)), option);
                    return 200;
                } catch (ContentOperationException conflict) {
                    return conflict.status();
                }
            })).toList();
            assertTrue(ready.await(5, TimeUnit.SECONDS));
            go.countDown();
            assertEquals(Set.of(200,409), Set.of(futures.getFirst().get(10, TimeUnit.SECONDS),
                    futures.getLast().get(10, TimeUnit.SECONDS)));
        }
        assertEquals(1L, workspace(null).get("revision"));
    }

    @Test
    void damagedPayloadAndDisabledFlagFailClosed() {
        assertEquals(HttpStatus.NOT_FOUND, assertThrows(ResponseStatusException.class,
                () -> new PlacementBankSealedController(jdbc, mapper).draw(learner, "A1", "EXAM", digest)).getStatusCode());
        send(save(0, 0, items("a")), "first");
        release(1, 1);
        jdbc.update("UPDATE content_placement_edition SET payload_hash = ? WHERE version_no = 1", "0".repeat(64));
        assertEquals(503, assertThrows(ContentOperationException.class, () -> bank.draw(learner,"A1","EXAM",digest)).status());
    }

    private void release(int revision, int version) {
        send(action("SUBMIT",revision,version), "submit" + version);
        send(action("APPROVE",revision + 1,version), "approve" + version);
        send(action("PUBLISH",revision + 2,version), "publish" + version);
    }

    private Map<?, ?> workspace(Long version) {
        return data(editor.workspace(admin,version).getBody());
    }

    private Map<?, ?> selected(long version) {
        return (Map<?, ?>) workspace(version).get("selected");
    }

    private Map<?, ?> send(Map<String,Object> body, String token) {
        return data(editor.command(admin,key(token),body).getBody());
    }

    private String key(String suffix) {
        return "local-placement-test-" + suffix;
    }

    private Map<?, ?> data(Map<String,Object> envelope) {
        return (Map<?, ?>) envelope.get("data");
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String,Object>> questions(Map<?, ?> snapshot) {
        return (List<Map<String,Object>>) snapshot.get("items");
    }

    private Map<String,Object> action(String action, int revision, int version) {
        return Map.of("action", action, "expectedRevision", revision, "version", version);
    }

    private Map<String,Object> save(int revision, int version, List<Map<String,Object>> items) {
        var request = new LinkedHashMap<>(action("SAVE", revision, version));
        request.put("title", "Synthetic training examples");
        request.put("source", "LOCAL_SYNTHETIC");
        request.put("items", items);
        return request;
    }

    private List<Map<String,Object>> items(String answer) {
        List<Map<String,Object>> items = new ArrayList<>();
        for (String dimension : List.of("VOCABULARY", "BASIC_GRAMMAR", "READING", "LISTENING")) {
            for (String level : List.of("A1","A2","B1")) {
                for (int index = 0; index < 4; index++) {
                    var item = new LinkedHashMap<String,Object>();
                    item.put("code", "local." + items.size());
                    item.put("level", level);
                    item.put("skill", "test-" + index);
                    if (index < 2) item.put("goalCode", index == 0 ? "DAILY_ENGLISH" : "EXAM");
                    item.put("dimension", dimension);
                    item.put("stem", level + " test " + dimension + " " + index);
                    item.put("options", List.of(Map.of("optionId","a","label","Alpha"), Map.of("optionId","b","label","Beta")));
                    item.put("correctOption", answer);
                    item.put("explanation", Map.of("zh-CN","本地测试讲解", "en-US","Test explanation"));
                    items.add(item);
                }
            }
        }
        return items;
    }

    private JwtAuthenticationToken staff(String tenant, String... permissions) {
        return jwt("staff-1",tenant,List.of("staff"),List.of(permissions));
    }

    private JwtAuthenticationToken jwt(String subject, String tenant, List<String> roles, List<String> permissions) {
        Jwt jwt = Jwt.withTokenValue("test-token").header("alg","RS256").subject(subject)
                .claim("token_type", subject.equals("assessment-service") ? "service" : "access")
                .claim("service_id", subject).claim("tenant_id", tenant)
                .claim("roles", roles).claim("permissions", permissions)
                .claim("adult_gate","PASSED").claim("consent_state","GRANTED").build();
        return new JwtAuthenticationToken(jwt, Set.of(), subject);
    }
}
