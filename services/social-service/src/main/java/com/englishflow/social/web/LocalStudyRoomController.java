package com.englishflow.social.web;

import com.englishflow.social.domain.SocialException;
import com.englishflow.social.domain.SocialService;
import com.englishflow.social.security.SocialPrincipal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.ObjectMapper;

/** L15-04. Fixed, isolated room. Never return the underlying subject or membership identifiers. */
@RestController
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="social.local.room.enabled", havingValue="true")
@RequestMapping("/internal/v1/social/local/study-room")
public class LocalStudyRoomController {
    private static final String ROOM = SocialLocalRealController.LOCAL_STUDY_ROOM;
    private static final int SIZE = 20;
    private static final String OWNER = "local-study-room-owner-v1";
    private static final ObjectMapper JSON = new ObjectMapper();
    private final JdbcTemplate jdbc;
    private final SocialLocalRealController existing;

    public LocalStudyRoomController(JdbcTemplate jdbc, SocialLocalRealController existing) {
        this.jdbc = jdbc;
        this.existing = existing;
    }

    private SocialPrincipal actor(String permission) {
        SocialPrincipal user = existing.require(permission);
        if (!SocialPrincipal.PLATFORM_TENANT.equals(user.tenantId()) || user.roles().contains("SERVICE")
                || !(SecurityContextHolder.getContext().getAuthentication().getCredentials() instanceof Jwt token)
                || !"PASSED".equals(token.getClaimAsString("adult_gate")))
            throw SocialException.forbidden("LOCAL_ROOM_DENIED","an eligible local learner is required");
        return user;
    }

    private record Seat(int index, long version, String state, String owner, String lease, int remaining) {
        boolean occupied() { return "OCCUPIED".equals(state) && remaining > 0; }
        boolean mine(String actor) { return occupied() && actor.equals(owner); }
        Map<String,Object> projection(String actor) {
            return Map.of("seatIndex",index,"version",version,"status",mine(actor) ? "SELF" : occupied() ? "OCCUPIED" : "FREE");
        }
    }

    private List<Seat> seats(String tenant) {
        var rows = jdbc.query("""
                SELECT seat_index,lease_version,state,subject_id,lease_id,
                  COALESCE(CEIL(TIMESTAMPDIFF(MICROSECOND,UTC_TIMESTAMP(3),lease_expires_at)/1000000),0)
                FROM soc_seat_lease WHERE tenant_id=? AND room_id=? ORDER BY seat_index
                """, (rs,row) -> new Seat(rs.getInt(1),rs.getLong(2),rs.getString(3),rs.getString(4),
                        rs.getString(5),rs.getInt(6)),tenant,ROOM);
        if (rows.size()!=SIZE) throw stale();
        return rows;
    }

    @GetMapping
    @Transactional(readOnly=true)
    public Map<String,Object> get() {
        SocialPrincipal user = actor("social.room.member.read");
        existing.require("social.room.read");
        String tenant=user.tenantId(), who=user.subjectId();
        if (!available(tenant,false)) return Map.of("data",Map.of("open",false,"seats",List.of(),"signals",List.of()));
        var seats = seats(tenant);
        Map<String,Object> data = new LinkedHashMap<>();
        data.put("open",true);
        data.put("seats",seats.stream().map(seat -> seat.projection(who)).toList());
        data.put("signals",List.of());
        seats.stream().filter(seat -> seat.mine(who)).findFirst().ifPresent(seat -> {
            data.put("visit",Map.of("seatIndex",seat.index,"leaseId",seat.lease,
                    "leaseVersion",seat.version,"remainingSeconds",Math.min(90,seat.remaining)));
            jdbc.query("""
                    SELECT focus_id,focus_version,duration_minutes,state,
                      IF(state='COMPLETED',server_elapsed_seconds,
                        LEAST(duration_minutes*60,GREATEST(0,FLOOR((TIMESTAMPDIFF(MICROSECOND,started_at,
                        COALESCE(paused_at,UTC_TIMESTAMP(3)))/1000-paused_millis)/1000)))) AS elapsed,
                      qualified_seconds
                    FROM soc_focus_state WHERE tenant_id=? AND room_id=? AND subject_id=? AND lease_id=?
                      AND state IN ('RUNNING','PAUSED','COMPLETED') ORDER BY id DESC LIMIT 1
                    """, (rs,row) -> Map.of("focusId",rs.getString(1),"version",rs.getLong(2),
                            "minutes",rs.getInt(3),"state",rs.getString(4),"elapsedSeconds",rs.getInt(5),
                            "qualifiedSeconds",rs.getInt(6)),tenant,ROOM,who,seat.lease)
                    .stream().findFirst().ifPresent(focus -> data.put("focus",focus));
            data.put("signals",jdbc.query("""
                    SELECT i.preset_code,i.sender_subject_id=m.subject_id,i.target_subject_id IS NOT NULL
                    FROM soc_interaction i JOIN soc_room_member m
                      ON i.room_id=m.room_id AND i.tenant_id=m.tenant_id
                    WHERE m.tenant_id=? AND m.room_id=? AND m.subject_id=? AND m.state='ACTIVE'
                      AND i.delivered_at>m.joined_at AND i.delivered_at>DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 5 MINUTE)
                      AND (i.target_subject_id IS NULL OR i.target_subject_id=m.subject_id OR i.sender_subject_id=m.subject_id)
                    ORDER BY i.id DESC LIMIT 6
                    """, (rs,row) -> Map.of("presetCode",rs.getString(1),"self",rs.getBoolean(2),
                            "directed",rs.getBoolean(3)),tenant,ROOM,who));
        });
        return Map.of("data",data);
    }

    @PostMapping
    @Transactional
    public Map<String,Object> command(@RequestBody Map<String,Object> body, @RequestHeader("Idempotency-Key") String key) {
        String action = validate(body,key);
        SocialPrincipal user = actor(switch(action) {
            case "INIT","JOIN" -> "social.room.join";
            case "LEAVE","HEARTBEAT" -> "social.room.write";
            case "PRESET" -> "social.interaction.send";
            default -> "social.focus.write";
        });
        existing.require("social.room.member.read");
        String tenant=user.tenantId(), who=user.subjectId();
        if ("INIT".equals(action)) initialize(tenant);
        if (!available(tenant,true)) throw stale();
        String hash = digest(key), fingerprint = digest(JSON.writeValueAsString(new TreeMap<>(body)));
        var seen = jdbc.queryForList("""
                SELECT request_fingerprint FROM soc_idempotency_record WHERE tenant_id=? AND subject_id=?
                  AND operation_scope=? AND idempotency_key=? FOR UPDATE
                """,String.class,tenant,who,ROOM,hash);
        if (!seen.isEmpty()) {
            if (!seen.getFirst().equals(fingerprint)) throw stale();
            return Map.of("data",Map.of("accepted",true,"replayed",true));
        }
        expire(tenant);
        if (!"INIT".equals(action)) apply(user,action,body,hash);
        jdbc.update("""
                INSERT INTO soc_idempotency_record(tenant_id,subject_id,operation_scope,idempotency_key,
                  request_fingerprint,response_status,response_json,created_at,expires_at)
                VALUES(?,?,?,?,?,200,'{"accepted":true}',UTC_TIMESTAMP(3),DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 1 DAY))
                """,tenant,who,ROOM,hash,fingerprint);
        return Map.of("data",Map.of("accepted",true,"replayed",false));
    }

    private void apply(SocialPrincipal user,String action,Map<String,Object> body,String event) {
        String tenant=user.tenantId(), who=user.subjectId();
        var seats=seats(tenant);
        var mine=seats.stream().filter(seat -> seat.mine(who)).findFirst();
        if ("JOIN".equals(action)) {
            Seat seat=seats.get((int)body.get("seatIndex")-1);
            if (mine.isPresent() || !"AVAILABLE".equals(seat.state)
                    || !Long.toString(seat.version).equals(body.get("expectedSeatVersion").toString())) throw stale();
            existing.acquireSeat(user,ROOM,seat.index);
            jdbc.update("""
                    UPDATE soc_room_member SET joined_at=UTC_TIMESTAMP(3) WHERE tenant_id=? AND room_id=? AND subject_id=?
                    """,tenant,ROOM,who);
        } else {
            Seat seat=mine.orElseThrow(LocalStudyRoomController::stale);
            if (!seat.lease.equals(body.get("leaseId")) ||
                    !Long.toString(seat.version).equals(body.get("leaseVersion").toString())) throw stale();
            LocalStudyActivity activity=new LocalStudyActivity(jdbc,user,ROOM);
            switch(action) {
                case "LEAVE" -> { existing.releaseSeat(user,ROOM,body); return; }
                case "HEARTBEAT" -> {}
                case "START" -> activity.start(Map.of("durationMinutes",body.get("minutes")));
                case "PAUSE","RESUME","FINISH" -> activity.update(Map.of("focusId",body.get("focusId"),
                        "expectedFocusVersion",body.get("expectedFocusVersion"),"action",action));
                case "PRESET" -> {
                    int target=(int)body.getOrDefault("targetSeatIndex",0);
                    if (target>0) {
                        Seat peer=seats.get(target-1);
                        if (!peer.occupied() || peer.mine(who)
                                || !Long.toString(peer.version).equals(body.get("targetSeatVersion").toString())) throw stale();
                    }
                    activity.interact(Map.of("targetSeatIndex",target,"presetCode",body.get("presetCode")),event);
                }
                default -> throw invalid();
            }
        }
        // The isolated room uses a renewable lease even while a longer focus clock is running.
        int count=jdbc.update("""
                UPDATE soc_seat_lease SET lease_expires_at=TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(3)),
                    last_activity_at=UTC_TIMESTAMP(3) WHERE tenant_id=? AND room_id=? AND subject_id=? AND state='OCCUPIED'
                """, SocialService.LEASE_DURATION.toSeconds(),tenant,ROOM,who);
        if (count!=1) throw stale();
    }

    private boolean available(String tenant,boolean lock) {
        var states=jdbc.queryForList("SELECT state FROM soc_study_room WHERE tenant_id=? AND room_id=? " +
                "AND owner_subject=? AND capacity=?" + (lock ? " FOR UPDATE" : ""),String.class,tenant,ROOM,OWNER,SIZE);
        return states.size()==1 && "OPEN".equals(states.getFirst());
    }

    private void initialize(String tenant) {
        jdbc.update("""
                INSERT INTO soc_study_room(tenant_id,room_id,owner_subject,theme_code,display_name_key,capacity)
                VALUES(?,?,?,'STUDY','local.study.room',?) ON DUPLICATE KEY UPDATE room_version=room_version
                """,tenant,ROOM,OWNER,SIZE);
        if (!available(tenant,true)) throw stale();
        for (int i=1;i<=SIZE;i++) jdbc.update("""
                INSERT INTO soc_seat_lease(tenant_id,room_id,seat_index) VALUES(?,?,?)
                ON DUPLICATE KEY UPDATE lease_version=lease_version
                """,tenant,ROOM,i);
    }

    private void expire(String tenant) {
        jdbc.update("""
                UPDATE soc_seat_lease s JOIN soc_room_member m ON m.tenant_id=s.tenant_id AND m.room_id=s.room_id
                 AND m.subject_id=s.subject_id LEFT JOIN soc_focus_state f ON f.tenant_id=s.tenant_id AND f.room_id=s.room_id
                 AND f.subject_id=s.subject_id AND f.lease_id=s.lease_id AND f.state IN ('RUNNING','PAUSED')
                SET f.state='AUTO_RELEASED',f.ended_at=UTC_TIMESTAMP(3),m.state='LEFT',m.presence_state='OFFLINE',
                  m.left_at=UTC_TIMESTAMP(3),s.subject_id=NULL,s.state='AVAILABLE',s.lease_id=NULL,
                  s.lease_expires_at=NULL,s.released_at=UTC_TIMESTAMP(3),s.release_reason='LEASE_EXPIRED'
                WHERE s.tenant_id=? AND s.room_id=? AND s.state='OCCUPIED' AND s.lease_expires_at<=UTC_TIMESTAMP(3)
                """,tenant,ROOM);
    }

    static String validate(Map<String,Object> data,String key) {
        if (key==null || !key.matches("[A-Za-z0-9._:-]{16,128}") || !(data.get("action") instanceof String action)
                || data.values().stream().anyMatch(java.util.Objects::isNull)) throw invalid();
        var fields=switch(action) {
            case "INIT" -> Set.of("action");
            case "JOIN" -> Set.of("action","seatIndex","expectedSeatVersion");
            case "HEARTBEAT","LEAVE" -> Set.of("action","leaseId","leaseVersion");
            case "START" -> Set.of("action","leaseId","leaseVersion","minutes");
            case "PAUSE","RESUME","FINISH" -> Set.of("action","leaseId","leaseVersion","focusId","expectedFocusVersion");
            case "PRESET" -> data.containsKey("targetSeatIndex")
                    ? Set.of("action","leaseId","leaseVersion","presetCode","targetSeatIndex","targetSeatVersion")
                    : Set.of("action","leaseId","leaseVersion","presetCode");
            default -> throw invalid();
        };
        if (!data.keySet().equals(fields)) throw invalid();
        for (var field:fields) {
            Object value=data.get(field);
            if (field.endsWith("Version") && (!(value instanceof Integer v) || v<0)) throw invalid();
            if (field.endsWith("Index") && (!(value instanceof Integer v) || v<1 || v>SIZE)) throw invalid();
            if (field.equals("leaseId") && (!(value instanceof String s) || !s.matches("lease_[a-f0-9-]{36}"))) throw invalid();
            if (field.equals("focusId") && (!(value instanceof String s) || !s.matches("focus_[a-f0-9-]{36}"))) throw invalid();
            if (field.equals("minutes") && !Set.of(25,45).contains(value)) throw invalid();
            if (field.equals("presetCode") && !SocialService.PRESET_CODES.contains(value)) throw invalid();
        }
        return action;
    }

    private static String digest(String text) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8))); }
        catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }
    private static SocialException invalid() { return SocialException.invalid("LOCAL_ROOM_INVALID","invalid local room action"); }
    private static SocialException stale() { return SocialException.conflict("LOCAL_ROOM_CHANGED","reload the local room",false); }
}
