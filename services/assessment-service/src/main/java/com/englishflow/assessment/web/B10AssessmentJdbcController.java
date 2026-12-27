package com.englishflow.assessment.web;

import com.englishflow.assessment.port.AssessmentOutboxRelayPort;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import com.englishflow.assessment.adapter.content.BankPracticeRuleProvider;
import com.englishflow.assessment.adapter.content.HttpProtectedContentSnapshotTransport;
import com.englishflow.assessment.adapter.jdbc.JdbcAssessmentMistakeList;
import com.englishflow.assessment.domain.AssessmentDomainException;
import com.englishflow.assessment.domain.AssessmentMistake;
import com.englishflow.assessment.domain.MistakeListPaging;
import com.englishflow.assessment.port.PlacementReviewPort;
import com.englishflow.assessment.port.PlacementRuleScorePort;
import com.englishflow.assessment.domain.AssessmentPrincipal;
import com.englishflow.assessment.domain.AttemptGuard;
import com.englishflow.assessment.domain.GrammarReadingPack;
import com.englishflow.assessment.domain.MistakeAdmission;
import com.englishflow.assessment.domain.PracticeCheckpoint;
import com.englishflow.assessment.domain.VariantRepair;
import com.englishflow.assessment.domain.PracticeCompletion;
import com.englishflow.assessment.domain.PracticeFeedback;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.regex.Pattern;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * B10 canonical assessment adapter backed only by assessment-service tables.
 * The controller intentionally exposes learner-safe content items and keeps
 * answer rules inside this service boundary.
 */
@RestController
@RequestMapping("/internal/v1/assessment")
@ConditionalOnProperty(prefix = "assessment.persistence", name = "enabled", havingValue = "true")
public class B10AssessmentJdbcController {
    private static final Logger log = LoggerFactory.getLogger(B10AssessmentJdbcController.class);
    private static final String TENANT = "platform";
    private static final String CONTENT_CODE = "course-b25-basics";
    private static final String SESSION_CREATE_OPERATION = "B10_SESSION_CREATE";
    private static final Pattern LOCAL_WORKBOOK = Pattern.compile("lab[.]practice[.]workbook[.][abc][12][.][1-9][0-9]?");
    private boolean localWorkbookResume;

    @org.springframework.beans.factory.annotation.Autowired
    void configureWorkbookResume(org.springframework.core.env.Environment environment) {
        localWorkbookResume = environment.matchesProfiles("local-real & !prod & !production")
                && environment.getProperty("assessment.protected-reading.enabled", Boolean.class, false);
    }
    private static final int READING_REPORT_LIMIT = 1000;
    private static final Pattern READING_ATTEMPT_ID = Pattern.compile("aatm_[a-f0-9]{32}");
    private static final long DEFAULT_CONTENT_VERSION = 25001L;
    private static final long CONTENT_EPOCH = 1L;
    private static final long SNAPSHOT_ID = 25001L;
    private static final String SNAPSHOT_HASH = "0000000000000000000000000000000000000000000000000000000000000001";

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final String contentBaseUrl;
    private final BankPracticeRuleProvider bankRules;
    private final PlacementRuleScorePort placementScores;
    private final HttpProtectedContentSnapshotTransport protectedContent;
    private final JdbcAssessmentMistakeList mistakeList;
    private final PlacementReviewPort bankReview;

    public B10AssessmentJdbcController(JdbcTemplate jdbc, ObjectMapper mapper, String contentBaseUrl) {
        this(jdbc, mapper, contentBaseUrl, null, null, (PlacementReviewPort) null);
    }

    public B10AssessmentJdbcController(JdbcTemplate jdbc, ObjectMapper mapper, String contentBaseUrl,
            PlacementRuleScorePort placementScores) {
        this(jdbc, mapper, contentBaseUrl, placementScores, null, (PlacementReviewPort) null);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public B10AssessmentJdbcController(JdbcTemplate jdbc, ObjectMapper mapper,
            @org.springframework.beans.factory.annotation.Value("${assessment.content.base-url:http://127.0.0.1:18089}") String contentBaseUrl,
            PlacementRuleScorePort placementScores,
            org.springframework.beans.factory.ObjectProvider<HttpProtectedContentSnapshotTransport> protectedContent,
            org.springframework.beans.factory.ObjectProvider<PlacementReviewPort> bankReview) {
        this(jdbc, mapper, contentBaseUrl, placementScores,
                protectedContent == null ? null : protectedContent.getIfAvailable(),
                bankReview == null ? null : bankReview.getIfAvailable());
    }

    B10AssessmentJdbcController(JdbcTemplate jdbc, ObjectMapper mapper, String contentBaseUrl,
            PlacementRuleScorePort placementScores, HttpProtectedContentSnapshotTransport protectedContent,
            PlacementReviewPort bankReview) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.contentBaseUrl = contentBaseUrl;
        this.bankRules = new BankPracticeRuleProvider(mapper, contentBaseUrl);
        this.placementScores = placementScores;
        this.protectedContent = protectedContent;
        this.mistakeList = new JdbcAssessmentMistakeList(jdbc);
        this.bankReview = bankReview;
    }

    @PostMapping("/sessions")
    @Transactional
    public Map<String, Object> createSession(
            Authentication authentication,
            @RequestBody Map<String, Object> body,
            @RequestHeader("Idempotency-Key") String idempotencyKey,
            @RequestHeader(value = "Authorization", required = false) String authorization) {
        Principal principal = principal(authentication, "assessment.session.write");
        requireKey(idempotencyKey);
        // B3 interaction loop: the client may name the gradable content it just
        // read (B3 stems carry a practiceRef). The name is validated against
        // the contract code pattern and resolved server-side; unknown or
        // rule-less content keeps the existing 410 behavior.
        String requestedCode = text(body.get("contentCode"), CONTENT_CODE);
        if (!requestedCode.matches("[a-z][a-z0-9._:-]{1,127}")) bad("contentCode is invalid");
        long contentVersionId = positiveLong(body.get("contentVersionId"), DEFAULT_CONTENT_VERSION);
        String mode = upperText(body.get("mode"), "PRACTICE");
        if (!List.of("PRACTICE", "REVIEW", "PLACEMENT", "MOCK").contains(mode)) {
            bad("unsupported assessment mode");
        }
        String requestDigest = sha256(json(canonicalValue(body)));
        Map<String, Object> existing = one("""
                SELECT * FROM b10_assessment_session
                 WHERE tenant_id = ? AND principal_id = ? AND idempotency_key = ?
                """, TENANT, principal.subject(), idempotencyKey);
        if (existing != null) {
            return replaySessionCreation(principal.subject(), idempotencyKey, requestDigest,
                    body, mode, requestedCode, contentVersionId, existing);
        }
        // A second open of the same learnable pin reuses the in-progress session.
        // A new idempotency key still stores that same receipt. Reuse happens
        // before the pack check so a session that already opened can finish.
        // A Learning assignment opens a separately bound session. Its exact key
        // is replayed above, even when another session uses the same content.
        boolean boundPractice = idempotencyKey.matches("learn_assign_[a-f0-9]{32}");
        // A single trial edition contains several skills and variants. Resolve its live
        // owner pin and exact requested item order before considering session reuse.
        boolean trial = requestedCode.startsWith("lab.practice.");
        Map<String, Object> open = boundPractice || trial ? null : one("""
                SELECT * FROM b10_assessment_session
                 WHERE tenant_id = ? AND principal_id = ? AND status = 'IN_PROGRESS'
                   AND content_code = ? AND content_version_id = ? AND mode = ?
                   AND LEFT(idempotency_key, 13) <> 'learn_assign_'
                 ORDER BY started_at
                 LIMIT 1
                """, TENANT, principal.subject(), requestedCode, contentVersionId, mode);
        if (open != null) {
            Map<String, Object> raced = claimSessionCreate(principal, idempotencyKey, requestDigest,
                    body, mode, requestedCode, contentVersionId);
            if (raced != null) return raced;
            return saveSessionReceipt(principal, idempotencyKey, envelope(sessionView(open)));
        }

        List<Map<String, Object>> rules = trial ? List.of() : rules(requestedCode, contentVersionId, body.get("itemIds"));
        BankPracticeRuleProvider.BankRules bank = null;
        if (rules.isEmpty() && BankPracticeRuleProvider.BANK_CONTENT_CODE.equals(requestedCode)) {
            bank = bankRules(requestedCode, contentVersionId, authorization);
            // The same requested-item filter as local rules: unknown item ids
            // fall through to the substitute/410 path instead of grading the
            // whole bank.
            if (bank != null) rules = filterByItemIds(bank.rows(), body.get("itemIds"));
        }
        // Local b25 rows and the placement bank stay on their own paths. A bank
        // miss must not fall through to the reading owner. Any other empty list
        // may fetch. Owner denial, conflict, unavailability, and transport
        // failure throw before the idempotency claim and before substitute.
        // NOT_FOUND alone keeps today's substitute-or-410 path. The protected
        // mark is snap_reading_ plus this stored version, not any canonical ref.
        long protectedEpoch = 0L;
        String protectedHash = null;
        String protectedRef = null;
        if (rules.isEmpty() && bank == null && !BankPracticeRuleProvider.BANK_CONTENT_CODE.equals(requestedCode)) {
            OwnerReading reading = openProtectedReading(requestedCode, contentVersionId);
            if (reading != null) {
                String mark = protectedReadingRef(contentVersionId);
                if (mark == null || !mark.equals(reading.snapshotId)
                        || reading.contentVersionId != contentVersionId
                        || !requestedCode.equals(reading.contentCode)
                        || reading.snapshotHash == null || reading.snapshotHash.isBlank()
                        || reading.contentEpoch < 0) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content pin does not match");
                }
                rules = protectedRuleRows(reading, body.get("itemIds"));
                protectedEpoch = reading.contentEpoch;
                protectedHash = reading.snapshotHash;
                protectedRef = mark;
            }
        }
        // Grammar is three items and reading is two. A short pack closes here,
        // before any idempotency claim and before the 7B substitute, so a
        // missing pack does not borrow another skill or stick a key.
        boolean namedItems = !valueList(body.get("itemIds")).isEmpty();
        if (requestedCode.startsWith("lab.practice.workbook.") && (!namedItems || rules.size()!=1)) {
            throw new ResponseStatusException(HttpStatus.GONE, "select a single workbook item");
        }
        if (trial && protectedRef == null) {
            throw new ResponseStatusException(HttpStatus.GONE, "assessment content is unavailable");
        }
        if (boundPractice && (rules.size() != 1 || !namedItems
                || (bank == null && protectedRef == null)
                || (bank != null && bank.ownerSnapshotRef() == null))) {
            throw new ResponseStatusException(HttpStatus.GONE, "assigned content pin is unavailable");
        }
        GrammarReadingPack.Selection pack = GrammarReadingPack.select(requestedCode, rules, namedItems);
        if (pack.closedMissing()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, GrammarReadingPack.CLOSED_MISSING);
        }
        rules = pack.rules();
        Map<String, Object> raced = claimSessionCreate(principal, idempotencyKey, requestDigest,
                body, mode, requestedCode, contentVersionId);
        if (raced != null) return raced;
        // An explicit workbook restart has its own key. Existing assignments,
        // graded attempts and other clients retain their original replay semantics.
        boolean independentWorkbook = localWorkbookResume && LOCAL_WORKBOOK.matcher(requestedCode).matches()
                && "PRACTICE".equals(mode) && "workbook-ordered".equals(body.get("clientSessionRef"))
                && idempotencyKey.startsWith("workbook-open-");
        if (trial && !boundPractice && !independentWorkbook) {
            var resumed = matchingTrialSession(principal.subject(), requestedCode, contentVersionId, mode,
                    protectedEpoch, protectedHash, rules);
            if (resumed != null) {
                return saveSessionReceipt(principal, idempotencyKey, envelope(sessionView(resumed)));
            }
        }
        // P1R decision 7B: assessment assembles the session pin. The requested pin
        // stays in content_*; when it has no rules, ask content-service for the
        // deterministic substitute and grade that instead of inventing content.
        // Without a substitute the original 410 stands.
        Long alternativeVersion = null;
        String alternativeCode = null;
        String alternativeReason = null;
        if (rules.isEmpty()) {
            SubstituteResolution substitute = resolveSubstitute(requestedCode, authorization);
            if (substitute != null) {
                List<Map<String, Object>> alt = rules(substitute.contentCode(), substitute.contentVersionId(), body.get("itemIds"));
                if (!alt.isEmpty()) {
                    rules = alt;
                    alternativeVersion = substitute.contentVersionId();
                    alternativeCode = substitute.contentCode();
                    alternativeReason = substitute.reasonCode();
                }
            }
        }
        if (rules.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.GONE, "assessment content is unavailable");
        }
        String sessionId = "asess_" + compactUuid();
        List<Map<String, Object>> items = rules.stream().map(this::learnerItem).toList();
        // Bank sessions keep the numeric snapshot_id and the sealed hash.
        // BIGINT cannot store the Content snap_ id, so that exact server token
        // goes in owner_snapshot_ref when it validates. It is never derived
        // from the numeric id. Default sessions keep the frozen B25 constants
        // and a null owner ref.
        long pinEpoch = protectedRef != null ? protectedEpoch : bank == null ? CONTENT_EPOCH : bank.contentEpoch();
        long pinSnapshotId = protectedRef != null ? contentVersionId : bank == null ? SNAPSHOT_ID : bank.contentVersionId();
        String pinSnapshotHash = protectedRef != null ? protectedHash : bank == null ? SNAPSHOT_HASH : bank.snapshotHash();
        String ownerSnapshotRef = protectedRef != null ? protectedRef
                : bank == null ? null
                : BankPracticeRuleProvider.canonicalOwnerSnapshotRef(bank.ownerSnapshotRef());
        jdbc.update("""
                INSERT INTO b10_assessment_session
                    (session_id, principal_id, tenant_id, mode, status, content_code,
                     content_version_id, alternative_content_version_id, alternative_content_code,
                     alternative_reason_code, content_epoch, snapshot_id, snapshot_hash,
                     items_json, answers_json, state_version, attempt_count,
                     idempotency_key, started_at, owner_snapshot_ref)
                VALUES (?, ?, ?, ?, 'IN_PROGRESS', ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', 1, 0, ?, CURRENT_TIMESTAMP(6), ?)
                """, sessionId, principal.subject(), TENANT, mode, requestedCode,
                contentVersionId, alternativeVersion, alternativeCode, alternativeReason,
                pinEpoch, pinSnapshotId, pinSnapshotHash,
                json(items), idempotencyKey, ownerSnapshotRef);
        Map<String, Object> response = envelope(sessionView(one(
                "SELECT * FROM b10_assessment_session WHERE session_id = ?", sessionId)));
        return saveSessionReceipt(principal, idempotencyKey, response);
    }

    private Map<String, Object> saveSessionReceipt(Principal principal, String idempotencyKey, Map<String, Object> response) {
        int saved = jdbc.update("""
                UPDATE assessment_idempotency SET response_json = ?
                 WHERE tenant_id = ? AND subject_id = ? AND operation = ? AND idempotency_key = ?
                """, json(response), TENANT, principal.subject(), SESSION_CREATE_OPERATION, idempotencyKey);
        if (saved != 1) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR,
                    "assessment session creation response was not saved");
        }
        return response;
    }

    private Map<String, Object> matchingTrialSession(String subject, String code, long version, String mode,
            long epoch, String snapshotHash, List<Map<String, Object>> rules) {
        List<String> requested = rules.stream().map(rule -> text(rule.get("item_id"))).toList();
        List<Map<String, Object>> candidates = jdbc.queryForList("""
                SELECT * FROM b10_assessment_session
                 WHERE tenant_id = ? AND principal_id = ? AND status = 'IN_PROGRESS'
                   AND content_code = ? AND content_version_id = ? AND mode = ?
                   AND content_epoch = ? AND snapshot_hash = ? AND owner_snapshot_ref = ?
                   AND LEFT(idempotency_key, 13) <> 'learn_assign_'
                 ORDER BY started_at DESC, session_id DESC LIMIT 100
                """, TENANT, subject, code, version, mode, epoch, snapshotHash, protectedReadingRef(version));
        for (var candidate : candidates) {
            var actual = objectList(learnerVisibleItems(candidate.get("items_json"))).stream()
                    .map(item -> String.valueOf(item.get("itemId"))).toList();
            if (actual.equals(requested)) return candidate;
        }
        return null;
    }

    /**
     * Claims the idempotency key. A null return means this caller owns the claim.
     * A map is the replay of a session that won the same key.
     */
    private Map<String, Object> claimSessionCreate(Principal principal, String idempotencyKey, String requestDigest,
            Map<String, Object> body, String mode, String requestedCode, long contentVersionId) {
        int claimed = jdbc.update("""
                INSERT IGNORE INTO assessment_idempotency
                    (tenant_id, subject_id, operation, idempotency_key, request_digest, response_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(6))
                """, TENANT, principal.subject(), SESSION_CREATE_OPERATION, idempotencyKey,
                requestDigest, json(Map.of("status", "IN_PROGRESS")));
        if (claimed != 0) return null;
        Map<String, Object> raced = one("""
                SELECT * FROM b10_assessment_session
                 WHERE tenant_id = ? AND principal_id = ? AND idempotency_key = ?
                 FOR UPDATE
                """, TENANT, principal.subject(), idempotencyKey);
        // A resumed session was inserted under its first key. Its later keys have only
        // a scoped, durable receipt. The digest still has to match the entire request.
        if (raced == null && requestedCode.startsWith("lab.practice.")) {
            return replaySessionCreation(principal.subject(), idempotencyKey, requestDigest,
                    body, mode, requestedCode, contentVersionId, Map.of());
        }
        if (raced == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "assessment session creation is still processing");
        }
        return replaySessionCreation(principal.subject(), idempotencyKey, requestDigest,
                body, mode, requestedCode, contentVersionId, raced);
    }

    private Map<String, Object> replaySessionCreation(String subject, String key, String requestDigest,
            Map<String, Object> body, String mode, String requestedCode, long contentVersionId, Map<String, Object> session) {
        // Duplicate INSERT IGNORE may hold a shared claim lock. Keep this a shared
        // current read so concurrent replays do not deadlock on a lock upgrade.
        Map<String, Object> claim = one("""
                SELECT request_digest, response_json FROM assessment_idempotency
                 WHERE tenant_id = ? AND subject_id = ? AND operation = ? AND idempotency_key = ?
                 FOR SHARE
                """, TENANT, subject, SESSION_CREATE_OPERATION, key);
        if (claim == null) {
            // V4 sessions have no request digest. Keep their normal replay path,
            // but refuse fields that cannot be checked against their saved pin.
            if (!Set.of("contentCode", "contentVersionId", "mode", "itemIds", "clientSessionRef")
                    .containsAll(body.keySet())
                    || !requestedCode.equals(text(session.get("content_code")))
                    || !mode.equals(text(session.get("mode")))
                    || contentVersionId != number(session.get("content_version_id"))
                    || body.containsKey("itemIds")
                    || body.containsKey("clientSessionRef")
                        && !key.equals(text(body.get("clientSessionRef")))) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "Idempotency-Key was reused with a different assessment session request");
            }
            return envelope(sessionView(session));
        }
        if (!requestDigest.equals(text(claim.get("request_digest")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Idempotency-Key was reused with a different assessment session request");
        }
        Object raw = claim.get("response_json");
        Object parsed = parseJson(raw instanceof byte[] bytes ? new String(bytes, StandardCharsets.UTF_8) : raw,
                Map.of());
        if (!(parsed instanceof Map<?, ?> response) || !response.containsKey("data")) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "assessment session creation is still processing");
        }
        @SuppressWarnings("unchecked")
        Map<String, Object> storedResponse = (Map<String, Object>) response;
        return storedResponse;
    }

    /** Owner-only resume references. A read cannot create or grade a practice.
     * Check the same live owner snapshot as a submission before reading history. */
    @GetMapping("/study-rounds/workbook-resume")
    public ResponseEntity<Map<String,Object>> workbookResume(Authentication authentication,
            @RequestParam("contentCode") String code, @RequestParam("contentVersionId") long version) {
        var owner = AssessmentHttpPrincipals.require(authentication, "assessment.session.read");
        if (!localWorkbookResume) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        if (!owner.hasPermission("content.read")) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        if (!LOCAL_WORKBOOK.matcher(code).matches() || version < 1 || version > 9007199254740991L) bad("invalid workbook");
        OwnerReading snapshot = loadProtectedForSubmit(version, code);
        if (!code.equals(snapshot.contentCode) || version != snapshot.contentVersionId
                || !protectedReadingRef(version).equals(snapshot.snapshotId) || snapshot.contentEpoch < 1
                || snapshot.snapshotHash == null || snapshot.snapshotHash.isBlank()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "workbook pin changed");
        }
        List<String> sessions = WorkbookResume.references(jdbc, mapper, owner, snapshot);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data", Map.of(
                "contentCode", code, "contentVersionId", version, "sessions", sessions)));
    }

    /** Only completed, single-item study submissions. No rule, snapshot or unrelated attempt data. */
    @GetMapping("/study-rounds")
    public Map<String, Object> studyRounds(Authentication authentication,
            @RequestParam(required = false) String submissionId) {
        Principal actor = principal(authentication, "assessment.session.read");
        if (submissionId != null && !submissionId.matches("sub_study-[A-Za-z0-9-]{1,96}")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid study receipt");
        }
        List<Map<String, Object>> receipts = jdbc.queryForList("""
                WITH scoped AS (
                  SELECT s.content_code, s.content_version_id, a.submission_id, a.attempt_id,
                         a.score_bucket, a.created_at,
                         JSON_UNQUOTE(JSON_EXTRACT(s.items_json, '$[0].itemId')) AS item_id,
                         JSON_UNQUOTE(JSON_EXTRACT(s.answers_json,
                            CONCAT('$."', JSON_UNQUOTE(JSON_EXTRACT(s.items_json, '$[0].itemId')), '"'))) AS option_id
                    FROM b10_assessment_attempt a
                    JOIN b10_assessment_session s ON s.session_id = a.session_id
                      AND s.principal_id = a.principal_id AND s.tenant_id = a.tenant_id
                   WHERE a.tenant_id = ? AND a.principal_id = ? AND a.status = 'ASSESSED'
                     AND s.status = 'ASSESSED' AND a.item_count = 1 AND JSON_LENGTH(s.items_json) = 1
                     AND s.mode IN ('PRACTICE','REVIEW') AND a.score_bucket IN ('FULL','ZERO')
                     AND REGEXP_LIKE(a.submission_id, '^sub_study-[A-Za-z0-9-]{1,96}$', 'c')
                     AND s.alternative_content_version_id IS NULL
                ), ranked AS (
                  SELECT scoped.*,
                         ROW_NUMBER() OVER (PARTITION BY content_code, content_version_id, item_id
                                            ORDER BY created_at, attempt_id) AS first_rank,
                         ROW_NUMBER() OVER (PARTITION BY content_code, content_version_id, item_id
                                            ORDER BY created_at DESC, attempt_id DESC) AS last_rank
                    FROM scoped
                )
                SELECT * FROM ranked
                 WHERE (? IS NULL AND (first_rank = 1 OR last_rank = 1))
                    OR BINARY submission_id = BINARY ?
                 ORDER BY created_at DESC, attempt_id DESC LIMIT 200
                """, TENANT, actor.subject(), submissionId, submissionId);
        List<Map<String, Object>> safe = new ArrayList<>();
        for (var row : receipts) {
            String selected = text(row.get("option_id"));
            long item = longValue(row.get("item_id"), 0L);
            if (!selected.matches("[A-Za-z0-9_.:-]{1,128}") || item <= 0) continue;
            safe.add(Map.of("contentCode", row.get("content_code"), "contentVersionId", row.get("content_version_id"),
                    "itemId", item, "scoreBucket", row.get("score_bucket"), "optionId", selected,
                    "attemptId", row.get("attempt_id"), "submissionId", row.get("submission_id"),
                    "first", longValue(row.get("first_rank"), 0L) == 1L));
        }
        return envelope(Map.of("items", safe));
    }

    @GetMapping("/sessions/{sessionId}")
    public Map<String, Object> readSession(Authentication authentication, @PathVariable String sessionId) {
        Principal principal = principal(authentication, "assessment.session.read");
        return envelope(sessionView(ownerSession(sessionId, principal.subject())));
    }

    @RequestMapping(path = "/sessions/{sessionId}/attempts/{attemptId}", method = {RequestMethod.PUT, RequestMethod.PATCH})
    public Map<String, Object> rejectAttemptRewrite(
            Authentication authentication,
            @PathVariable String sessionId,
            @PathVariable String attemptId) {
        principal(authentication, "assessment.session.write");
        throw new ResponseStatusException(HttpStatus.CONFLICT, AttemptGuard.ILLEGAL);
    }

    @PostMapping("/sessions/{sessionId}/attempts")
    @Transactional
    public Map<String, Object> submitAttempt(
            Authentication authentication,
            @PathVariable String sessionId,
            @RequestBody Map<String, Object> body,
            @RequestHeader("Idempotency-Key") String idempotencyKey,
            @RequestHeader(value = "X-Request-Id", required = false) String requestId,
            @RequestHeader(value = "X-Trace-Id", required = false) String traceId) {
        Principal principal = principal(authentication, "assessment.session.write");
        requireKey(idempotencyKey);
        if (AttemptGuard.rejectsMutation(body)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, AttemptGuard.ILLEGAL);
        }
        Map<String, Object> session = ownerSession(sessionId, principal.subject());
        String submissionId = text(body.get("submissionId"));
        if (submissionId.isBlank()) bad("submissionId is required");
        List<Map<String, Object>> submissions = objectList(body.get("items"));
        if (submissions.isEmpty()) bad("items is required");
        boolean workbook = text(session.get("content_code")).startsWith("lab.practice.workbook.");
        WorkbookChoice choice = workbook && WorkbookChoice.isFlat(body,submissions) ? WorkbookChoice.verify(body) : null;
        String submissionDigest = choice==null ? sha256(json(submissions)) : choice.digest();
        if (choice!=null) submissions=choice.submissions();
        String requestDigest = sha256(json(choice==null ? body : canonicalValue(body)));
        Map<String, Object> idempotentAttempt = claimAttemptIdempotency(principal.subject(), idempotencyKey, requestDigest);
        if (idempotentAttempt != null) {
            // The route is part of the command. Validate it on the stored row
            // so old receipts remain replayable without rewriting their digests.
            if (!sessionId.equals(text(idempotentAttempt.get("session_id")))) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "assessment key belongs to a different session");
            }
            return envelope(attemptView(idempotentAttempt));
        }
        Map<String, Object> duplicate = one("""
                SELECT * FROM b10_assessment_attempt
                 WHERE session_id = ? AND submission_id = ? AND principal_id = ?
                """, sessionId, submissionId, principal.subject());
        if (duplicate != null) {
            if (!submissionDigest.equals(text(duplicate.get("submission_digest")))) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "submissionId was reused with a different answer");
            }
            Map<String, Object> view = attemptView(duplicate);
            saveAttemptIdempotency(principal.subject(), idempotencyKey, requestDigest, text(duplicate.get("attempt_id")));
            return envelope(view);
        }
        boolean assignedPractice = text(session.get("idempotency_key")).matches("learn_assign_[a-f0-9]{32}");
        if (assignedPractice) {
            session = lockOwnerSession(sessionId, principal.subject());
            if (!"IN_PROGRESS".equals(session.get("status"))) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "assigned practice was already assessed");
            }
            if (submissions.size() != 1) bad("one answer is required for assigned practice");
            String selected = answerValue(submissions.getFirst().get("response"));
            List<Map<String, Object>> displayed = objectList(learnerVisibleItems(session.get("items_json")));
            if (displayed.size() != 1 || objectList(displayed.getFirst().get("options")).stream()
                    .noneMatch(option -> selected.equals(option.get("optionId")))) {
                bad("chosen option is outside the assigned item");
            }
        }
        long expectedStateVersion = positiveLong(body.get("expectedStateVersion"), 1L);
        long stateVersion = longValue(session.get("state_version"), 1L);
        if (expectedStateVersion != stateVersion) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "assessment state version is stale");
        }
        boolean protectedSession = protectedReadingSession(session);
        String gradingCode;
        long gradingVersion;
        List<Map<String, Object>> sessionRules;
        ObjectNode answers;
        List<SubmittedGrade> graded;
        List<String> allMistakes;
        if (protectedSession) {
            // Lock the owned row before the owner read and the conditional version
            // write. A later score or version failure throws, so this transaction
            // rolls the claim, attempt, answers, and receipt back together.
            session = lockOwnerSession(sessionId, principal.subject());
            if (!protectedReadingSession(session)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content pin does not match");
            }
            long lockedVersion = longValue(session.get("state_version"), 1L);
            if (expectedStateVersion != lockedVersion) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "assessment state version is stale");
            }
            gradingCode = text(session.get("content_code"), CONTENT_CODE);
            gradingVersion = longValue(session.get("content_version_id"), DEFAULT_CONTENT_VERSION);
            sessionRules = storedProtectedRules(session);
            answers = objectAnswers(session.get("answers_json"));
            Map<String, String> priorAnswers = readAnswers(answers);
            OwnerReading reading = loadProtectedForSubmit(gradingVersion, gradingCode);
            verifyProtectedPin(session, reading, sessionRules);
            List<ResolvedItem> resolved = resolveProtectedSubmissions(submissions, sessionRules);
            Set<String> currentIds = new LinkedHashSet<>();
            for (ResolvedItem item : resolved) currentIds.add(item.ruleItemId());
            Set<String> priorMistakes = priorProtectedMistakes(session, sessionRules, priorAnswers, currentIds);
            graded = scoreProtectedSubmissions(reading, protectedReadingRef(gradingVersion), resolved, priorAnswers, answers);
            allMistakes = protectedMistakes(sessionRules, graded, priorAnswers, priorMistakes);
        } else {
            // Grading follows the fulfilled substitute when the requested pin was
            // unavailable (P1R decision 7B); otherwise the requested pin itself.
            Object altVersion = session.get("alternative_content_version_id");
            Object altCode = session.get("alternative_content_code");
            gradingCode = altVersion == null ? text(session.get("content_code"), CONTENT_CODE) : text(altCode, CONTENT_CODE);
            gradingVersion = altVersion == null
                    ? longValue(session.get("content_version_id"), DEFAULT_CONTENT_VERSION)
                    : ((Number) altVersion).longValue();
            List<Map<String, Object>> rules = rules(gradingCode, gradingVersion, null);
            if (rules.isEmpty() && BankPracticeRuleProvider.BANK_CONTENT_CODE.equals(gradingCode)) {
                BankPracticeRuleProvider.BankRules bank = bankRules(gradingCode, gradingVersion, contextBearer());
                if (bank != null) {
                    if (assignedPractice
                            && (!bank.snapshotHash().equals(session.get("snapshot_hash"))
                                || bank.contentEpoch() != longValue(session.get("content_epoch"), -1L)
                                || !java.util.Objects.equals(bank.ownerSnapshotRef(), session.get("owner_snapshot_ref")))) {
                        throw new ResponseStatusException(HttpStatus.CONFLICT, "assigned content pin changed");
                    }
                    rules = bank.rows();
                }
            }
            // Grade only this session pin. Numeric ids and stable itemCode aliases
            // both resolve here. The same canonical rule twice, or an item outside
            // the pin, fails before any grade, attempt row, or outbox event.
            sessionRules = sessionRules(session, rules);
            List<ResolvedItem> resolved = resolveSubmissions(submissions, sessionRules);
            answers = objectAnswers(session.get("answers_json"));
            graded = gradeSubmissions(resolved, answers);
            Map<String, String> legacyAnswers = readAnswers(answers);
            Map<String, SubmittedGrade> gradedByRule = new LinkedHashMap<>();
            for (SubmittedGrade grade : graded) gradedByRule.put(grade.ruleItemId(), grade);
            allMistakes = new ArrayList<>();
            for (Map<String, Object> rule : sessionRules) {
                String ruleItemId = text(rule.get("item_id"));
                SubmittedGrade current = gradedByRule.get(ruleItemId);
                boolean itemCorrect = current != null
                        ? current.objectiveCorrect()
                        : gradeRule(rule, legacyAnswers.get(String.valueOf(numericItemId(ruleItemId))));
                if (!itemCorrect) allMistakes.add(ruleItemId);
            }
        }
        int scored = graded.size();
        int correct = 0;
        for (SubmittedGrade grade : graded) {
            if (grade.objectiveCorrect()) correct++;
        }
        int attemptVersion = (int) number(oneValue("SELECT COALESCE(MAX(attempt_version), 0) + 1 FROM b10_assessment_attempt WHERE session_id = ?", sessionId));
        String attemptId = "aatm_" + compactUuid();
        boolean exactPack = grammarReadingPack(session);
        String scoreBucket = exactPack
                ? GrammarReadingPack.score(correct, scored)
                : correct == scored ? "FULL" : correct == 0 ? "ZERO" : "PARTIAL";
        String reportId = "rpt_" + compactUuid();
        Map<String, String> answerMap = readAnswers(answers);
        int total = sessionRules.size();
        int totalCorrect = total - allMistakes.size();
        String totalScoreBucket = exactPack
                ? GrammarReadingPack.score(totalCorrect, total)
                : totalCorrect == total ? "FULL" : totalCorrect == 0 ? "ZERO" : "PARTIAL";
        jdbc.update("""
                INSERT INTO b10_assessment_attempt
                    (attempt_id, session_id, principal_id, tenant_id, attempt_version,
                     submission_id, status, item_count, submission_digest, score_bucket,
                     mistake_codes_json, report_id)
                VALUES (?, ?, ?, ?, ?, ?, 'ASSESSED', ?, ?, ?, ?, ?)
                """, attemptId, sessionId, principal.subject(), TENANT, attemptVersion,
                submissionId, scored, submissionDigest, scoreBucket, json(allMistakes), reportId);
        Map<String, Object> sessionForPin = session;
        jdbc.update("""
                INSERT INTO b10_assessment_report
                    (report_id, attempt_id, session_id, principal_id, tenant_id,
                     report_version, status, score_bucket, mistake_codes_json,
                     mastery_signal, pin_json, generated_at)
                VALUES (?, ?, ?, ?, ?, 1, 'READY', ?, ?, ?, ?, CURRENT_TIMESTAMP(6))
                """, reportId, attemptId, sessionId, principal.subject(), TENANT,
                totalScoreBucket, json(allMistakes), allMistakes.isEmpty() ? "MASTERED" : "RETRY",
                json(pin(sessionForPin)));
        // P1R decision 5A: emit canonical learning facts atomically with grading.
        // One assessment.item.assessed.v2 per item graded on this attempt, plus
        // one report-ready event, go to the durable outbox in the same transaction.
        // No raw answers, keys or rule text leave. Request and trace ids are
        // observability only: one canonical pair for this write, never an owner,
        // privilege, or dedupe fact.
        String eventRequestId = canonicalRequestId(requestId);
        String eventTraceId = canonicalTraceId(traceId);
        emitAssessedEvents(principal.subject(), session, gradingCode, gradingVersion,
                attemptId, reportId, eventRequestId, eventTraceId, graded, totalScoreBucket,
                total, totalCorrect, allMistakes.size());
        // M5-009: persist wrong-answer mistake facts so the D0/D1/D7 delay
        // machine and variant repair have durable state to drive. B10 items
        // are questions, so questionId mirrors itemId; the rule engine does
        // not classify errors, hence UNCLASSIFIED (its own term elsewhere).
        // allMistakes (not just submitted) so unanswered items count too.
        if (MistakeAdmission.entersBook(totalScoreBucket)) {
            recordMistakes(principal.subject(), allMistakes, answerMap, gradingCode, gradingVersion, attemptId,
                    eventRequestId, eventTraceId);
        }
        String nextStatus = allMistakes.isEmpty() || answerMap.size() >= total ? "ASSESSED" : "IN_PROGRESS";
        if (protectedSession) {
            int locked = jdbc.update("""
                    UPDATE b10_assessment_session
                       SET answers_json = ?, state_version = state_version + 1,
                           attempt_count = attempt_count + 1, last_attempt_id = ?, last_report_id = ?, status = ?,
                           updated_at = CURRENT_TIMESTAMP(6)
                     WHERE session_id = ? AND principal_id = ? AND tenant_id = ?
                       AND state_version = ?
                    """, json(answers), attemptId, reportId, nextStatus, sessionId, principal.subject(), TENANT,
                    expectedStateVersion);
            if (locked != 1) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "assessment state version is stale");
            }
        } else {
            jdbc.update("""
                    UPDATE b10_assessment_session
                       SET answers_json = ?, state_version = state_version + 1,
                           attempt_count = attempt_count + 1, last_attempt_id = ?, last_report_id = ?, status = ?,
                           updated_at = CURRENT_TIMESTAMP(6)
                     WHERE session_id = ? AND principal_id = ? AND tenant_id = ?
                    """, json(answers), attemptId, reportId, nextStatus, sessionId, principal.subject(), TENANT);
        }
        if ("ASSESSED".equals(nextStatus)) {
            Map<String, Object> completed = new LinkedHashMap<>();
            completed.put("sessionId", sessionId);
            completed.put("attemptId", attemptId);
            completed.put("scoreBucket", totalScoreBucket);
            completed.put("rewardVisible", PracticeCompletion.rewardVisible());
            appendOutbox(PracticeCompletion.EVENT, "learning.event.v1", 1,
                    "assessment_session", sessionId, principal.subject(), eventRequestId, eventTraceId,
                    PracticeCompletion.dedupeKey(sessionId), completed, Instant.now());
        }
        Map<String, Object> view = attemptView(one("SELECT * FROM b10_assessment_attempt WHERE attempt_id = ?", attemptId));
        saveAttemptIdempotency(principal.subject(), idempotencyKey, requestDigest, attemptId);
        return envelope(view);
    }

    /**
     * M5-009 variant-issuing + D0/D1/D7 delay machine, HTTP-wired.
     * Mistakes are server-derived facts from grading; the endpoints only move
     * them through verify/variant transitions. All writes are idempotent on
     * the caller's key via the shared attempt idempotency record.
     */
    @GetMapping("/mistakes")
    public Map<String, Object> listMistakes(Authentication authentication,
            @RequestParam(required = false) String cursor,
            @RequestParam(required = false) Integer pageSize,
            @RequestHeader(value = "X-Request-Id", required = false) String requestId,
            @RequestHeader(value = "X-Trace-Id", required = false) String traceId) {
        Principal principal = principal(authentication, "assessment.session.read");
        try {
            MistakeListPaging.Page<Map<String, Object>> page = mistakeList.page(TENANT, principal.subject(), cursor,
                    pageSize);
            List<Map<String, Object>> items = new ArrayList<>();
            for (Map<String, Object> row : page.items()) items.add(mistakeView(restoreMistake(row)));
            addQuestions(items, principal.subject());
            Map<String, Object> data = new LinkedHashMap<>();
            data.put("items", items);
            data.put("count", items.size());
            return cursorPage(data, page.hasMore(), page.nextCursor(), page.pageSize(), requestId, traceId);
        } catch (AssessmentDomainException invalid) {
            if ("ASM_CURSOR_INVALID".equals(invalid.code()) || "ASM_PAGE_SIZE_INVALID".equals(invalid.code())) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, invalid.getMessage(), invalid);
            }
            throw invalid;
        }
    }

    @PostMapping("/mistakes/{mistakeId}/verify")
    @Transactional
    public Map<String, Object> verifyMistake(
            Authentication authentication,
            @PathVariable long mistakeId,
            @RequestBody Map<String, Object> body,
            @RequestHeader("Idempotency-Key") String idempotencyKey) {
        Principal principal = principal(authentication, "assessment.session.write");
        requireKey(idempotencyKey);
        boolean correct = "CORRECT".equals(upperText(body.get("outcome"), ""));
        if (!correct && !"WRONG".equals(upperText(body.get("outcome"), ""))) bad("outcome must be CORRECT or WRONG");
        String requestDigest = mistakeRequestDigest(mistakeId, body);
        Map<String, Object> replay = claimMistakeIdempotency(principal.subject(), "B10_MISTAKE_VERIFY",
                idempotencyKey, requestDigest);
        if (replay != null) return replay;
        AssessmentMistake mistake = ownedMistake(mistakeId, principal.subject());
        Instant now = Instant.now();
        try {
            if (correct) {
                switch (mistake.mistakeStatus()) {
                    case PENDING_RETRY, REOPENED -> mistake.markD0Corrected(now);
                    case DELAY_VERIFY_D1 -> mistake.markD1Passed(now);
                    case DELAY_VERIFY_D7 -> mistake.markD7Passed(now);
                    case MASTERED -> throw new ResponseStatusException(HttpStatus.CONFLICT, "mistake is already mastered");
                }
            } else {
                mistake.mergeWrong(now, mistake.errorCategory());
            }
        } catch (com.englishflow.assessment.domain.AssessmentDomainException state) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, state.getMessage());
        }
        saveMistake(mistake);
        Map<String, Object> response = envelope(mistakeView(mistake));
        saveMistakeIdempotency(principal.subject(), "B10_MISTAKE_VERIFY", idempotencyKey, response);
        return response;
    }

    @PostMapping("/mistakes/{mistakeId}/variant")
    @Transactional
    public Map<String, Object> issueVariant(
            Authentication authentication,
            @PathVariable long mistakeId,
            @RequestBody Map<String, Object> body,
            @RequestHeader("Idempotency-Key") String idempotencyKey) {
        Principal principal = principal(authentication, "assessment.session.write");
        requireKey(idempotencyKey);
        long variantItemId = positiveLong(body.get("variantItemId"), 0L);
        String requestDigest = mistakeRequestDigest(mistakeId, body);
        Map<String, Object> replay = claimMistakeIdempotency(principal.subject(), "B10_MISTAKE_VARIANT",
                idempotencyKey, requestDigest);
        if (replay != null) return replay;
        AssessmentMistake mistake = ownedMistake(mistakeId, principal.subject());
        if (!VariantRepair.linked(mistake.itemId(), variantItemId)) {
            Map<String, Object> missing = new LinkedHashMap<>(mistakeView(mistake));
            missing.put("variantStatus", VariantRepair.NO_VARIANT);
            missing.put("variantCopy", VariantRepair.NO_VARIANT_COPY);
            Map<String, Object> explained = envelope(missing);
            saveMistakeIdempotency(principal.subject(), "B10_MISTAKE_VARIANT", idempotencyKey, explained);
            return explained;
        }
        try {
            mistake.registerVariant(variantItemId, Instant.now());
        } catch (com.englishflow.assessment.domain.AssessmentDomainException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, invalid.getMessage());
        }
        saveMistake(mistake);
        Map<String, Object> response = envelope(mistakeView(mistake));
        saveMistakeIdempotency(principal.subject(), "B10_MISTAKE_VARIANT", idempotencyKey, response);
        return response;
    }

    private void recordMistakes(String subject, List<String> codes, Map<String, String> answerMap,
            String gradingCode, long gradingVersion, String sourceAttemptId, String requestId, String traceId) {
        String ruleVersion = (gradingCode + ":v" + gradingVersion).trim();
        if (ruleVersion.length() > 128) ruleVersion = ruleVersion.substring(0, 128);
        Instant now = Instant.now();
        for (String code : codes) {
            long itemId = numericItemId(code);
            if (itemId < 1) continue;
            Map<String, Object> row = one("SELECT * FROM assessment_mistake WHERE tenant_id = ? AND subject_id = ? AND item_id = ?",
                    TENANT, subject, itemId);
            AssessmentMistake mistake;
            if (row == null) {
                long nextId = number(oneValue("SELECT COALESCE(MAX(mistake_id), 0) + 1 FROM assessment_mistake"), 1L);
                mistake = new AssessmentMistake(nextId, AssessmentPrincipal.authenticated(subject, TENANT),
                        itemId, itemId, "UNCLASSIFIED", ruleVersion, sha256(answerMap.getOrDefault(code, "")), now);
                mistake.tagSourceAttempt(sourceAttemptId);
            } else {
                mistake = restoreMistake(row);
                if (mistake.hasSourceAttempt(sourceAttemptId)) continue;
                mistake.mergeWrong(now, mistake.errorCategory());
                mistake.tagSourceAttempt(sourceAttemptId);
            }
            saveMistake(mistake);
            Map<String, Object> admitted = MistakeAdmission.admittedFact(
                    mistake.mistakeId(), itemId, sourceAttemptId, gradingCode, mistake.errorCategory());
            appendOutbox(MistakeAdmission.EVENT, "learning.event.v1", 1,
                    "assessment_mistake", String.valueOf(mistake.mistakeId()), subject,
                    requestId, traceId,
                    MistakeAdmission.dedupeKey(sourceAttemptId, itemId), admitted, now);
        }
    }

    private AssessmentMistake ownedMistake(long mistakeId, String subject) {
        Map<String, Object> row = one("SELECT * FROM assessment_mistake WHERE mistake_id = ? AND tenant_id = ? AND subject_id = ? FOR UPDATE",
                mistakeId, TENANT, subject);
        if (row == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "assessment mistake is unavailable");
        return restoreMistake(row);
    }

    private AssessmentMistake restoreMistake(Map<String, Object> row) {
        try {
            return AssessmentMistake.restore(number(row.get("mistake_id")),
                    AssessmentPrincipal.authenticated(text(row.get("subject_id")), text(row.get("tenant_id"), TENANT)),
                    number(row.get("item_id")), number(row.get("question_id")), text(row.get("error_category")),
                    text(row.get("rule_version")), text(row.get("answer_hash")), number(row.get("wrong_count"), 1),
                    AssessmentMistake.MistakeStatus.valueOf(text(row.get("mistake_status"))),
                    AssessmentMistake.MasteryStatus.valueOf(text(row.get("mastery_status"))),
                    instantOf(row.get("first_error_at")), instantOf(row.get("last_error_at")), instantOf(row.get("next_action_at")),
                    readTrace(text(row.get("reason_trace_json"))));
        } catch (com.englishflow.assessment.domain.AssessmentDomainException corrupt) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "stored mistake fact is unreadable");
        }
    }

    private void saveMistake(AssessmentMistake mistake) {
        jdbc.update("""
                INSERT INTO assessment_mistake
                    (mistake_id, subject_id, tenant_id, item_id, question_id, error_category, rule_version, answer_hash,
                     wrong_count, mistake_status, mastery_status, first_error_at, last_error_at, next_action_at, reason_trace_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE answer_hash = VALUES(answer_hash), wrong_count = VALUES(wrong_count),
                    mistake_status = VALUES(mistake_status), mastery_status = VALUES(mastery_status),
                    last_error_at = VALUES(last_error_at), next_action_at = VALUES(next_action_at),
                    reason_trace_json = VALUES(reason_trace_json)
                """, mistake.mistakeId(), mistake.ownerSubjectId(), mistake.tenantId(), mistake.itemId(), mistake.questionId(),
                mistake.errorCategory(), mistake.ruleVersion(), mistake.answerHash(), mistake.wrongCount(),
                mistake.mistakeStatus().name(), mistake.masteryStatus().name(),
                Timestamp.from(mistake.firstErrorAt()), Timestamp.from(mistake.lastErrorAt()), Timestamp.from(mistake.nextActionAt()),
                json(mistake.reasonTrace()));
    }

    private Map<String, Object> mistakeView(AssessmentMistake mistake) {
        Map<String, Object> view = new LinkedHashMap<>(mistake.learnerView());
        view.put("tenantId", mistake.tenantId());
        view.put("scoreBucket", "ZERO");
        view.put("contentCode", contentCode(mistake.ruleVersion()));
        String sourceAttemptId = sourceAttempt(mistake);
        if (!sourceAttemptId.isBlank()) view.put("sourceAttemptId", sourceAttemptId);
        if (mistake.mistakeStatus() == AssessmentMistake.MistakeStatus.MASTERED) {
            view.put("closureCopy", VariantRepair.PASSED);
        }
        return view;
    }

    /** Adds the question the learner answered wrong, read from the learner's own session. */
    private void addQuestions(List<Map<String, Object>> mistakes, String subject) {
        List<String> attempts = mistakes.stream().map(view -> text(view.get("sourceAttemptId")))
                .filter(id -> !id.isBlank()).distinct().toList();
        if (attempts.isEmpty()) return;
        List<Object> values = new ArrayList<>(List.of(subject, TENANT));
        values.addAll(attempts);
        record SourceQuestion(Map<?, ?> question, String code, long version) {}
        Map<String, SourceQuestion> questions = new java.util.HashMap<>();
        for (Map<String, Object> row : jdbc.queryForList("""
                SELECT a.attempt_id, s.items_json, s.content_code,
                       CASE WHEN a.status = 'ASSESSED' AND a.score_bucket = 'ZERO'
                                  AND s.alternative_content_version_id IS NULL
                            THEN s.content_version_id END AS source_version
                  FROM b10_assessment_attempt a
                  JOIN b10_assessment_session s ON s.session_id = a.session_id
                   AND s.tenant_id = a.tenant_id AND s.principal_id = a.principal_id
                 WHERE a.principal_id = ? AND a.tenant_id = ? AND a.attempt_id IN (%s)
                """.formatted(String.join(",", java.util.Collections.nCopies(attempts.size(), "?"))), values.toArray())) {
            for (Object entry : (List<?>) learnerVisibleItems(row.get("items_json"))) {
                Map<?, ?> question = (Map<?, ?>) entry;
                questions.put(row.get("attempt_id") + "|" + text(question.get("itemId")),
                        new SourceQuestion(question, text(row.get("content_code")), number(row.get("source_version"), 0)));
            }
        }
        for (Map<String, Object> view : mistakes) {
            SourceQuestion source = questions.get(view.get("sourceAttemptId") + "|" + text(view.get("itemId")));
            if (source == null) continue;
            Map<?, ?> question = source.question();
            if (source.version() > 0 && source.code().equals(view.get("contentCode"))) {
                view.put("contentVersionId", source.version());
            }
            if (!text(question.get("stem")).isBlank()) view.put("stem", question.get("stem"));
            if (!text(question.get("itemType")).isBlank()) view.put("itemType", question.get("itemType"));
        }
    }

    private static String contentCode(String ruleVersion) {
        if (ruleVersion == null || ruleVersion.isBlank()) return "";
        int marker = ruleVersion.lastIndexOf(":v");
        return marker > 0 ? ruleVersion.substring(0, marker) : ruleVersion;
    }

    private static String sourceAttempt(AssessmentMistake mistake) {
        String found = "";
        for (Map<String, Object> trace : mistake.reasonTrace()) {
            Object value = trace.get("sourceAttemptId");
            if (value != null && !String.valueOf(value).isBlank()) found = String.valueOf(value).trim();
        }
        return found;
    }

    private static Instant instantOf(Object value) {
        if (value instanceof Timestamp timestamp) return timestamp.toInstant();
        if (value instanceof java.time.LocalDateTime localDateTime) {
            return localDateTime.toInstant(java.time.ZoneOffset.UTC);
        }
        return Instant.parse(String.valueOf(value));
    }

    /**
     * Pin time is persisted {@code started_at}. Conversion is {@link #instantOf}: a Timestamp
     * keeps its instant, a zone-less LocalDateTime uses that UTC owner convention, and an ISO
     * instant string parses as itself. Full local compose and the current probes set
     * {@code serverTimezone=UTC}; an arbitrary deployment URL is not assumed. Missing or
     * malformed values fail closed.
     */
    private static Instant pinInstant(Object value) {
        if (value == null) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "assessment pin time is unavailable");
        }
        try {
            return instantOf(value);
        } catch (java.time.DateTimeException invalid) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "assessment pin time is unavailable", invalid);
        }
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> readTrace(String raw) {
        if (raw == null || raw.isBlank()) return List.of();
        try {
            Object parsed = mapper.readValue(raw, Object.class);
            if (parsed instanceof List<?> list) return (List<Map<String, Object>>) list;
            return List.of();
        } catch (JacksonException exception) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "stored mistake fact is unreadable");
        }
    }

    @PutMapping("/sessions/{sessionId}/attempts/{attemptId}/checkpoint")
    @Transactional
    public Map<String, Object> saveCheckpoint(
            Authentication authentication,
            @PathVariable String sessionId,
            @PathVariable String attemptId,
            @RequestBody Map<String, Object> body,
            @RequestHeader("Idempotency-Key") String idempotencyKey) {
        Principal principal = principal(authentication, "assessment.session.write");
        requireKey(idempotencyKey);
        Map<String, Object> checkpointSession = ownerSession(sessionId, principal.subject());
        if ("CONTENT_OFFLINE".equals(text(checkpointSession.get("alternative_reason_code")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, PracticeCheckpoint.OFFLINE_EXIT);
        }
        Map<String, Object> attempt = one("""
                SELECT * FROM b10_assessment_attempt
                 WHERE attempt_id = ? AND session_id = ? AND principal_id = ? AND tenant_id = ?
                """, attemptId, sessionId, principal.subject(), TENANT);
        if (attempt == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "assessment attempt not found");
        long version = positiveLong(body.get("checkpointVersion"), 1L);
        int receivedAnswers = jsonSize(checkpointSession.get("answers_json"), false);
        int cursor = PracticeCheckpoint.clampCursor(receivedAnswers, (int) Math.max(0L, longValue(body.get("itemCursor"), 0L)));
        String digest = text(body.get("checkpointDigest"));
        if (digest.isBlank()) bad("checkpointDigest is required");
        List<Object> completed = valueList(body.get("completedItemIds"));
        jdbc.update("""
                INSERT INTO b10_assessment_checkpoint
                    (attempt_id, session_id, principal_id, tenant_id, checkpoint_version,
                     item_cursor, completed_item_ids_json, checkpoint_digest, saved_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(6))
                ON DUPLICATE KEY UPDATE checkpoint_digest = VALUES(checkpoint_digest),
                    item_cursor = VALUES(item_cursor), completed_item_ids_json = VALUES(completed_item_ids_json)
                """, attemptId, sessionId, principal.subject(), TENANT, version,
                cursor, json(completed), digest);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("attemptId", attemptId);
        data.put("checkpointVersion", version);
        data.put("itemCursor", cursor);
        data.put("checkpointDigest", digest);
        data.put("savedAt", Instant.now().toString());
        return envelope(data);
    }

    /**
     * The stored report never changes. {@code include=review} adds the learner's choice, the
     * right option and the explanation beside it, once the whole practice is graded (ADR-0032).
     */
    @GetMapping("/reports/{reportId}")
    public Map<String, Object> readReport(Authentication authentication, @PathVariable String reportId,
            @RequestParam(value = "include", required = false) String include) {
        if (include != null && !"review".equals(include)) bad("assessment report include is invalid");
        Principal principal = principal(authentication, "assessment.session.read");
        Map<String, Object> row = one("""
                SELECT * FROM b10_assessment_report
                 WHERE report_id = ? AND principal_id = ? AND tenant_id = ?
                """, reportId, principal.subject(), TENANT);
        if (row == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "assessment report not found");
        Map<String, Object> view = reportView(row);
        if (include != null) {
            try {
                view.put("review", review(ownerSession(text(row.get("session_id")), principal.subject()), row));
            } catch (RuntimeException unreadable) {
                // A missing/withdrawn optional explanation must not destroy the owner's original report.
                // Never log the response body, choices or tokens.
                log.warn("Optional practice explanation unavailable ({})", unreadable.getClass().getSimpleName());
                view.put("review", Map.of("status", "UNAVAILABLE"));
            }
        }
        return envelope(view);
    }

    /** A content outage hides the explanation. It does not hide the report. */
    private Map<String, Object> review(Map<String, Object> session, Map<String, Object> report) {
        Map<String, Object> unavailable = Map.of("status", "UNAVAILABLE");
        if (session == null || !"ASSESSED".equals(session.get("status")) || !"READY".equals(report.get("status"))) {
            return unavailable;
        }
        Object altVersion = session.get("alternative_content_version_id");
        String code = text(session.get(altVersion == null ? "content_code" : "alternative_content_code"));
        Map<String, String> answers = readAnswers(objectAnswers(session.get("answers_json")));
        Map<Long, PlacementReviewPort.ItemReview> known;
        if (code.startsWith("lab.practice.")) {
            if (altVersion != null || protectedContent == null || !protectedReadingSession(session)
                    || !Set.of("PRACTICE", "REVIEW").contains(text(session.get("mode")))
                    || !text(report.get("report_id")).equals(session.get("last_report_id"))
                    || !text(report.get("attempt_id")).equals(session.get("last_attempt_id"))) return unavailable;
            Map<Long, String> digests = new LinkedHashMap<>();
            List<Map<String, Object>> stored = objectList(parseJson(session.get("items_json"), null));
            if (stored.isEmpty() || stored.size() != answers.size()) return unavailable;
            for (var question : stored) {
                long id = longValue(question.get("itemId"), 0L);
                String selected = answers.get(Long.toString(id));
                if (id <= 0 || selected == null || selected.isBlank()
                        || objectList(question.get("options")).stream().noneMatch(o -> selected.equals(o.get("optionId")))
                        || !(question.get("ruleDigest") instanceof String digest)
                        || digests.put(id, digest) != null) return unavailable;
            }
            known = protectedContent.completedReview(longValue(session.get("content_version_id"), 0L), code,
                    text(session.get("owner_snapshot_ref")), text(session.get("snapshot_hash")), digests);
        } else if (bankReview != null && BankPracticeRuleProvider.BANK_CONTENT_CODE.equals(code)) {
            known = bankReview.review(longValue(altVersion == null ? session.get("content_version_id") : altVersion, 0L));
        } else return unavailable;
        List<Map<String, Object>> items = new ArrayList<>();
        for (Object entry : (List<?>) learnerVisibleItems(session.get("items_json"))) {
            Map<?, ?> question = (Map<?, ?>) entry;
            String itemId = text(question.get("itemId"));
            String selected = answers.get(itemId);
            if (selected == null) continue;
            PlacementReviewPort.ItemReview answer = known.get(longValue(question.get("itemId"), 0L));
            if (answer == null || objectList(question.get("options")).stream()
                    .noneMatch(option -> answer.answerOptionId().equals(option.get("optionId")))) return unavailable;
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("itemId", question.get("itemId"));
            item.put("stem", question.get("stem"));
            item.put("options", question.get("options"));
            item.put("outcome", answer.answerOptionId().equals(selected) ? "FULL" : "ZERO");
            item.put("selectedOptionId", selected);
            item.put("answerOptionId", answer.answerOptionId());
            item.put("explanation", answer.explanation());
            items.add(item);
        }
        return items.isEmpty() ? unavailable : Map.of("status", "READY", "items", items);
    }

    /** Same-learner owner read for Learning's repair assignment. Never returns answers. */
    @GetMapping("/attempts/{attemptId}/learning-source")
    public Map<String, Object> readLearningSource(Authentication authentication, @PathVariable String attemptId) {
        Principal principal = principal(authentication, "assessment.session.read");
        Map<String, Object> row = one("""
                SELECT a.score_bucket, a.mistake_codes_json, s.content_code, s.content_version_id
                  FROM b10_assessment_attempt a
                  JOIN b10_assessment_session s ON s.session_id = a.session_id
                   AND s.tenant_id = a.tenant_id AND s.principal_id = a.principal_id
                 WHERE a.attempt_id = ? AND a.principal_id = ? AND a.tenant_id = ?
                   AND a.status = 'ASSESSED' AND s.alternative_content_version_id IS NULL
                """, attemptId, principal.subject(), TENANT);
        if (row == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "assessment source is unavailable");
        return envelope(Map.of("contentCode", row.get("content_code"), "contentVersionId", row.get("content_version_id"),
                "scoreBucket", row.get("score_bucket"), "mistakeCodes", parseJson(row.get("mistake_codes_json"), List.of())));
    }

    private Map<String, Object> sessionView(Map<String, Object> row) {
        if (row == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "assessment session not found");
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("sessionId", row.get("session_id"));
        data.put("status", row.get("status"));
        data.put("mode", row.get("mode"));
        data.put("pin", pin(row));
        boolean contentOffline = "CONTENT_OFFLINE".equals(text(row.get("alternative_reason_code")));
        PracticeCheckpoint.Resume resume = PracticeCheckpoint.resume(jsonSize(row.get("answers_json"), false), !contentOffline);
        data.put("items", resume.stopped() ? List.of() : learnerVisibleItems(row.get("items_json")));
        data.put("resumeIndex", resume.index());
        data.put("resumeCopy", resume.copy());
        data.put("contentOffline", resume.stopped());
        if (resume.stopped()) data.put("exitCopy", resume.copy());
        data.put("attemptCount", number(row.get("attempt_count")));
        data.put("stateVersion", number(row.get("state_version")));
        String lastAttemptId = text(row.get("last_attempt_id"));
        data.put("lastAttemptId", lastAttemptId.isBlank() ? null : lastAttemptId);
        data.put("startedAt", timestamp(row.get("started_at")));
        data.put("expiresAt", timestamp(row.get("expires_at")));
        String reportId = text(row.get("last_report_id"));
        if (!reportId.isBlank()) data.put("reportId", reportId);
        return data;
    }

    private Map<String, Object> attemptView(Map<String, Object> row) {
        if (row == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "assessment attempt not found");
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("attemptId", row.get("attempt_id"));
        data.put("sessionId", row.get("session_id"));
        data.put("attemptVersion", number(row.get("attempt_version")));
        data.put("status", row.get("status"));
        data.put("itemCount", number(row.get("item_count")));
        data.put("submissionDigest", row.get("submission_digest"));
        data.put("scoreBucket", row.get("score_bucket"));
        Map<String, Object> sessionRow = one("SELECT * FROM b10_assessment_session WHERE session_id = ?", row.get("session_id"));
        data.put("pin", pin(sessionRow));
        int received = jsonSize(sessionRow == null ? null : sessionRow.get("answers_json"), false);
        int total = jsonSize(sessionRow == null ? null : sessionRow.get("items_json"), true);
        if (total < 1) total = (int) number(row.get("item_count"));
        data.putAll(PracticeFeedback.of(text(row.get("score_bucket")), received, total).ordered());
        data.put("rewardVisible", PracticeCompletion.rewardVisible());
        data.put("assessmentVersion", "B10_RULES_2026_08_26");
        data.put("createdAt", timestamp(row.get("created_at")));
        data.put("assessedAt", timestamp(row.get("created_at")));
        String reportId = text(row.get("report_id"));
        if (!reportId.isBlank()) data.put("reportId", reportId);
        return data;
    }

    private Map<String, Object> reportView(Map<String, Object> row) {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("reportId", row.get("report_id"));
        data.put("attemptId", row.get("attempt_id"));
        data.put("reportVersion", number(row.get("report_version")));
        data.put("status", row.get("status"));
        data.put("scoreBucket", row.get("score_bucket"));
        data.put("mistakeCodes", parseJson(row.get("mistake_codes_json"), List.of()));
        data.put("masterySignal", row.get("mastery_signal"));
        data.put("pin", parseJson(row.get("pin_json"), Map.of()));
        data.put("generatedAt", timestamp(row.get("generated_at")));
        data.put("replayable", true);
        return data;
    }

    /**
     * Bank rules seam for the B3 practice loop. Overridable in tests; the
     * production path re-reads the sealed bank on every call and returns null
     * (keeping the caller's 410/404 behavior) on any failure.
     */
    BankPracticeRuleProvider.BankRules bankRules(String contentCode, long contentVersionId,
                                                 String authorization) {
        return bankRules.fetch(contentCode, contentVersionId, authorization);
    }

    private static String contextBearer() {
        org.springframework.security.core.Authentication authentication =
                org.springframework.security.core.context.SecurityContextHolder.getContext().getAuthentication();
        if (authentication instanceof org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken jwt
                && jwt.isAuthenticated() && jwt.getToken().getTokenValue() != null) {
            return "Bearer " + jwt.getToken().getTokenValue();
        }
        return null;
    }

    private List<Map<String, Object>> rules(String contentCode, long contentVersionId, Object requestedItemIds) {
        List<Map<String, Object>> rows = jdbc.queryForList("""
                SELECT item_id, content_version_id, prompt, options_json, dimension,
                       difficulty, answer_rule_json
                  FROM b25_assessment_item_rule
                 WHERE content_code = ? AND content_version_id = ? AND active = TRUE
                 ORDER BY item_id
                """, contentCode, contentVersionId);
        return filterByItemIds(rows, requestedItemIds);
    }

    private List<Map<String, Object>> sessionRules(Map<String, Object> session,
                                                     List<Map<String, Object>> rules) {
        Object raw = parseJson(session.get("items_json"), List.of());
        if (!(raw instanceof List<?> items) || items.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR,
                    "assessment session items are unreadable");
        }
        java.util.Set<String> keys = new java.util.HashSet<>();
        for (Object entry : items) {
            if (entry instanceof Map<?, ?> item) {
                keys.add(String.valueOf(item.get("itemId")));
                if (item.get("itemCode") != null) keys.add(String.valueOf(item.get("itemCode")));
            }
        }
        List<Map<String, Object>> scoped = rules.stream()
                .filter(rule -> keys.contains(String.valueOf(numericItemId(text(rule.get("item_id")))))
                        || keys.contains(text(rule.get("item_id"))))
                .toList();
        if (scoped.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR,
                    "assessment session items do not match their grading rules");
        }
        return scoped;
    }

    private static List<Map<String, Object>> filterByItemIds(List<Map<String, Object>> rows,
                                                             Object requestedItemIds) {
        List<Object> requested = valueList(requestedItemIds);
        if (requested.isEmpty()) return rows;
        return rows.stream().filter(row -> {
            long numeric = numericItemId(text(row.get("item_id")));
            String code = text(row.get("item_id"));
            return requested.stream().anyMatch(value -> String.valueOf(value).equals(String.valueOf(numeric)) || String.valueOf(value).equals(code));
        }).toList();
    }

    private Map<String, Object> learnerItem(Map<String, Object> row) {
        Map<String, Object> item = new LinkedHashMap<>();
        String code = text(row.get("item_id"));
        item.put("itemId", numericItemId(code));
        item.put("itemCode", code);
        item.put("itemType", itemType(row.get("dimension")));
        item.put("stem", text(row.get("prompt")));
        item.put("options", learnerOptions(row.get("options_json")));
        Object order = row.get("display_order");
        item.put("displayOrder", order instanceof Number number ? number.intValue() : 0);
        // Exact owner token. Trimming would store a different digest than the pin.
        if (row.get("rule_digest") instanceof String digest) item.put("ruleDigest", digest);
        return item;
    }

    /** Learner items never carry the owner digest. The stored session row keeps it. */
    private Object learnerVisibleItems(Object raw) {
        Object parsed = parseJson(raw, List.of());
        if (!(parsed instanceof List<?> list)) return List.of();
        List<Map<String, Object>> visible = new ArrayList<>();
        for (Object entry : list) {
            if (!(entry instanceof Map<?, ?> source)) continue;
            Map<String, Object> item = new LinkedHashMap<>();
            for (Map.Entry<?, ?> field : source.entrySet()) {
                if (!"ruleDigest".equals(String.valueOf(field.getKey()))) {
                    item.put(String.valueOf(field.getKey()), field.getValue());
                }
            }
            visible.add(item);
        }
        return visible;
    }

    private List<Map<String, Object>> learnerOptions(Object raw) {
        Object value = parseJson(raw, List.of());
        if (!(value instanceof List<?> list)) return List.of();
        return list.stream().filter(Map.class::isInstance).map(entry -> {
            @SuppressWarnings("unchecked") Map<String, Object> source = (Map<String, Object>) entry;
            Map<String, Object> option = new LinkedHashMap<>();
            option.put("optionId", lowerText(source.get("key"), lowerText(source.get("optionId"), "option")));
            option.put("label", text(source.get("text"), text(source.get("label"))));
            return option;
        }).toList();
    }

    private Map<String, Object> pin(Map<String, Object> row) {
        Map<String, Object> pin = new LinkedHashMap<>();
        pin.put("contentCode", text(row == null ? null : row.get("content_code"), CONTENT_CODE));
        pin.put("contentVersionId", number(row == null ? null : row.get("content_version_id"), DEFAULT_CONTENT_VERSION));
        pin.put("contentEpoch", number(row == null ? null : row.get("content_epoch"), CONTENT_EPOCH));
        pin.put("snapshotId", number(row == null ? null : row.get("snapshot_id"), SNAPSHOT_ID));
        pin.put("snapshotHash", text(row == null ? null : row.get("snapshot_hash"), SNAPSHOT_HASH));
        pin.put("pinStatus", "PINNED");
        pin.put("pinnedAt", pinInstant(row == null ? null : row.get("started_at")).toString());
        String pinnedCode = text(row == null ? null : row.get("content_code"), CONTENT_CODE);
        long pinnedVersion = number(row == null ? null : row.get("content_version_id"), DEFAULT_CONTENT_VERSION);
        pin.put("ruleVersion", AttemptGuard.pinnedRuleVersion(pinnedCode, pinnedVersion));
        Object altVersion = row == null ? null : row.get("alternative_content_version_id");
        if (altVersion != null) {
            pin.put("pinStatus", "SUBSTITUTED");
            pin.put("alternativeContentVersionId", ((Number) altVersion).longValue());
            pin.put("alternativeContentCode", text(row.get("alternative_content_code"), CONTENT_CODE));
            pin.put("alternativeReasonCode", text(row.get("alternative_reason_code"), "PIN_UNAVAILABLE"));
        }
        return pin;
    }

    /**
     * P1R decision 7B: assessment assembles the session pin by asking
     * content-service for the deterministic substitute. The learner's own JWT is
     * forwarded so content evaluates the same subject, tenant and rights. Any
     * failure or empty resolution degrades to null and the caller keeps 410 —
     * never invents content, never fails a healthy pin path.
     */
    private record SubstituteResolution(String contentCode, long contentVersionId, String reasonCode) {
    }

    private SubstituteResolution resolveSubstitute(String unavailableCode, String authorization) {
        try {
            if (authorization == null || authorization.isBlank()) return null;
            String url = contentBaseUrl.replaceAll("/$", "")
                    + "/api/v1/content/learner/substitute?code="
                    + java.net.URLEncoder.encode(unavailableCode, java.nio.charset.StandardCharsets.UTF_8)
                    + "&reason=PIN_UNAVAILABLE";
            java.net.http.HttpRequest request = java.net.http.HttpRequest.newBuilder()
                    .uri(java.net.URI.create(url))
                    .header("Accept", "application/json")
                    .header("Authorization", authorization.trim())
                    .GET()
                    .timeout(java.time.Duration.ofSeconds(5))
                    .build();
            java.net.http.HttpResponse<String> response = java.net.http.HttpClient.newHttpClient()
                    .send(request, java.net.http.HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200) return null;
            Map<String, Object> body = mapper.readValue(response.body(), Map.class);
            Object data = body.get("data");
            if (!(data instanceof Map<?, ?> dataMap)) return null;
            Object substitute = dataMap.get("substitute");
            if (!(substitute instanceof Map<?, ?> sub)) return null;
            Object code = sub.get("contentCode");
            Object version = sub.get("contentVersionId");
            if (code == null || !(version instanceof Number number)) return null;
            Object reason = dataMap.get("reasonCode");
            return new SubstituteResolution(String.valueOf(code), number.longValue(),
                    reason == null ? "PIN_UNAVAILABLE" : String.valueOf(reason));
        } catch (Exception ignored) {
            return null;
        }
    }

    static String assessedContentSnapshotId(Map<String, Object> session) {
        String ownerRef = BankPracticeRuleProvider.canonicalOwnerSnapshotRef(session.get("owner_snapshot_ref"));
        if (ownerRef != null) return ownerRef;
        return "snap_assessment_" + text(session.get("snapshot_id"), String.valueOf(SNAPSHOT_ID));
    }

    /**
     * One current submission, resolved to the session pin's canonical rule.
     * Numeric itemId and stable itemCode are aliases of {@code ruleItemId}.
     */
    private record ResolvedItem(Map<String, Object> rule, long itemId, String ruleItemId,
            Map<String, Object> submission) {
    }

    /**
     * The one grade for a submitted item. The event and the cumulative report
     * both read this result. A blank stays a miss and emits UNANSWERED (0/1, false, false).
     */
    private record SubmittedGrade(Map<String, Object> rule, String ruleItemId, String objectiveOutcome) {

        private static SubmittedGrade of(Map<String, Object> rule, String selected, boolean matches) {
            String ruleItemId = text(rule.get("item_id"));
            if (selected == null || selected.isBlank()) return new SubmittedGrade(rule, ruleItemId, "UNANSWERED");
            return new SubmittedGrade(rule, ruleItemId, matches ? "CORRECT_VERIFIED" : "INCORRECT");
        }

        private boolean objectiveCorrect() {
            return "CORRECT_VERIFIED".equals(objectiveOutcome);
        }

        private int objectiveNumerator() {
            return objectiveCorrect() ? 1 : 0;
        }

        private String reasonCode() {
            return switch (objectiveOutcome) {
                case "CORRECT_VERIFIED" -> "FULL_MATCH";
                case "UNANSWERED" -> "UNANSWERED";
                default -> "NO_MATCH";
            };
        }
    }

    private static List<ResolvedItem> resolveSubmissions(List<Map<String, Object>> submissions,
            List<Map<String, Object>> sessionRules) {
        Map<Long, Map<String, Object>> byNumeric = new LinkedHashMap<>();
        for (Map<String, Object> rule : sessionRules) {
            byNumeric.put(numericItemId(text(rule.get("item_id"))), rule);
        }
        Set<String> seen = new LinkedHashSet<>();
        List<ResolvedItem> resolved = new ArrayList<>();
        for (Map<String, Object> submission : submissions) {
            ResolvedItem item = resolveSubmission(submission, sessionRules, byNumeric);
            if (!seen.add(item.ruleItemId())) bad("assessment item was submitted more than once");
            resolved.add(item);
        }
        return resolved;
    }

    /**
     * P1-LIVE-010: FNV-64 item ids exceed the JS safe-integer range, so a positive
     * itemId that misses the pin can still match the stable itemCode. Lookup stays
     * inside session rules. An item outside this pin is unavailable.
     */
    private static ResolvedItem resolveSubmission(Map<String, Object> submission,
            List<Map<String, Object>> sessionRules, Map<Long, Map<String, Object>> byNumeric) {
        boolean itemIdPresent = submission.containsKey("itemId") && submission.get("itemId") != null
                && !String.valueOf(submission.get("itemId")).trim().isBlank();
        String itemCode = text(submission.get("itemCode"), "");
        if (!itemIdPresent && itemCode.isBlank()) bad("positive numeric value is required");
        Map<String, Object> rule = null;
        long itemId = 0L;
        if (itemIdPresent) {
            itemId = positiveLong(submission.get("itemId"), 0L);
            rule = byNumeric.get(itemId);
        }
        if (rule == null && !itemCode.isBlank()) {
            for (Map<String, Object> candidate : sessionRules) {
                if (text(candidate.get("item_id")).equals(itemCode)) {
                    rule = candidate;
                    itemId = numericItemId(itemCode);
                    break;
                }
            }
        }
        if (rule == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "assessment item is unavailable");
        }
        return new ResolvedItem(rule, itemId, text(rule.get("item_id")), submission);
    }

    private List<SubmittedGrade> gradeSubmissions(List<ResolvedItem> resolved, ObjectNode answers) {
        List<SubmittedGrade> graded = new ArrayList<>();
        for (ResolvedItem item : resolved) {
            String selected = answerValue(item.submission().get("response"));
            answers.put(String.valueOf(item.itemId()), selected);
            boolean matches = selected != null && !selected.isBlank() && gradeRule(item.rule(), selected);
            graded.add(SubmittedGrade.of(item.rule(), selected, matches));
        }
        return graded;
    }

    private void emitAssessedEvents(String subject, Map<String, Object> session, String gradingCode,
            long gradingVersion, String attemptId, String reportId, String requestId, String traceId,
            List<SubmittedGrade> graded, String totalScoreBucket,
            int total, int totalCorrect, int totalMistakes) {
        Instant now = Instant.now();
        String policyDigest = sha256("objective-assessment-v1");
        Map<String, Object> contentPin = new LinkedHashMap<>();
        contentPin.put("contentVersionId", gradingVersion);
        contentPin.put("contentEpoch", number(session.get("content_epoch"), CONTENT_EPOCH));
        contentPin.put("snapshotId", assessedContentSnapshotId(session));
        contentPin.put("snapshotHash", text(session.get("snapshot_hash"), SNAPSHOT_HASH));
        for (SubmittedGrade grade : graded) {
            Map<String, Object> rule = grade.rule();
            String ruleItemId = grade.ruleItemId();
            String itemAssessmentId = "aitm_" + compactUuid();
            String logical = "li_" + ruleItemId.replaceAll("[^A-Za-z0-9._:-]", "_");
            while (logical.length() < 11) logical = logical + "0";
            Map<String, Object> rulePin = new LinkedHashMap<>();
            rulePin.put("answerRuleSetVersion", "B10_RULES_2026_08_26");
            rulePin.put("answerRuleVersion", "v1");
            if (protectedReadingSession(session)) {
                Object rawDigest = rule.get("rule_digest");
                if (!(rawDigest instanceof String storedDigest) || storedDigest.isBlank()) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content outcome is inconsistent");
                }
                rulePin.put("ruleDigest", storedDigest);
            } else {
                rulePin.put("ruleDigest", sha256(json(rule.get("answer_rule_json"))));
            }
            rulePin.put("completionRuleVersion", "v1");
            rulePin.put("assessmentVersion", "B10_RULES_2026_08_26");
            Map<String, Object> reportPin = new LinkedHashMap<>();
            reportPin.put("reportId", reportId);
            reportPin.put("reportVersion", 1);
            reportPin.put("reportRuleVersion", "v1");
            reportPin.put("reportStatus", "READY");
            reportPin.put("reportDigest", sha256(reportId + totalScoreBucket));
            reportPin.put("asOf", now.toString());
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("tenantId", TENANT);
            payload.put("principalId", subject);
            payload.put("itemAssessmentId", itemAssessmentId);
            payload.put("attemptId", attemptId);
            payload.put("sessionId", text(session.get("session_id"), ""));
            payload.put("logicalItemId", logical);
            payload.put("contentPin", contentPin);
            payload.put("rulePin", rulePin);
            payload.put("reportPin", reportPin);
            payload.put("objectivePolicyPin", Map.of("practiceType", "OBJECTIVE_ASSESSMENT",
                    "objectiveExpected", true, "policyVersion", "v1", "policyDigest", policyDigest));
            payload.put("objectiveOutcome", grade.objectiveOutcome());
            payload.put("objectiveNumerator", grade.objectiveNumerator());
            payload.put("objectiveDenominator", 1);
            payload.put("objectiveCorrect", grade.objectiveCorrect());
            payload.put("guessSignal", false);
            payload.put("semanticErrorCategory", "UNCLASSIFIED");
            payload.put("mappingVersion", "v1");
            payload.put("verificationStage", "NONE");
            payload.put("reasonTrace", List.of(Map.of("ruleCode", "B10_SCORE", "ruleVersion", "v1",
                    "category", "UNCLASSIFIED", "reasonCode", grade.reasonCode(),
                    "evidenceRef", "attempt:" + attemptId)));
            payload.put("outcomeDigest", sha256(itemAssessmentId + grade.objectiveCorrect()));
            payload.put("assessmentFactWatermark", "b10." + text(session.get("session_id"), ""));
            payload.put("assessedAt", now.toString());
            appendOutbox("assessment.item.assessed.v2", "assessment.event.v2", 2,
                    "assessment_item", itemAssessmentId, subject, requestId, traceId,
                    attemptId + ":" + itemAssessmentId, payload, now);
        }
        Map<String, Object> reportPayload = new LinkedHashMap<>();
        reportPayload.put("tenantId", TENANT);
        reportPayload.put("principalId", subject);
        reportPayload.put("reportId", reportId);
        reportPayload.put("attemptId", attemptId);
        reportPayload.put("sessionId", text(session.get("session_id"), ""));
        reportPayload.put("contentCode", gradingCode);
        reportPayload.put("contentVersionId", gradingVersion);
        reportPayload.put("scoreBucket", totalScoreBucket);
        reportPayload.put("totalItems", total);
        reportPayload.put("totalCorrect", totalCorrect);
        reportPayload.put("totalMistakes", totalMistakes);
        reportPayload.put("completedAt", now.toString());
        appendOutbox("learning.report.ready.v1", "learning.event.v1", 1,
                "learning_report", reportId, subject, requestId, traceId,
                reportId, reportPayload, now);
    }

    private void appendOutbox(String eventName, String schema, int version, String aggregateType,
            String aggregateId, String subject, String requestId, String traceId,
            String dedupeKey, Map<String, Object> payload, Instant now) {
        String eventId = UUID.randomUUID().toString();
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("eventId", eventId);
        envelope.put("eventName", eventName);
        envelope.put("schema", schema);
        envelope.put("version", version);
        envelope.put("occurredAt", now.toString());
        envelope.put("aggregateType", aggregateType);
        envelope.put("aggregateId", aggregateId);
        envelope.put("actorId", subject);
        envelope.put("tenantId", TENANT);
        envelope.put("traceId", traceId);
        envelope.put("requestId", requestId);
        envelope.put("schemaVersion", schema);
        envelope.put("dedupeKey", dedupeKey);
        envelope.put("payload", payload);
        jdbc.update("""
                INSERT INTO assessment_outbox_event
                    (event_id, aggregate_id, event_name, schema_version, dedupe_key, payload_json,
                     status, attempt_count, available_at, created_at, occurred_at, request_id, trace_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE dedupe_key = VALUES(dedupe_key)
                """, eventId, aggregateId, eventName, schema, dedupeKey,
                json(envelope), AssessmentOutboxRelayPort.initialStatus(eventName),
                Timestamp.from(now), Timestamp.from(now), Timestamp.from(now), requestId, traceId);
    }

    private Map<String, Object> ownerSession(String sessionId, String subject) {        Map<String, Object> row = one("""
                SELECT * FROM b10_assessment_session
                 WHERE session_id = ? AND principal_id = ? AND tenant_id = ?
                """, sessionId, subject, TENANT);
        if (row == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "assessment session not found");
        return row;
    }

    /** Claim the generic durable idempotency fact before scoring so retries do not create another attempt. */
    private Map<String, Object> claimAttemptIdempotency(String subject, String key, String requestDigest) {
        String operation = "B10_ATTEMPT_SUBMIT";
        int inserted = jdbc.update("""
                INSERT IGNORE INTO assessment_idempotency
                    (tenant_id, subject_id, operation, idempotency_key, request_digest, response_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(6))
                """, TENANT, subject, operation, key, requestDigest, json(Map.of("status", "IN_PROGRESS")));
        if (inserted > 0) return null;
        Map<String, Object> existing = one("""
                SELECT request_digest, response_json FROM assessment_idempotency
                 WHERE tenant_id = ? AND subject_id = ? AND operation = ? AND idempotency_key = ?
                """, TENANT, subject, operation, key);
        if (existing == null) throw new ResponseStatusException(HttpStatus.CONFLICT, "assessment idempotency claim is unavailable");
        if (!requestDigest.equals(text(existing.get("request_digest")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Idempotency-Key was reused with a different assessment request");
        }
        String attemptId = storedAttemptId(existing.get("response_json"));
        if (attemptId.isBlank()) throw new ResponseStatusException(HttpStatus.CONFLICT, "assessment attempt is still being processed");
        Map<String, Object> attempt = one("""
                SELECT * FROM b10_assessment_attempt
                 WHERE attempt_id = ? AND principal_id = ? AND tenant_id = ?
                """, attemptId, subject, TENANT);
        if (attempt == null) throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "assessment idempotency response is missing");
        return attempt;
    }

    private void saveAttemptIdempotency(String subject, String key, String requestDigest, String attemptId) {
        jdbc.update("""
                UPDATE assessment_idempotency SET request_digest = ?, response_json = ?
                 WHERE tenant_id = ? AND subject_id = ? AND operation = ? AND idempotency_key = ?
                """, requestDigest, json(Map.of("attemptId", attemptId)), TENANT, subject, "B10_ATTEMPT_SUBMIT", key);
    }

    /** Claim, state update, and response snapshot commit in the same local transaction. */
    private Map<String, Object> claimMistakeIdempotency(String subject, String operation, String key,
                                                        String requestDigest) {
        int inserted = jdbc.update("""
                INSERT IGNORE INTO assessment_idempotency
                    (tenant_id, subject_id, operation, idempotency_key, request_digest, response_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(6))
                """, TENANT, subject, operation, key, requestDigest, json(Map.of("status", "IN_PROGRESS")));
        if (inserted > 0) return null;
        Map<String, Object> existing = one("""
                SELECT request_digest, response_json FROM assessment_idempotency
                 WHERE tenant_id = ? AND subject_id = ? AND operation = ? AND idempotency_key = ?
                """, TENANT, subject, operation, key);
        if (existing == null || !requestDigest.equals(text(existing.get("request_digest")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Idempotency-Key was reused with a different mistake request");
        }
        Object raw = existing.get("response_json");
        Object parsed = parseJson(raw instanceof byte[] bytes ? new String(bytes, StandardCharsets.UTF_8) : raw, null);
        if (!(parsed instanceof Map<?, ?> response) || !response.containsKey("data")) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "mistake request is still being processed");
        }
        @SuppressWarnings("unchecked")
        Map<String, Object> storedResponse = (Map<String, Object>) response;
        return storedResponse;
    }

    private void saveMistakeIdempotency(String subject, String operation, String key,
                                        Map<String, Object> response) {
        int updated = jdbc.update("""
                UPDATE assessment_idempotency SET response_json = ?
                 WHERE tenant_id = ? AND subject_id = ? AND operation = ? AND idempotency_key = ?
                """, json(response), TENANT, subject, operation, key);
        if (updated != 1) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "mistake idempotency response was not saved");
        }
    }

    private String mistakeRequestDigest(long mistakeId, Map<String, Object> body) {
        return sha256(mistakeId + "|" + json(canonicalValue(body)));
    }

    private Object canonicalValue(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> ordered = new TreeMap<>();
            map.forEach((key, child) -> ordered.put(String.valueOf(key), canonicalValue(child)));
            return ordered;
        }
        if (value instanceof List<?> list) return list.stream().map(this::canonicalValue).toList();
        return value;
    }

    private String storedAttemptId(Object raw) {
        try {
            JsonNode node = mapper.readTree(raw instanceof byte[] bytes ? new String(bytes, StandardCharsets.UTF_8) : String.valueOf(raw));
            return text(node.path("attemptId").asText());
        } catch (JacksonException exception) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "assessment idempotency response is invalid", exception);
        }
    }

    private ObjectNode objectAnswers(Object raw) {
        ObjectNode result = mapper.createObjectNode();
        Object parsed = parseJson(raw, Map.of());
        if (parsed instanceof Map<?, ?> map) {
            map.forEach((key, value) -> result.set(String.valueOf(key), mapper.valueToTree(value)));
        }
        return result;
    }

    private Map<String, String> readAnswers(ObjectNode answers) {
        Map<String, String> result = new LinkedHashMap<>();
        for (Map.Entry<String, JsonNode> entry : answers.properties()) result.put(entry.getKey(), entry.getValue().asText(""));
        return result;
    }

    private String answerValue(Object raw) {
        if (raw instanceof Map<?, ?> map) {
            if ("CHOICE".equals(map.get("responseType")) && map.containsKey("selectedOptionIds")) {
                if (map.get("selectedOptionIds") instanceof List<?> ids && ids.size() == 1
                        && ids.getFirst() instanceof String value && !value.isBlank()) {
                    return value;
                }
                bad("one option is required for a choice response");
            }
            Object keys = map.get("selectedOptionKeys");
            if (keys instanceof List<?> list && !list.isEmpty()) return text(list.getFirst());
            return text(map.get("selectedOptionKey"), text(map.get("selectedKey"), text(map.get("text"))));
        }
        return text(raw);
    }

    static String protectedReadingRef(long contentVersionId) {
        if (contentVersionId < 1) return null;
        String ref = "snap_reading_" + contentVersionId;
        if (ref.length() > 132 || !ref.matches("snap_[A-Za-z0-9._:-]{8,127}")) return null;
        return ref;
    }

    static boolean protectedReadingSession(Map<String, Object> session) {
        if (session == null) return false;
        String ref = protectedReadingRef(number(session.get("content_version_id"), -1L));
        Object stored = session.get("owner_snapshot_ref");
        return ref != null && stored instanceof String text && ref.equals(text);
    }

    /**
     * Owner reading seam, same shape as {@link #bankRules}. Null means the owner
     * dependency is absent and this route stays inactive. Tests override it.
     */
    OwnerReading protectedReading(long contentVersionId, String contentCode) {
        if (protectedContent == null) return null;
        HttpProtectedContentSnapshotTransport.Snapshot snapshot = protectedContent.fetch(contentVersionId, contentCode);
        List<OwnerItem> items = new ArrayList<>();
        for (HttpProtectedContentSnapshotTransport.Item item : snapshot.items()) {
            List<OwnerOption> options = new ArrayList<>();
            for (HttpProtectedContentSnapshotTransport.Option option : item.options()) {
                options.add(new OwnerOption(option.optionId(), option.label()));
            }
            items.add(new OwnerItem(item.itemId(), item.displayOrder(), item.stem(), options,
                    item.ruleDigest(), item.itemType()));
        }
        HttpProtectedContentSnapshotTransport.Pin pin = snapshot.pin();
        return new OwnerReading(pin.contentVersionId(), pin.contentCode(), pin.contentEpoch(),
                pin.snapshotId(), pin.snapshotHash(), items, snapshot);
    }

    /** One owner score. A null transport or snapshot fails closed and does not invent FULL or ZERO. */
    OwnerDecision scoreProtected(OwnerReading reading, long itemId, String selected) {
        if (protectedContent == null || reading == null || reading.snapshot == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "protected content snapshot transport is unavailable");
        }
        HttpProtectedContentSnapshotTransport.Decision decision = protectedContent.score(reading.snapshot, itemId, selected);
        String outcome = decision.outcome() == null ? "" : decision.outcome().name();
        return new OwnerDecision(decision.itemId(), decision.snapshotId(), decision.ruleDigest(), outcome);
    }

    private OwnerReading openProtectedReading(String contentCode, long contentVersionId) {
        try {
            return protectedReading(contentVersionId, contentCode);
        } catch (HttpProtectedContentSnapshotTransport.Refusal refusal) {
            if (refusal.kind() == HttpProtectedContentSnapshotTransport.Kind.NOT_FOUND) return null;
            throw protectedFailure(refusal);
        }
    }

    private OwnerReading loadProtectedForSubmit(long contentVersionId, String contentCode) {
        try {
            OwnerReading reading = protectedReading(contentVersionId, contentCode);
            if (reading == null) {
                throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                        "protected content snapshot transport is unavailable");
            }
            return reading;
        } catch (HttpProtectedContentSnapshotTransport.Refusal refusal) {
            throw protectedFailure(refusal);
        }
    }

    private static ResponseStatusException protectedFailure(HttpProtectedContentSnapshotTransport.Refusal refusal) {
        HttpStatus status = switch (refusal.kind()) {
            case DENIED -> HttpStatus.FORBIDDEN;
            case UNAVAILABLE, NOT_FOUND -> HttpStatus.GONE;
            case CONFLICT -> HttpStatus.CONFLICT;
            case TRANSIENT, INVALID -> HttpStatus.SERVICE_UNAVAILABLE;
        };
        return new ResponseStatusException(status, refusal.getMessage());
    }

    private List<Map<String, Object>> protectedRuleRows(OwnerReading reading, Object requestedItemIds) {
        Map<String, OwnerItem> byId = new LinkedHashMap<>();
        for (OwnerItem item : reading.items) {
            String key = Long.toString(item.itemId);
            if (item.itemId < 1 || item.ruleDigest == null || item.ruleDigest.isBlank() || byId.put(key, item) != null) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content pin does not match");
            }
        }
        List<OwnerItem> chosen = new ArrayList<>();
        List<Object> requested = valueList(requestedItemIds);
        if (requested.isEmpty()) {
            chosen.addAll(byId.values());
        } else {
            Set<String> seen = new LinkedHashSet<>();
            for (Object value : requested) {
                String key = String.valueOf(value).trim();
                OwnerItem item = byId.get(key);
                if (item == null || !seen.add(key)) {
                    throw new ResponseStatusException(HttpStatus.GONE, "assessment content is unavailable");
                }
                chosen.add(item);
            }
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        for (OwnerItem item : chosen) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("item_id", Long.toString(item.itemId));
            row.put("prompt", item.stem);
            row.put("dimension", item.itemType);
            row.put("display_order", item.displayOrder);
            row.put("rule_digest", item.ruleDigest);
            List<Map<String, Object>> options = new ArrayList<>();
            for (OwnerOption option : item.options) {
                Map<String, Object> view = new LinkedHashMap<>();
                view.put("optionId", option.optionId);
                view.put("label", option.label);
                options.add(view);
            }
            row.put("options_json", json(options));
            rows.add(row);
        }
        return rows;
    }

    private Map<String, Object> lockOwnerSession(String sessionId, String subject) {
        Map<String, Object> row = one("""
                SELECT * FROM b10_assessment_session
                 WHERE session_id = ? AND principal_id = ? AND tenant_id = ?
                 FOR UPDATE
                """, sessionId, subject, TENANT);
        if (row == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "assessment session not found");
        return row;
    }

    private List<Map<String, Object>> storedProtectedRules(Map<String, Object> session) {
        Object raw = parseJson(session.get("items_json"), null);
        if (!(raw instanceof List<?> items) || items.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content pin does not match");
        }
        List<Map<String, Object>> rules = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (Object entry : items) {
            if (!(entry instanceof Map<?, ?> item)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content pin does not match");
            }
            Object idValue = item.get("itemId");
            long itemId = idValue instanceof Number number ? number.longValue() : longValue(idValue, -1L);
            String digest = item.get("ruleDigest") instanceof String text ? text : "";
            String key = Long.toString(itemId);
            if (itemId < 1 || digest.isBlank() || !seen.add(key)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content pin does not match");
            }
            Map<String, Object> rule = new LinkedHashMap<>();
            rule.put("item_id", key);
            rule.put("rule_digest", digest);
            rule.put("dimension", item.get("itemType"));
            rule.put("prompt", item.get("stem"));
            rules.add(rule);
        }
        return rules;
    }

    private void verifyProtectedPin(Map<String, Object> session, OwnerReading reading, List<Map<String, Object>> rules) {
        long version = longValue(session.get("content_version_id"), -1L);
        String mark = protectedReadingRef(version);
        Object storedRef = session.get("owner_snapshot_ref");
        Object storedHash = session.get("snapshot_hash");
        if (reading == null || mark == null || !(storedRef instanceof String ref) || !mark.equals(ref)
                || !mark.equals(reading.snapshotId)
                || reading.contentVersionId != version
                || !text(session.get("content_code")).equals(reading.contentCode)
                || reading.contentEpoch != number(session.get("content_epoch"), -1L)
                || !(storedHash instanceof String hash) || !hash.equals(reading.snapshotHash)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content pin does not match");
        }
        Map<Long, OwnerItem> pinned = new LinkedHashMap<>();
        for (OwnerItem item : reading.items) {
            if (item.ruleDigest == null || pinned.put(item.itemId, item) != null) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content pin does not match");
            }
        }
        for (Map<String, Object> rule : rules) {
            long itemId = numericItemId(text(rule.get("item_id")));
            String stored = rule.get("rule_digest") instanceof String text ? text : "";
            OwnerItem authoritative = pinned.get(itemId);
            if (authoritative == null || !authoritative.ruleDigest.equals(stored)
                    || !authoritative.itemType.equals(rule.get("dimension"))) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content pin does not match");
            }
        }
    }

    private List<ResolvedItem> resolveProtectedSubmissions(List<Map<String, Object>> submissions,
            List<Map<String, Object>> sessionRules) {
        try {
            return resolveSubmissions(submissions, sessionRules);
        } catch (ResponseStatusException ex) {
            if (ex.getStatusCode().value() == HttpStatus.NOT_FOUND.value()) {
                throw new ResponseStatusException(HttpStatus.GONE, "assessment content is unavailable");
            }
            throw ex;
        }
    }

    private Set<String> priorProtectedMistakes(Map<String, Object> session, List<Map<String, Object>> rules,
            Map<String, String> priorAnswers, Set<String> currentItemIds) {
        long attemptCount = number(session.get("attempt_count"));
        if (attemptCount <= 0 && priorAnswers.isEmpty()) return Set.of();
        if (attemptCount <= 0 || priorAnswers.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content outcome is inconsistent");
        }
        Map<String, Object> attempt = one("""
                SELECT mistake_codes_json FROM b10_assessment_attempt
                 WHERE session_id = ? AND principal_id = ? AND tenant_id = ?
                 ORDER BY attempt_version DESC
                 LIMIT 1
                """, text(session.get("session_id")), text(session.get("principal_id")), TENANT);
        if (attempt == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content outcome is inconsistent");
        }
        Object parsed = parseJson(attempt.get("mistake_codes_json"), null);
        if (!(parsed instanceof List<?> list)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content outcome is inconsistent");
        }
        Set<String> sessionIds = new LinkedHashSet<>();
        for (Map<String, Object> rule : rules) sessionIds.add(text(rule.get("item_id")));
        Set<String> mistakes = new LinkedHashSet<>();
        for (Object value : list) {
            String code = text(value);
            if (code.isBlank() || !sessionIds.contains(code) || !mistakes.add(code)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content outcome is inconsistent");
            }
        }
        for (String itemId : sessionIds) {
            boolean answered = priorAnswers.containsKey(itemId);
            if (!answered && !mistakes.contains(itemId)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content outcome is inconsistent");
            }
            if (answered && currentItemIds.contains(itemId)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "protected assessment answer is already sealed");
            }
        }
        for (String answered : priorAnswers.keySet()) {
            if (!sessionIds.contains(answered)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content outcome is inconsistent");
            }
        }
        return mistakes;
    }

    private List<SubmittedGrade> scoreProtectedSubmissions(OwnerReading reading, String mark, List<ResolvedItem> resolved,
            Map<String, String> priorAnswers, ObjectNode answers) {
        if (mark == null || reading == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content pin does not match");
        }
        List<SubmittedGrade> graded = new ArrayList<>();
        for (ResolvedItem item : resolved) {
            String key = String.valueOf(item.itemId());
            if (priorAnswers.containsKey(key) || priorAnswers.containsKey(item.ruleItemId())) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "protected assessment answer is already sealed");
            }
            String selected = answerValue(item.submission().get("response"));
            if (selected == null || selected.isBlank()) {
                answers.put(key, "");
                graded.add(SubmittedGrade.of(item.rule(), selected, false));
                continue;
            }
            OwnerDecision decision;
            try {
                decision = scoreProtected(reading, item.itemId(), selected);
            } catch (HttpProtectedContentSnapshotTransport.Refusal refusal) {
                throw protectedFailure(refusal);
            }
            String storedDigest = item.rule().get("rule_digest") instanceof String text ? text : "";
            if (decision == null || decision.itemId != item.itemId()
                    || !storedDigest.equals(decision.ruleDigest)
                    || !mark.equals(decision.snapshotId)
                    || (!"FULL".equals(decision.outcome) && !"ZERO".equals(decision.outcome))) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "protected content outcome is inconsistent");
            }
            answers.put(key, selected);
            graded.add(SubmittedGrade.of(item.rule(), selected, "FULL".equals(decision.outcome)));
        }
        return graded;
    }

    private static List<String> protectedMistakes(List<Map<String, Object>> rules, List<SubmittedGrade> graded,
            Map<String, String> priorAnswers, Set<String> priorMistakes) {
        Map<String, SubmittedGrade> byId = new LinkedHashMap<>();
        for (SubmittedGrade grade : graded) byId.put(grade.ruleItemId(), grade);
        List<String> mistakes = new ArrayList<>();
        for (Map<String, Object> rule : rules) {
            String itemId = text(rule.get("item_id"));
            SubmittedGrade current = byId.get(itemId);
            if (current != null) {
                if (!current.objectiveCorrect()) mistakes.add(itemId);
                continue;
            }
            if (priorAnswers.containsKey(itemId)) {
                if (priorMistakes.contains(itemId)) mistakes.add(itemId);
                continue;
            }
            mistakes.add(itemId);
        }
        return mistakes;
    }

    /**
     * Local rules still match {@code answer}/{@code correctKey}. Bank rows
     * carry only {@code grader=PLACEMENT_SCORE}; the correct option stays in
     * content-service and is read by the service-token score port.
     */
    boolean gradeRule(Map<String, Object> rule, String selected) {
        JsonNode node = mapper.readTree(text(rule.get("answer_rule_json"), "{}"));
        if ("PLACEMENT_SCORE".equals(node.path("grader").asText())) {
            if (selected == null || selected.isBlank()) return false;
            if (placementScores == null) {
                throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                        "placement rule score requires a service token");
            }
            long itemId = numericItemId(text(rule.get("item_id")));
            return "FULL".equals(placementScores.score(itemId, selected).outcome());
        }
        return isCorrect(rule.get("answer_rule_json"), selected);
    }

    private boolean isCorrect(Object rawRule, String selected) {
        // P1-LIVE-010: unanswered items (partial submissions) score as mistakes,
        // never NullPointerException. The caller passes null when the answer map
        // has no entry for a rule item.
        if (selected == null || selected.isBlank()) return false;
        JsonNode rule = mapper.readTree(text(rawRule, "{}"));
        JsonNode accepted = rule.get("acceptedKeys");
        if (accepted != null && accepted.isArray()) for (JsonNode item : accepted) if (selected.equals(item.asText())) return true;
        return selected.equals(rule.path("answer").asText()) || selected.equals(rule.path("correctKey").asText());
    }

    private List<Map<String, Object>> objectList(Object value) {
        if (!(value instanceof List<?> list)) return List.of();
        return list.stream().filter(Map.class::isInstance).map(entry -> {
            @SuppressWarnings("unchecked") Map<String, Object> row = (Map<String, Object>) entry;
            return row;
        }).toList();
    }

    private static List<Object> valueList(Object value) { return value instanceof List<?> list ? new ArrayList<>(list) : List.of(); }

    private int jsonSize(Object raw, boolean list) {
        Object parsed = parseJson(raw, list ? List.of() : Map.of());
        if (list && parsed instanceof List<?> values) return values.size();
        if (!list && parsed instanceof Map<?, ?> values) return values.size();
        return 0;
    }

    private Object parseJson(Object raw, Object fallback) {
        try { return raw == null ? fallback : mapper.readValue(String.valueOf(raw), Object.class); }
        catch (JacksonException ignored) { return fallback; }
    }

    private String json(Object value) {
        try { return mapper.writeValueAsString(value); }
        catch (JacksonException exception) { throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "assessment state cannot be serialized", exception); }
    }

    private boolean grammarReadingPack(Map<String, Object> session) {
        Object raw = parseJson(session.get("items_json"), List.of());
        if (!(raw instanceof List<?> items) || items.isEmpty()) return false;
        List<String> types = new ArrayList<>();
        for (Object entry : items) {
            if (entry instanceof Map<?, ?> item && item.get("itemType") != null) {
                types.add(String.valueOf(item.get("itemType")));
            }
        }
        return GrammarReadingPack.isExactPack(types);
    }

    private static String itemType(Object dimension) {
        String value = upperText(dimension, "VOCABULARY");
        return switch (value) {
            case "GRAMMAR", "BASIC_GRAMMAR" -> "GRAMMAR";
            case "SENTENCE" -> "SENTENCE";
            case "READING" -> "READING";
            case "LISTENING" -> "LISTENING";
            case "WRITING" -> "WRITING";
            default -> "VOCABULARY";
        };
    }

    private static long numericItemId(String code) {
        try { return Long.parseLong(code); }
        catch (NumberFormatException ignored) {
            long hash = 1469598103934665603L;
            for (byte value : code.getBytes(StandardCharsets.UTF_8)) hash = (hash ^ (value & 0xff)) * 1099511628211L;
            return hash & Long.MAX_VALUE;
        }
    }

    static String sha256(String value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))); }
        catch (NoSuchAlgorithmException exception) { throw new IllegalStateException(exception); }
    }

    /** Envelope requestId. Absent or malformed values are owner-minted and stay observability-only. */
    private static String canonicalRequestId(String value) {
        String candidate = value == null ? "" : value.trim();
        if (candidate.matches("^[A-Za-z][A-Za-z0-9._-]{7,127}$")) return candidate;
        return "req_" + compactUuid();
    }

    /** Envelope traceId. Absent or malformed values are owner-minted and stay observability-only. */
    private static String canonicalTraceId(String value) {
        String candidate = value == null ? "" : value.trim();
        if (candidate.matches("^[a-f0-9]{32}$")) return candidate;
        return compactUuid();
    }

    private static String compactUuid() { return UUID.randomUUID().toString().replace("-", ""); }
    private static Map<String, Object> envelope(Object data) { return Map.of("data", data); }

    private static Map<String, Object> cursorPage(Object data, boolean hasMore, String nextCursor, int pageSize,
            String requestId, String traceId) {
        Map<String, Object> meta = new LinkedHashMap<>();
        meta.put("requestId", canonicalRequestId(requestId));
        meta.put("traceId", canonicalTraceId(traceId));
        meta.put("apiVersion", "v1");
        meta.put("schemaVersion", "1.0.0");
        meta.put("serverTime", Instant.now().toString());
        meta.put("hasMore", hasMore);
        meta.put("pageSize", pageSize);
        meta.put("nextCursor", nextCursor);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("data", data);
        body.put("meta", meta);
        return body;
    }
    private static String timestamp(Object value) { return value == null ? null : value instanceof java.sql.Timestamp timestamp ? timestamp.toInstant().toString() : String.valueOf(value); }
    private static long number(Object value) { return number(value, 0L); }
    private static long number(Object value, long fallback) { return value instanceof Number number ? number.longValue() : fallback; }
    private static long longValue(Object value, long fallback) { try { return value == null ? fallback : Long.parseLong(String.valueOf(value)); } catch (NumberFormatException ignored) { return fallback; } }
    private static long positiveLong(Object value, long fallback) { long result = longValue(value, fallback); if (result <= 0) bad("positive numeric value is required"); return result; }
    private static int number(Object value, int fallback) { return (int) number(value, (long) fallback); }
    private static String text(Object value) { return text(value, ""); }
    private static String text(Object value, String fallback) { return value == null ? fallback : String.valueOf(value).trim().isBlank() ? fallback : String.valueOf(value).trim(); }
    private static String lowerText(Object value, String fallback) { return text(value, fallback).toLowerCase(java.util.Locale.ROOT); }
    private static String upperText(Object value, String fallback) { return text(value, fallback).toUpperCase(java.util.Locale.ROOT); }
    private static void requireKey(String key) { if (key == null || key.isBlank() || key.length() > 192) bad("Idempotency-Key is required"); }
    private static void bad(String message) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, message); }

    /**
     * Learner-scoped owner facts for Learning's period report. Answer material stays in Assessment.
     * Covers every self-started practice: published reading and the sealed bank that serves grammar drills.
     * Leaving the bank out counted its wrong answers (through the mistake projection) but not its right ones,
     * which pulled the reported accuracy down. Sessions assigned by Learning are settled there instead.
     */
    @GetMapping("/protected-reading-activities")
    public Map<String, Object> protectedReadingActivities(Authentication authentication,
            @RequestParam Instant from, @RequestParam Instant to,
            @RequestParam(required = false) String projectedAttempts) {
        Principal principal = principal(authentication, "assessment.session.read");
        if (!from.isBefore(to) || Duration.between(from, to).compareTo(Duration.ofDays(7)) > 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid learning report window");
        }
        List<String> candidates = projectedAttempts == null || projectedAttempts.isBlank()
                ? List.of() : List.of(projectedAttempts.split(",", -1));
        if (candidates.size() > 100 || candidates.stream().anyMatch(id -> !READING_ATTEMPT_ID.matcher(id).matches())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid projected attempt references");
        }
        List<String> protectedAttempts = candidates.isEmpty() ? List.of() : matchProtectedReadingAttempts(principal, candidates);
        List<Map<String, Object>> items = jdbc.query("""
                SELECT s.session_id, s.mode, r.score_bucket, a.created_at AS completed_at,
                       JSON_LENGTH(s.items_json) AS objective_items,
                       JSON_LENGTH(s.items_json) - JSON_LENGTH(r.mistake_codes_json) AS correct_items
                  FROM b10_assessment_session s
                  JOIN b10_assessment_attempt a ON a.tenant_id = s.tenant_id AND a.principal_id = s.principal_id
                       AND a.session_id = s.session_id AND a.attempt_id = s.last_attempt_id AND a.status = 'ASSESSED'
                  JOIN b10_assessment_report r ON r.tenant_id = s.tenant_id AND r.principal_id = s.principal_id
                       AND r.session_id = s.session_id AND r.attempt_id = a.attempt_id
                       AND r.report_id = s.last_report_id AND r.status = 'READY'
                 WHERE s.tenant_id = ? AND s.principal_id = ?
                   AND s.owner_snapshot_ref IN (CONCAT('snap_reading_', s.content_version_id),
                       CONCAT('snap_', s.content_code, '-', s.content_version_id))
                   AND s.alternative_content_version_id IS NULL
                   AND s.status = 'ASSESSED' AND s.mode IN ('PRACTICE', 'REVIEW')
                   AND NOT REGEXP_LIKE(s.idempotency_key, '^learn_assign_[a-f0-9]{32}$', 'c')
                   AND a.created_at >= ? AND a.created_at < ?
                 ORDER BY a.created_at, s.session_id
                 LIMIT ?
                """, (row, index) -> Map.of("sessionId", row.getString("session_id"), "mode", row.getString("mode"),
                        "scoreBucket", row.getString("score_bucket"),
                        "objectiveItems", row.getInt("objective_items"), "correctItems", row.getInt("correct_items"),
                        "completedAt", row.getTimestamp("completed_at").toInstant().toString()),
                TENANT, principal.subject(), Timestamp.from(from), Timestamp.from(to), READING_REPORT_LIMIT + 1);
        if (items.size() > READING_REPORT_LIMIT) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "learning report window exceeds owner read limit");
        }
        return envelope(Map.of("items", items, "protectedAttempts", protectedAttempts));
    }

    private List<String> matchProtectedReadingAttempts(Principal principal, List<String> candidates) {
        List<Object> args = new ArrayList<>();
        args.add(TENANT);
        args.add(principal.subject());
        args.addAll(candidates);
        return jdbc.queryForList("""
                SELECT a.attempt_id
                  FROM b10_assessment_attempt a
                  JOIN b10_assessment_session s ON s.tenant_id = a.tenant_id AND s.principal_id = a.principal_id
                       AND s.session_id = a.session_id
                 WHERE a.tenant_id = ? AND a.principal_id = ?
                   AND s.owner_snapshot_ref IN (CONCAT('snap_reading_', s.content_version_id),
                       CONCAT('snap_', s.content_code, '-', s.content_version_id))
                   AND NOT REGEXP_LIKE(s.idempotency_key, '^learn_assign_[a-f0-9]{32}$', 'c')
                   AND a.attempt_id IN (%s)
                """.formatted(String.join(",", java.util.Collections.nCopies(candidates.size(), "?"))),
                String.class, args.toArray());
    }

    private Map<String, Object> one(String sql, Object... args) { List<Map<String, Object>> rows = jdbc.queryForList(sql, args); return rows.isEmpty() ? null : rows.getFirst(); }
    private Object oneValue(String sql, Object... args) { List<Map<String, Object>> rows = jdbc.queryForList(sql, args); return rows.isEmpty() ? null : rows.getFirst().values().stream().findFirst().orElse(null); }

    private Principal principal(Authentication authentication, String permission) {
        return new Principal(AssessmentHttpPrincipals.require(authentication, permission).subject());
    }

    private record Principal(String subject) {}

    static final class OwnerOption {
        final String optionId;
        final String label;

        OwnerOption(String optionId, String label) {
            this.optionId = optionId;
            this.label = label;
        }
    }

    static final class OwnerItem {
        final long itemId;
        final int displayOrder;
        final String stem;
        final List<OwnerOption> options;
        final String ruleDigest;
        final String itemType;

        OwnerItem(long itemId, int displayOrder, String stem, List<OwnerOption> options, String ruleDigest) {
            this(itemId, displayOrder, stem, options, ruleDigest, "READING");
        }

        OwnerItem(long itemId, int displayOrder, String stem, List<OwnerOption> options, String ruleDigest,
                  String itemType) {
            this.itemId = itemId;
            this.displayOrder = displayOrder;
            this.stem = stem;
            this.options = List.copyOf(options);
            this.ruleDigest = ruleDigest;
            this.itemType = itemType;
        }
    }

    /** Server pin for one protected reading fetch. {@code snapshot} is present only for the live transport. */
    static final class OwnerReading {
        final long contentVersionId;
        final String contentCode;
        final long contentEpoch;
        final String snapshotId;
        final String snapshotHash;
        final List<OwnerItem> items;
        final HttpProtectedContentSnapshotTransport.Snapshot snapshot;

        OwnerReading(long contentVersionId, String contentCode, long contentEpoch, String snapshotId,
                String snapshotHash, List<OwnerItem> items) {
            this(contentVersionId, contentCode, contentEpoch, snapshotId, snapshotHash, items, null);
        }

        OwnerReading(long contentVersionId, String contentCode, long contentEpoch, String snapshotId,
                String snapshotHash, List<OwnerItem> items, HttpProtectedContentSnapshotTransport.Snapshot snapshot) {
            this.contentVersionId = contentVersionId;
            this.contentCode = contentCode;
            this.contentEpoch = contentEpoch;
            this.snapshotId = snapshotId;
            this.snapshotHash = snapshotHash;
            this.items = List.copyOf(items);
            this.snapshot = snapshot;
        }
    }

    static final class OwnerDecision {
        final long itemId;
        final String snapshotId;
        final String ruleDigest;
        final String outcome;

        OwnerDecision(long itemId, String snapshotId, String ruleDigest, String outcome) {
            this.itemId = itemId;
            this.snapshotId = snapshotId;
            this.ruleDigest = ruleDigest;
            this.outcome = outcome;
        }
    }
}
