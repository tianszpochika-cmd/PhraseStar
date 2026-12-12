package com.englishflow.learning.web;

import com.englishflow.learning.adapter.http.BearerTokens;
import com.englishflow.learning.adapter.http.VerifiedPracticeUpstreams;
import com.englishflow.learning.domain.IdempotencyKey;
import com.englishflow.learning.domain.LearningItemType;
import com.englishflow.learning.domain.LearningPeriodReport;
import com.englishflow.learning.domain.LearningTenantScope;
import com.englishflow.learning.domain.ReviewBudget;
import com.englishflow.learning.domain.ReviewConfidence;
import com.englishflow.learning.domain.Sm2ReviewResult;
import com.englishflow.learning.domain.Sm2Scheduler;
import com.englishflow.learning.domain.SrsStage;
import com.englishflow.learning.domain.SrsState;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import tools.jackson.databind.ObjectMapper;

/** Learning owns the assignment and receipt. Assessment owns answers and grades. */
@RestController
@RequestMapping("/api/v1/learning")
@ConditionalOnProperty(prefix = "learning.persistence", name = "mode", havingValue = "jdbc")
public class LearningPracticeController {
    private static final String TENANT = "platform";
    static final String TASK_PREFIX = "ltask_due_";
    private static final String BANK = "p1.placement.v1";
    private static final Set<String> COMPLETION_KEYS = Set.of("completionFactRef", "completionFactDigest",
            "baseStateVersion", "clientEventId", "clientSeq", "payloadHash");

    private enum Kind {
        TODAY("learning.task.write"), VOCABULARY("learning.review.write"), REPAIR("learning.mastery.write");

        private final String permission;

        Kind(String permission) { this.permission = permission; }
    }

    private record Pin(String code, long version, String question) {}
    private record Target(String id, long version, Pin pin, String relation) {}
    private record Assessment(String attempt, String outcome) {}

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final VerifiedPracticeUpstreams owners;

    public LearningPracticeController(JdbcTemplate jdbc, ObjectMapper json, VerifiedPracticeUpstreams owners) {
        this.jdbc = jdbc;
        this.json = json;
        this.owners = owners;
    }

    static Set<String> passedRepairs(JdbcTemplate jdbc, String subject) {
        return new java.util.HashSet<>(jdbc.queryForList("""
                SELECT target_id FROM learning_verified_practice
                 WHERE tenant_id = ? AND principal_id = ? AND practice_kind = 'REPAIR'
                   AND JSON_UNQUOTE(JSON_EXTRACT(receipt_json, '$.status')) = 'PASSED'
                """, String.class, TENANT, subject));
    }

    @PostMapping("/practice/{kind}/{targetId}/open")
    public Map<String, Object> open(Authentication authentication, @PathVariable String kind,
            @PathVariable String targetId,
            @RequestHeader("Idempotency-Key") String idempotencyKey) {
        Kind lane = kind(kind);
        String subject = LearningHttpPrincipals.require(authentication, lane.permission).subject();
        key(idempotencyKey);
        String bearer = BearerTokens.current(authentication);
        Target target = switch (lane) {
            case TODAY -> today(subject, targetId);
            case VOCABULARY -> vocabulary(subject, targetId, bearer);
            case REPAIR -> repair(subject, targetId, bearer);
        };
        Pin pin = target.pin();
        String proposed = "fact_" + UUID.randomUUID().toString().replace("-", "");
        jdbc.update("""
                INSERT INTO learning_verified_practice
                     (practice_ref, tenant_id, principal_id, practice_kind, target_id, target_version,
                      content_code, content_version_id, question_item_id, relation_code)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE practice_ref = practice_ref
                """, proposed, TENANT, subject, lane.name(), target.id(), target.version(),
                pin.code(), pin.version(), pin.question(), target.relation());
        Map<String, Object> assignment = one("""
                SELECT * FROM learning_verified_practice WHERE tenant_id = ? AND principal_id = ?
                  AND practice_kind = ? AND target_id = ? AND target_version = ?
                """, TENANT, subject, lane.name(), target.id(), target.version());
        if (assignment == null || assignment.get("receipt_json") != null || !pin.equals(assignedPin(assignment))) {
            throw conflict("practice assignment is no longer current");
        }
        String ref = text(assignment.get("practice_ref"));
        String sessionId = text(assignment.get("session_id"));
        Map<?, ?> session = sessionId.isEmpty()
                ? owners.open(bearer, "learn_assign_" + ref.substring(5), pin.code(), pin.version(), pin.question(),
                        lane == Kind.TODAY ? "PRACTICE" : "REVIEW")
                : owners.session(bearer, sessionId);
        Map<?, ?> item = checkedSession(session, pin);
        String sessionHash = text(object(session.get("pin")).get("snapshotHash"));
        if (sessionId.isEmpty()) {
            sessionId = text(session.get("sessionId"));
            if (!sessionId.matches("asess_[A-Za-z0-9._:-]{8,127}")) throw untrusted();
            // Persist the assignment before the remote call so a lost response
            // always reopens Assessment with the original key. Concurrent
            // callers can only bind the same replayed session.
            jdbc.update("""
                    UPDATE learning_verified_practice SET session_id = ?, snapshot_hash = ?
                     WHERE practice_ref = ? AND session_id IS NULL
                    """, sessionId, sessionHash, ref);
            Map<String, Object> bound = one("""
                    SELECT session_id, snapshot_hash FROM learning_verified_practice WHERE practice_ref = ?
                    """, ref);
            if (bound == null || !sessionId.equals(bound.get("session_id"))
                    || !sessionHash.equals(bound.get("snapshot_hash"))) throw untrusted();
        } else if (!sessionId.equals(session.get("sessionId")) || !sessionHash.equals(assignment.get("snapshot_hash"))) {
            throw untrusted();
        }
        String digest = digest(ref, sessionId, sessionHash);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("targetId", target.id());
        data.put("sessionId", sessionId);
        data.put("stateVersion", session.get("stateVersion"));
        data.put("assessed", "ASSESSED".equals(session.get("status")));
        data.put("question", item);
        data.put("completion", completionFields(ref, digest, target.version()));
        if (target.relation() != null) data.put("relation", target.relation());
        return Map.of("data", data);
    }

    @PostMapping("/tasks/{taskId}/complete")
    @Transactional
    public Map<String, Object> completeTask(Authentication authentication, @PathVariable String taskId,
            @RequestBody Map<String, Object> command, @RequestHeader("Idempotency-Key") String idempotencyKey) {
        return complete(Kind.TODAY, taskId, authentication, command, idempotencyKey);
    }

    @PostMapping("/practice/{kind}/{targetId}/complete")
    @Transactional
    public Map<String, Object> completePractice(Authentication authentication, @PathVariable String kind,
            @PathVariable String targetId, @RequestBody Map<String, Object> command,
            @RequestHeader("Idempotency-Key") String idempotencyKey) {
        Kind lane = kind(kind);
        if (lane == Kind.TODAY) throw missing("use the task completion route");
        return complete(lane, targetId, authentication, command, idempotencyKey);
    }

    private Map<String, Object> complete(Kind lane, String id, Authentication authentication,
            Map<String, Object> command, String idempotencyKey) {
        String subject = LearningHttpPrincipals.require(authentication, lane.permission).subject();
        String key = key(idempotencyKey);
        String ref = text(command.get("completionFactRef"));
        if (!command.keySet().equals(COMPLETION_KEYS) || !ref.matches("fact_[a-f0-9]{32}")) throw untrusted();
        Map<String, Object> assignment = one("""
                SELECT * FROM learning_verified_practice WHERE practice_ref = ? AND principal_id = ?
                  AND tenant_id = ? AND practice_kind = ? AND target_id = ? FOR UPDATE
                """, ref, subject, TENANT, lane.name(), id);
        if (assignment == null) throw missing("practice assignment was not found");
        String sessionId = text(assignment.get("session_id"));
        String hash = text(assignment.get("snapshot_hash"));
        long version = num(assignment.get("target_version"));
        if (sessionId.isEmpty() || !completionMatches(command, ref, digest(ref, sessionId, hash), version)) {
            throw untrusted();
        }
        if (assignment.get("receipt_json") != null) {
            if (!key.equals(assignment.get("settlement_key"))) throw conflict("practice was already recorded");
            return Map.of("data", Map.copyOf(replay(assignment)));
        }
        Assessment result = evidence(assignment, BearerTokens.current(authentication));
        Instant now = Instant.now().truncatedTo(ChronoUnit.MICROS);
        Map<String, Object> receipt = lane == Kind.REPAIR ? settleRepair(id, assignment, result)
                : settleSrs(lane, subject, id, version, assignment, result, now);
        receipt.put("replayed", false);
        receipt.put("completedAt", now.toString());
        if (lane != Kind.TODAY) {
            receipt.put("scoreBucket", result.outcome());
            receipt.put("sourceAssessmentAttemptId", result.attempt());
        }
        try {
            jdbc.update("""
                    UPDATE learning_verified_practice SET attempt_id = ?, settlement_key = ?,
                           receipt_json = ?, settled_at = ? WHERE practice_ref = ?
                    """, result.attempt(), key, json.writeValueAsString(receipt), Timestamp.from(now), ref);
            if (lane != Kind.REPAIR) recordActivity(subject, id, assignment, result);
        } catch (DuplicateKeyException error) {
            throw conflict("assessment or idempotency key was already used");
        }
        return Map.of("data", receipt);
    }

    private Target today(String subject, String taskId) {
        String id = srsItem(taskId);
        int count = Math.min(50, (int) num(plan(subject).get("target_minutes")) / ReviewBudget.MINUTES_PER_ITEM);
        Map<String, Object> row = due(subject, count).stream().filter(item -> id.equals(item.get("item_id")))
                .findFirst().orElseThrow(() -> missing("task is not in today's actionable queue"));
        return new Target(taskId, version(row), requiredPin(row), null);
    }

    private Target vocabulary(String subject, String requested, String bearer) {
        List<?> items = list(owners.planItems(bearer).get("items"));
        for (Map<String, Object> row : due(subject, 100)) {
            String id = text(row.get("item_id"));
            if (!requested.equals("next") && !requested.equals(id)) continue;
            Pin pin = storedPin(row);
            if (pin == null) continue;
            boolean vocab = items.stream().map(LearningPracticeController::object)
                    .anyMatch(item -> "VOCABULARY".equals(item.get("itemType"))
                            && pin.equals(pin(object(item.get("practiceRef")))));
            if (vocab) return new Target(id, version(row), pin, null);
        }
        throw missing("no published vocabulary review is due");
    }

    private Target repair(String subject, String id, String bearer) {
        Map<String, Object> source = jdbc.queryForList("""
                SELECT resource_key, JSON_UNQUOTE(JSON_EXTRACT(result_json,'$.sourceAttemptId')) AS source_attempt
                  FROM b3_learning_interaction WHERE tenant_id = ? AND principal_id = ?
                   AND action_code = 'ASSESSMENT_ZERO' AND status = 'ACCEPTED'
                """, TENANT, subject).stream()
                .filter(row -> id.equals(Long.toString(B3LearningJdbcController.mistakeId(subject, text(row.get("resource_key"))))))
                .findFirst().orElseThrow(() -> missing("no confirmed source mistake"));
        Map<String, Object> last = one("""
                SELECT target_version, receipt_json FROM learning_verified_practice WHERE tenant_id = ? AND principal_id = ?
                  AND practice_kind = 'REPAIR' AND target_id = ? ORDER BY target_version DESC LIMIT 1
                """, TENANT, subject, id);
        if (last != null && last.get("receipt_json") != null
                && "PASSED".equals(decoded(last.get("receipt_json")).get("status"))) {
            throw conflict("this repair was already passed");
        }
        String original = text(source.get("resource_key"));
        Map<?, ?> attempt = owners.mistakeSource(bearer, text(source.get("source_attempt")));
        if (!BANK.equals(attempt.get("contentCode")) || !"ZERO".equals(attempt.get("scoreBucket"))
                || !list(attempt.get("mistakeCodes")).contains(original) || !original.matches("[0-9]{1,15}")) {
            throw missing("no published related variant");
        }
        Map<?, ?> variant = owners.variant(bearer, Long.parseLong(original), num(attempt.get("contentVersionId")));
        Pin pin = pin(variant);
        String relation = text(variant.get("relation"));
        if (pin == null || !BANK.equals(pin.code()) || pin.version() != num(attempt.get("contentVersionId"))
                || original.equals(pin.question()) || relation.isEmpty()) throw untrusted();
        long revision = last == null ? 1 : num(last.get("target_version")) + (last.get("receipt_json") == null ? 0 : 1);
        return new Target(id, revision, pin, relation);
    }

    private Assessment evidence(Map<String, Object> assignment, String bearer) {
        String sessionId = text(assignment.get("session_id"));
        Pin pin = assignedPin(assignment);
        Map<?, ?> session = owners.session(bearer, sessionId);
        checkedSession(session, pin);
        Map<?, ?> sessionPin = object(session.get("pin"));
        if (!sessionId.equals(session.get("sessionId")) || !"ASSESSED".equals(session.get("status"))
                || num(session.get("attemptCount")) != 1
                || !text(assignment.get("snapshot_hash")).equals(sessionPin.get("snapshotHash"))) throw untrusted();
        String attempt = text(session.get("lastAttemptId"));
        if (!attempt.matches("aatm_[A-Za-z0-9._:-]{8,127}")) throw untrusted();
        Map<?, ?> report = owners.report(bearer, text(session.get("reportId")));
        String grade = text(report.get("scoreBucket"));
        if (!attempt.equals(report.get("attemptId")) || !"READY".equals(report.get("status"))
                || !sessionPin.equals(object(report.get("pin"))) || !Set.of("FULL", "ZERO").contains(grade)) throw untrusted();
        return new Assessment(attempt, grade);
    }

    private Map<?, ?> checkedSession(Map<?, ?> session, Pin pin) {
        Map<?, ?> evidence = object(session.get("pin"));
        List<?> items = list(session.get("items"));
        if (pin == null || !pin.code().equals(evidence.get("contentCode"))
                || pin.version() != num(evidence.get("contentVersionId"))
                || !"PINNED".equals(evidence.get("pinStatus")) || items.size() != 1
                || !text(evidence.get("snapshotHash")).matches("[a-f0-9]{64}")) throw untrusted();
        Map<?, ?> question = object(items.getFirst());
        if (!pin.question().equals(String.valueOf(question.get("itemId"))) || list(question.get("options")).size() < 2) {
            throw untrusted();
        }
        return question;
    }

    private Map<String, Object> settleSrs(Kind lane, String subject, String id, long version,
            Map<String, Object> assignment, Assessment result, Instant now) {
        String item = lane == Kind.TODAY ? srsItem(id) : id;
        Map<String, Object> row = one("""
                SELECT * FROM b25_learning_srs_state WHERE tenant_id = ? AND principal_id = ? AND item_id = ?
                FOR UPDATE
                """, TENANT, subject, item);
        Pin pin = assignedPin(assignment);
        if (row == null || version(row) != version || !pin.equals(storedPin(row))
                || LearningPeriodReport.parseInstant(row.get("due_at")).isAfter(now)) {
            throw conflict("learning state changed; reopen the queue");
        }
        long itemNumber = Long.parseLong(pin.question());
        String verifiedStage = text(row.get("verified_stage"));
        SrsStage stage = verifiedStage.isEmpty()
                ? ("NEW".equals(row.get("stage")) ? SrsStage.NEW : SrsStage.LEARNING) : SrsStage.valueOf(verifiedStage);
        SrsState state = new SrsState(itemNumber, LearningTenantScope.forPhaseOne(subject, LearningTenantScope.stableUserIdFor(subject)),
                LearningItemType.VOCAB, itemNumber, itemNumber, pin.version(), stage,
                ((Number) row.get("ease_factor")).doubleValue(), (int) num(row.get("verified_repetitions")),
                (int) num(row.get("interval_days")), (int) num(row.get("verified_lapses")),
                "Asia/Shanghai", LearningPeriodReport.parseInstant(row.get("due_at")), null, (int) version);
        Sm2ReviewResult review = Sm2Scheduler.review(state, "FULL".equals(result.outcome()) ? 3 : 0,
                ReviewConfidence.CERTAIN, now);
        String projected = switch (review.afterStage()) {
            case MASTERED, CONSOLIDATED -> "MASTERED";
            default -> review.afterStage().name();
        };
        jdbc.update("""
                UPDATE b25_learning_srs_state
                   SET stage = ?, verified_stage = ?, ease_factor = ?, interval_days = ?, due_at = ?,
                       verified_repetitions = ?, verified_lapses = ?, review_count = review_count + 1,
                       last_idempotency_key = ?
                 WHERE tenant_id = ? AND principal_id = ? AND item_id = ?
                """, projected, review.afterStage().name(), review.easinessFactor(), review.intervalDays(),
                Timestamp.from(review.dueAt()), review.repetitions(), review.lapseCount(),
                assignment.get("practice_ref"), TENANT, subject, item);
        jdbc.update("""
                INSERT INTO b25_learning_review
                   (review_id, tenant_id, principal_id, item_id, quality, idempotency_key, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """, UUID.randomUUID().toString(), TENANT, subject, item, review.effectiveQuality(),
                assignment.get("practice_ref"), Timestamp.from(now));
        Map<String, Object> receipt = new LinkedHashMap<>();
        receipt.put("status", "COMPLETED");
        receipt.put("stateVersion", review.nextStateVersion());
        if (lane == Kind.TODAY) {
            receipt.put("taskId", id);
            receipt.put("planVersion", plan(subject).get("plan_version"));
        } else {
            receipt.put("itemId", id);
            receipt.put("effectiveQuality", review.effectiveQuality());
            receipt.put("stage", review.afterStage().name());
            receipt.put("dueAt", review.dueAt().toString());
            receipt.put("algorithmVersion", Sm2Scheduler.ALGORITHM_VERSION);
        }
        return receipt;
    }

    private static Map<String, Object> settleRepair(String id, Map<String, Object> assignment, Assessment result) {
        Map<String, Object> receipt = new LinkedHashMap<>();
        receipt.put("mistakeId", id);
        receipt.put("relation", assignment.get("relation_code"));
        receipt.put("status", "FULL".equals(result.outcome()) ? "PASSED" : "RETRY_REQUIRED");
        return receipt;
    }

    private void recordActivity(String subject, String id, Map<String, Object> assignment, Assessment result) {
        String kind = text(assignment.get("practice_kind"));
        String lane = "TODAY".equals(kind) && num(assignment.get("target_version")) == 1 ? "NEW" : "REVIEW";
        jdbc.update("""
                INSERT INTO b3_learning_interaction
                  (interaction_id, tenant_id, principal_id, domain_code, action_code, resource_key,
                   payload_json, result_json, status, idempotency_key)
                VALUES (?, ?, ?, 'LEARNING', 'VERIFIED_PRACTICE', ?, '{}', ?, 'ACCEPTED', ?)
                """, UUID.randomUUID().toString(), TENANT, subject, id, json.writeValueAsString(
                    Map.of("activityKind", lane, "correct", "FULL".equals(result.outcome()),
                            "sourceAttemptId", result.attempt())), assignment.get("practice_ref"));
    }

    private Map<String, Object> replay(Map<String, Object> assignment) {
        Map<String, Object> receipt = new LinkedHashMap<>(decoded(assignment.get("receipt_json")));
        receipt.put("replayed", true);
        return receipt;
    }

    private Map<String, Object> plan(String subject) {
        Map<String, Object> row = one("""
                SELECT plan_version, target_minutes, status FROM b25_learning_plan
                 WHERE tenant_id = ? AND principal_id = ?
                """, TENANT, subject);
        if (row == null || !"ACTIVE".equals(row.get("status"))) throw missing("an active learning plan is required");
        return row;
    }

    private List<Map<String, Object>> due(String subject, int limit) {
        return jdbc.queryForList("""
                SELECT * FROM b25_learning_srs_state WHERE tenant_id = ? AND principal_id = ?
                  AND due_at <= CURRENT_TIMESTAMP(6) ORDER BY due_at, item_id LIMIT ?
                """, TENANT, subject, limit);
    }

    private Map<String, Object> one(String sql, Object... values) {
        List<Map<String, Object>> rows = jdbc.queryForList(sql, values);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private Pin requiredPin(Map<String, Object> row) {
        Pin pin = storedPin(row);
        if (pin == null) throw missing("task has no usable published content");
        return pin;
    }

    private Pin storedPin(Map<String, Object> row) {
        return row.get("practice_ref_json") == null ? null : pin(decoded(row.get("practice_ref_json")));
    }

    private static Pin pin(Map<?, ?> value) {
        String code = text(value.get("contentCode"));
        String question = text(value.get("questionItemId"));
        long version = num(value.get("contentVersionId"));
        return code.isEmpty() || !question.matches("[0-9]{1,15}") || version < 1 ? null : new Pin(code, version, question);
    }

    private static Pin assignedPin(Map<String, Object> row) {
        return new Pin(text(row.get("content_code")), num(row.get("content_version_id")), text(row.get("question_item_id")));
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> decoded(Object raw) {
        return json.readValue(String.valueOf(raw), Map.class);
    }

    private static String digest(String ref, String session, String hash) {
        return sha(ref + "|" + session + "|" + hash);
    }

    static Map<String, Object> completionFields(String ref, String digest, long version) {
        return Map.of("completionFactRef", ref, "completionFactDigest", digest,
                "baseStateVersion", version, "clientEventId", ref, "clientSeq", 1,
                "payloadHash", sha(ref + "|" + digest + "|" + version + "|1"));
    }

    private static boolean completionMatches(Map<String, Object> command, String ref, String digest, long version) {
        Map<String, Object> expected = completionFields(ref, digest, version);
        return command.entrySet().stream().allMatch(entry -> entry.getValue() instanceof Number
                && expected.get(entry.getKey()) instanceof Number number
                    ? entry.getValue().toString().equals(number.toString())
                    : java.util.Objects.equals(entry.getValue(), expected.get(entry.getKey())));
    }

    private static String sha(String input) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    private static Kind kind(String name) {
        try { return Kind.valueOf(name.toUpperCase(java.util.Locale.ROOT)); }
        catch (IllegalArgumentException error) { throw missing("practice kind is unavailable"); }
    }

    private static String srsItem(String taskId) {
        if (!taskId.startsWith(TASK_PREFIX) || !taskId.substring(TASK_PREFIX.length()).matches("[0-9]{1,15}")) {
            throw missing("task was not found");
        }
        return taskId.substring(TASK_PREFIX.length());
    }

    private static long version(Map<String, Object> row) { return num(row.get("review_count")) + 1; }
    private static long num(Object value) { return value instanceof Number number ? number.longValue() : 0; }
    private static String text(Object value) { return value instanceof String string ? string : ""; }
    private static Map<?, ?> object(Object value) { return value instanceof Map<?, ?> map ? map : Map.of(); }
    private static List<?> list(Object value) { return value instanceof List<?> list ? list : List.of(); }

    private static String key(String raw) {
        try { return new IdempotencyKey(raw).value(); }
        catch (IllegalArgumentException | NullPointerException error) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Idempotency-Key is invalid");
        }
    }

    private static ResponseStatusException missing(String reason) { return new ResponseStatusException(HttpStatus.NOT_FOUND, reason); }
    private static ResponseStatusException conflict(String reason) { return new ResponseStatusException(HttpStatus.CONFLICT, reason); }
    private static ResponseStatusException untrusted() { return conflict("UNTRUSTED_REVIEW_EVIDENCE"); }
}
