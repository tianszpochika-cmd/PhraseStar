package com.englishflow.content.web;

import com.englishflow.content.domain.ContentActor;
import com.englishflow.content.domain.ContentIdempotencyKey;
import com.englishflow.content.domain.ContentOperationException;
import com.englishflow.content.domain.ContentPayloadHash;
import com.englishflow.content.port.ContentIdempotencyPort;
import com.englishflow.content.web.GradableAssessmentSnapshotController.ReviewCourse;
import com.englishflow.content.web.GradableAssessmentSnapshotController.ReviewQuestion;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** Optional local teaching notes. Never changes the exam, current pointer, rights or scoring facts. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(prefix = "content.persistence", name = "mode", havingValue = "jdbc")
@ConditionalOnProperty(name = "content.curriculum.local.enabled", havingValue = "true")
final class CurriculumExplanations {
    private static final String TENANT = "platform";
    private final JdbcTemplate jdbc;
    private final GradableAssessmentSnapshotController snapshots;
    private final ContentIdempotencyPort idempotency;

    CurriculumExplanations(JdbcTemplate jdbc, GradableAssessmentSnapshotController snapshots,
                           ContentIdempotencyPort idempotency) {
        this.jdbc = jdbc;
        this.snapshots = snapshots;
        this.idempotency = idempotency;
    }

    Map<String, Object> attach(ContentActor actor, String key, Map<String, Object> body) {
        if (!TENANT.equals(actor.tenantId()) || !actor.canEdit() || !actor.canPublish()) {
            throw ContentOperationException.forbidden("CURRICULUM_EDITOR_DENIED", "content edit and publish required");
        }
        if (key == null || key.isBlank() || key.length() < 16 || key.length() > 192) throw invalid();
        var request = closed(body, "units");
        var units = list(request.get("units"), 5);
        String scope = "course-explanations:" + ContentPayloadHash.sha256(Map.of("actor", actor.subjectId(), "tenant", TENANT));
        return idempotency.executeMap(scope, new ContentIdempotencyKey(ContentPayloadHash.sha256(Map.of("key", key))),
                ContentPayloadHash.sha256(body), () -> attachAll(actor.subjectId(), units));
    }

    private Map<String, Object> attachAll(String subject, List<?> units) {
        var versions = new HashSet<Long>();
        int count = 0;
        int inserted = 0;
        for (Object raw : units) {
            var unit = closed(raw, "contentCode", "contentVersionId", "items");
            long version = id(unit.get("contentVersionId"));
            if (!versions.add(version)) throw invalid();
            String contentCode = code(unit.get("contentCode"));
            ReviewCourse course = snapshots.reviewCourse(version, contentCode);
            var items = list(unit.get("items"), 100);
            if (items.size() != course.questions().size()) throw conflict();
            var seen = new HashSet<Long>();
            var existing = notes(version);
            for (Object candidate : items) {
                var item = closed(candidate, "itemId", "stem", "options", "answerOptionId", "explanation");
                long itemId = id(item.get("itemId"));
                if (!seen.add(itemId)) throw invalid();
                ReviewQuestion original = course.questions().get(itemId);
                if (original == null || !original.stem().equals(item.get("stem"))
                        || !original.options().equals(item.get("options"))
                        || !original.answer().equals(item.get("answerOptionId"))) throw conflict();
                var explanation = closed(item.get("explanation"), "zh-CN", "en-US");
                Note note = new Note(proof(original), text(explanation.get("zh-CN")), text(explanation.get("en-US")));
                if (!sourceMatches(contentCode, course, original, note.english())) throw conflict();
                if (existing.containsKey(itemId)) {
                    if (!forDisplay(contentCode,original,existing.get(itemId)).equals(note)) throw conflict();
                } else {
                    inserted += jdbc.update("""
                            INSERT INTO content_curriculum_explanation
                                (tenant_id,content_version_id,item_id,question_digest,explanation_zh,explanation_en,editor_id)
                            VALUES (?, ?, ?, ?, ?, ?, ?)
                            """, TENANT, version, itemId, note.digest(), note.chinese(), note.english(), subject);
                }
                count++;
            }
        }
        return Map.of("units", units.size(), "items", count, "inserted", inserted);
    }

    /** Bind every explanation to its cited passage, completed sentence or exact workbook Q&A. */
    static boolean sourceMatches(String code, ReviewCourse course, ReviewQuestion item, String english) {
        if (item.evidenceBlockId() != null) {
            return english.equals(course.evidence().get(item.evidenceBlockId()));
        }
        boolean workbook = code.startsWith("lab.practice.workbook.");
        if (!workbook && course.evidence().containsValue(english)) return true;
        if (workbook && multipleGaps(item)) return english.equals(completedGaps(item));
        if (!item.stem().contains("___")) {
            return workbook && item.options().stream().filter(option -> item.answer().equals(option.get("optionId")))
                    .anyMatch(option -> (item.stem() + " — " + option.get("label")).equals(english));
        }
        return item.options().stream().filter(option -> item.answer().equals(option.get("optionId")))
                .anyMatch(option -> item.stem().replaceFirst("___",
                        java.util.regex.Matcher.quoteReplacement((String) option.get("label"))).equals(english));
    }

    private static boolean multipleGaps(ReviewQuestion item) {
        int first=item.stem().indexOf("___");
        return item.evidenceBlockId()==null && first>=0 && item.stem().indexOf("___",first+3)>=0;
    }

    private static String label(ReviewQuestion item) {
        return item.options().stream().filter(option->item.answer().equals(option.get("optionId")))
                .map(option->(String)option.get("label")).findFirst().orElseThrow(CurriculumExplanations::conflict);
    }

    private static String completedGaps(ReviewQuestion item) {
        String[] pieces=item.stem().split("___",-1);
        String answer=label(item);
        String[] values=answer.split(",\\s*",-1);
        if (pieces.length==3 && values.length==1 && item.stem().toLowerCase(java.util.Locale.ROOT).contains("both gaps")) {
            return item.stem().replace("___",answer);
        }
        if (values.length!=pieces.length-1) throw conflict();
        var value=new StringBuilder(pieces[0]);
        for(int i=0;i<values.length;i++) {
            if (values[i].isBlank()) throw conflict();
            value.append(values[i]).append(pieces[i+1]);
        }
        return value.toString();
    }

    // V38 notes are immutable. Only the precise previous rendering of this
    // sealed question may be projected into the corrected display form.
    private static Note forDisplay(String code,ReviewQuestion question,Note stored) {
        if (stored==null || !code.startsWith("lab.practice.workbook.") || !multipleGaps(question)) return stored;
        String legacy=question.stem().replaceFirst("___",java.util.regex.Matcher.quoteReplacement(label(question)));
        if (!legacy.equals(stored.english()) || !proof(question).equals(stored.digest())) return stored;
        return new Note(stored.digest(),stored.chinese(),completedGaps(question));
    }

    /** The workload caller supplies the exact item subset. Never expand this to the entire unit. */
    Map<String, Object> review(long version, Map<String, Object> body) {
        var request = closed(body, "contentCode", "snapshotId", "snapshotHash", "items");
        var requested = list(request.get("items"), 100);
        String contentCode = code(request.get("contentCode"));
        ReviewCourse course = snapshots.reviewCourse(version, contentCode);
        if (!course.snapshotId().equals(request.get("snapshotId"))
                || !course.snapshotHash().equals(request.get("snapshotHash"))) throw conflict();
        var existing = notes(version);
        var seen = new HashSet<Long>();
        List<Map<String, Object>> result = new ArrayList<>();
        for (var raw : requested) {
            var pin = closed(raw, "itemId", "ruleDigest");
            long itemId = id(pin.get("itemId"));
            if (!seen.add(itemId)) throw invalid();
            ReviewQuestion question = course.questions().get(itemId);
            if (question == null || !question.ruleDigest().equals(pin.get("ruleDigest"))) throw conflict();
            Note note = forDisplay(contentCode,question,existing.get(itemId));
            if (note == null || !proof(question).equals(note.digest()) || !sourceMatches(contentCode, course, question, note.english())) {
                throw new ResponseStatusException(HttpStatus.GONE, "course explanation unavailable");
            }
            result.add(Map.of("itemId", itemId, "ruleDigest", question.ruleDigest(),
                    "answerOptionId", question.answer(), "explanation",
                    Map.of("zh-CN", text(note.chinese()), "en-US", text(note.english()))));
        }
        return Map.of("contentVersionId", version, "snapshotId", course.snapshotId(),
                "snapshotHash", course.snapshotHash(), "items", List.copyOf(result));
    }

    private record Note(String digest, String chinese, String english) {}

    private Map<Long, Note> notes(long version) {
        return jdbc.query("""
                SELECT item_id, question_digest, explanation_zh, explanation_en
                  FROM content_curriculum_explanation WHERE tenant_id = ? AND content_version_id = ?
                """, rows -> {
            Map<Long, Note> result = new java.util.LinkedHashMap<>();
            while (rows.next()) {
                result.put(rows.getLong("item_id"), new Note(rows.getString("question_digest"),
                        rows.getString("explanation_zh"), rows.getString("explanation_en")));
            }
            return result;
        }, TENANT, version);
    }

    private static String proof(ReviewQuestion item) {
        return ContentPayloadHash.sha256(Map.of("itemId", item.id(), "stem", item.stem(),
                "options", item.options(), "ruleDigest", item.ruleDigest()));
    }

    private static Map<?, ?> closed(Object raw, String... keys) {
        if (!(raw instanceof Map<?, ?> fields) || !fields.keySet().equals(Set.of(keys))) throw invalid();
        return fields;
    }

    private static List<?> list(Object raw, int max) {
        if (!(raw instanceof List<?> values) || values.isEmpty() || values.size() > max) throw invalid();
        return values;
    }

    private static String code(Object raw) {
        if (!(raw instanceof String code) || !code.matches("lab[.]practice[.][a-z0-9._-]{1,100}")) throw invalid();
        return code;
    }

    private static String text(Object raw) {
        if (!(raw instanceof String value) || value.isBlank() || value.length() > 1000) throw invalid();
        return value;
    }

    private static long id(Object raw) {
        if ((raw instanceof Integer || raw instanceof Long) && ((Number) raw).longValue() > 0) {
            return ((Number) raw).longValue();
        }
        throw invalid();
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid local course explanation request");
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "course material differs from the pinned question");
    }
}
