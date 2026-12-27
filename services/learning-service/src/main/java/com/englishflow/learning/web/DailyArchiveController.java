package com.englishflow.learning.web;

import com.englishflow.learning.adapter.http.BearerTokens;
import com.englishflow.learning.application.PlanningInputAssembler;
import com.englishflow.learning.domain.IdempotencyKey;
import com.englishflow.learning.domain.LearningPeriodReport;
import com.englishflow.learning.domain.LearningPeriodReport.Activity;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** A learner can request reconciliation, never specify a replacement duration or score.
 * Read each version by owner. Late evidence appends a new version without rewriting an
 * issued share or an earlier snapshot. Live reports continue to use the original projection. */
@RestController
@RequestMapping("/api/v1/learning")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = "learning.local.study-time.enabled", havingValue = "true")
@ConditionalOnProperty(prefix = "learning.persistence", name = "mode", havingValue = "jdbc")
public class DailyArchiveController {
    private static final String TENANT = LearningHttpPrincipals.PLATFORM_TENANT;
    private static final Set<String> FIELDS = Set.of("date","reason","expectedVersion");
    private static final List<String> METRICS = List.of("newItems","reviewItems","accuracy","activeMillis",
            "durationStatus","ruleVersion");
    private final B25LearningJdbcController reports;
    private final CurriculumPractice clock;
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;

    public DailyArchiveController(B25LearningJdbcController reports, CurriculumPractice clock,
                                  JdbcTemplate jdbc, ObjectMapper mapper) {
        this.reports = reports;
        this.clock = clock;
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    @GetMapping("/stats/daily-archives")
    public Map<String,Object> read(Authentication auth, @RequestParam LocalDate date,
                                  @RequestParam(required = false) Integer version) {
        String subject = LearningHttpPrincipals.require(auth,"learning.progress.read").subject();
        if (version != null && version < 1) throw invalid();
        List<String> rows = jdbc.queryForList("""
                SELECT snapshot_json FROM learning_daily_archive
                 WHERE tenant_id=? AND principal_id=? AND study_day=? AND (? IS NULL OR report_version=?)
                 ORDER BY report_version DESC LIMIT 1
                """,String.class,TENANT,subject,Date.valueOf(date),version,version);
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"archive not found");
        return Map.of("data",mapper.readValue(rows.getFirst(),Map.class));
    }

    @PostMapping("/stats/daily-archives")
    @Transactional
    public Map<String,Object> archive(Authentication auth, @RequestHeader("Idempotency-Key") String rawKey,
                                      @RequestBody Map<String,Object> body) {
        String subject = LearningHttpPrincipals.require(auth,"learning.progress.write").subject();
        LearningHttpPrincipals.require(auth,"learning.progress.read");
        if (!FIELDS.equals(body.keySet()) || !(body.get("date") instanceof String rawDate)
                || !(body.get("reason") instanceof String reason)
                || !(body.get("expectedVersion") instanceof Integer expected)
                || expected < 0 || expected == Integer.MAX_VALUE
                || !(expected == 0 ? "SEAL" : "CORRECT").equals(reason)) throw invalid();
        LocalDate date;
        String key;
        try {
            date = LocalDate.parse(rawDate);
            key = new IdempotencyKey(rawKey).value();
        } catch (IllegalArgumentException | DateTimeParseException e) {
            throw invalid();
        }
        var now = clock.now(subject);
        if (date.getYear()<2000 || !date.isBefore(now.atZone(LearningPeriodReport.LEARNING_DAY).toLocalDate())) throw invalid();
        var previous = jdbc.queryForList("""
                SELECT study_day,report_version,change_reason,snapshot_json FROM learning_daily_archive
                 WHERE tenant_id=? AND principal_id=? AND request_key=?
                """,TENANT,subject,key);
        if (!previous.isEmpty()) {
            var row = previous.getFirst();
            if (!date.toString().equals(String.valueOf(row.get("study_day")))
                    || !reason.equals(row.get("change_reason"))
                    || ((Number)row.get("report_version")).intValue()!=expected+1) throw conflict();
            return Map.of("data",mapper.readValue(String.valueOf(row.get("snapshot_json")),Map.class));
        }
        var latest = jdbc.queryForList("""
                SELECT report_version,watermark FROM learning_daily_archive
                 WHERE tenant_id=? AND principal_id=? AND study_day=? ORDER BY report_version DESC LIMIT 1
                """,TENANT,subject,Date.valueOf(date));
        int revision = latest.isEmpty() ? 0 : ((Number)latest.getFirst().get("report_version")).intValue();
        if (revision!=expected) throw conflict();
        List<Activity> evidence = new ArrayList<>();
        var report = reports.period(subject,BearerTokens.current(auth),"DAILY",date,date.plusDays(1),evidence::addAll);
        if (!"READY".equals(report.get("availability")) || evidence.isEmpty())
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"complete report evidence unavailable");
        String watermark = watermark(evidence,report,mapper);
        if (!latest.isEmpty() && watermark.equals(latest.getFirst().get("watermark"))) throw conflict();
        var snapshot = new LinkedHashMap<String,Object>();
        snapshot.put("date",date.toString());
        snapshot.put("reportVersion",revision+1);
        snapshot.put("previousVersion",revision==0 ? null : revision);
        snapshot.put("reason",reason);
        snapshot.put("sealed",true);
        snapshot.put("sealedAt",now.toString());
        snapshot.put("watermark",watermark);
        for (String field : METRICS) snapshot.put(field,report.get(field));
        snapshot.put("digest",PlanningInputAssembler.sha256(mapper.writeValueAsString(new TreeMap<>(snapshot))));
        try {
            jdbc.update("""
                    INSERT INTO learning_daily_archive(tenant_id,principal_id,study_day,report_version,
                     previous_version,change_reason,request_key,watermark,snapshot_json,sealed_at)
                    VALUES(?,?,?,?,?,?,?,?,?,?)
                    """,TENANT,subject,Date.valueOf(date),revision+1,revision==0 ? null : revision,
                    reason,key,watermark,mapper.writeValueAsString(snapshot),Timestamp.from(now));
        } catch (DuplicateKeyException e) {
            throw conflict();
        }
        return Map.of("data",snapshot);
    }

    static String watermark(List<Activity> activities, Map<String,Object> report, ObjectMapper mapper) {
        // Stable ordering and a distinct source set make replay independent of retrieval order.
        var facts = activities.stream().map(a->mapper.writeValueAsString(a)).distinct().sorted().toList();
        var material = new TreeMap<String,Object>();
        material.put("facts",facts);
        for (String field : METRICS) material.put(field,report.get(field));
        return PlanningInputAssembler.sha256(mapper.writeValueAsString(material));
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"invalid archive command or day still open");
    }
    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT,"archive revision changed or evidence unchanged");
    }
}
