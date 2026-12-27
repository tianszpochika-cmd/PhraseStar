package com.englishflow.learning.web;

import com.englishflow.learning.domain.PracticeActivity;
import com.englishflow.learning.domain.PracticeActivity.Decision;
import com.englishflow.learning.domain.PracticeActivity.Kind;
import com.englishflow.learning.domain.PracticeActivity.Window;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** Learning owns assignments and accepted time. A client cannot supply identity,
 * timestamps or duration. Concurrent device intervals are merged on read. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = "learning.local.study-time.enabled", havingValue = "true")
@ConditionalOnProperty(prefix = "learning.persistence", name = "mode", havingValue = "jdbc")
public class StudyTimeLedger {
    private static final String TENANT = LearningHttpPrincipals.PLATFORM_TENANT;
    private final JdbcTemplate jdbc;
    private final CurriculumPractice clock;

    StudyTimeLedger(JdbcTemplate jdbc, CurriculumPractice clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    record Signal(String practice, String stream, int sequence, Kind kind) {}
    private record Previous(Signal signal, Decision decision) {}

    private static Previous row(java.sql.ResultSet rs, int index) throws java.sql.SQLException {
        Kind kind = Kind.valueOf(rs.getString("signal_kind"));
        return new Previous(new Signal(rs.getString("practice_ref"), rs.getString("stream_id"),
                rs.getInt("seq_no"), kind), new Decision(kind, rs.getLong("accepted_ms"),
                rs.getObject("interaction_ms", Long.class), rs.getInt("credited_seconds")));
    }

    @Transactional
    public Map<String, Object> accept(String subject, String key, Signal signal, boolean recover) {
        // Serialize against settlement, and check the tenant and subject before any replay.
        var assignment = jdbc.queryForList("""
                SELECT settled_at FROM learning_verified_practice
                 WHERE tenant_id=? AND principal_id=? AND practice_ref=? AND session_id IS NOT NULL
                 FOR UPDATE
                """, TENANT, subject, signal.practice);
        if (assignment.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "practice not found");
        var prior = jdbc.query("""
                SELECT * FROM learning_practice_signal WHERE tenant_id=? AND principal_id=? AND request_key=?
                """, StudyTimeLedger::row, TENANT, subject, key);
        if (!prior.isEmpty()) {
            if (!prior.getFirst().signal.equals(signal)) throw conflict();
            return receipt(signal, prior.getFirst().decision);
        }
        if (assignment.getFirst().get("settled_at") != null) throw conflict();
        var records = jdbc.query("""
                SELECT * FROM learning_practice_signal
                 WHERE tenant_id=? AND principal_id=? AND practice_ref=? AND stream_id=?
                 ORDER BY seq_no DESC LIMIT 1
                """, StudyTimeLedger::row, TENANT, subject, signal.practice, signal.stream);
        Previous last = records.isEmpty() ? null : records.getFirst();
        if (signal.sequence != (last == null ? 1 : last.signal.sequence + 1)) throw conflict();
        try {
            Decision next = PracticeActivity.decide(last == null ? null : last.decision, signal.kind, clock.now(subject), recover);
            jdbc.update("""
                    INSERT INTO learning_practice_signal
                      (tenant_id, principal_id, practice_ref, stream_id, seq_no, request_key,
                       signal_kind, accepted_ms, interaction_ms, credited_seconds, policy_version)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?)
                    """, TENANT, subject, signal.practice, signal.stream, signal.sequence, key,
                    signal.kind.name(), next.acceptedMs(), next.interactionMs(), next.creditedSeconds(),
                    PracticeActivity.POLICY);
            return receipt(signal, next);
        } catch (IllegalArgumentException | DuplicateKeyException rejected) {
            throw conflict();
        }
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "practice or signal sequence changed");
    }

    private static Map<String, Object> receipt(Signal signal, Decision decision) {
        return Map.of("data", Map.of("policy", PracticeActivity.POLICY, "sequence", signal.sequence,
                "acceptedAt", Instant.ofEpochMilli(decision.acceptedMs()).toString(),
                "creditedSeconds", decision.creditedSeconds()));
    }

    List<Window> windows(String subject, LocalDate start, LocalDate end) {
        long from = start.atStartOfDay(PracticeActivity.ZONE).toInstant().toEpochMilli();
        long until = end.atStartOfDay(PracticeActivity.ZONE).toInstant()
                .plusSeconds(PracticeActivity.MAX_GAP_SECONDS).toEpochMilli();
        return jdbc.query("""
                SELECT accepted_ms, credited_seconds FROM learning_practice_signal
                 WHERE tenant_id=? AND principal_id=? AND accepted_ms>? AND accepted_ms<?
                   AND policy_version=? AND credited_seconds>0
                 ORDER BY accepted_ms
                """, (rs, n) -> {
            return new Decision(Kind.HEARTBEAT, rs.getLong("accepted_ms"), null,
                    rs.getInt("credited_seconds")).window();
        }, TENANT, subject, from, until, PracticeActivity.POLICY);
    }

    long seconds(String subject, LocalDate start, LocalDate end) {
        return PracticeActivity.seconds(windows(subject, start, end), start, end);
    }
}
