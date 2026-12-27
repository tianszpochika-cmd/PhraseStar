package com.englishflow.learning.web;

import com.englishflow.learning.adapter.http.LocalReadingContent;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;

/** Independent MySQL, no network, no real subjects. Owner HTTP is tested separately via the gateway. */
@EnabledIfSystemProperty(named="learning.reading.integration", matches="true")
class LocalReadingProgressJdbcTest {
    private static JdbcTemplate jdbc;
    private static TransactionTemplate tx;
    private final AtomicBoolean released = new AtomicBoolean(true);
    private static final String VOCAB = "lv_" + "e".repeat(32);
    private final LocalReadingContent authority = new LocalReadingContent("http://127.0.0.1:18089", new ObjectMapper()) {
        @Override public Optional<Article> find(String token, long article, long version) {
            return released.get() && version == 9L ? Optional.of(new Article("Sketch", "B2", Set.of("block-1","block-2")))
                    : Optional.empty();
        }
        @Override public void requireVocabulary(String token, String id) {
            if (!released.get() || !VOCAB.equals(id)) throw new ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND);
        }
    };

    @BeforeAll static void database() {
        String schema = System.getenv("LEARNING_READING_TEST_SCHEMA");
        assertTrue(schema != null && schema.matches("learning_reading_test_[a-f0-9]{16}"));
        var ds = new DriverManagerDataSource("jdbc:mysql://127.0.0.1:13306/" + schema
                + "?serverTimezone=UTC&allowPublicKeyRetrieval=true&useSSL=false",
                System.getenv("LEARNING_READING_TEST_USER"), System.getenv("LEARNING_READING_TEST_PASSWORD"));
        jdbc = new JdbcTemplate(ds);
        assertEquals(0, jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=?", Integer.class, schema));
        assertTrue(Flyway.configure().dataSource(ds).schemas(schema).createSchemas(false).load().migrate().success);
        tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
    }

    private static JwtAuthenticationToken auth(String who) {
        var token = Jwt.withTokenValue("synthetic").header("alg", "RS256").subject(who)
                .claim("tenant_id", "platform").claim("roles", List.of("learner"))
                .claim("permissions", List.of("learning.progress.read", "learning.progress.write", "learning.review.read", "learning.review.write"))
                .claim("adult_gate", "PASSED").claim("consent_state", "GRANTED")
                .claim("phase", "phase-1").claim("account_status", "ACTIVE").build();
        return new JwtAuthenticationToken(token, Set.of(), who);
    }

    private static Map<String, Object> bookmark(long article, long revision, String block) {
        return Map.of("articleId", article, "contentVersionId", 9L, "expectedRevision", revision, "blockId", block);
    }
    private static String key() { return UUID.randomUUID().toString(); }
    private static Map<?, ?> data(Map<String, Object> response) { return (Map<?, ?>) response.get("data"); }
    private static List<?> rows(Map<String, Object> response) {
        return response.get("data") instanceof List<?> list ? list : (List<?>) data(response).get("items");
    }
    private static void denied(int code, Runnable action) {
        assertEquals(code, assertThrows(ResponseStatusException.class, action::run).getStatusCode().value());
    }

    @Test void progressIsIsolatedScopedReplayedAndRevalidated() throws Exception {
        var api = new LocalReadingProgressController(jdbc, tx, authority);
        var owner = auth("test-reading");
        String writeKey = key();
        var first = bookmark(101, 0, "block-2");
        Callable<Map<String, Object>> attempt = () -> api.updateLocalReadingProgress(owner, writeKey, first);
        try (var pool = Executors.newFixedThreadPool(3)) {
            var results = pool.invokeAll(List.of(attempt, attempt, attempt));
            for (var result : results) assertEquals(results.getFirst().get(), result.get());
        }
        assertEquals(0L, data(api.getLocalReadingProgress(auth("other"), 101, 9)).get("revision"));
        assertEquals("block-2", data(api.getLocalReadingProgress(owner, 101, 9)).get("blockId"));
        denied(409, () -> api.updateLocalReadingProgress(owner, writeKey, bookmark(101, 1, "block-1")));
        denied(409, () -> api.updateLocalReadingProgress(owner, key(), first));
        denied(400, () -> api.updateLocalReadingProgress(owner, key(), bookmark(101, 1, "block-3")));
        denied(404, () -> api.getLocalReadingProgress(owner, 101, 8));
        denied(400, () -> api.listLocalReadingHistory(owner, "not_a_cursor", 4));
        api.updateLocalReadingProgress(owner, key(), bookmark(101, 1, "block-1"));
        assertEquals(1L, data(attempt.call()).get("revision"));
        assertEquals(2L, data(api.getLocalReadingProgress(owner, 101, 9)).get("revision"));
        api.updateLocalReadingProgress(owner, key(), bookmark(102, 0, "block-2"));
        var page = api.listLocalReadingHistory(owner, null, 1);
        var meta = (Map<?, ?>) page.get("meta");
        assertEquals(Set.of("items"), data(page).keySet());
        assertEquals(true, meta.get("hasMore"));
        var next = api.listLocalReadingHistory(owner, (String) meta.get("nextCursor"), 1);
        assertNull(((Map<?, ?>) next.get("meta")).get("nextCursor"));
        assertNotEquals(rows(page), rows(next));
        assertEquals(1, rows(next).size());
        assertEquals(0, rows(api.listLocalReadingHistory(auth("other"), null, 5)).size());
        released.set(false);
        assertEquals(0, rows(api.listLocalReadingHistory(owner, null, 5)).size());
        denied(404, () -> api.updateLocalReadingProgress(owner, writeKey, first));
        assertEquals(3, jdbc.queryForObject("SELECT COUNT(*) FROM learning_local_reading_operation", Integer.class));
    }

    @Test void libraryFiltersBeforeLimitAndProtectsExistingEntriesAndHistoricalReceipts() {
        var api = new B25LearningJdbcController(jdbc);
        api.setReadingContent(authority);
        var owner = auth("test-library");
        String save = key(), remove = key();
        Map<String,Object> word = Map.of("itemType", "VOCAB", "vocabularyId", VOCAB, "sourceType", "READING", "collectionStatus", "NEW_WORD");
        var entry = tx.execute(s -> api.addLibraryEntry(owner, word, save));
        long id = ((Number) data(entry).get("entryId")).longValue();
        Map<String,Object> legacy = Map.of("itemType", "VOCAB", "vocabId", 555, "sourceType", "READING");
        tx.execute(s -> api.addLibraryEntry(owner, legacy, key()));
        assertEquals(1, rows(api.library(owner, 1, "VOCAB", "NEW_WORD", "READING", VOCAB, null, null)).size());
        var page = api.library(owner, 1, null, null, null, null, null, null);
        var cursor = (String) ((Map<?, ?>) page.get("meta")).get("nextCursor");
        assertNotNull(cursor);
        assertEquals(1, rows(api.library(owner, 1, null, null, null, null, cursor, null)).size());
        denied(400, () -> tx.execute(s -> api.addLibraryEntry(owner,
                Map.of("itemType", "VOCAB", "vocabId", 7, "vocabularyId", VOCAB, "sourceType", "READING"), key())));
        denied(409, () -> tx.execute(s -> api.addLibraryEntry(owner, legacy, save)));
        denied(404, () -> tx.execute(s -> api.removeLibraryEntry(auth("other"), id, remove)));
        var removed = tx.execute(s -> api.removeLibraryEntry(owner, id, remove));
        assertEquals(entry, tx.execute(s -> api.addLibraryEntry(owner, word, save)));
        assertTrue(rows(api.library(owner, 20, null, null, null, VOCAB, null, null)).isEmpty());
        tx.execute(s -> api.addLibraryEntry(owner, word, key()));
        assertEquals(removed, tx.execute(s -> api.removeLibraryEntry(owner, id, remove)));
        assertEquals(1, rows(api.library(owner, 1, null, null, null, VOCAB, null, null)).size());
        String oldKey = key();
        jdbc.update("""
                INSERT INTO b25_learning_library_entry
                (tenant_id, principal_id, item_type, item_id, source_type, collection_status, idempotency_key)
                VALUES ('platform','test-library','CHUNK','14','READING','SAVED',?)
                """, oldKey);
        denied(409, () -> tx.execute(s -> api.addLibraryEntry(owner, word, oldKey)));
        released.set(false);
        denied(404, () -> tx.execute(s -> api.addLibraryEntry(owner, word, save)));
    }
}
