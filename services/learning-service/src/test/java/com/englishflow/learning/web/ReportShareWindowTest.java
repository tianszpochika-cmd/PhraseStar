package com.englishflow.learning.web;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ReportShareWindowTest {
    private static final Instant START = Instant.parse("2026-10-15T08:00:00Z");
    private static final Instant END = START.plus(Duration.ofDays(7));

    private static B25LearningJdbcController at(JdbcTemplate jdbc, Instant when) {
        return new B25LearningJdbcController(jdbc, Clock.fixed(when, ZoneOffset.UTC));
    }

    @Test
    void oldSnapshotsCannotOverrideStatusOrExposeNonPublicFields() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        String ref = "3a".repeat(16);
        String raw = """
                {"availability":"READY","newItems":2,"reviewItems":1,"activeMillis":null,
                 "status":"REVOKED","principalId":"private","owner":"private","subject":"private",
                 "copy":{"detail":"private"},"answer":"private","email":"private","grade":42}
                """;
        doReturn(List.of(Map.of("snapshot_json", raw, "expires_at", LocalDateTime.ofInstant(END, ZoneOffset.UTC))))
                .when(jdbc).queryForList(contains("b25_learning_report_share"), eq(ref), eq("platform"));
        var view = at(jdbc, END.minusNanos(1000)).readReportShare(ref);
        assertEquals(Set.of("availability", "newItems", "reviewItems", "activeMillis", "status"), view.keySet());
        assertEquals("ACTIVE", view.get("status"));
        assertEquals(2, view.get("newItems"));
        assertNull(view.get("activeMillis"));
        assertEquals(Map.of("status", "EXPIRED"), at(jdbc, END).readReportShare(ref));
    }

    // Invoked inside ReportShareRevokeJdbcTest's disposable MySQL schema, after
    // all existing assertions. Only call the real share endpoints, no backdating SQL.
    static void probe(JdbcTemplate jdbc, Authentication owner, String preview) {
        String key = UUID.randomUUID().toString();
        var created = at(jdbc, START).issueReportShare(owner, "DAILY", "2026-10-14", key, preview);
        assertEquals(END.toString(), created.get("expiresAt"));
        String ref = (String) created.get("ref");
        assertEquals("ACTIVE", at(jdbc, END.minusNanos(1000)).readReportShare(ref).get("status"));
        assertEquals(Map.of("status", "EXPIRED"), at(jdbc, END).readReportShare(ref));
        var later = at(jdbc, END.plusNanos(1000));
        assertEquals(Map.of("status", "EXPIRED"), later.readReportShare(ref));
        assertEquals(created, later.issueReportShare(owner, "DAILY", "2026-10-14", key, preview));
        assertEquals(Map.of("status", "EXPIRED"), later.readReportShare(ref));
        var revoked = later.revokeReportShare(owner, ref, UUID.randomUUID().toString());
        assertEquals(END.plusNanos(1000).toString(), revoked.get("revokedAt"));
        assertEquals(Map.of("status", "REVOKED"), at(jdbc, END.plusSeconds(1)).readReportShare(ref));
    }
}

