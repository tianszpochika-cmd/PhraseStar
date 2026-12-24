package com.englishflow.media.privacy;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Learner recordings are kept for a configured number of days and then removed, file first and row second
 * (ADR-0033). An account deletion removes them at once. Published learning audio is not a recording.
 */
public final class RecordingRetention implements SubjectDataConfiguration.BeforeErase {
    private static final Logger LOG = LoggerFactory.getLogger(RecordingRetention.class);
    private static final String COLUMNS = "SELECT asset_id, bucket_name, object_key FROM media_asset WHERE kind = 'RECORDING' AND ";

    /** Removes an object with every stored version; an object that is already gone is a success. */
    public interface ObjectRemoval {
        void remove(String bucket, String objectKey);
    }

    private final JdbcTemplate jdbc;
    private final ObjectRemoval objects;
    private final Clock clock;
    private final int days;

    public RecordingRetention(JdbcTemplate jdbc, ObjectRemoval objects, Clock clock, int days) {
        if (days < 1 || days > 365) throw new IllegalArgumentException("media.recording-retention.days must be 1 to 365");
        this.jdbc = Objects.requireNonNull(jdbc, "jdbc");
        this.objects = Objects.requireNonNull(objects, "objects");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.days = days;
    }

    /** @return how many recordings were removed */
    public int removeExpired() {
        int removed = 0;
        for (Map<String, Object> row : jdbc.queryForList(COLUMNS + "created_at <= ? ORDER BY created_at LIMIT 200",
                Timestamp.from(Instant.now(clock).minus(Duration.ofDays(days))))) {
            try {
                remove(row);
                removed++;
            } catch (RuntimeException failure) {
                // The row stays, so the next round tries this file again.
                LOG.error("expired recording {} was not removed: {}", row.get("asset_id"), failure.getClass().getSimpleName());
            }
        }
        if (removed > 0) LOG.info("removed {} recordings older than {} days", removed, days);
        return removed;
    }

    /** Throws when a file could not be removed, so that the owner task is retried instead of reported as done. */
    @Override public void beforeErase(String subjectId) {
        for (Map<String, Object> row : jdbc.queryForList(COLUMNS + "owner_subject = ?", UUID.fromString(subjectId).toString())) remove(row);
    }

    private void remove(Map<String, Object> row) {
        objects.remove((String) row.get("bucket_name"), (String) row.get("object_key"));
        for (String table : List.of("media_rendition", "media_asset")) {
            jdbc.update("DELETE FROM " + table + " WHERE asset_id = ?", row.get("asset_id"));
        }
    }
}
