package com.englishflow.social.web;

import com.englishflow.social.domain.SocialException;
import com.englishflow.social.domain.SocialService;
import com.englishflow.social.security.SocialPrincipal;
import java.sql.Timestamp;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;

/** Local-real activity commands. The caller holds the room row lock and the entire command transaction. */
final class LocalStudyActivity {
    private final JdbcTemplate jdbc;
    private final String tenant;
    private final String actor;
    private final String room;

    LocalStudyActivity(JdbcTemplate jdbc, SocialPrincipal principal, String room) {
        this.jdbc = jdbc;
        this.tenant = principal.tenantId();
        this.actor = principal.subjectId();
        this.room = room;
    }

    private static void allowed(Map<String, Object> body, String... keys) {
        if (body == null || !Set.of(keys).containsAll(body.keySet())) {
            throw SocialException.invalid("REQUEST_INVALID", "unexpected activity fields");
        }
    }

    private record Seat(int index, String lease, long version) {}

    private Seat seat() {
        try {
            return jdbc.queryForObject("""
                    SELECT s.seat_index,s.lease_id,s.lease_version
                    FROM soc_room_member m JOIN soc_seat_lease s ON m.tenant_id=s.tenant_id
                      AND m.room_id=s.room_id AND m.subject_id=s.subject_id
                    WHERE m.tenant_id=? AND m.room_id=? AND m.subject_id=? AND m.state='ACTIVE'
                      AND s.state='OCCUPIED' AND s.lease_expires_at>UTC_TIMESTAMP(3)
                    LIMIT 1 FOR UPDATE
                    """, (rs, i) -> new Seat(rs.getInt(1), rs.getString(2), rs.getLong(3)), tenant, room, actor);
        } catch (EmptyResultDataAccessException absent) {
            throw SocialException.conflict("SOCIAL_MEMBERSHIP_REQUIRED", "an active leased seat is required", false);
        }
    }

    Map<String, Object> start(Map<String, Object> body) {
        allowed(body, "durationMinutes", "focusKind", "focusTagCode", "clientEventId");
        if (!(body.get("durationMinutes") instanceof Integer minutes) || !SocialService.FOCUS_DURATIONS.contains(minutes)) {
            throw SocialException.invalid("SOC_FOCUS_DURATION_INVALID", "durationMinutes must be 25 or 45");
        }
        // Legacy B12 clients send duration and event id only. Explicit unknown values always fail closed.
        String tag = String.valueOf(body.getOrDefault("focusTagCode", "VOCABULARY"));
        String kind = String.valueOf(body.getOrDefault("focusKind", "FOCUS"));
        if (!SocialService.FOCUS_TAGS.contains(tag) || !Set.of("FOCUS", "REVIEW").contains(kind)) {
            throw SocialException.invalid("SOC_FOCUS_TAG_INVALID", "unsupported focus kind or tag");
        }
        Seat seat = seat();
        if (!jdbc.queryForList("""
                SELECT focus_id FROM soc_focus_state WHERE tenant_id=? AND subject_id=?
                  AND state IN ('RUNNING','PAUSED') LIMIT 1 FOR UPDATE
                """, String.class, tenant, actor).isEmpty()) {
            throw SocialException.conflict("SOC_FOCUS_ALREADY_RUNNING", "a focus session is already active", false);
        }
        String id = "focus_" + UUID.randomUUID();
        jdbc.update("""
                INSERT INTO soc_focus_state(focus_id,tenant_id,room_id,subject_id,seat_index,lease_id,
                  duration_minutes,focus_tag_code,focus_kind,state,started_at)
                VALUES (?,?,?,?,?,?,?,?,?,'RUNNING',UTC_TIMESTAMP(3))
                """, id, tenant, room, actor, seat.index(), seat.lease(), minutes, tag, kind);
        hold(seat, minutes * 60L);
        return view(id, seat);
    }

    private void hold(Seat seat, long remainingSeconds) {
        jdbc.update("""
                UPDATE soc_seat_lease SET lease_expires_at=TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(3)),
                  last_activity_at=UTC_TIMESTAMP(3)
                WHERE tenant_id=? AND room_id=? AND subject_id=? AND lease_id=? AND state='OCCUPIED'
                """, remainingSeconds + SocialService.LEASE_DURATION.toSeconds(), tenant, room, actor, seat.lease());
    }

    private record Focus(String state, long version, int duration, long elapsed, String lease) {}

    Map<String, Object> update(Map<String, Object> body) {
        allowed(body, "focusId", "action", "clientEventId", "expectedFocusVersion");
        if (!(body.get("focusId") instanceof String id) || !id.matches("[a-zA-Z0-9._:-]{1,160}")
                || !(body.get("action") instanceof String action)
                || !Set.of("PAUSE", "RESUME", "HEARTBEAT", "FINISH", "ABORT").contains(action)) {
            throw SocialException.invalid("SOC_FOCUS_ACTION_INVALID", "unknown focus id or action");
        }
        Focus current;
        try {
            current = jdbc.queryForObject("""
                    SELECT state,focus_version,duration_minutes,lease_id,
                      LEAST(duration_minutes*60, GREATEST(0, FLOOR((
                        TIMESTAMPDIFF(MICROSECOND, started_at, COALESCE(paused_at,UTC_TIMESTAMP(3))) / 1000
                        - paused_millis) / 1000))) AS elapsed
                    FROM soc_focus_state WHERE tenant_id=? AND room_id=? AND subject_id=? AND focus_id=? FOR UPDATE
                    """, (rs, i) -> new Focus(rs.getString("state"), rs.getLong("focus_version"),
                    rs.getInt("duration_minutes"), rs.getLong("elapsed"), rs.getString("lease_id")),
                    tenant, room, actor, id);
        } catch (EmptyResultDataAccessException absent) {
            throw SocialException.notFound("SOCIAL_FOCUS_NOT_FOUND", "focus session is outside the owner scope");
        }
        if (body.containsKey("expectedFocusVersion") &&
                (!(body.get("expectedFocusVersion") instanceof Number version) ||
                        !Long.toString(current.version()).equals(version.toString()))) {
            throw SocialException.conflict("SOC_FOCUS_VERSION_CONFLICT", "focus session version changed", false);
        }
        boolean running = "RUNNING".equals(current.state());
        boolean paused = "PAUSED".equals(current.state());
        if ((!running && !paused) || ("PAUSE".equals(action) && !running) || ("RESUME".equals(action) && !paused)) {
            throw SocialException.conflict("SOC_FOCUS_STATE_CONFLICT", "invalid focus state transition", false);
        }
        Seat seat = seat();
        if (!current.lease().equals(seat.lease())) {
            throw SocialException.conflict("SOCIAL_LEASE_MISMATCH", "focus session belongs to a different visit", false);
        }
        String next = switch (action) {
            case "PAUSE" -> "PAUSED";
            case "RESUME" -> "RUNNING";
            case "FINISH" -> "COMPLETED";
            case "ABORT" -> "AUTO_RELEASED";
            case "HEARTBEAT" -> current.state();
            default -> throw new IllegalStateException("invalid action");
        };
        boolean terminal = "FINISH".equals(action) || "ABORT".equals(action);
        int count = jdbc.update("""
                UPDATE soc_focus_state SET state=?,focus_version=focus_version+1,
                  server_elapsed_seconds=?,qualified_seconds=?,
                  paused_millis=paused_millis+IF(paused_at IS NOT NULL AND ?,
                    TIMESTAMPDIFF(MICROSECOND,paused_at,UTC_TIMESTAMP(3)) DIV 1000,0),
                  paused_at=IF(?,COALESCE(paused_at,UTC_TIMESTAMP(3)),NULL),
                  ended_at=IF(?,UTC_TIMESTAMP(3),NULL)
                WHERE tenant_id=? AND room_id=? AND subject_id=? AND focus_id=? AND focus_version=?
                """, next, current.elapsed(), "FINISH".equals(action) ? current.elapsed() : 0,
                !"PAUSED".equals(next), "PAUSED".equals(next), terminal, tenant, room, actor, id, current.version());
        if (count != 1) throw SocialException.conflict("SOC_FOCUS_VERSION_CONFLICT", "focus session version changed", false);
        hold(seat, terminal ? 0 : current.duration() * 60L - current.elapsed());
        return view(id, seat);
    }

    private Map<String, Object> view(String id, Seat seat) {
        Map<String, Object> session = jdbc.queryForMap("""
                SELECT focus_id AS focusId,room_id AS roomId,duration_minutes AS durationMinutes,
                  focus_tag_code AS focusTagCode,focus_kind AS focusKind,state,started_at AS startedAt,
                  focus_version AS focusVersion, server_elapsed_seconds AS serverElapsedSeconds,
                  qualified_seconds AS qualifiedSeconds,lease_id AS leaseId
                FROM soc_focus_state WHERE tenant_id=? AND room_id=? AND subject_id=? AND focus_id=?
                """, tenant, room, actor, id);
        session.put("startedAt", instantText(session.get("startedAt")));
        session.put("sessionId", id);
        session.put("status", session.get("state"));
        session.put("leaseVersion", seat.version());
        session.put("serverDurationSeconds", session.get("serverElapsedSeconds"));
        return Map.of("session", session);
    }

    Map<String, Object> interact(Map<String, Object> body, String key) {
        allowed(body, "presetCode", "interactionCode", "targetSeatIndex", "targetSeatId", "clientEventId");
        if (body.containsKey("presetCode") == body.containsKey("interactionCode")) {
            throw SocialException.invalid("SOC_PRESET_NOT_ALLOWED", "send one preset code");
        }
        String code = String.valueOf(body.getOrDefault("presetCode", body.get("interactionCode")));
        if (!SocialService.PRESET_CODES.contains(code)) {
            throw SocialException.unprocessable("SOC_PRESET_NOT_ALLOWED", "unknown interaction preset");
        }
        if (body.get("targetSeatId") != null) {
            // The legacy schema has numeric seats only. Never downgrade a directed message to a broadcast.
            throw SocialException.conflict("SOC_TARGET_SEAT_UNAVAILABLE", "opaque target seat unavailable", false);
        }
        if (!(body.getOrDefault("targetSeatIndex", 0) instanceof Integer index) || index < 0 || index > 30) {
            throw SocialException.invalid("SOC_SEAT_INDEX_INVALID", "invalid target seat");
        }
        if (!(body.getOrDefault("clientEventId", key) instanceof String event) || !event.matches("[A-Za-z0-9._:-]{1,160}")) {
            throw SocialException.invalid("SOC_CLIENT_EVENT_INVALID", "invalid client event");
        }
        seat();
        var prior = jdbc.queryForList("""
                SELECT event_id,preset_code,target_seat_index,room_id,delivered_at FROM soc_interaction
                WHERE tenant_id=? AND sender_subject_id=? AND client_event_id=? FOR UPDATE
                """, tenant, actor, event);
        if (!prior.isEmpty()) {
            var first = prior.getFirst();
            if (!room.equals(first.get("room_id")) || !code.equals(first.get("preset_code")) ||
                    !index.equals(first.get("target_seat_index")) || first.get("delivered_at") == null) {
                throw SocialException.conflict("SOC_CLIENT_EVENT_REUSED", "different interaction intent", false);
            }
            return receipt(first.get("event_id").toString(), code, index, first.get("delivered_at"));
        }
        String target = index == 0 ? null : target(index);
        Integer count = jdbc.query("""
                SELECT COUNT(*) FROM soc_interaction WHERE tenant_id=? AND room_id=? AND sender_subject_id=?
                  AND created_at>DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 1 HOUR)
                HAVING COUNT(*)>=60 OR SUM(created_at>DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 30 SECOND))>=3
                """, rs -> rs.next() ? rs.getInt(1) : 0, tenant, room, actor);
        if (count > 0 || (target != null && jdbc.queryForObject("""
                SELECT COUNT(*) FROM soc_interaction WHERE tenant_id=? AND room_id=? AND target_subject_id=?
                  AND created_at>DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 60 SECOND)
                """, Integer.class, tenant, room, target) > 0)) {
            throw new SocialException("SOC_INTERACTION_RATE_LIMITED", "interaction rate limit reached", 429, true);
        }
        String id = "interaction-" + UUID.randomUUID();
        Timestamp now = jdbc.queryForObject("SELECT UTC_TIMESTAMP(3)", Timestamp.class);
        try {
            jdbc.update("""
                    INSERT INTO soc_interaction(event_id,client_event_id,tenant_id,room_id,sender_subject_id,
                      target_subject_id,target_seat_index,preset_code,state,created_at,delivered_at)
                    VALUES (?,?,?,?,?,?,?,?,'DELIVERED',?,?)
                    """, id, event, tenant, room, actor, target, index, code, now, now);
        } catch (DuplicateKeyException duplicate) {
            throw SocialException.conflict("SOC_CLIENT_EVENT_REUSED", "concurrent interaction", true);
        }
        return receipt(id, code, index, now);
    }

    private String target(int index) {
        try {
            String target = jdbc.queryForObject("""
                    SELECT s.subject_id FROM soc_seat_lease s JOIN soc_room_member m ON s.tenant_id=m.tenant_id
                      AND s.room_id=m.room_id AND s.subject_id=m.subject_id
                    WHERE s.tenant_id=? AND s.room_id=? AND s.seat_index=? AND s.state='OCCUPIED'
                      AND s.lease_expires_at>UTC_TIMESTAMP(3) AND m.state='ACTIVE'
                      AND m.room_visibility NOT IN ('HIDDEN','PRIVATE') FOR UPDATE
                    """, String.class, tenant, room, index);
            if (actor.equals(target)) throw SocialException.invalid("SOC_INTERACTION_TARGET_INVALID", "choose another member");
            return target;
        } catch (EmptyResultDataAccessException absent) {
            throw SocialException.forbidden("SOC_INTERACTION_TARGET_NOT_VISIBLE", "target not available");
        }
    }

    private static String instantText(Object value) {
        if (value instanceof java.time.LocalDateTime utc) return utc.toInstant(java.time.ZoneOffset.UTC).toString();
        return ((Timestamp) value).toInstant().toString();
    }

    private Map<String, Object> receipt(String id, String code, int index, Object timestamp) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("eventId", id);
        result.put("roomId", room);
        result.put("state", "DELIVERED");
        result.put("presetCode", code);
        if (index > 0) result.put("targetSeatIndex", index);
        result.put("deliveredAt", instantText(timestamp));
        return result;
    }
}
