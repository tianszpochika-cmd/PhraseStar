package com.englishflow.content.domain;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** Immutable synthetic P1 edition. No private authoring field is passed through to an open session. */
public record PlacementEdition(long version, long contentVersionId, List<Question> questions) {
    private static final List<String> LEVELS = List.of("A1", "A2", "B1", "B2", "C1", "C2");
    private static final List<String> DIMENSIONS = List.of("VOCABULARY", "BASIC_GRAMMAR", "READING", "LISTENING");
    private static final Map<String, Integer> QUOTAS =
            Map.of("VOCABULARY", 3, "BASIC_GRAMMAR", 3, "READING", 2, "LISTENING", 2);
    private static final Set<String> ITEM_KEYS = Set.of(
            "code", "level", "dimension", "skill", "stem", "options", "correctOption", "explanation");
    private static final String GOAL_PATTERN = "[a-zA-Z0-9._:-]{1,64}";
    // The existing scoring port accepts only an item ID. Keep that ID unambiguous
    // across editions and reserved outside the V28 range, within 15 decimal digits.
    private static final long ID_BASE = 1_000_000_000_000L;
    private static final long STRIDE = 1000;

    public PlacementEdition {
        if (version < 1 || version > 998_999_999_999L || contentVersionId < 1) {
            throw invalid("edition identity is invalid");
        }
        questions = List.copyOf(questions);
    }

    public record Question(int ordinal, String level, String dimension, String skill,
                           String goal, String stem, List<Map<String, String>> options,
                           String correct, Map<String, String> explanation) {}

    public static PlacementEdition parse(long version, long contentVersionId, Object items) {
        if (!(items instanceof List<?> array) || array.isEmpty() || array.size() > 100) {
            throw invalid("expected 1 to 100 placement items");
        }
        List<Question> questions = new ArrayList<>();
        Set<String> codes = new HashSet<>();
        Set<String> stems = new HashSet<>();
        for (Object value : array) {
            if (!(value instanceof Map<?, ?> item) || !item.keySet().containsAll(ITEM_KEYS)
                    || item.size() != ITEM_KEYS.size() + (item.containsKey("goalCode") ? 1 : 0)) {
                throw invalid("unexpected or missing placement fields");
            }
            String code = text(item.get("code"), 64);
            String dimension = text(item.get("dimension"), 24);
            String level = text(item.get("level"), 2);
            String goal = item.containsKey("goalCode") ? text(item.get("goalCode"), 64) : "";
            String stem = text(item.get("stem"), 4096);
            if (!code.matches("[A-Za-z0-9._-]{2,64}") || !codes.add(normalize(code))
                    || !stems.add(normalize(stem)) || !DIMENSIONS.contains(dimension)
                    || !LEVELS.contains(level) || !goal.isEmpty() && !goal.matches(GOAL_PATTERN)) {
                throw invalid("invalid dimension, level, goal or duplicate question");
            }
            if (!(item.get("options") instanceof List<?> values) || values.size() < 2 || values.size() > 32) {
                throw invalid("expected 2 to 32 options");
            }
            Set<String> ids = new HashSet<>();
            Set<String> labels = new HashSet<>();
            List<Map<String, String>> options = new ArrayList<>();
            for (Object entry : values) {
                if (!(entry instanceof Map<?, ?> option) || !option.keySet().equals(Set.of("optionId", "label"))) {
                    throw invalid("placement option fields are invalid");
                }
                String id = text(option.get("optionId"), 64);
                String label = text(option.get("label"), 512);
                if (!id.matches("[a-z][a-z0-9._:-]{0,63}") || !ids.add(id) || !labels.add(normalize(label))) {
                    throw invalid("duplicate or invalid option");
                }
                options.add(Map.of("optionId", id, "label", label));
            }
            String correct = text(item.get("correctOption"), 64);
            if (!ids.contains(correct) || !(item.get("explanation") instanceof Map<?, ?> explanation)
                    || !explanation.keySet().equals(Set.of("zh-CN", "en-US"))) {
                throw invalid("expected one valid answer and bilingual explanations");
            }
            questions.add(new Question(questions.size() + 1, level, dimension, text(item.get("skill"), 120),
                    goal, stem, List.copyOf(options), correct, Map.of("zh-CN", text(explanation.get("zh-CN"), 1000),
                            "en-US", text(explanation.get("en-US"), 1000))));
        }
        return new PlacementEdition(version, contentVersionId, questions);
    }

    public void requireCoverage() {
        for (String dimension : DIMENSIONS) {
            if (questions.stream().filter(question -> dimension.equals(question.dimension())).count() < QUOTAS.get(dimension)) {
                throw invalid("insufficient placement coverage for " + dimension);
            }
        }
    }

    /** Prefer the target band, one easier or harder probe, distinct skills and the requested goal.
     * A fresh command varies ties. Replays for a given subject and edition reproduce the same draw. */
    public Map<String, Object> draw(String targetLevel, String goal, String subject, String drawDigest) {
        if (!LEVELS.contains(targetLevel) || !goal.matches(GOAL_PATTERN) || !drawDigest.matches("[a-f0-9]{64}")) {
            throw invalid("invalid placement draw inputs");
        }
        requireCoverage();
        int target = LEVELS.indexOf(targetLevel);
        List<Map<String, Object>> delivery = new ArrayList<>(10);
        for (String dimension : DIMENSIONS) {
            List<Question> remaining = new ArrayList<>();
            Map<Integer, String> ranking = new LinkedHashMap<>();
            for (Question question : questions) {
                if (!dimension.equals(question.dimension())) continue;
                remaining.add(question);
                ranking.put(question.ordinal(), ContentPayloadHash.sha256(Map.of(
                        "subject", subject, "draw", drawDigest, "version", version, "item", question.ordinal())));
            }
            Set<String> skills = new HashSet<>();
            for (int slot = 0; slot < QUOTAS.get(dimension); slot++) {
                int band = switch (slot) {
                    case 1 -> target == 0 ? 1 : target - 1;
                    case 2 -> Math.min(LEVELS.size() - 1, target + 1);
                    default -> target;
                };
                Question chosen = remaining.stream().min(Comparator
                        .comparingInt((Question q) -> Math.abs(LEVELS.indexOf(q.level()) - band))
                        .thenComparing(q -> skills.contains(normalize(q.skill())))
                        .thenComparingInt(q -> goal.equals(q.goal()) ? 0 : q.goal().isEmpty() ? 1 : 2)
                        .thenComparing(q -> ranking.get(q.ordinal()))).orElseThrow();
                skills.add(normalize(chosen.skill()));
                remaining.remove(chosen);
                delivery.add(Map.of(
                        "itemId", id(chosen), "itemCode", "local.placement." + version + "." + chosen.ordinal(),
                        "itemType", "BASIC_GRAMMAR".equals(dimension) ? "GRAMMAR" : dimension,
                        "dimension", dimension, "displayOrder", delivery.size() + 1,
                        "stem", chosen.stem(), "options", chosen.options(), "contentVersionId", contentVersionId));
            }
        }
        String hash = ContentPayloadHash.sha256(Map.of("items", delivery, "version", contentVersionId));
        return Map.of("bankCode", "P1_PLACEMENT_V1", "contentVersionId", contentVersionId,
                "contentEpoch", version, "contentStateVersion", version,
                "snapshotId", "snap_local.placement." + contentVersionId + "-" + hash.substring(0, 16),
                "snapshotHash", hash, "items", List.copyOf(delivery));
    }

    public static long versionFor(long itemId) {
        return itemId > ID_BASE ? (itemId - ID_BASE) / STRIDE : 0L;
    }

    private long id(Question question) {
        return ID_BASE + STRIDE * version + question.ordinal();
    }

    public boolean score(long itemId, String selected) {
        int ordinal = (int) ((itemId - ID_BASE) % STRIDE);
        if (versionFor(itemId) != version || ordinal < 1 || ordinal > questions.size()) {
            throw ContentOperationException.notFound("PLACEMENT_ITEM_NOT_FOUND", "placement item does not exist");
        }
        return selected.equals(questions.get(ordinal - 1).correct());
    }

    /** Only for the existing service-authenticated review route, never delivered to a learner. */
    public Map<String, Object> review() {
        List<Map<String, Object>> items = new ArrayList<>();
        for (Question question : questions) {
            items.add(Map.of("itemId", id(question), "answerOptionId", question.correct(),
                    "explanation", question.explanation()));
        }
        return Map.of("bankCode", "P1_PLACEMENT_V1", "contentVersionId", contentVersionId, "items", items);
    }

    private static String normalize(String value) {
        return value.strip().replaceAll("\\s+", " ").toLowerCase(Locale.ROOT);
    }

    private static String text(Object value, int limit) {
        if (!(value instanceof String text) || text.isBlank() || text.length() > limit) {
            throw invalid("placement field is absent or too long");
        }
        return text;
    }

    public static ContentOperationException invalid(String message) {
        return new ContentOperationException("PLACEMENT_EDITION_INVALID", message, 422, false);
    }
}
