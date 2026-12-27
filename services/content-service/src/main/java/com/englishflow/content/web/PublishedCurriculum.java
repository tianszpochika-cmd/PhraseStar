package com.englishflow.content.web;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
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

import tools.jackson.databind.ObjectMapper;

/** A skill binds a primary question and distinct repairs on the same published version.
 * Only IDs are read from the sealed questions. Labels, options and rules stay out of planning. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(prefix = "content.persistence", name = "mode", havingValue = "jdbc")
@ConditionalOnProperty(name = "content.curriculum.local.enabled", havingValue = "true")
final class PublishedCurriculum {
    private static final String SELECT = """
            SELECT c.content_code, c.content_id, c.current_published_version_id, v.content_version_id,
                   v.status, v.published_at, v.archived_at, v.editor, v.first_reviewer, v.final_reviewer,
                   v.publisher, v.copyright_status, v.rights_allows_learning, v.rights_source_code,
                   v.rights_license_code, v.rights_permitted_channels, v.rights_starts_at, v.rights_expires_at,
                   v.authorization_evidence_ref, JSON_UNQUOTE(v.payload_json->'$.targetLevel') AS level_code,
                   v.payload_json->'$.items' AS skill_items,
                   v.payload_json->'$.gradableQuestions[*].itemId' AS question_ids
              FROM content_definition c
              JOIN content_version v ON v.content_id=c.content_id
                 AND c.current_published_version_id=v.content_version_id
             WHERE c.tenant_id='platform' AND c.content_code LIKE 'lab.practice.%'
               AND v.rights_source_code='LOCAL-SYNTHETIC-COURSE-V1'
               AND v.rights_license_code='LOCAL-TEST-ONLY'
               AND v.status='PUBLISHED' AND v.copyright_status='ACTIVE' AND v.rights_allows_learning=1
               AND JSON_UNQUOTE(v.payload_json->'$.readingRuleSeal') REGEXP '^[0-9a-fA-F]{64}$'
            """;
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final GradableAssessmentSnapshotController snapshots;

    PublishedCurriculum(JdbcTemplate jdbc, ObjectMapper mapper, GradableAssessmentSnapshotController snapshots) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.snapshots = snapshots;
    }

    List<Map<String, Object>> seeds() {
        return groups(jdbc.queryForList(SELECT)).stream()
                .sorted(Comparator.comparingInt(Group::order).thenComparing(Group::itemCode))
                .map(Group::seed).toList();
    }

    // Never use caller-supplied IDs or an editor's stimulusRef as practice authority.
    // A legitimately pinned historical lesson can remain readable without starting a new round.
    List<Map<String, String>> primaryQuestions(String code, long version, String level,
                                               List<Map<String, Object>> items) {
        if (!code.startsWith("lab.practice.workbook.")) return List.of();
        var selected = groups(jdbc.queryForList(SELECT + " AND v.content_version_id=? AND c.content_code=?",
                version, code));
        if (selected.isEmpty()) return List.of();
        return workbookQuestions(code, version, level, items, selected);
    }

    static List<Map<String, String>> workbookQuestions(String code, long version, String level,
            List<Map<String, Object>> items, List<Group> selected) {
        if (!code.matches("lab[.]practice[.]workbook[.][a-z0-9._-]+")
                || items.size() < 4 || items.size() > 5 || items.size() != selected.size()) throw invalid();
        var result = new ArrayList<Map<String, String>>();
        int start = selected.getFirst().order();
        for (int i = 0; i < items.size(); i++) {
            var group = selected.get(i);
            var item = items.get(i);
            if (!group.code().equals(code) || group.version() != version || !group.level().equals(level)
                    || group.order() != start + i || (start - 1) % 100 != 0 || group.questions().size() != 3
                    || !group.itemCode().equals(code + ".skill." + (i + 1))
                    || !group.itemCode().equals(item.get("itemCode"))
                    || !Integer.valueOf(i + 1).equals(item.get("displayOrder"))) throw invalid();
            result.add(Map.of("itemCode", group.itemCode(), "questionItemId", group.questions().getFirst().toString()));
        }
        return List.copyOf(result);
    }

    Map<String, Object> variant(long original, long version, String stage) {
        for (Group group : groups(jdbc.queryForList(SELECT + " AND v.content_version_id=?", version))) {
            int index = group.questions.indexOf(original);
            if (index >= 0 && group.questions.size() > 1) {
                return selectVariant(group.code, group.version, "SAME_PUBLISHED_SKILL", group.questions, original, stage);
            }
        }
        throw new ResponseStatusException(HttpStatus.NOT_FOUND, "no published related variant");
    }

    static Map<String, Object> selectVariant(String code, long version, String relation,
                                              List<Long> ids, long original, String stage) {
        int index = ids.indexOf(original);
        if (index < 0 || ids.size() < 2 || new HashSet<>(ids).size() != ids.size()) throw invalid();
        int rank = "D1".equals(stage) && ids.size() >= 3 ? 2 : 1;
        long selected = ids.get((index + rank) % ids.size());
        var result = new java.util.LinkedHashMap<String,Object>();
        result.put("contentCode", code);
        result.put("contentVersionId", version);
        result.put("questionItemId", Long.toString(selected));
        result.put("relation", relation);
        if (stage != null) {
            result.put("variantSelectionRuleVersion", "P1_VARIANT_V1");
            result.put("variantCatalogDigest", com.englishflow.content.domain.ContentPayloadHash.sha256(
                    Map.of("contentCode", code, "version", version, "questions", ids, "relation", relation)));
            result.put("contentVariantRank", rank);
            result.put("relationship", "LEGAL_VARIANT");
        }
        return Map.copyOf(result);
    }

    record Group(String code, long version, String itemCode, String dimension, String level,
                 int order, List<Long> questions) {
        Map<String, Object> seed() {
            long id = questions.getFirst();
            return Map.of("itemId", id, "itemCode", itemCode, "dimension", dimension, "level", level,
                    "displayOrder", order, "hasRepairVariant", questions.size() > 1,
                    "practiceRef", Map.of("contentCode", code, "contentVersionId", version,
                            "questionItemId", Long.toString(id)));
        }
    }

    List<Group> groups(List<Map<String, Object>> rows) {
        Instant now = Instant.now();
        var result = new ArrayList<Group>();
        var logical = new HashSet<String>();
        var used = new HashSet<Long>();
        for (var row : rows) {
            long version = ((Number) row.get("content_version_id")).longValue();
            try {
                snapshots.requireGradable(row, version, now);
            } catch (ResponseStatusException denied) {
                if (denied.getStatusCode() == HttpStatus.FORBIDDEN || denied.getStatusCode() == HttpStatus.GONE) continue;
                throw denied;
            }
            String code = (String) row.get("content_code");
            String level = (String) row.get("level_code");
            if (code == null || !code.matches("lab[.]practice[.][a-z0-9._-]{1,100}")
                    || level == null || !level.matches("[ABC][12]")) throw invalid();
            appendGroups(result, logical, used, code, level, version, array(row.get("question_ids")), array(row.get("skill_items")));
        }
        return List.copyOf(result);
    }

    static Map<Long, String> itemTypes(String code, long version, Map<String, Object> payload,
                                       List<Map<String, Object>> questions) {
        if (!(payload.get("items") instanceof List<?> items)) throw invalid();
        var groups = new ArrayList<Group>();
        appendGroups(groups, new HashSet<>(), new HashSet<>(), code, (String) payload.get("targetLevel"),
                version, questions.stream().map(q -> q.get("itemId")).toList(), items);
        var result = new java.util.HashMap<Long, String>();
        for (Group group : groups) {
            for (long id : group.questions) {
                result.put(id, group.dimension.equals("BASIC_GRAMMAR") ? "GRAMMAR" : group.dimension);
            }
        }
        return Map.copyOf(result);
    }

    private static void appendGroups(List<Group> result, Set<String> logical, Set<Long> used, String code,
                                     String level, long version, List<?> questionIds, List<?> items) {
            var available = new HashSet<Long>();
            for (Object raw : questionIds) {
                long id = positive(raw, 999999999999999L);
                if (!available.add(id) || id >= 266001 && id <= 266010) throw invalid();
            }
            for (Object raw : items) {
                if (!(raw instanceof Map<?, ?> item) || !(item.get("itemCode") instanceof String key)
                        || !key.startsWith(code + ".") || key.length() > 128 || !logical.add(key)
                        || !(item.get("definition") instanceof Map<?, ?> definition)
                        || !(definition.get("skill") instanceof String skill)
                        || !Set.of("VOCABULARY", "BASIC_GRAMMAR", "READING").contains(skill)
                        || !(definition.get("questionIds") instanceof List<?> ids) || ids.isEmpty()) throw invalid();
                int lesson = (int) positive(definition.get("lessonOrder"), 1000000);
                int position = (int) positive(item.get("displayOrder"), 100);
                var group = new ArrayList<Long>();
                for (Object value : ids) {
                    long id = positive(value, 999999999999999L);
                    if (!available.remove(id) || !used.add(id)) throw invalid();
                    group.add(id);
                }
                result.add(new Group(code, version, key, skill, level, (lesson-1)*100+position, List.copyOf(group)));
            }
            if (!available.isEmpty()) throw invalid();
    }

    private List<?> array(Object raw) {
        try {
            if (raw instanceof byte[] bytes) return mapper.readValue(bytes, List.class);
            if (raw instanceof String text) return mapper.readValue(text, List.class);
        } catch (tools.jackson.core.JacksonException e) {
            throw invalid();
        }
        throw invalid();
    }

    private static long positive(Object value, long max) {
        if (!(value instanceof Number n)) throw invalid();
        try {
            long id = new BigDecimal(n.toString()).longValueExact();
            if (id > 0 && id <= max) return id;
        } catch (ArithmeticException | NumberFormatException ignored) {
            // Rejected below, never coerce a fractional identifier.
        }
        throw invalid();
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "invalid published curriculum");
    }
}
