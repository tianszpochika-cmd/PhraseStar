package com.englishflow.learning.domain;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** A read-only join of two owner responses, valid only for this request. Never opens a practice. */
public final class RepairAvailability {
    private record Source(String item, String attempt) {}
    private record Pin(String item, String code, long version) {}
    private final Map<Source, Pin> versions;

    private RepairAvailability(Map<Source, Pin> versions) {
        this.versions = versions;
    }

    public static RepairAvailability fromAssessment(List<Map<String, Object>> facts) {
        Map<Source, Pin> versions = new HashMap<>();
        for (Map<String, Object> fact : facts) {
            if (!(fact.get("contentCode") instanceof String code) || code.isBlank() || !"ZERO".equals(fact.get("scoreBucket"))
                    || !(fact.get("sourceAttemptId") instanceof String attempt) || attempt.isBlank()) continue;
            long version = id(fact.get("contentVersionId"));
            long item = id(fact.get("itemId"));
            if (version > 0 && item > 0) versions.put(new Source(Long.toString(item), attempt),
                    new Pin(Long.toString(item), code, version));
        }
        return new RepairAvailability(versions);
    }

    public boolean hasSources() {
        return !versions.isEmpty();
    }

    public interface Lookup {
        String status(String item, String sourceAttempt);
    }

    public static final Lookup UNKNOWN = (item, attempt) -> "CHECK_PUBLISHED";

    /** Older content deployments can return plan seeds without the optional flag. */
    public Lookup match(Map<?, ?> bank) {
        long version = id(bank.get("contentVersionId"));
        if (!"P1_PLACEMENT_V1".equals(bank.get("bankCode")) || version <= 0
                || !(bank.get("items") instanceof List<?> items)) return UNKNOWN;
        Map<Pin, Boolean> available = new HashMap<>();
        if (!add(available, items, version)) return UNKNOWN;
        if (bank.get("curriculumItems") instanceof List<?> curriculum && !add(available, curriculum, 0)) return UNKNOWN;
        return (item, attempt) -> {
            Boolean flag = available.get(versions.get(new Source(item, attempt)));
            return flag == null ? "CHECK_PUBLISHED" : flag ? "AVAILABLE" : "NO_VARIANT";
        };
    }

    private static boolean add(Map<Pin, Boolean> available, List<?> items, long placementVersion) {
        for (Object item : items) {
            if (!(item instanceof Map<?, ?> seed) || !(seed.get("hasRepairVariant") instanceof Boolean flag)
                    || !(seed.get("practiceRef") instanceof Map<?, ?> ref)) continue;
            long itemId = id(seed.get("itemId"));
            long version = id(ref.get("contentVersionId"));
            if (itemId <= 0 || !(ref.get("contentCode") instanceof String code) || code.isBlank() || version < 1
                    || placementVersion > 0 && version != placementVersion
                    || !Long.toString(itemId).equals(ref.get("questionItemId"))) continue;
            if (available.put(new Pin(Long.toString(itemId), code, version), flag) != null) return false;
        }
        return true;
    }

    private static long id(Object value) {
        if (value instanceof Integer number) return number.longValue();
        if (value instanceof Long number) return number;
        return 0;
    }
}
