package com.englishflow.learning.web;

import com.englishflow.learning.domain.PracticeActivity;
import com.englishflow.learning.domain.PracticeActivity.Window;
import java.sql.Date;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** L17-04. The only identity-bearing rows remain inside Learning. The HTTP result is daily counts only. */
@RestController
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="local.activity.metrics.enabled", havingValue="true")
@ConditionalOnProperty(name="learning.persistence.mode", havingValue="jdbc")
public class LocalActivityController {
    private static final String SCOPE = """
             p.tenant_id='platform' AND p.practice_kind='TODAY' AND p.session_id IS NOT NULL
             AND CAST(p.content_code AS BINARY) LIKE 'lab.practice.%'
             AND p.curriculum_dimension IS NOT NULL AND p.curriculum_item_code IS NOT NULL
            """;
    private final JdbcTemplate jdbc;

    public LocalActivityController(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    @GetMapping("/internal/v1/learning/admin/local-activity")
    @Transactional(readOnly=true)
    public Map<String,Object> read(Authentication auth, @RequestParam LocalDate from, @RequestParam LocalDate to) {
        if (!(auth instanceof JwtAuthenticationToken jwt) || !jwt.isAuthenticated()
                || jwt.getToken().getSubject() == null || jwt.getToken().getSubject().isBlank())
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        var token = jwt.getToken();
        if (!"platform".equals(token.getClaimAsString("tenant_id"))
                || !"phase-1".equals(token.getClaimAsString("phase"))
                || !"ACTIVE".equals(token.getClaimAsString("account_status"))
                || Boolean.TRUE.equals(token.getClaim("revoked"))
                || "REVOKED".equals(token.getClaimAsString("revocation_status"))
                || jwt.getAuthorities().stream().noneMatch(a -> "PERM_analytics.read".equals(a.getAuthority()))
                && (!(token.getClaim("permissions") instanceof List<?> values) || !values.contains("analytics.read")))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        if (to.isBefore(from) || ChronoUnit.DAYS.between(from,to)>=120)
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY);
        Instant watermark = Instant.now();
        Instant lower = from.atStartOfDay(PracticeActivity.ZONE).toInstant();
        // Include exactly the additional observation days needed for D+1 and D+7.
        Instant upper = to.plusDays(8).atStartOfDay(PracticeActivity.ZONE).toInstant();
        var start=lower.atOffset(ZoneOffset.UTC).toLocalDateTime();
        var end=upper.atOffset(ZoneOffset.UTC).toLocalDateTime();
        // An opened, server-bound practice is an observable denominator. No unissued tasks are inferred.
        var sessions=jdbc.query("""
                SELECT p.principal_id, DATE(p.created_at + INTERVAL 8 HOUR), DATE(p.settled_at + INTERVAL 8 HOUR)
                FROM learning_verified_practice p WHERE
                """ + SCOPE + """
                AND ((p.created_at>=? AND p.created_at<?) OR (p.settled_at>=? AND p.settled_at<?)) LIMIT 50001
                """, (rs,row) -> {
            Date done=rs.getDate(3);
            return new Started(rs.getString(1),rs.getDate(2).toLocalDate(),done==null ? null : done.toLocalDate());
        },start,end,start,end);
        var timing=jdbc.query("""
                SELECT s.principal_id,s.accepted_ms,s.credited_seconds FROM learning_practice_signal s
                JOIN learning_verified_practice p ON p.tenant_id=s.tenant_id AND p.principal_id=s.principal_id
                  AND p.practice_ref=s.practice_ref WHERE
                """ + SCOPE + """
                AND s.policy_version=? AND s.credited_seconds>0 AND s.accepted_ms>? AND s.accepted_ms<?
                LIMIT 50001
                """, (rs,row) -> new Timed(rs.getString(1),new PracticeActivity.Decision(PracticeActivity.Kind.HEARTBEAT,
                        rs.getLong(2),null,rs.getInt(3)).window()),
                PracticeActivity.POLICY,lower.toEpochMilli(),upper.plusSeconds(PracticeActivity.MAX_GAP_SECONDS).toEpochMilli());
        if (sessions.size()>50000 || timing.size()>50000)
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"sample exceeds local query budget");
        return Map.of("scope","LAB_PRACTICE_TODAY","capturedAt",watermark.toString(),
                "days",counts(from,to,watermark,sessions,timing));
    }

    record Started(String subject, LocalDate opened, LocalDate settled) {}
    record Timed(String subject, Window window) {}
    private static final class Day {
        final Set<String> active=new HashSet<>();
        int opened,completed,timed;
        long seconds;
    }

    static List<Map<String,Object>> counts(LocalDate from, LocalDate to, Instant watermark,
                                          List<Started> sessions, List<Timed> timing) {
        Map<LocalDate,Day> days=new HashMap<>();
        for (Started session:sessions) {
            Day day=days.computeIfAbsent(session.opened(), ignored -> new Day());
            day.opened++;
            if (session.settled()!=null) {
                if (session.settled().isBefore(session.opened()))
                    throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"invalid local settlement date");
                days.computeIfAbsent(session.settled(), ignored -> new Day()).active.add(session.subject());
                if (session.opened().equals(session.settled())) day.completed++;
            }
        }
        Map<LocalDate,Map<String,List<Window>>> windows=new HashMap<>();
        for (Timed item:timing) {
            LocalDate begin=Instant.ofEpochMilli(item.window().fromMs()).atZone(PracticeActivity.ZONE).toLocalDate();
            LocalDate finish=Instant.ofEpochMilli(item.window().toMs()-1).atZone(PracticeActivity.ZONE).toLocalDate();
            for (LocalDate date=begin; !date.isAfter(finish); date=date.plusDays(1)) {
                windows.computeIfAbsent(date,ignored -> new HashMap<>())
                        .computeIfAbsent(item.subject(),ignored -> new ArrayList<>()).add(item.window());
            }
        }
        windows.forEach((date,people) -> {
            Day day=days.computeIfAbsent(date,ignored -> new Day());
            people.forEach((person,ranges) -> {
                long time=PracticeActivity.seconds(ranges,date,date.plusDays(1));
                if (time>0) {
                    day.active.add(person);
                    day.timed++;
                    day.seconds=Math.addExact(day.seconds,time);
                }
            });
        });
        List<Map<String,Object>> result=new ArrayList<>();
        for (LocalDate d=from; !d.isAfter(to); d=d.plusDays(1)) {
            Day day=days.get(d);
            if (day==null) continue;
            Map<String,Object> row=new LinkedHashMap<>();
            row.put("day",d.toString());
            row.put("opened",day.opened);
            row.put("completed",day.completed);
            row.put("active",day.active.size());
            row.put("timed",day.timed);
            row.put("studySeconds",day.seconds);
            for (int offset:List.of(1,7)) {
                LocalDate observed=d.plusDays(offset);
                if (day.active.isEmpty() || watermark.isBefore(observed.plusDays(1).atStartOfDay(PracticeActivity.ZONE).toInstant()))
                    continue;
                Day later=days.get(observed);
                row.put("returningD"+offset,later==null ? 0L : day.active.stream().filter(later.active::contains).count());
            }
            result.add(row);
        }
        return result;
    }
}
