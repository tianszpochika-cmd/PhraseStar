package com.englishflow.learning.web;

import com.englishflow.learning.adapter.http.VerifiedPracticeUpstreams;
import com.englishflow.learning.domain.CurriculumSchedule;
import com.englishflow.learning.domain.CurriculumSchedule.Day;
import com.englishflow.learning.domain.CurriculumSchedule.Check;
import com.englishflow.learning.domain.CurriculumSchedule.History;
import com.englishflow.learning.domain.CurriculumSchedule.Level;
import com.englishflow.learning.domain.CurriculumSchedule.Seed;
import com.englishflow.learning.domain.CurriculumSchedule.Skill;
import com.englishflow.learning.domain.CurriculumSchedule.State;
import com.englishflow.learning.domain.CurriculumSchedule.Task;
import com.englishflow.learning.domain.LearningPeriodReport;
import com.englishflow.learning.domain.MinuteSchedule;
import com.englishflow.learning.application.PlanningInputAssembler;
import com.englishflow.learning.domain.ReviewBudget;
import com.englishflow.learning.domain.RepairSchedule.Availability;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.core.env.Environment;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** Shared JDBC/HTTP assembly for home, plan, today and opening an assignment.
 * Only the explicit POST can create a practice fact. Reads never pre-fill SRS
 * with an entire course or cache withdrawn content between requests. */
@Component
@ConditionalOnProperty(prefix = "learning.persistence", name = "mode", havingValue = "jdbc")
public final class CurriculumPractice {
    private static final String TENANT = "platform";
    private final JdbcTemplate jdbc;
    private final VerifiedPracticeUpstreams owners;
    private final LocalCurriculumClock clock;
    private final boolean enabled;
    private final boolean repairEnabled;
    private final boolean minuteMode;
    private final tools.jackson.databind.ObjectMapper json = new tools.jackson.databind.ObjectMapper();

    CurriculumPractice(JdbcTemplate jdbc, VerifiedPracticeUpstreams owners, Clock clock, Environment env) {
        this.jdbc = jdbc;
        this.owners = owners;
        this.clock = LocalCurriculumClock.configure(clock, env);
        this.enabled = LocalCurriculumClock.local(env);
        this.repairEnabled = enabled && env.getProperty("learning.local.repair.delay.enabled", Boolean.class, false);
        this.minuteMode = enabled && env.getProperty("learning.local.minute.budget.enabled",Boolean.class,false);
    }

    boolean enabled() { return enabled; }
    public boolean repairEnabled() { return repairEnabled; }
    public Instant now(String subject) { return clock.now(subject); }

    RepairLedger.Book repairs(String subject, String bearer) {
        if (!repairEnabled) return RepairLedger.Book.EMPTY;
        var now = now(subject);
        var rows = RepairLedger.read(jdbc, subject, now);
        if (rows.byTarget().isEmpty()) return RepairLedger.Book.EMPTY;
        return new RepairLedger.Book(rows.byTarget(), RepairLedger.published(owners.repairAvailability(bearer)),
                rows.repairAttempts(), now);
    }

    boolean minuteMode() { return minuteMode; }

    private record Input(long version, long epoch, String goal, Level level, int minutes, long planVersion) {}

    public Day read(String subject, String bearer, String planId) {
        return project(subject,bearer,planId,null,false);
    }

    Day forOpen(String subject, String bearer, String planId, String target, boolean vocabularyOnly) {
        return project(subject,bearer,planId,target,vocabularyOnly);
    }

    private Day project(String subject, String bearer, String planId, String opening, boolean vocabularyOnly) {
        if (!enabled || !planId.matches("plan-[1-9][0-9]{0,18}")) throw unavailable();
        var rows = jdbc.query("""
                SELECT p.content_version_id, p.content_epoch, p.goal_code, p.daily_quota_minutes, p.plan_version,
                       JSON_UNQUOTE(JSON_EXTRACT(i.input_json, '$.placementBaseline.referenceLevel')) AS reference_level,
                       JSON_UNQUOTE(JSON_EXTRACT(i.input_json, '$.placementBaseline.resultKind')) AS result_kind
                  FROM learning_runtime_plan p JOIN learning_plan_input_snapshot i
                    ON i.tenant_id = p.tenant_id AND i.principal_id = p.principal_id AND i.plan_id = p.plan_id
                   AND i.content_version_id = p.content_version_id AND i.content_epoch = p.content_epoch
                 WHERE p.tenant_id = ? AND p.principal_id = ? AND p.plan_id = ? AND p.status = 'ACTIVE'
                 ORDER BY i.pin_version DESC LIMIT 1
                """, (rs, i) -> {
            Level level = switch (rs.getString("result_kind")) {
                case "SKIPPED" -> Level.A1;
                case "ASSESSED" -> Level.valueOf(rs.getString("reference_level"));
                default -> throw unavailable();
            };
            return new Input(rs.getLong("content_version_id"), rs.getLong("content_epoch"),
                    rs.getString("goal_code"), level, rs.getInt("daily_quota_minutes"), rs.getLong("plan_version"));
        }, TENANT, subject, Long.parseLong(planId.substring(5)));
        if (rows.isEmpty()) throw unavailable();
        var input = rows.getFirst();
        var bank = owners.curriculum(bearer, input.version());
        List<Seed> eligible = parse(bank, input.version(), input.epoch());
        Instant now = now(subject);
        var zone = LearningPeriodReport.LEARNING_DAY;
        Instant start = now.atZone(zone).toLocalDate().atStartOfDay(zone).toInstant();
        var history = jdbc.query("""
                SELECT question_item_id, curriculum_item_code, content_code, content_version_id,
                       curriculum_dimension, target_version, created_at, settled_at, curriculum_outcome
                  FROM learning_verified_practice
                 WHERE tenant_id = ? AND principal_id = ?
                   AND (practice_kind = 'TODAY' OR (practice_kind = 'VOCABULARY' AND curriculum_dimension IS NOT NULL))
                 ORDER BY created_at, target_version
                """, (rs, i) -> {
            Timestamp settled = rs.getTimestamp("settled_at");
            String dimension = rs.getString("curriculum_dimension");
            return new History(rs.getString("question_item_id"), rs.getString("curriculum_item_code"),
                    rs.getString("content_code"), rs.getLong("content_version_id"),
                    dimension == null ? null : Skill.valueOf(dimension), rs.getLong("target_version"),
                    rs.getTimestamp("created_at").toInstant(), settled == null ? null : settled.toInstant(),
                    "ZERO".equals(rs.getString("curriculum_outcome")));
        }, TENANT, subject);
        var states = jdbc.query("""
                SELECT item_id, review_count, stage, due_at,
                       JSON_UNQUOTE(JSON_EXTRACT(practice_ref_json, '$.contentCode')) AS code,
                       JSON_UNQUOTE(JSON_EXTRACT(practice_ref_json, '$.contentVersionId')) AS version
                  FROM b25_learning_srs_state
                 WHERE tenant_id = ? AND principal_id = ?
                   AND JSON_UNQUOTE(JSON_EXTRACT(practice_ref_json, '$.questionItemId')) = item_id
                """, (rs, i) -> new State(rs.getString("item_id"), rs.getString("code"),
                rs.getLong("version"), rs.getLong("review_count"), rs.getString("stage"),
                rs.getTimestamp("due_at").toInstant()), TENANT, subject);
        var repairs = repairEnabled ? RepairLedger.read(jdbc, subject, start)
                : new RepairLedger.Snapshot(Map.of(), java.util.Set.of(), java.util.Set.of());
        try {
            var checks = repairs.due(bank, now);
            if (!minuteMode) return CurriculumSchedule.plan(subject, input.goal(), input.level(), input.minutes(), start, now,
                    eligible, history, states, checks, repairs.verifiedToday());
            var date = java.sql.Date.valueOf(now.atZone(zone).toLocalDate());
            var pinned = pinned(subject, planId, input.planVersion(), date);
            var day = CurriculumSchedule.assemble(subject, input.goal(), input.level(), input.minutes(), start, now,
                    eligible, history, states, checks, repairs.verifiedToday(), true, pinned);
            if (pinned!=null || opening==null) return day;
            boolean canOpen=day.ready().stream().anyMatch(t->
                    (!vocabularyOnly || t.seed().skill()==Skill.VOCABULARY && t.revision()>1)
                    && (t.seed().id().equals(opening) || vocabularyOnly && "next".equals(opening)))
                    || day.checks().stream().anyMatch(c->("check-"+c.target()).equals(opening));
            if (!canOpen) return day;
            // The first authorized write pins this owner's revision. A competing tab
            // always consumes the winning snapshot, never its own stale proposal.
            String data=json.writeValueAsString(day.budget().snapshot());
            jdbc.update("""
                    INSERT INTO learning_daily_assignment(tenant_id,principal_id,plan_id,plan_version,study_day,
                        policy_version,snapshot_json,snapshot_digest,created_at) VALUES(?,?,?,?,?,?,?,?,?)
                    ON DUPLICATE KEY UPDATE snapshot_digest=snapshot_digest
                    """, TENANT,subject,planId,input.planVersion(),date,MinuteSchedule.POLICY,data,
                    PlanningInputAssembler.sha256(data),Timestamp.from(now));
            var actual=pinned(subject,planId,input.planVersion(),date);
            if (actual==null) throw unavailable();
            return CurriculumSchedule.assemble(subject,input.goal(),input.level(),input.minutes(),start,now,
                    eligible,history,states,checks,repairs.verifiedToday(),true,actual);
        } catch (IllegalArgumentException invalid) {
            throw unavailable();
        }
    }

    static List<Seed> parse(Map<?, ?> bank, long placement, long epoch) {
        if (!"P1_PLACEMENT_V1".equals(bank.get("bankCode"))
                || id(bank.get("contentVersionId")) != placement || id(bank.get("contentEpoch")) != epoch
                || id(bank.get("contentStateVersion")) < 1
                || !(bank.get("curriculumItems") instanceof List<?> items)) throw unavailable();
        var eligible = new ArrayList<Seed>(items.size());
        for (Object item : items) {
            if (!(item instanceof Map<?, ?> entry) || !(entry.get("practiceRef") instanceof Map<?, ?> ref)
                    || !(entry.get("itemCode") instanceof String itemCode) || itemCode.length() < 2 || itemCode.length() > 128
                    || !(entry.get("hasRepairVariant") instanceof Boolean)
                    || !(ref.get("contentCode") instanceof String course)
                    || !(ref.get("questionItemId") instanceof String question)
                    || !question.equals(Long.toString(id(entry.get("itemId"))))) throw unavailable();
            try {
                eligible.add(new Seed(question, itemCode, course, id(ref.get("contentVersionId")),
                        Skill.valueOf(String.valueOf(entry.get("dimension"))),
                        Level.valueOf(String.valueOf(entry.get("level"))),
                        Math.toIntExact(id(entry.get("displayOrder")))));
            } catch (ArithmeticException | IllegalArgumentException invalid) {
                throw unavailable();
            }
        }
        return eligible;
    }

    private static long id(Object value) {
        if (value instanceof Integer number) return number;
        if (value instanceof Long number) return number;
        throw unavailable();
    }

    private MinuteSchedule.Snapshot pinned(String subject,String plan,long version,java.sql.Date date) {
        var rows=jdbc.query("""
                SELECT snapshot_json,snapshot_digest FROM learning_daily_assignment
                 WHERE tenant_id=? AND principal_id=? AND plan_id=? AND plan_version=? AND study_day=?
                   AND policy_version=?
                """,(rs,i)->{
            String data=rs.getString("snapshot_json");
            if (!PlanningInputAssembler.sha256(data).equals(rs.getString("snapshot_digest"))) throw unavailable();
            return json.readValue(data,MinuteSchedule.Snapshot.class);
        },TENANT,subject,plan,version,date,MinuteSchedule.POLICY);
        return rows.isEmpty()?null:rows.getFirst();
    }

    static List<Map<String, Object>> items(Day day, int limit) {
        var items = new ArrayList<Map<String, Object>>();
        day.ready().subList(0, day.resumeCount()).forEach(task -> items.add(item(task, true)));
        day.checks().forEach(check -> items.add(verification(check, true)));
        day.ready().subList(day.resumeCount(), day.ready().size()).forEach(task -> items.add(item(task, true)));
        day.postponed().forEach(check -> items.add(verification(check, false)));
        day.deferred().forEach(task -> items.add(item(task, false)));
        if (day.budget()==null) return items.stream().limit(limit).toList();
        return items.stream().limit(limit).map(item->{
            var enriched = new LinkedHashMap<>(item);
            day.budget().snapshot().selected().stream().filter(c->c.id().equals(item.get("itemId")))
                    .findFirst().ifPresent(c->c.writeTo(enriched));
            return Map.copyOf(enriched);
        }).toList();
    }

    private static Map<String, Object> verification(Check check, boolean ready) {
        var item = new LinkedHashMap<String, Object>();
        item.put("itemId", check.original());
        item.put("taskType", "DELAY_VERIFICATION_DUE");
        item.put("practiceKind", "repair");
        item.put("practiceTargetId", check.target());
        item.put("stage", check.progress().stage().name());
        item.put("dueAt", check.progress().due().dueAt().toString());
        item.put("repairProgress", RepairLedger.view(check.progress(), Availability.ACTIVE, true));
        item.put("arrangement", ready ? ReviewBudget.DUE : ReviewBudget.DEFERRED);
        if (!ready) item.put("arrangementCopy", ReviewBudget.DEFERRED_COPY);
        return Map.copyOf(item);
    }

    private static Map<String, Object> item(Task task, boolean ready) {
        var item = new LinkedHashMap<String, Object>();
        item.put("itemId", task.seed().id());
        item.put("stage", task.stage());
        item.put("taskType", switch (task.seed().skill()) {
            case VOCABULARY -> "VOCABULARY_REVIEW";
            case BASIC_GRAMMAR -> "GRAMMAR_PRACTICE";
            case READING -> "READING";
        });
        item.put("dueAt", task.due().toString());
        item.put("practiceRef", task.seed().ref());
        item.put("practiceTaskId", LearningPracticeController.TASK_PREFIX + task.seed().id());
        item.put("arrangement", ready ? ReviewBudget.DUE : ReviewBudget.DEFERRED);
        if (!ready) item.put("arrangementCopy", ReviewBudget.DEFERRED_COPY);
        return Map.copyOf(item);
    }

    private static ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "authorized curriculum unavailable");
    }
}
