package com.englishflow.learning.web;

import com.englishflow.learning.adapter.http.BearerTokens;
import com.englishflow.learning.application.PlanDayFacts;
import com.englishflow.learning.domain.CurriculumSchedule.Day;
import com.englishflow.learning.domain.ReviewBudget;
import com.englishflow.learning.domain.Sm2Scheduler;
import com.englishflow.learning.domain.LearningPeriodReport;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * M4-008 v2 HTTP adapter for the first-day projection.
 *
 * <p>The B25/B3 controllers remain as JDBC残留 for their own modes. This adapter is the v2
 * read boundary for learn-home/today/plan-map/course-shelf: verified JWT only (platform
 * tenant, learner role, permissions), owner-scoped reads against the same durable runtime
 * tables, empty (not 404) when the learner has no plan yet, and plan/target versions echoed
 * so clients can reconcile. Full LearningPlanService orchestration across learner/content
 * ports stays behind the domain mode flag and is not re-implemented here.</p>
 */
@RestController
@RequestMapping("/api/v1/learning")
@ConditionalOnProperty(prefix = "learning.persistence", name = "mode", havingValue = "jdbc")
public class V2LearningController {

    private static final String TENANT = "platform";

    private final JdbcTemplate jdbc;

    private final CurriculumPractice curriculum;

    public V2LearningController(JdbcTemplate jdbc, CurriculumPractice curriculum) {
        this.jdbc = jdbc;
        this.curriculum = curriculum;
    }

    /**
     * First-day projection: plan (or EMPTY), today queue, map entry points and shelf entry.
     * Canonical route for PAGE-P1-LEARN-HOME/TODAY/PLAN-MAP/COURSE-SHELF reconciliation.
     */
    @GetMapping("/first-day")
    public Map<String, Object> firstDay(Authentication authentication) {
        String subject = LearningHttpPrincipals.require(authentication, "learning.plan.read").subject();
        Map<String, Object> plan = currentPlanRow(subject);
        Queue queue = queue(authentication, subject, plan, 20);
        Map<String, Object> todayView = new LinkedHashMap<>();
        todayView.put("count", queue.count());
        todayView.put("items", queue.items());
        todayView.put("deferredCount", queue.deferred());
        todayView.put("algorithmVersion", Sm2Scheduler.ALGORITHM_VERSION);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("principalId", subject);
        data.put("plan", plan);
        data.put("today", todayView);
        data.put("planMap", List.of(
                Map.of("node", "TODAY", "route", "/today", "available", true),
                Map.of("node", "PLAN", "route", "/home", "available", !plan.get("status").equals("EMPTY")),
                Map.of("node", "COURSE_SHELF", "route", "/learn/session", "available", !plan.get("status").equals("EMPTY"))));
        data.put("courseShelf", Map.of(
                "entry", "/learn/session",
                "available", !plan.get("status").equals("EMPTY"),
                "reasonCode", plan.get("status").equals("EMPTY") ? "PLAN_EMPTY" : "ALLOWED"));
        data.put("versions", Map.of(
                "planVersion", plan.get("planVersion"),
                "targetMinutes", plan.get("targetMinutes"),
                "generatedAt", Instant.now().toString(),
                "source", "learning-service:owner-db"));
        data.put("firstLearning", firstLearning(subject, plan, queue.day()));
        return Map.of("data", data);
    }

    /** Share the same owner facts and budget as today. The legacy singular
     * route remains available for older clients. */
    @GetMapping("/plans/current")
    @org.springframework.transaction.annotation.Transactional(readOnly = true)
    public Map<String, Object> currentPlan(Authentication authentication) {
        String subject = LearningHttpPrincipals.require(authentication, "learning.plan.read").subject();
        Map<String, Object> plan = currentPlanRow(subject);
        Queue queue = queue(authentication, subject, plan, 50);
        Map<String, Object> result = new LinkedHashMap<>(plan);
        result.put("dailyBudgetMinutes", plan.get("targetMinutes"));
        result.put("tasks", queue.items());
        if (queue.day() != null && queue.day().budget() != null) {
            result.put("dailyBudget", queue.day().budget().view());
        }
        if (!"EMPTY".equals(plan.get("status"))) {
            var snapshots = jdbc.queryForList("""
                    SELECT pin_version, explanation_text,
                        JSON_UNQUOTE(JSON_EXTRACT(input_json,'$.placementBaseline.resultKind')) AS result_kind,
                        JSON_UNQUOTE(JSON_EXTRACT(input_json,'$.placementBaseline.baselineConfidence')) AS confidence
                      FROM learning_plan_input_snapshot
                     WHERE tenant_id = ? AND principal_id = ? AND CONCAT('plan-',plan_id) = ?
                     ORDER BY pin_version DESC LIMIT 1
                    """, TENANT, subject, plan.get("planId"));
            if (!snapshots.isEmpty()) {
                var row = snapshots.getFirst();
                result.put("planningInputPinVersion", row.get("pin_version"));
                result.put("explanation", row.get("explanation_text"));
                result.put("resultKind", row.get("result_kind"));
                result.put("baselineConfidence", row.get("confidence"));
            }
        }
        return Map.of("data", result);
    }

    /** Today queue for the verified owner: due SRS items, owner-scoped, due-ordered. */
    @GetMapping("/today")
    public Map<String, Object> today(Authentication authentication) {
        String subject = LearningHttpPrincipals.require(authentication, "learning.review.read").subject();
        Map<String, Object> plan = currentPlanRow(subject);
        Queue queue = queue(authentication, subject, plan, 50);
        int completed = queue.completed();
        int remaining = ReviewBudget.remainingMinutes(count(plan.get("targetMinutes")), completed);
        QueueFacts facts = queueFacts(subject);
        boolean hasPlan = !"EMPTY".equals(plan.get("status"));
        String emptyReason = hasPlan && completed > 0 && remaining < ReviewBudget.MINUTES_PER_ITEM
                ? "COMPLETED"
                : PlanDayFacts.emptyReason(hasPlan, facts.openDue(), facts.total(), facts.unfinished(), completed);
        if (queue.day() != null) {
            Day day = queue.day();
            emptyReason = PlanDayFacts.emptyReason(true, day.availableCount(), day.hasContent() ? 1 : 0,
                    day.availableCount(), completed);
        }
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("principalId", subject);
        data.put("planId", plan.get("planId"));
        data.put("status", plan.get("status"));
        data.put("planVersion", plan.get("planVersion"));
        data.put("targetMinutes", plan.get("targetMinutes"));
        data.put("count", queue.count());
        data.put("items", queue.items());
        data.put("completedTodayCount", completed);
        if (queue.day()!=null && queue.day().budget()!=null) {
            data.put("dailyBudget",queue.day().budget().view());
        }
        data.put("deferredCount", queue.deferred());
        data.put("algorithmVersion", Sm2Scheduler.ALGORITHM_VERSION);
        data.put("emptyReason", emptyReason);
        data.put("firstLearning", firstLearning(subject, plan, queue.day()));
        if (!facts.explanation().isBlank()) {
            data.put("explanation", facts.explanation());
            data.put("explanationPinVersion", facts.explanationPinVersion());
        }
        data.put("generatedAt", curriculum.now(subject).toString());
        return Map.of("data", data);
    }

    private record Queue(List<Map<String, Object>> items, int count, int deferred, int completed, Day day) {}

    private Queue queue(Authentication auth, String subject, Map<String, Object> plan, int limit) {
        if (curriculum.enabled() && "ACTIVE".equals(plan.get("status"))) {
            Day day = curriculum.read(subject, BearerTokens.current(auth), String.valueOf(plan.get("planId")));
            return new Queue(CurriculumPractice.items(day, limit), day.availableCount() + day.deferredCount(),
                    day.deferredCount(), day.completed(), day);
        }
        var due = todayItems(subject);
        var items = mutableSlice(due, limit);
        int completed = completedToday(jdbc, subject);
        int remaining = ReviewBudget.remainingMinutes(count(plan.get("targetMinutes")), completed);
        return new Queue(items, due.size(), ReviewBudget.arrange(items, remaining), completed, null);
    }

    static int completedToday(JdbcTemplate jdbc, String subject) {
        return completedToday(jdbc, subject, Instant.now());
    }

    static int completedToday(JdbcTemplate jdbc, String subject, Instant now) {
        var zone = LearningPeriodReport.LEARNING_DAY;
        LocalDate today = now.atZone(zone).toLocalDate();
        Integer count = jdbc.queryForObject("""
                SELECT COUNT(*) FROM learning_verified_practice
                 WHERE principal_id = ? AND tenant_id = ?
                   AND (practice_kind = 'TODAY' OR (practice_kind = 'VOCABULARY' AND curriculum_dimension IS NOT NULL)
                       OR (practice_kind = 'REPAIR' AND repair_context_json->>'$.progress.stage' IN ('D1','D7')))
                   AND settled_at >= ? AND settled_at < ?
                """, Integer.class, subject, TENANT, Timestamp.from(today.atStartOfDay(zone).toInstant()),
                Timestamp.from(today.plusDays(1).atStartOfDay(zone).toInstant()));
        return count == null ? 0 : count;
    }

    private Map<String, Object> currentPlanRow(String subject) {
        List<Map<String, Object>> rows = jdbc.query(
                "SELECT plan_id, status, target_minutes, plan_version FROM b25_learning_plan WHERE principal_id = ? AND tenant_id = ?",
                (rs, rowNum) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("status", rs.getString("status"));
                    row.put("planId", rs.getString("plan_id"));
                    row.put("targetMinutes", rs.getInt("target_minutes"));
                    // BIGINT UNSIGNED is not always a java.lang.Number on the map
                    // row. getLong is the value the plan was stored with.
                    row.put("planVersion", rs.getLong("plan_version"));
                    return row;
                }, subject, TENANT);
        if (rows.isEmpty()) {
            return Map.of("status", "EMPTY", "planId", "", "targetMinutes", 0, "planVersion", 0);
        }
        return rows.get(0);
    }

    private static List<Map<String, Object>> mutableSlice(List<Map<String, Object>> items, int limit) {
        List<Map<String, Object>> visible = new ArrayList<>();
        for (Map<String, Object> item : items) {
            if (visible.size() >= limit) break;
            visible.add(new LinkedHashMap<>(item));
        }
        return visible;
    }

    private List<Map<String, Object>> todayItems(String subject) {
        return jdbc.queryForList("""
                SELECT item_id, stage, due_at, practice_ref_json
                  FROM b25_learning_srs_state
                 WHERE principal_id = ? AND tenant_id = ? AND due_at <= CURRENT_TIMESTAMP(6)
                   AND JSON_EXTRACT(practice_ref_json, '$.curriculum') IS NULL
                 ORDER BY due_at, item_id
                 LIMIT 100
                """, subject, TENANT).stream().map(row -> {
                    Map<String, Object> item = new LinkedHashMap<>();
                    item.put("itemId", String.valueOf(row.get("item_id")));
                    item.put("stage", String.valueOf(row.get("stage")));
                    item.put("dueAt", String.valueOf(row.get("due_at")));
                    Map<String, Object> ref = practiceRef(row.get("practice_ref_json"));
                    if (ref != null) {
                        item.put("practiceRef", ref);
                        if (String.valueOf(row.get("item_id")).matches("[0-9]{1,15}")) {
                            item.put("practiceTaskId", LearningPracticeController.TASK_PREFIX + row.get("item_id"));
                        }
                    }
                    return Map.copyOf(item);
                }).toList();
    }

    private record QueueFacts(int openDue, int unfinished, int total, String explanation, long explanationPinVersion) {
    }

    private QueueFacts queueFacts(String subject) {
        Map<String, Object> counts = jdbc.queryForMap("""
                SELECT COALESCE(SUM(CASE WHEN due_at <= CURRENT_TIMESTAMP(6) THEN 1 ELSE 0 END), 0) AS open_due,
                       COALESCE(SUM(CASE WHEN stage = 'NEW' OR review_count = 0 THEN 1 ELSE 0 END), 0) AS unfinished,
                       COUNT(*) AS total_rows
                  FROM b25_learning_srs_state
                 WHERE principal_id = ? AND tenant_id = ?
                """, subject, TENANT);
        List<Map<String, Object>> explanation = jdbc.queryForList("""
                SELECT explanation_text, pin_version FROM learning_plan_input_snapshot
                 WHERE tenant_id = ? AND principal_id = ?
                 ORDER BY created_at DESC, pin_version DESC
                 LIMIT 1
                """, TENANT, subject);
        String text = "";
        long pinVersion = 0L;
        if (!explanation.isEmpty()) {
            Object stored = explanation.getFirst().get("explanation_text");
            text = stored == null ? "" : String.valueOf(stored);
            if (explanation.getFirst().get("pin_version") instanceof Number number) {
                pinVersion = number.longValue();
            }
        }
        return new QueueFacts(count(counts.get("open_due")), count(counts.get("unfinished")),
                count(counts.get("total_rows")), text, pinVersion);
    }

    private Map<String, Object> firstLearning(String subject, Map<String, Object> plan, Day day) {
        boolean hasPlan = !"EMPTY".equals(plan.get("status"));
        if (day != null) {
            String reason = PlanDayFacts.firstLearningReason(hasPlan, day.everCompleted() || day.availableCount() > 0,
                    !day.everCompleted());
            return Map.of("guideVisible", PlanDayFacts.firstLearningGuideVisible(reason), "reason", reason);
        }
        List<Map<String, Object>> first = jdbc.queryForList("""
                SELECT stage, review_count FROM b25_learning_srs_state
                 WHERE principal_id = ? AND tenant_id = ?
                 ORDER BY item_id
                 LIMIT 1
                """, subject, TENANT);
        boolean hasTask = !first.isEmpty();
        boolean open = false;
        if (hasTask) {
            String stage = String.valueOf(first.getFirst().get("stage"));
            int reviews = count(first.getFirst().get("review_count"));
            open = "NEW".equals(stage) && reviews == 0;
        }
        String reason = PlanDayFacts.firstLearningReason(hasPlan, hasTask, open);
        return Map.of(
                "guideVisible", PlanDayFacts.firstLearningGuideVisible(reason),
                "reason", reason);
    }

    private static int count(Object value) {
        if (value instanceof Number number) {
            return number.intValue();
        }
        return 0;
    }

    private static final tools.jackson.databind.ObjectMapper REF_READER =
            new tools.jackson.databind.ObjectMapper();

    private static Map<String, Object> practiceRef(Object raw) {
        if (!(raw instanceof String json) || json.isBlank()) return null;
        try {
            Object decoded = REF_READER.readValue(json, Object.class);
            if (!(decoded instanceof Map<?, ?> map)) return null;
            if (!(map.get("contentCode") instanceof String code) || code.isBlank()
                    || !(map.get("contentVersionId") instanceof Number version)
                    || !(map.get("questionItemId") instanceof String question)
                    || question.isBlank()) {
                return null;
            }
            Map<String, Object> ref = new LinkedHashMap<>();
            ref.put("contentCode", code);
            ref.put("contentVersionId", version.longValue());
            ref.put("questionItemId", question);
            return Map.copyOf(ref);
        } catch (Exception invalid) {
            return null;
        }
    }
}
