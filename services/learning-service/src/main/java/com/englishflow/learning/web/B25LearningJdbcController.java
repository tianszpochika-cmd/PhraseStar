package com.englishflow.learning.web;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.security.SecureRandom;
import java.util.ArrayList;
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
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import com.englishflow.learning.adapter.http.AssessmentMistakeQueueProjector;
import com.englishflow.learning.adapter.http.BearerTokens;
import com.englishflow.learning.adapter.http.LocalReadingContent;
import com.englishflow.learning.adapter.http.VerifiedPracticeUpstreams;
import com.englishflow.learning.domain.EmptyBook;
import com.englishflow.learning.domain.IdempotencyKey;
import com.englishflow.learning.domain.LearningPeriodReport;
import com.englishflow.learning.domain.ReviewBudget;
import com.englishflow.learning.domain.ReviewHistory;
import com.englishflow.learning.domain.StageProjection;

/** B25 compatibility reads. Legacy review writes are closed until trusted outcome evidence exists. */
@RestController
@RequestMapping("/internal/v1/learning")
@ConditionalOnProperty(prefix = "learning.persistence", name = "mode", havingValue = "jdbc")
public class B25LearningJdbcController {
    private static final String TENANT = "platform";
    private final JdbcTemplate jdbc;
    private final AssessmentMistakeQueueProjector mistakeQueue;
    private final VerifiedPracticeUpstreams upstreams;
    private final CurriculumPractice curriculum;
    private final Clock shareClock;
    private LocalShareExpiryClock expiryTrial;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setExpiryTrial(LocalShareExpiryClock clock) {
        this.expiryTrial = clock;
    }
    private StudyTimeLedger studyTime;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setStudyTime(StudyTimeLedger ledger) {
        this.studyTime = ledger;
    }

    public B25LearningJdbcController(JdbcTemplate jdbc) {
        this(jdbc, AssessmentMistakeQueueProjector.disabled(), null, null);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public B25LearningJdbcController(JdbcTemplate jdbc,
            org.springframework.beans.factory.ObjectProvider<AssessmentMistakeQueueProjector> projectors,
            VerifiedPracticeUpstreams upstreams, CurriculumPractice curriculum) {
        this(jdbc, projectors.getIfAvailable(AssessmentMistakeQueueProjector::disabled), upstreams, curriculum);
    }

    B25LearningJdbcController(JdbcTemplate jdbc, AssessmentMistakeQueueProjector mistakeQueue,
            VerifiedPracticeUpstreams upstreams) {
        this(jdbc, mistakeQueue, upstreams, null);
    }

    B25LearningJdbcController(JdbcTemplate jdbc, AssessmentMistakeQueueProjector mistakeQueue,
            VerifiedPracticeUpstreams upstreams, CurriculumPractice curriculum) {
        this(jdbc, mistakeQueue, upstreams, curriculum, Clock.systemUTC());
    }

    B25LearningJdbcController(JdbcTemplate jdbc, Clock shareClock) {
        this(jdbc, AssessmentMistakeQueueProjector.disabled(), null, null, shareClock);
    }

    private B25LearningJdbcController(JdbcTemplate jdbc, AssessmentMistakeQueueProjector mistakeQueue,
            VerifiedPracticeUpstreams upstreams, CurriculumPractice curriculum, Clock shareClock) {
        this.shareClock = java.util.Objects.requireNonNull(shareClock);
        this.jdbc = jdbc;
        this.mistakeQueue = mistakeQueue;
        this.upstreams = upstreams;
        this.curriculum = curriculum;
    }

    @GetMapping("/plan/current")
    public Map<String, Object> currentPlan(Authentication authentication) {
        Principal principal = principal(authentication, "learning.plan.read");
        Map<String, Object> row = one("SELECT * FROM b25_learning_plan WHERE principal_id = ? AND tenant_id = ?", principal.subject(), TENANT);
        if (row == null) return Map.of("status", "EMPTY", "principalId", principal.subject(), "targetMinutes", 0);
        return Map.of("planId", row.get("plan_id"), "principalId", principal.subject(), "status", row.get("status"),
                "targetMinutes", number(row.get("target_minutes")), "planVersion", number(row.get("plan_version")), "updatedAt", row.get("updated_at"));
    }

    /**
     * Owner-assembled plan view for learner home projection (ADR: home reads
     * learning projection). Serves the immutable planning input verbatim plus
     * today's tasks; honest EMPTY when no plan was ever ensured.
     */
    @GetMapping("/plans/current-view")
    public Map<String, Object> currentView(Authentication authentication) {
        Principal principal = principal(authentication, "learning.plan.read");
        List<Map<String, Object>> inputs = jdbc.queryForList(
                "SELECT pin_id, pin_version, pin_digest, input_fact_watermark, input_json, created_at,"
                + " target_id, content_version_id, content_epoch, plan_id"
                + " FROM learning_plan_input_snapshot WHERE tenant_id = ? AND principal_id = ? ORDER BY created_at DESC, pin_version DESC LIMIT 1",
                TENANT, principal.subject());
        Map<String, Object> plan = one(
                "SELECT * FROM b25_learning_plan WHERE principal_id = ? AND tenant_id = ?",
                principal.subject(), TENANT);
        if (inputs.isEmpty() || plan == null || !"ACTIVE".equals(String.valueOf(plan.get("status")))) {
            return Map.of("data", Map.of("planId", "", "status", "EMPTY",
                    "targetMinutes", 0, "planVersion", 0, "replayed", false,
                    "tasks", List.of()));
        }
        Map<String, Object> input = inputs.getFirst();
        List<Map<String, Object>> due = curriculum != null && curriculum.enabled()
                ? CurriculumPractice.items(curriculum.read(principal.subject(), BearerTokens.current(authentication),
                        String.valueOf(plan.get("plan_id"))), 50)
                : jdbc.queryForList("""
                SELECT item_id, stage, due_at, practice_ref_json
                  FROM b25_learning_srs_state
                 WHERE principal_id = ? AND tenant_id = ? AND due_at <= CURRENT_TIMESTAMP(6)
                   AND JSON_EXTRACT(practice_ref_json, '$.curriculum') IS NULL
                 ORDER BY due_at, item_id LIMIT 50
                """, principal.subject(), TENANT).stream().map(row -> {
                    Map<String, Object> task = new LinkedHashMap<>();
                    task.put("itemId", String.valueOf(row.get("item_id")));
                    task.put("stage", String.valueOf(row.get("stage")));
                    task.put("dueAt", String.valueOf(row.get("due_at")));
                    Map<String, Object> ref = practiceRef(row.get("practice_ref_json"));
                    if (ref != null) task.put("practiceRef", ref);
                    return Map.copyOf(task);
                }).toList();
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("planId", plan.get("plan_id"));
        data.put("status", "ACTIVE");
        data.put("targetMinutes", number(plan.get("target_minutes")));
        data.put("planVersion", number(plan.get("plan_version")));
        data.put("replayed", false);
        data.put("planningInput", object(input.get("input_json")));
        data.put("plan", Map.of(
                "planId", plan.get("plan_id"),
                "planVersion", number(plan.get("plan_version")),
                "planningInputPinId", input.get("pin_id"),
                "planningInputPinVersion", number(input.get("pin_version")),
                "planningInputDigest", input.get("pin_digest"),
                "inputFactWatermark", input.get("input_fact_watermark"),
                "contentEpoch", number(input.get("content_epoch")),
                "projectionVersion", 1,
                "generatedAt", String.valueOf(input.get("created_at"))));
        data.put("tasks", due);
        data.put("contentEpoch", number(input.get("content_epoch")));
        data.put("projectionVersion", 1);
        data.put("projectionWatermark", String.valueOf(input.get("pin_digest")));
        return Map.of("data", data);
    }

    @GetMapping("/stream/today")
    public Map<String, Object> today(Authentication authentication) {
        Principal principal = principal(authentication, "learning.review.read");
        List<Map<String, Object>> due = jdbc.queryForList("""
                SELECT item_id, stage, due_at, interval_days, ease_factor, review_count
                FROM b25_learning_srs_state
                WHERE principal_id = ? AND tenant_id = ? AND due_at <= CURRENT_TIMESTAMP(6)
                ORDER BY due_at, item_id
                """, principal.subject(), TENANT);
        return Map.of("principalId", principal.subject(), "items", due.stream().map(B25LearningJdbcController::srsView).toList(),
                "count", due.size(), "generatedAt", Instant.now().toString());
    }

    @GetMapping("/srs/overview")
    public Map<String, Object> overview(Authentication authentication) {
        Principal principal = principal(authentication, "learning.review.read");
        Map<String, Object> counts = jdbc.queryForMap("""
                SELECT COUNT(*) total, SUM(stage = 'NEW') new_count, SUM(stage = 'LEARNING') learning_count,
                       SUM(stage = 'REVIEW') review_count, SUM(stage = 'MASTERED') mastered_count
                FROM b25_learning_srs_state WHERE principal_id = ? AND tenant_id = ?
                """, principal.subject(), TENANT);
        Map<String, Object> overview = new LinkedHashMap<>(Map.of("principalId", principal.subject(), "verificationStatus", "UNVERIFIED_LEGACY_REVIEW",
                "total", number(counts.get("total")),
                "newCount", number(counts.get("new_count")), "learningCount", number(counts.get("learning_count")),
                "reviewCount", number(counts.get("review_count")), "masteredCount", number(counts.get("mastered_count"))));
        Map<String, Object> latest = one("""
                SELECT target_id, JSON_UNQUOTE(JSON_EXTRACT(receipt_json, '$.scoreBucket')) AS score_bucket,
                       JSON_UNQUOTE(JSON_EXTRACT(receipt_json, '$.dueAt')) AS next_due_at,
                       JSON_UNQUOTE(JSON_EXTRACT(receipt_json, '$.completedAt')) AS completed_at,
                       t.quality
                  FROM learning_verified_practice p
                  JOIN b25_learning_review t ON t.tenant_id = p.tenant_id AND t.principal_id = p.principal_id
                                           AND t.idempotency_key = p.practice_ref
                 WHERE p.principal_id = ? AND p.tenant_id = ? AND p.practice_kind = 'VOCABULARY'
                   AND p.settled_at IS NOT NULL
                 ORDER BY p.settled_at DESC, p.practice_ref DESC LIMIT 1
                """, principal.subject(), TENANT);
        if (latest != null) {
            overview.put("latestVerifiedVocabularyReview", Map.of(
                    "itemId", text(latest.get("target_id")), "scoreBucket", text(latest.get("score_bucket")),
                    "dueAt", text(latest.get("next_due_at")), "completedAt", text(latest.get("completed_at")),
                    "effectiveQuality", number(latest.get("quality"))));
        }
        return overview;
    }

    /** Canonical B2 SRS state page backed by the learner-owned MySQL projection. */
    @GetMapping("/srs/states")
    public Map<String, Object> states(Authentication authentication,
            @RequestParam(defaultValue = "20") int limit,
            @RequestParam(required = false) String itemType,
            @RequestParam(required = false) String masteryStatus,
            @RequestParam(required = false) String dueRange) {
        Principal principal = principal(authentication, "learning.review.read");
        int bounded = Math.max(1, Math.min(limit, 100));
        List<Map<String, Object>> rows = jdbc.queryForList("""
                SELECT item_id, stage, due_at, interval_days, ease_factor, review_count
                  FROM b25_learning_srs_state
                 WHERE principal_id = ? AND tenant_id = ?
                 ORDER BY due_at, item_id LIMIT ?
                """, principal.subject(), TENANT, bounded);
        List<Map<String, Object>> items = rows.stream().map(B25LearningJdbcController::srsView)
                .filter(item -> itemType == null || itemType.isBlank() || itemType.equalsIgnoreCase(text(item.get("itemType"))))
                .filter(item -> masteryStatus == null || masteryStatus.isBlank() || masteryStatus.equalsIgnoreCase(text(item.get("masteryStatus"))))
                .filter(item -> dueRange == null || dueRange.isBlank() || dueRangeMatches(item, dueRange))
                .toList();
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("items", items);
        data.put("source", "mysql");
        data.put("verificationStatus", "UNVERIFIED_LEGACY_REVIEW");
        return pageEnvelope(data);
    }

    @GetMapping("/srs/batches")
    public Map<String, Object> batch(Authentication authentication) { return batchFor(authentication); }

    @GetMapping("/srs/batches/{snapshotId}")
    public Map<String, Object> batch(Authentication authentication, @PathVariable long snapshotId) {
        LearningHttpPrincipals.require(authentication, "learning.review.read");
        if (snapshotId < 1) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "snapshotId must be positive");
        // Phase 1 uses one published local content snapshot.  The snapshot is
        // still checked at the owner boundary so a client cannot turn an
        // arbitrary number into a different batch projection.
        if (snapshotId != B25_SRS_SNAPSHOT_ID) {
            throw new ResponseStatusException(HttpStatus.GONE, "srs snapshot has expired");
        }
        return batchFor(authentication);
    }

    @PostMapping("/srs/batches")
    public Map<String, Object> createBatch(Authentication authentication) {
        LearningHttpPrincipals.require(authentication, "learning.review.write");
        return batchFor(authentication);
    }

    /** B2 mined-expression list is scoped to the verified learner principal. */
    @GetMapping("/vocab/expressions")
    public Map<String, Object> expressions(
            Authentication authentication,
            @RequestParam(required = false) String sourceType,
            @RequestParam(required = false) Boolean wantToSay,
            @RequestParam(defaultValue = "20") int limit) {
        Principal principal = principal(authentication, "learning.review.read");
        int boundedLimit = Math.max(1, Math.min(limit, 100));
        String normalizedSource = sourceType == null ? "" : sourceType.trim().toUpperCase(java.util.Locale.ROOT);
        if (!normalizedSource.isBlank() && !expressionSource(normalizedSource)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "sourceType is not supported");
        }
        StringBuilder sql = new StringBuilder("""
                SELECT expression_id, source_type, source_ref, source_content_version,
                       sentence_text, translation_cn, selected_text, want_to_say, status,
                       private_note, created_at, updated_at
                  FROM b2_learner_expression
                 WHERE tenant_id = ? AND principal_id = ? AND status = 'ACTIVE'
                """);
        List<Object> args = new java.util.ArrayList<>(List.of(TENANT, principal.subject()));
        if (!normalizedSource.isBlank()) {
            sql.append(" AND source_type = ?");
            args.add(normalizedSource);
        }
        if (wantToSay != null) {
            sql.append(" AND want_to_say = ?");
            args.add(wantToSay);
        }
        sql.append(" ORDER BY expression_id DESC LIMIT ?");
        args.add(boundedLimit);
        List<Map<String, Object>> items = jdbc.queryForList(sql.toString(), args.toArray())
                .stream().map(B25LearningJdbcController::expressionView).toList();
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("items", items);
        data.put("nextCursor", null);
        data.put("source", "mysql");
        return pageEnvelope(data);
    }

    /** Learner-owned vocabulary library; vocabulary bodies are resolved by content-service. */
    private LocalReadingContent readingContent;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setReadingContent(LocalReadingContent owner) {
        readingContent = owner;
    }

    @GetMapping("/vocab/library")
    public Map<String, Object> library(Authentication authentication,
            @RequestParam(defaultValue = "20") int limit,
            @RequestParam(required = false) String itemType,
            @RequestParam(required = false) String collectionStatus,
            @RequestParam(required = false) String sourceType,
            @RequestParam(required = false) String itemId,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer pageSize) {
        Principal principal = principal(authentication, "learning.review.read");
        int bounded = pageSize == null ? Math.max(1, Math.min(limit, 100)) : pageSize;
        if (bounded < 1 || bounded > 100 || (itemId != null && (itemId.isBlank() || itemId.length() > 128))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid library query");
        }
        StringBuilder query = new StringBuilder("""
                SELECT entry_id, item_type, item_id, source_type, collection_status, created_at, updated_at
                  FROM b25_learning_library_entry
                 WHERE tenant_id = ? AND principal_id = ? AND collection_status <> 'REMOVED'
                """);
        var args = new ArrayList<Object>(List.of(TENANT, principal.subject()));
        if (itemType != null && !itemType.isBlank()) { query.append(" AND item_type=?"); args.add(itemType); }
        if (collectionStatus != null && !collectionStatus.isBlank()) { query.append(" AND collection_status=?"); args.add(collectionStatus); }
        if (sourceType != null && !sourceType.isBlank()) { query.append(" AND source_type=?"); args.add(sourceType); }
        if (itemId != null) { query.append(" AND BINARY item_id=BINARY ?"); args.add(itemId); }
        if (cursor != null) {
            if (!cursor.matches("[1-9][0-9]{0,18}")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            query.append(" AND entry_id<?");
            try { args.add(Long.parseLong(cursor)); }
            catch (NumberFormatException invalid) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST); }
        }
        args.add(bounded + 1);
        var rows = jdbc.queryForList(query + " ORDER BY entry_id DESC LIMIT ?", args.toArray());
        List<Map<String, Object>> items = rows.stream().limit(bounded)
                .map(B25LearningJdbcController::libraryView).toList();
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("items", items);
        data.put("source", "mysql");
        boolean more = rows.size() > bounded;
        if (itemId != null || cursor != null || pageSize != null) {
            return LocalReadingPages.page(items, bounded, more ? text(rows.get(bounded - 1).get("entry_id")) : null);
        }
        // Historical callers without cursor arguments read data.items.
        var legacy = new LinkedHashMap<>(LocalReadingPages.page(data, bounded,
                more ? text(rows.get(bounded - 1).get("entry_id")) : null));
        legacy.put("source", "mysql");
        return legacy;
    }

    @PostMapping("/vocab/library/entries")
    @Transactional
    public Map<String, Object> addLibraryEntry(Authentication authentication,
            @RequestBody Map<String, Object> body,
            @RequestHeader("Idempotency-Key") String idempotencyKey) {
        Principal principal = principal(authentication, "learning.review.write");
        String key = requiredHeader(idempotencyKey, "Idempotency-Key");
        String type = text(body.get("itemType")).toUpperCase(java.util.Locale.ROOT);
        if (!List.of("VOCAB", "CHUNK", "EXPRESSION").contains(type)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "itemType is not supported");
        }
        boolean released = body.containsKey("vocabularyId");
        String itemId = released ? text(body.get("vocabularyId")) : itemId(body);
        if (itemId.isBlank() || itemId.length() > 128) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "an item id is required");
        if (released || itemId.toLowerCase(java.util.Locale.ROOT).startsWith("lv_")) {
            if (!released || !"VOCAB".equals(type) || !itemId.matches("lv_[0-9a-f]{32}")
                    || !itemId.equals(body.get("vocabularyId"))
                    || !Set.of("vocabularyId", "itemType", "sourceType", "collectionStatus").containsAll(body.keySet())) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid published vocabulary reference");
            }
            if (readingContent == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
            readingContent.requireVocabulary(((org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken)
                    authentication).getToken().getTokenValue(), itemId);
        }
        String source = text(body.get("sourceType"));
        if (source.isBlank() || source.length() > 64) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "sourceType is required");
        String status = text(body.get("collectionStatus"));
        if (status.isBlank()) status = "SAVED";
        if (!List.of("NEW_WORD", "SAVED", "MASTERED").contains(status)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "collectionStatus is not supported");
        }
        var operation = new LibraryOperation(jdbc, principal.subject(), key);
        var prior = operation.begin("SAVE", type, itemId, source, status);
        if (prior != null) return prior;
        jdbc.update("""
                INSERT INTO b25_learning_library_entry
                    (principal_id, tenant_id, item_type, item_id, source_type, collection_status, idempotency_key)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE source_type = VALUES(source_type),
                    collection_status = VALUES(collection_status),
                    updated_at = CURRENT_TIMESTAMP(6)
                """, principal.subject(), TENANT, type, itemId, source, status, key);
        Map<String, Object> row = one("""
                SELECT entry_id, item_type, item_id, source_type, collection_status, created_at, updated_at
                  FROM b25_learning_library_entry
                 WHERE tenant_id = ? AND principal_id = ? AND item_type = ? AND item_id = ?
                """, TENANT, principal.subject(), type, itemId);
        if (row == null || !itemId.equals(row.get("item_id"))) throw new ResponseStatusException(HttpStatus.CONFLICT);
        return operation.finish(libraryView(row));
    }

    @DeleteMapping("/vocab/library/entries/{entryId}")
    @Transactional
    public Map<String, Object> removeLibraryEntry(Authentication authentication,
            @PathVariable long entryId,
            @RequestHeader("Idempotency-Key") String idempotencyKey) {
        Principal principal = principal(authentication, "learning.review.write");
        var operation = new LibraryOperation(jdbc, principal.subject(), requiredHeader(idempotencyKey, "Idempotency-Key"));
        var prior = operation.begin("REMOVE", Long.toString(entryId));
        if (prior != null) return prior;
        int changed = jdbc.update("""
                UPDATE b25_learning_library_entry SET collection_status = 'REMOVED', updated_at = CURRENT_TIMESTAMP(6)
                 WHERE entry_id = ? AND tenant_id = ? AND principal_id = ? AND collection_status <> 'REMOVED'
                """, entryId, TENANT, principal.subject());
        if (changed != 1) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "library entry not found");
        return operation.finish(Map.of("entryId", entryId, "status", "REMOVED"));
    }

    /** B2 expression detail is also the reveal projection used by the learner Web card. */
    @GetMapping("/vocab/expressions/{expressionId}")
    public Map<String, Object> expression(Authentication authentication, @PathVariable long expressionId) {
        Principal principal = principal(authentication, "learning.review.read");
        return expressionResponse(expressionRow(principal.subject(), expressionId));
    }

    @PostMapping("/vocab/expressions")
    @Transactional
    public Map<String, Object> createExpression(
            Authentication authentication,
            @RequestBody Map<String, Object> body,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        Principal principal = principal(authentication, "learning.review.write");
        String key = requiredHeader(idempotencyKey, "Idempotency-Key");
        String sourceType = required(body, "sourceType", 32).toUpperCase(java.util.Locale.ROOT);
        if (!expressionSource(sourceType)) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "sourceType is not supported");
        }
        String sentence = required(body, "sentenceText", 5000);
        int rangeStart = optionalBoundedInteger(body.get("rangeStart"), 0, Integer.MAX_VALUE, "rangeStart");
        int rangeEnd = optionalBoundedInteger(body.get("rangeEnd"), 1, Integer.MAX_VALUE, "rangeEnd");
        if (rangeStart >= 0 && rangeEnd >= 0 && rangeEnd < rangeStart) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "rangeEnd must be >= rangeStart");
        }
        Map<String, Object> replay = expressionRowByKey(principal.subject(), key);
        if (replay != null) return expressionResponse(replay, true);
        int inserted = jdbc.update("""
                INSERT IGNORE INTO b2_learner_expression
                    (tenant_id, principal_id, source_type, source_ref, source_content_version,
                     sentence_text, translation_cn, selected_text, range_start, range_end,
                     want_to_say, private_note, tag_ids_json, status, create_idempotency_key,
                     last_idempotency_key)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, JSON_ARRAY(), 'ACTIVE', ?, ?)
                """, TENANT, principal.subject(), sourceType,
                nullableText(body.get("sourceRef"), 192), nullableText(body.get("sourceContentVersion"), 64),
                sentence, nullableText(body.get("translationCn"), 2048), nullableText(body.get("selectedText"), 2048),
                rangeStart < 0 ? null : rangeStart, rangeEnd < 0 ? null : rangeEnd,
                Boolean.TRUE.equals(body.get("wantToSay")), nullableText(body.get("privateNote"), 2048), key, key);
        Map<String, Object> row = expressionRowByKey(principal.subject(), key);
        if (row == null) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "expression was not persisted");
        }
        return expressionResponse(row, inserted == 0);
    }

    @PatchMapping("/vocab/expressions/{expressionId}")
    @Transactional
    public Map<String, Object> updateExpression(
            Authentication authentication,
            @PathVariable long expressionId,
            @RequestBody Map<String, Object> body,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        Principal principal = principal(authentication, "learning.review.write");
        String key = requiredHeader(idempotencyKey, "Idempotency-Key");
        Map<String, Object> current = expressionRow(principal.subject(), expressionId);
        boolean wantToSay = body.containsKey("wantToSay")
                ? Boolean.TRUE.equals(body.get("wantToSay"))
                : Boolean.TRUE.equals(current.get("want_to_say"));
        String privateNote = body.containsKey("privateNote")
                ? nullableText(body.get("privateNote"), 2048)
                : nullableText(current.get("private_note"), 2048);
        jdbc.update("""
                UPDATE b2_learner_expression
                   SET want_to_say = ?, private_note = ?, last_idempotency_key = ?
                 WHERE expression_id = ? AND tenant_id = ? AND principal_id = ? AND status <> 'DELETED'
                """, wantToSay, privateNote, key, expressionId, TENANT, principal.subject());
        return expressionResponse(expressionRow(principal.subject(), expressionId));
    }

    @DeleteMapping("/vocab/expressions/{expressionId}")
    @Transactional
    public Map<String, Object> deleteExpression(
            Authentication authentication,
            @PathVariable long expressionId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        Principal principal = principal(authentication, "learning.review.write");
        String key = requiredHeader(idempotencyKey, "Idempotency-Key");
        int updated = jdbc.update("""
                UPDATE b2_learner_expression
                   SET status = 'DELETED', last_idempotency_key = ?
                 WHERE expression_id = ? AND tenant_id = ? AND principal_id = ? AND status <> 'DELETED'
                """, key, expressionId, TENANT, principal.subject());
        if (updated == 0 && expressionRow(principal.subject(), expressionId) == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "expression is not owned by the verified principal");
        }
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("expressionId", expressionId);
        data.put("deleted", true);
        data.put("replayed", updated == 0);
        data.put("source", "mysql");
        return Map.of("source", "mysql", "data", data);
    }

    @PostMapping("/srs/reviews")
    public Map<String, Object> review(Authentication authentication, @RequestBody Map<String, Object> body,
            @RequestHeader("Idempotency-Key") String idempotencyKey) {
        return rejectUntrustedReview(authentication);
    }

    @PostMapping("/srs/reviews:sync")
    public Map<String, Object> sync(Authentication authentication, @RequestBody Map<String, Object> body,
            @RequestHeader("Idempotency-Key") String idempotencyKey) {
        return rejectUntrustedReview(authentication);
    }

    @GetMapping("/stats/daily-summary")
    public Map<String, Object> dailySummary(Authentication authentication) {
        Principal principal = principal(authentication, "learning.progress.read");
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("principalId", principal.subject());
        result.put("reviewCount", null);
        result.put("qualityTotal", null);
        result.put("verificationStatus", "UNVERIFIED_LEGACY_REVIEW");
        result.put("source", "learning-service");
        return result;
    }

    /** Compatibility report shape. Legacy client-rated rows are not verified learning facts. */
    private Instant learningNow(String subject) {
        return curriculum == null ? Instant.now() : curriculum.now(subject);
    }

    @GetMapping("/stats/daily-report")
    public Map<String, Object> dailyReport(Authentication authentication,
            @RequestParam(required = false) String date) {
        Principal principal = principal(authentication, "learning.progress.read");
        LocalDate day = parseDate(date, learningNow(principal.subject()).atZone(LearningPeriodReport.LEARNING_DAY).toLocalDate());
        return report(principal.subject(), BearerTokens.current(authentication), day, day.plusDays(1), "DAILY");
    }

    @GetMapping("/stats/weekly-report")
    public Map<String, Object> weeklyReport(Authentication authentication,
            @RequestParam(required = false) String weekStart) {
        Principal principal = principal(authentication, "learning.progress.read");
        LocalDate requested = parseDate(weekStart, learningNow(principal.subject()).atZone(LearningPeriodReport.LEARNING_DAY).toLocalDate());
        LocalDate start = requested.with(DayOfWeek.MONDAY);
        return report(principal.subject(), BearerTokens.current(authentication), start, start.plusDays(7), "WEEKLY");
    }

    /**
     * Idempotency-Key is required. Missing or malformed keys return 400 before
     * any durable insert. A matching owner+tenant+payload key replays the first
     * share; a mismatched reuse returns 409.
     */
    @PostMapping("/reports/{reportType}/shares")
    @Transactional
    public Map<String, Object> issueReportShare(Authentication authentication, @PathVariable String reportType,
            @RequestParam(required = false) String date,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @RequestHeader(value = "If-Match", required = false) String preview) {
        Principal principal = principal(authentication, "learning.progress.read");
        String key = requireShareIdempotencyKey(idempotencyKey);
        String kind = reportKind(reportType);
        boolean omitted = date == null || date.isBlank();
        LocalDate today = learningNow(principal.subject()).atZone(LearningPeriodReport.LEARNING_DAY).toLocalDate();
        LocalDate explicit = omitted ? null : parseDate(date, today);
        if (preview == null || !preview.matches("\"[0-9a-f]{64}\"")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "confirmed report preview required");
        }
        String digest = preview.substring(1, 65);
        String binding = (omitted ? kind + "|ABSENT" : kind + "|EXPLICIT|" + explicit) + "|" + digest;
        String owner = principal.subject();
        Map<String, Object> existing = plainShareByKey(owner, key);
        if (existing != null) return replayShare(existing, binding);
        LocalDate anchor = omitted ? today : explicit;
        LocalDate start = "WEEKLY".equals(kind) ? anchor.with(DayOfWeek.MONDAY) : anchor;
        LocalDate end = start.plusDays("WEEKLY".equals(kind) ? 7 : 1);
        Map<String, Object> periodReport = period(owner, BearerTokens.current(authentication), kind, start, end);
        if ("NOT_READY".equals(periodReport.get("availability")) || "FAILED".equals(periodReport.get("availability"))) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "report facts unavailable");
        }
        if (!LearningPeriodReport.previewDigest(periodReport).equals(digest)) {
            throw new ResponseStatusException(HttpStatus.PRECONDITION_FAILED, "report preview changed");
        }
        byte[] random = new byte[16];
        SECURE_RANDOM.nextBytes(random);
        String ref = HexFormat.of().formatHex(random);
        Instant now = shareClock.instant().truncatedTo(ChronoUnit.MICROS);
        Map<String, Object> share = LearningPeriodReport.issue(periodReport, ref, now);
        String expiresAt = String.valueOf(share.get("expiresAt"));
        java.sql.Timestamp expires = java.sql.Timestamp.from(Instant.parse(expiresAt));
        String snapshot = writeJson(share.get("publicFields"));
        String storedBinding = expiryTrial == null ? binding : expiryTrial.bind(TENANT, owner, binding);
        // Insert first. A missing-key FOR UPDATE in REPEATABLE READ gap-locks both waiters.
        // Default Connector/J useAffectedRows=false can report 1 for this no-op, so the count is not the receipt.
        jdbc.update("""
                INSERT INTO b25_learning_report_share
                    (share_ref, tenant_id, principal_id, report_type, snapshot_json, expires_at,
                     idempotency_key, request_binding)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE idempotency_key = idempotency_key
                """, ref, TENANT, owner, kind, snapshot, expires, key, storedBinding);
        Map<String, Object> stored = lockedShareByKey(owner, key);
        if (stored == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "report share idempotency key raced");
        }
        return replayShare(stored, binding);
    }

    @PostMapping("/report-shares/{ref}/revoke")
    @Transactional
    public Map<String, Object> revokeReportShare(Authentication authentication, @PathVariable String ref,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        Principal principal = principal(authentication, "learning.progress.read");
        String key = requireShareIdempotencyKey(idempotencyKey);
        if (ref == null || !ref.matches("[0-9a-f]{32}")) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "share not found");
        }
        String owner = principal.subject();
        Map<String, Object> byKey = plainRevokeByKey(owner, key);
        if (byKey != null) {
            Map<String, Object> replayed = replayRevoke(byKey, ref);
            if (replayed != null) return replayed;
        }
        Map<String, Object> locked = lockedShareForRevoke(owner, ref);
        if (locked == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "share not found");
        }
        String storedKey = text(locked.get("revoke_idempotency_key"));
        if (locked.get("revoked_at") != null) {
            if (storedKey.isBlank()) bindLegacyRevokeKey(owner, ref, key);
            return Map.of("ref", ref, "status", "REVOKED", "revokedAt", instantText(locked.get("revoked_at")));
        }
        Instant now = shareClock.instant().truncatedTo(ChronoUnit.MICROS);
        try {
            int updated = jdbc.update("""
                    UPDATE b25_learning_report_share
                       SET revoked_at = ?, revoke_idempotency_key = ?, revoke_request_binding = ?
                     WHERE share_ref = ? AND tenant_id = ? AND principal_id = ?
                       AND revoked_at IS NULL
                    """, java.sql.Timestamp.from(now), key, ref, ref, TENANT, owner);
            if (updated != 1) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND, "share not found");
            }
        } catch (DuplicateKeyException exception) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "idempotency key was used for a different report share");
        }
        return Map.of("ref", ref, "status", "REVOKED", "revokedAt", now.toString());
    }

    /** Anonymous read. Revoked and expired stay distinct and carry no private report. */
    @GetMapping("/report-shares/{ref}")
    public Map<String, Object> readReportShare(@PathVariable String ref) {
        Map<String, Object> row = shareRow(ref);
        if (row == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "share not found");
        Map<String, Object> share = new LinkedHashMap<>();
        share.put("expiresAt", instantText(row.get("expires_at")));
        share.put("revokedAt", row.get("revoked_at") == null ? null : instantText(row.get("revoked_at")));
        share.put("publicFields", shareSnapshot(row.get("snapshot_json")));
        Instant now = LocalShareExpiryClock.publicTime(expiryTrial, TENANT, text(row.get("principal_id")),
                text(row.get("request_binding")), shareClock.instant(), text(share.get("expiresAt")));
        return LearningPeriodReport.publicView(share, now);
    }

    /** B18 uses the learning owner for the same durable SRS queue. */
    @GetMapping("/review-queue")
    public Map<String, Object> reviewQueue(Authentication authentication,
            @RequestParam(defaultValue = "20") int limit) {
        Principal principal = principal(authentication, "learning.review.read");
        int boundedLimit = Math.max(1, Math.min(limit, 100));
        List<Map<String, Object>> rows = jdbc.queryForList("""
                SELECT item_id, stage, due_at, review_count
                FROM b25_learning_srs_state
                WHERE principal_id = ? AND tenant_id = ? AND due_at <= CURRENT_TIMESTAMP(6)
                ORDER BY due_at, item_id LIMIT ?
                """, principal.subject(), TENANT, boundedLimit);
        List<Map<String, Object>> items = new java.util.ArrayList<>();
        for (int index = 0; index < rows.size(); index++) {
            Map<String, Object> row = rows.get(index);
            Map<String, Object> item = new LinkedHashMap<>();
            String itemId = text(row.get("item_id"));
            String stage = text(row.get("stage"));
            item.put("queueItemId", itemId);
            item.put("itemId", itemId);
            item.put("source", "NEW".equals(stage) ? "NEW" : "REVIEW");
            item.put("state", stage);
            item.put("projectionVersion", StageProjection.VERSION);
            item.put("dueAt", row.get("due_at"));
            item.put("priority", Math.max(1, 100 - index));
            item.put("stateVersion", number(row.get("review_count")));
            item.put("completable", false);
            item.put("unavailableReason", "UNTRUSTED_REVIEW_EVIDENCE");
            items.add(item);
        }
        int recorded = number(jdbc.queryForMap("""
                SELECT (SELECT COUNT(*) FROM b25_learning_srs_state WHERE principal_id = ? AND tenant_id = ?)
                     + (SELECT COUNT(*) FROM b25_learning_review WHERE principal_id = ? AND tenant_id = ?) AS total
                """, principal.subject(), TENANT, principal.subject(), TENANT).get("total"));
        String emptyStatus = ReviewHistory.emptyStatus(items.isEmpty(), recorded > 0);
        List<Map<String, Object>> plans = jdbc.queryForList(
                "SELECT target_minutes FROM b25_learning_plan WHERE principal_id = ? AND tenant_id = ? LIMIT 1",
                principal.subject(), TENANT);
        int targetMinutes = plans.isEmpty() ? 0 : number(plans.get(0).get("target_minutes"));
        List<Map<String, Object>> arranged = new java.util.ArrayList<>();
        for (Map<String, Object> item : items) arranged.add(new LinkedHashMap<>(item));
        ReviewBudget.arrange(arranged, targetMinutes);
        List<Map<String, Object>> history = new java.util.ArrayList<>();
        for (Map<String, Object> review : jdbc.queryForList("""
                SELECT item_id FROM b25_learning_review
                 WHERE principal_id = ? AND tenant_id = ?
                 ORDER BY created_at DESC LIMIT 20
                """, principal.subject(), TENANT)) {
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("itemId", text(review.get("item_id")));
            entry.put("disposition", ReviewHistory.COMPLETED);
            history.add(entry);
        }
        for (Map<String, Object> item : arranged) {
            if (!ReviewHistory.DEFERRED.equals(item.get("arrangement"))) continue;
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("itemId", text(item.get("itemId")));
            entry.put("disposition", ReviewHistory.DEFERRED);
            history.add(entry);
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("principalId", principal.subject());
        body.put("items", items);
        body.put("source", "mysql");
        body.put("emptyStatus", emptyStatus);
        body.put("emptyCopy", ReviewHistory.copy(emptyStatus));
        body.put("projectionVersion", StageProjection.VERSION);
        body.put("history", ReviewHistory.onlyVisible(history));
        return body;
    }

    @PostMapping("/review-queue/{queueItemId}/complete")
    public Map<String, Object> completeReviewQueue(Authentication authentication,
            @PathVariable String queueItemId,
            @RequestBody Map<String, Object> body,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        return rejectUntrustedReview(authentication);
    }

    @GetMapping("/mistakes/queue")
    public Map<String, Object> mistakes(Authentication authentication,
            @RequestParam(required = false) String status) {
        Principal principal = principal(authentication, "learning.mastery.read");
        mistakeQueue.project(jdbc, principal.subject(), BearerTokens.current(authentication));
        String requestedStatus = status == null ? "" : status.trim().toUpperCase(java.util.Locale.ROOT);
        if (requestedStatus.length() > 32) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "status is too long");
        }
        List<Map<String, Object>> rows = jdbc.queryForList("""
                SELECT interaction_id, resource_key, domain_code, action_code,
                       JSON_UNQUOTE(JSON_EXTRACT(result_json, '$.correct')) AS correct_value,
                       JSON_UNQUOTE(JSON_EXTRACT(result_json, '$.feedbackCode')) AS feedback_code,
                       JSON_UNQUOTE(JSON_EXTRACT(result_json, '$.message')) AS message,
                       JSON_UNQUOTE(JSON_EXTRACT(result_json, '$.errorCategory')) AS error_category,
                       JSON_UNQUOTE(JSON_EXTRACT(result_json, '$.mistakeStatus')) AS mistake_status,
                       JSON_UNQUOTE(JSON_EXTRACT(result_json, '$.sourceAttemptId')) AS source_attempt,
                       JSON_UNQUOTE(JSON_EXTRACT(result_json, '$.stem')) AS stem,
                       created_at
                  FROM b3_learning_interaction
                 WHERE tenant_id = ? AND principal_id = ? AND status = 'ACCEPTED'
                 ORDER BY created_at DESC, interaction_id DESC
                """, TENANT, principal.subject());
        long attemptCount = rows.stream().filter(row -> {
            String action = text(row.get("action_code"));
            String correct = text(row.get("correct_value"));
            return "ATTEMPT".equalsIgnoreCase(action)
                    || "true".equalsIgnoreCase(correct)
                    || "false".equalsIgnoreCase(correct);
        }).count();
        java.util.Set<String> repaired = LearningPracticeController.passedRepairs(jdbc, principal.subject());
        var book = curriculum == null ? RepairLedger.Book.EMPTY
                : curriculum.repairs(principal.subject(), BearerTokens.current(authentication));
        List<Map<String, Object>> items = rows.stream()
                .filter(row -> "false".equalsIgnoreCase(text(row.get("correct_value")))
                        && !book.repairAttempts().contains(text(row.get("source_attempt")))
                        && !"VERIFIED_PRACTICE".equals(row.get("action_code")))
                .map(row -> {
                    String mistakeStatus = text(row.get("mistake_status"));
                    if (mistakeStatus.isBlank()) mistakeStatus = "OPEN";
                    String interactionId = text(row.get("interaction_id"));
                    String resourceKey = text(row.get("resource_key"));
                    String repairId = "ASSESSMENT_ZERO".equals(row.get("action_code")) && !text(row.get("source_attempt")).isBlank()
                            ? Long.toString(B3LearningJdbcController.mistakeId(principal.subject(), resourceKey)) : null;
                    if (repairId != null && book.entries().containsKey(repairId)) {
                        mistakeStatus = book.entries().get(repairId).status();
                    } else if (repairId != null && repaired.contains(repairId)) {
                        mistakeStatus = curriculum != null && curriculum.repairEnabled() ? "PENDING_RETRY" : "MASTERED";
                    }
                    if (!requestedStatus.isBlank() && !requestedStatus.equals(mistakeStatus)) return null;
                    String mistakeId = UUID.nameUUIDFromBytes((principal.subject() + "|" + interactionId)
                            .getBytes(StandardCharsets.UTF_8)).toString();
                    Map<String, Object> item = new LinkedHashMap<>();
                    item.put("mistakeId", mistakeId);
                    item.put("itemId", resourceKey);
                    item.put("itemType", text(row.get("domain_code")));
                    if (!text(row.get("stem")).isBlank()) item.put("stem", text(row.get("stem")));
                    item.put("status", mistakeStatus);
                    item.put("mistakeStatus", mistakeStatus);
                    if (repairId != null) item.put("repairTargetId", repairId);
                    item.put("errorCategory", text(row.get("error_category")).isBlank()
                            ? "RULE_RETRY" : text(row.get("error_category")));
                    item.put("reasonTrace", List.of(Map.of(
                            "code", text(row.get("feedback_code")).isBlank()
                                    ? "RULE_RETRY" : text(row.get("feedback_code")),
                            "label", text(row.get("message")).isBlank()
                                    ? "服务端规则判定为待复习" : text(row.get("message")))));
                    item.put("resourceKey", resourceKey);
                    item.put("action", text(row.get("action_code")));
                    item.put("contentVersionId", B25_CONTENT_VERSION_ID);
                    if (repairId != null) book.project(repairId, item);
                    item.put("remediationId", EmptyBook.remediationId(principal.subject(), mistakeId));
                    item.put("projectionVersion", EmptyBook.PROJECTION);
                    item.put("createdAt", row.get("created_at"));
                    item.put("source", "mysql");
                    return item;
                })
                .filter(java.util.Objects::nonNull)
                .toList();
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("principalId", principal.subject());
        body.put("items", items);
        body.put("source", "mysql");
        body.putAll(EmptyBook.projection(attemptCount, items.size()));
        return body;
    }

    @GetMapping("/continue-context")
    public Map<String, Object> continueContext(Authentication authentication) {
        Principal principal = principal(authentication, "learning.progress.read");
        Map<String, Object> row = one("SELECT * FROM b25_learning_continue_context WHERE principal_id = ? AND tenant_id = ?",
                principal.subject(), TENANT);
        if (row == null) return Map.of("hasContext", false, "empty", true, "source", "mysql");
        return continueView(row);
    }

    @PutMapping("/continue-context")
    @Transactional
    public Map<String, Object> saveContinueContext(Authentication authentication,
            @RequestBody Map<String, Object> body,
            @RequestHeader("Idempotency-Key") String idempotencyKey) {
        Principal principal = principal(authentication, "learning.progress.write");
        String key = idempotencyKey == null || idempotencyKey.isBlank() ? text(body.get("clientEventId")) : idempotencyKey.trim();
        if (key.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Idempotency-Key is required");
        Map<String, Object> current = one("SELECT * FROM b25_learning_continue_context WHERE principal_id = ? AND tenant_id = ?",
                principal.subject(), TENANT);
        if (current != null && key.equals(text(current.get("last_idempotency_key")))) return continueView(current);

        String moduleId = required(body, "moduleId", 128);
        String moduleLabel = required(body, "moduleLabel", 255);
        String lessonId = required(body, "lessonId", 128);
        String lessonTitle = required(body, "lessonTitle", 255);
        int totalSteps = boundedInteger(body.get("totalSteps"), 1, 100000, "totalSteps");
        int stepIndex = boundedInteger(body.get("stepIndex"), 1, totalSteps, "stepIndex");
        long elapsedTimeMs = boundedLong(body.get("elapsedTimeMs"), 0L, 86_400_000L, "elapsedTimeMs");
        String status = text(body.get("status")).toUpperCase(java.util.Locale.ROOT);
        if (!"ACTIVE".equals(status) && !"EXPIRED".equals(status)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "status must be ACTIVE or EXPIRED");
        }
        jdbc.update("""
                INSERT INTO b25_learning_continue_context
                    (tenant_id, principal_id, module_id, module_label, lesson_id, lesson_title,
                     step_index, total_steps, elapsed_time_ms, status, last_idempotency_key)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE
                    module_id = VALUES(module_id), module_label = VALUES(module_label),
                    lesson_id = VALUES(lesson_id), lesson_title = VALUES(lesson_title),
                    step_index = VALUES(step_index), total_steps = VALUES(total_steps),
                    elapsed_time_ms = VALUES(elapsed_time_ms), status = VALUES(status),
                    last_idempotency_key = VALUES(last_idempotency_key)
                """,
                TENANT, principal.subject(), moduleId, moduleLabel, lessonId, lessonTitle,
                stepIndex, totalSteps, elapsedTimeMs, status, key);
        return continueContext(authentication);
    }

    private Map<String, Object> batchFor(Authentication authentication) {
        Principal principal = principal(authentication, "learning.review.read");
        // b25 rows have neither a published content pin nor a trusted assessment
        // outcome. Do not present fixture/legacy rows as a completable batch.
        return Map.of("snapshotId", B25_SRS_SNAPSHOT_ID, "principalId", principal.subject(),
                 "localDate", LocalDate.now(ZoneOffset.UTC).toString(), "contentEpoch", 1,
                 "cards", List.of(), "items", List.of(), "status", "RECOVERY_REQUIRED",
                 "reasonCode", "UNTRUSTED_REVIEW_EVIDENCE", "source", "learning-service");
    }

    private Map<String, Object> report(String subject, String bearer, LocalDate start, LocalDate end, String reportType) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("reportId", UUID.nameUUIDFromBytes((subject + "|" + reportType + "|" + start)
                .getBytes(StandardCharsets.UTF_8)).toString());
        result.put("reportType", reportType);
        result.put("status", "PARTIAL");
        result.put("generatedAt", Instant.now().toString());
        result.put("calculationVersion", "B25-LEGACY-UNVERIFIED-1");
        // Historical b25 rows were accepted from client quality/PASS. Preserve
        // them in storage, but never recast them as verified learning outcomes.
        result.put("studyMinutes", null);
        result.put("newItems", null);
        result.put("reviewItems", null);
        result.put("accuracy", null);
        result.put("masteredIncrement", null);
        result.put("forgettingRate", null);
        result.put("d1Pending", null);
        result.put("d7Pending", null);
        result.put("weakness", List.of());
        result.put("verificationStatus", "UNVERIFIED_LEGACY_REVIEW");
        result.put("reasonCode", "TRUSTED_REVIEW_FACTS_UNAVAILABLE");
        result.put("source", "learning-service");
        result.put("periodStart", start.toString());
        result.put("periodEndExclusive", end.toString());
        // Legacy metrics stay null. The period object is the trusted activity projection.
        try {
            Map<String, Object> snapshot = new LinkedHashMap<>(period(subject, bearer, reportType, start, end));
            snapshot.put("previewDigest", LearningPeriodReport.previewDigest(snapshot));
            result.put("period", snapshot);
        } catch (ResponseStatusException unavailable) {
            result.put("period", LearningPeriodReport.unread(reportType, start, end, Instant.now()));
        }
        return result;
    }

    private Map<String, Object> period(String subject, String bearer, String reportType, LocalDate start, LocalDate end) {
        return period(subject, bearer, reportType, start, end, null);
    }

    Map<String, Object> period(String subject, String bearer, String reportType, LocalDate start, LocalDate end,
                               java.util.function.Consumer<List<LearningPeriodReport.Activity>> inspect) {
        Instant asOf = learningNow(subject);
        try {
            List<Map<String, Object>> rows = jdbc.queryForList("""
                    SELECT interaction_id, idempotency_key, action_code, created_at,
                           JSON_UNQUOTE(JSON_EXTRACT(result_json, '$.activityKind')) AS activity_kind,
                           JSON_UNQUOTE(JSON_EXTRACT(result_json, '$.sourceAttemptId')) AS source_attempt_id,
                           JSON_UNQUOTE(JSON_EXTRACT(result_json, '$.correct')) AS correct_value,
                           JSON_UNQUOTE(JSON_EXTRACT(result_json, '$.activeMillis')) AS active_millis,
                           JSON_UNQUOTE(JSON_EXTRACT(result_json, '$.segment')) AS segment
                      FROM b3_learning_interaction
                     WHERE tenant_id = ? AND principal_id = ? AND status = 'ACCEPTED'
                       AND action_code IN ('ATTEMPT', 'ASSESSMENT_ZERO', 'REVIEW', 'VERIFIED_PRACTICE')
                    """, TENANT, subject);
            if (rows == null) return LearningPeriodReport.unread(reportType, start, end, asOf);
            List<LearningPeriodReport.Activity> activities = new ArrayList<>();
            Set<String> countedByAssessment = Set.of();
            if (upstreams != null) {
                Instant from = start.atStartOfDay(LearningPeriodReport.LEARNING_DAY).toInstant();
                Instant to = end.atStartOfDay(LearningPeriodReport.LEARNING_DAY).toInstant();
                List<String> candidates = rows.stream()
                        .filter(row -> "ASSESSMENT_ZERO".equals(row.get("action_code")))
                        .filter(row -> {
                            Instant at = periodInstant(row.get("created_at"));
                            return at != null && !at.isBefore(from) && at.isBefore(to);
                        })
                        .map(row -> text(row.get("source_attempt_id")))
                        .filter(id -> id.matches("aatm_[a-f0-9]{32}")).distinct().toList();
                var reading = upstreams.protectedReading(bearer, from, to, candidates);
                countedByAssessment = reading.protectedAttempts();
                activities.addAll(reading.activities());
            }
            // A wrong answer in a verified practice writes its receipt and a mistake row for one attempt.
            Set<String> practiced = rows.stream()
                    .filter(row -> "VERIFIED_PRACTICE".equals(row.get("action_code")))
                    .map(row -> text(row.get("source_attempt_id")))
                    .filter(attempt -> !attempt.isBlank())
                    .collect(java.util.stream.Collectors.toSet());
            for (Map<String, Object> row : rows) {
                if ("ASSESSMENT_ZERO".equals(row.get("action_code"))
                        && practiced.contains(text(row.get("source_attempt_id")))) continue;
                // A protected-reading mistake is a repair target. Its authoritative session is the activity.
                if ("ASSESSMENT_ZERO".equals(row.get("action_code"))
                        && countedByAssessment.contains(text(row.get("source_attempt_id")))) continue;
                activities.add(periodActivity(row));
            }
            // Self-started practice is read per window. Without this a learner who only practised on an earlier day
            // was told they had never studied.
            boolean studiedBefore = activities.isEmpty() && Boolean.TRUE.equals(jdbc.queryForObject("""
                    SELECT EXISTS (SELECT 1 FROM learning_runtime_mastery_projection
                                    WHERE tenant_id = ? AND principal_id = ? AND attempt_count > 0)
                    """, Boolean.class, TENANT, subject));
            var report = LearningPeriodReport.compose(subject, reportType, start, end, activities, studiedBefore, asOf);
            if (inspect != null) inspect.accept(activities.stream()
                    .filter(a -> a.at() != null && !a.at().isBefore(start.atStartOfDay(LearningPeriodReport.LEARNING_DAY).toInstant())
                            && a.at().isBefore(end.atStartOfDay(LearningPeriodReport.LEARNING_DAY).toInstant())).toList());
            return studyTime == null ? report : LearningPeriodReport.withStudyTime(report,
                    studyTime.seconds(subject, start, end));
        } catch (org.springframework.dao.DataAccessException exception) {
            return LearningPeriodReport.failed(reportType, start, end, asOf);
        }
    }

    private static LearningPeriodReport.Activity periodActivity(Map<String, Object> row) {
        String id = text(row.get("idempotency_key"));
        if (id.isBlank()) id = text(row.get("interaction_id"));
        String kind = text(row.get("activity_kind"));
        String action = text(row.get("action_code"));
        String lane = "REVIEW".equalsIgnoreCase(kind)
                || "REVIEW".equals(action) ? "REVIEW"
                : "NEW".equalsIgnoreCase(kind) || "ATTEMPT".equals(action)
                        || "ASSESSMENT_ZERO".equals(action) ? "NEW" : "";
        return new LearningPeriodReport.Activity(id, periodInstant(row.get("created_at")), lane,
                periodBoolean(row.get("correct_value")), periodMillis(row.get("active_millis")), periodSegment(row.get("segment")));
    }

    private static Instant periodInstant(Object value) {
        if (value instanceof java.sql.Timestamp timestamp) return timestamp.toInstant();
        if (value instanceof Instant instant) return instant;
        // Connector/J returns DATETIME columns as LocalDateTime in row maps. Owner
        // connections write these times in UTC before the report groups by learning day.
        if (value instanceof LocalDateTime local) return local.toInstant(ZoneOffset.UTC);
        if (value instanceof OffsetDateTime offset) return offset.toInstant();
        if (value == null || String.valueOf(value).isBlank()) return null;
        try { return Instant.parse(String.valueOf(value).replace(' ', 'T')); }
        catch (RuntimeException exception) { return null; }
    }

    private static Boolean periodBoolean(Object value) {
        String text = text(value);
        if ("true".equalsIgnoreCase(text)) return true;
        if ("false".equalsIgnoreCase(text)) return false;
        return null;
    }

    private static Long periodMillis(Object value) {
        String text = text(value);
        if (text.isBlank() || "null".equalsIgnoreCase(text)) return null;
        try { return Long.parseLong(text); }
        catch (NumberFormatException exception) { return null; }
    }

    private static String periodSegment(Object value) {
        String text = text(value);
        return "null".equalsIgnoreCase(text) ? "" : text;
    }

    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    /** Missing, blank, or unsafe keys fail before any durable share write. */
    private static String requireShareIdempotencyKey(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Idempotency-Key is required");
        }
        try {
            return new IdempotencyKey(raw.trim()).value();
        } catch (IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, exception.getMessage());
        }
    }

    /** Plain read. A missing unique key must not be locked before the insert. */
    private Map<String, Object> plainShareByKey(String owner, String key) {
        return one("""
                SELECT share_ref, expires_at, request_binding
                  FROM b25_learning_report_share
                 WHERE tenant_id = ? AND principal_id = ? AND idempotency_key = ?
                """, TENANT, owner, key);
    }

    private Map<String, Object> lockedShareByKey(String owner, String key) {
        return one("""
                SELECT share_ref, expires_at, request_binding
                  FROM b25_learning_report_share
                 WHERE tenant_id = ? AND principal_id = ? AND idempotency_key = ?
                 FOR UPDATE
                """, TENANT, owner, key);
    }

    private Map<String, Object> plainRevokeByKey(String owner, String key) {
        return one("""
                SELECT share_ref, revoked_at
                  FROM b25_learning_report_share
                 WHERE tenant_id = ? AND principal_id = ? AND revoke_idempotency_key = ?
                """, TENANT, owner, key);
    }

    private Map<String, Object> lockedShareForRevoke(String owner, String ref) {
        return one("""
                SELECT share_ref, revoked_at, revoke_idempotency_key
                  FROM b25_learning_report_share
                 WHERE share_ref = ? AND tenant_id = ? AND principal_id = ?
                 FOR UPDATE
                """, ref, TENANT, owner);
    }

    /** Same owner+tenant+key and ref replay the first revoke receipt. A different ref is 409. */
    private Map<String, Object> replayRevoke(Map<String, Object> row, String ref) {
        if (!ref.equals(text(row.get("share_ref")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "idempotency key was used for a different report share");
        }
        if (row.get("revoked_at") == null) return null;
        return Map.of("ref", ref, "status", "REVOKED", "revokedAt", instantText(row.get("revoked_at")));
    }

    /** Legacy already-revoked rows have a null key. Bind this key without rewriting revokedAt. */
    private void bindLegacyRevokeKey(String owner, String ref, String key) {
        try {
            jdbc.update("""
                    UPDATE b25_learning_report_share
                       SET revoke_idempotency_key = ?, revoke_request_binding = ?
                     WHERE share_ref = ? AND tenant_id = ? AND principal_id = ?
                       AND revoke_idempotency_key IS NULL
                    """, key, ref, ref, TENANT, owner);
        } catch (DuplicateKeyException exception) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "idempotency key was used for a different report share");
        }
    }

    /** The original issue receipt stays ACTIVE even after a later revoke or expiry. */
    private Map<String, Object> replayShare(Map<String, Object> row, String binding) {
        if (!LocalShareExpiryClock.sameRequest(text(row.get("request_binding")), binding)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "idempotency key was used for a different report share");
        }
        Object ref = row.get("share_ref");
        if (!(ref instanceof String shareRef) || !shareRef.matches("[0-9a-f]{32}")) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "report share idempotency key raced");
        }
        return shareReceipt(shareRef, instantText(row.get("expires_at")));
    }

    private static Map<String, Object> shareReceipt(String ref, String expiresAt) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("ref", ref);
        body.put("expiresAt", expiresAt);
        body.put("publicPath", "/api/v1/public/learning/report-shares/" + ref);
        body.put("status", "ACTIVE");
        return body;
    }

    private static String reportKind(String reportType) {
        if ("DAILY".equalsIgnoreCase(reportType)) return "DAILY";
        if ("WEEKLY".equalsIgnoreCase(reportType)) return "WEEKLY";
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "reportType must be DAILY or WEEKLY");
    }

    private Map<String, Object> shareRow(String ref) {
        if (ref == null || !ref.matches("[0-9a-f]{32}")) return null;
        return one("""
                SELECT share_ref, principal_id, snapshot_json, expires_at, revoked_at, request_binding
                  FROM b25_learning_report_share
                 WHERE share_ref = ? AND tenant_id = ?
                """, ref, TENANT);
    }

    private static String writeJson(Object value) {
        try {
            return JSON_READER.writeValueAsString(value);
        } catch (RuntimeException exception) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "share snapshot is unreadable");
        }
    }

    /** Share timestamps are UTC. {@code Timestamp.toString()} renders the JVM zone and must not be parsed as text. */
    private static String instantText(Object value) {
        if (value instanceof java.sql.Timestamp timestamp) {
            return timestamp.toInstant().toString();
        }
        if (value instanceof LocalDateTime local) return local.toInstant(ZoneOffset.UTC).toString();
        return LearningPeriodReport.parseInstant(value).toString();
    }

    private static Map<String, Object> shareSnapshot(Object raw) {
        Map<String, Object> fields = new LinkedHashMap<>();
        Object decoded = raw;
        if (!(raw instanceof Map<?, ?>)) {
            try {
                decoded = JSON_READER.readValue(String.valueOf(raw), Object.class);
            } catch (RuntimeException exception) {
                return fields;
            }
        }
        if (decoded instanceof Map<?, ?> map) {
            // Re-apply the public projection even to snapshots issued by older versions.
            for (String key : LearningPeriodReport.publicFields(Map.of()).keySet()) {
                if (!map.containsKey(key)) continue;
                Object value = map.get(key);
                boolean metric = Set.of("newItems", "reviewItems", "activeMillis").contains(key);
                if (value == null || (metric ? value instanceof Number : value instanceof String)) fields.put(key, value);
            }
        }
        return fields;
    }

    private static LocalDate parseDate(String value, LocalDate fallback) {
        if (value == null || value.isBlank()) return fallback;
        try { return LocalDate.parse(value); }
        catch (java.time.format.DateTimeParseException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "date must use yyyy-MM-dd");
        }
    }

    private static Map<String, Object> rejectUntrustedReview(Authentication authentication) {
        LearningHttpPrincipals.require(authentication, "learning.review.write");
        throw new ResponseStatusException(HttpStatus.CONFLICT, "UNTRUSTED_REVIEW_EVIDENCE");
    }

    private static Map<String, Object> srsView(Map<String, Object> row) {
        Map<String, Object> result = new LinkedHashMap<>();
        String itemId = text(row.get("item_id"));
        result.put("itemId", itemId); result.put("item", Map.of("itemType", "VOCAB", "itemId", itemId, "vocabularyId", itemId));
        result.put("itemType", "VOCAB"); result.put("snapshotId", B25_SRS_SNAPSHOT_ID);
        result.put("snapshotItemId", B25_SRS_SNAPSHOT_ITEM_ID); result.put("contentVersionId", B25_CONTENT_VERSION_ID);
        result.put("stage", row.get("stage")); result.put("masteryStatus", row.get("stage"));
        result.put("dueAt", row.get("due_at")); result.put("intervalDays", number(row.get("interval_days")));
        result.put("easeFactor", row.get("ease_factor")); result.put("reviewCount", number(row.get("review_count")));
        result.put("stateVersion", number(row.get("review_count")));
        result.put("dueLocalDate", row.get("due_at"));
        result.put("delayedVerifyStage", "NONE");
        result.put("riskBand", "NEW".equals(row.get("stage")) ? "MEDIUM" : "LOW");
        result.put("verificationStatus", "UNVERIFIED_LEGACY_REVIEW");
        return result;
    }

    private static Map<String, Object> libraryView(Map<String, Object> row) {
        if (row == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "library entry not found");
        String type = text(row.get("item_type"));
        String itemId = text(row.get("item_id"));
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("itemType", type);
        if ("VOCAB".equals(type)) item.put("vocabId", itemId);
        if ("CHUNK".equals(type)) item.put("chunkId", itemId);
        if ("EXPRESSION".equals(type)) item.put("expressionId", itemId);
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("entryId", row.get("entry_id"));
        view.put("item", item);
        view.put("collectionStatus", row.get("collection_status"));
        view.put("sourceType", row.get("source_type"));
        view.put("createdAt", row.get("created_at"));
        view.put("updatedAt", row.get("updated_at"));
        return view;
    }

    private static boolean dueRangeMatches(Map<String, Object> item, String raw) {
        String range = raw.toUpperCase(java.util.Locale.ROOT);
        Object due = item.get("dueAt");
        if (!(due instanceof java.sql.Timestamp timestamp)) return false;
        java.time.Instant instant = timestamp.toInstant();
        java.time.Instant now = java.time.Instant.now();
        return switch (range) {
            case "TODAY" -> instant.isBefore(now.plus(1, ChronoUnit.DAYS));
            case "OVERDUE" -> instant.isBefore(now);
            case "UPCOMING" -> !instant.isBefore(now);
            case "AT_RISK" -> "HIGH".equals(text(item.get("riskBand")));
            default -> false;
        };
    }

    private static String itemId(Map<String, Object> body) {
        Object item = body.get("item");
        if (item instanceof Map<?, ?> values) {
            Object value = values.get("itemId");
            if (value == null) value = values.get("vocabularyId");
            if (value == null) value = values.get("vocabId");
            if (value == null) value = values.get("chunkId");
            if (value == null) value = values.get("expressionId");
            if (value != null) return text(value);
        }
        for (String key : List.of("vocabId", "chunkId", "expressionId", "itemId")) {
            if (body.get(key) != null) return text(body.get(key));
        }
        return "";
    }

    private Map<String, Object> expressionRow(String subject, long expressionId) {
        if (expressionId < 1) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "expressionId must be positive");
        }
        Map<String, Object> row = one("""
                SELECT expression_id, source_type, source_ref, source_content_version,
                       sentence_text, translation_cn, selected_text, want_to_say, status,
                       private_note, created_at, updated_at
                  FROM b2_learner_expression
                 WHERE expression_id = ? AND tenant_id = ? AND principal_id = ?
                """, expressionId, TENANT, subject);
        if (row == null || "DELETED".equals(text(row.get("status")))) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "expression not found");
        }
        return row;
    }

    private Map<String, Object> expressionRowByKey(String subject, String key) {
        return one("""
                SELECT expression_id, source_type, source_ref, source_content_version,
                       sentence_text, translation_cn, selected_text, want_to_say, status,
                       private_note, created_at, updated_at
                  FROM b2_learner_expression
                 WHERE tenant_id = ? AND principal_id = ? AND create_idempotency_key = ?
                """, TENANT, subject, key);
    }

    private static Map<String, Object> expressionView(Map<String, Object> row) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("expressionId", row.get("expression_id"));
        result.put("sourceType", row.get("source_type"));
        result.put("sourceRef", row.get("source_ref"));
        result.put("sourceContentVersion", row.get("source_content_version"));
        result.put("sentenceText", row.get("sentence_text"));
        result.put("translationCn", row.get("translation_cn"));
        result.put("selectedText", row.get("selected_text"));
        result.put("wantToSay", Boolean.TRUE.equals(row.get("want_to_say")) || number(row.get("want_to_say")) == 1);
        result.put("tags", List.of());
        result.put("status", row.get("status"));
        result.put("createdAt", row.get("created_at"));
        result.put("updatedAt", row.get("updated_at"));
        return result;
    }

    private static Map<String, Object> expressionResponse(Map<String, Object> row) {
        return expressionResponse(row, false);
    }

    private static Map<String, Object> expressionResponse(Map<String, Object> row, boolean replayed) {
        Map<String, Object> expression = expressionView(row);
        Map<String, Object> back = new LinkedHashMap<>();
        back.put("meaningCn", row.get("translation_cn"));
        back.put("definitionEn", null);
        back.put("partOfSpeech", null);
        Map<String, Object> example = new LinkedHashMap<>();
        example.put("sentence", row.get("sentence_text"));
        example.put("translation", row.get("translation_cn"));
        back.put("examples", List.of(example));
        back.put("collocations", List.of());
        back.put("answerAvailable", true);
        expression.put("back", back);
        expression.put("source", "mysql");
        Map<String, Object> data = new LinkedHashMap<>();
        data.putAll(expression);
        data.put("replayed", replayed);
        return Map.of("source", "mysql", "data", data);
    }

    private static Map<String, Object> pageEnvelope(Map<String, Object> data) {
        Map<String, Object> meta = new LinkedHashMap<>();
        meta.put("hasMore", false);
        meta.put("nextCursor", null);
        return Map.of("source", "mysql", "data", data, "meta", meta);
    }

    private static boolean expressionSource(String value) {
        return switch (value) {
            case "READING", "LISTENING", "SCENARIO", "VOCAB_EXAMPLE" -> true;
            default -> false;
        };
    }

    private static String requiredHeader(String value, String name) {
        if (value == null || value.isBlank() || value.length() > 192) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, name + " is required");
        }
        return value.trim();
    }

    private static String nullableText(Object value, int maxLength) {
        if (value == null) return null;
        String result = text(value);
        if (result.length() > maxLength) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "text field is too long");
        }
        return result.isBlank() ? null : result;
    }

    private static int optionalBoundedInteger(Object value, int minimum, int maximum, String name) {
        if (value == null) return -1;
        return boundedInteger(value, minimum, maximum, name);
    }

    private Map<String, Object> one(String sql, Object... args) { List<Map<String, Object>> rows = jdbc.queryForList(sql, args); return rows.isEmpty() ? null : rows.get(0); }
    private static Map<String, Object> continueView(Map<String, Object> row) {
        Map<String, Object> view = new LinkedHashMap<>();
        view.put("hasContext", true);
        view.put("empty", false);
        view.put("moduleId", row.get("module_id"));
        view.put("moduleLabel", row.get("module_label"));
        view.put("lessonId", row.get("lesson_id"));
        view.put("lessonTitle", row.get("lesson_title"));
        view.put("stepIndex", number(row.get("step_index")));
        view.put("totalSteps", number(row.get("total_steps")));
        view.put("elapsedTimeMs", row.get("elapsed_time_ms"));
        view.put("status", row.get("status"));
        view.put("updatedAt", row.get("updated_at"));
        view.put("source", "mysql");
        return view;
    }
    private Principal principal(Authentication authentication, String permission) {
        return new Principal(LearningHttpPrincipals.require(authentication, permission).subject());
    }
    private static final long B25_SRS_SNAPSHOT_ID = 25001L;
    private static final long B25_SRS_SNAPSHOT_ITEM_ID = 25001L;
    private static final long B25_CONTENT_VERSION_ID = 25001L;

    private static String text(Object value) { return value instanceof String s ? s.trim() : value == null ? "" : String.valueOf(value).trim(); }
    private static int number(Object value) { return value instanceof Number n ? n.intValue() : 0; }

    private static final tools.jackson.databind.ObjectMapper JSON_READER = new tools.jackson.databind.ObjectMapper();

    /** Stored practice pointer, or null when the row predates refs or is unreadable. */
    private static Map<String, Object> practiceRef(Object raw) {
        if (!(raw instanceof String json) || json.isBlank()) return null;
        try {
            Object decoded = JSON_READER.readValue(json, Object.class);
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
        } catch (Exception ignored) {
            return null;
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object raw) {
        if (raw instanceof Map<?, ?> map) return (Map<String, Object>) map;
        if (raw == null) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                "stored plan input is missing");
        try {
            Object decoded = JSON_READER.readValue(String.valueOf(raw), Object.class);
            if (decoded instanceof Map<?, ?> map) return (Map<String, Object>) map;
        } catch (Exception ignored) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "stored plan input is unreadable");
        }
        throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                "stored plan input is unreadable");
    }
    private static String required(Map<String, Object> body, String name, int maxLength) {
        String value = text(body.get(name));
        if (value.isBlank() || value.length() > maxLength) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, name + " is required");
        }
        return value;
    }
    private static int boundedInteger(Object value, int minimum, int maximum, String name) {
        if (!(value instanceof Number number) || number.intValue() < minimum || number.intValue() > maximum) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, name + " is out of range");
        }
        return number.intValue();
    }
    private static long boundedLong(Object value, long minimum, long maximum, String name) {
        if (!(value instanceof Number number) || number.longValue() < minimum || number.longValue() > maximum) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, name + " is out of range");
        }
        return number.longValue();
    }
    private record Principal(String subject) {}
}
