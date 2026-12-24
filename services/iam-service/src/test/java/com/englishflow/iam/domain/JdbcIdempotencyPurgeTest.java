package com.englishflow.iam.domain;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.verify;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

class JdbcIdempotencyPurgeTest {
    private static final Instant NOW = Instant.parse("2026-12-24T13:35:08Z");

    /** Two sign-ins at once deadlocked on the gap that a range DELETE locks, and one of them answered 503. */
    @Test
    void takesNoDeleteLockWhenNothingHasExpired() {
        JdbcTemplate jdbc = table();
        insert(jdbc, "fresh", NOW.minus(Duration.ofHours(1)));

        new JdbcIdempotencyStore(jdbc).purgeExpired(NOW, Duration.ofHours(24));

        verify(jdbc, never()).update(startsWith("DELETE"), any(Object[].class));
        assertEquals(1, count(jdbc));
    }

    @Test
    void removesOnlyExpiredRowsByKey() {
        JdbcTemplate jdbc = table();
        insert(jdbc, "fresh", NOW.minus(Duration.ofHours(1)));
        insert(jdbc, "old", NOW.minus(Duration.ofHours(25)));

        new JdbcIdempotencyStore(jdbc).purgeExpired(NOW, Duration.ofHours(24));

        assertEquals(1, count(jdbc));
        assertEquals("fresh", jdbc.queryForObject("SELECT idempotency_key FROM iam_idempotency_record", String.class));
    }

    private static JdbcTemplate table() {
        JdbcTemplate jdbc = spy(new JdbcTemplate(new DriverManagerDataSource("jdbc:h2:mem:purge" + System.nanoTime() + ";DB_CLOSE_DELAY=-1")));
        jdbc.execute("CREATE TABLE iam_idempotency_record (scope_key VARCHAR(128), idempotency_key VARCHAR(128), created_at TIMESTAMP(6))");
        return jdbc;
    }

    private static void insert(JdbcTemplate jdbc, String key, Instant createdAt) {
        jdbc.update("INSERT INTO iam_idempotency_record VALUES ('scope', ?, ?)", key, Timestamp.from(createdAt));
    }

    private static int count(JdbcTemplate jdbc) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM iam_idempotency_record", Integer.class);
    }
}
