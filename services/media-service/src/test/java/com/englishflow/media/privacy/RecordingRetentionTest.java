package com.englishflow.media.privacy;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

class RecordingRetentionTest {
    private static final Instant NOW = Instant.parse("2026-12-24T00:00:00Z");
    private static final String LEARNER = "3f8b1c42-9d2e-4a7b-8c1d-5e6f7a8b9c0d";

    private final JdbcTemplate jdbc = new JdbcTemplate(new DriverManagerDataSource(
            "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", ""));
    private final List<String> removed = new ArrayList<>();

    @BeforeEach
    void setUp() {
        jdbc.execute("CREATE TABLE media_asset (asset_id VARCHAR(36), owner_subject VARCHAR(128), kind VARCHAR(32),"
                + " bucket_name VARCHAR(128), object_key VARCHAR(512), created_at TIMESTAMP(6))");
        jdbc.execute("CREATE TABLE media_rendition (asset_id VARCHAR(36))");
        add("old", LEARNER, "RECORDING", 8);
        add("fresh", LEARNER, "RECORDING", 6);
        add("lesson", LEARNER, "AUDIO", 400);
    }

    @Test
    void onlyRecordingsPastTheConfiguredDaysAreRemoved() {
        assertEquals(1, retention(7).removeExpired());
        assertEquals(List.of("old"), removed);
        assertEquals(List.of("fresh", "lesson"), left());
        assertEquals(1, retention(5).removeExpired(), "a shorter setting takes effect without code changes");
        assertEquals(List.of("lesson"), left());
        assertThrows(IllegalArgumentException.class, () -> retention(0));
    }

    @Test
    void aFileThatCannotBeRemovedKeepsItsRowForTheNextRound() {
        RecordingRetention broken = new RecordingRetention(jdbc, (bucket, key) -> { throw new IllegalStateException("down"); }, clock(), 7);
        assertEquals(0, broken.removeExpired());
        assertThrows(IllegalStateException.class, () -> broken.beforeErase(LEARNER));
        assertEquals(List.of("fresh", "lesson", "old"), left());
    }

    @Test
    void deletingAnAccountRemovesItsRecordingsAtOnceAndNobodyElses() {
        add("other", UUID.randomUUID().toString(), "RECORDING", 1);
        retention(7).beforeErase(LEARNER);
        assertEquals(List.of("lesson", "other"), left());
    }

    private RecordingRetention retention(int days) {
        return new RecordingRetention(jdbc, (bucket, key) -> removed.add(key), clock(), days);
    }

    private static Clock clock() { return Clock.fixed(NOW, ZoneOffset.UTC); }

    private List<String> left() { return jdbc.queryForList("SELECT asset_id FROM media_asset ORDER BY asset_id", String.class); }

    private void add(String id, String owner, String kind, int daysOld) {
        jdbc.update("INSERT INTO media_asset VALUES (?, ?, ?, 'private', ?, ?)", id, owner, kind, id,
                Timestamp.from(NOW.minusSeconds(daysOld * 86_400L)));
    }
}
