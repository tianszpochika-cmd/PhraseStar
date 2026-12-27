package com.englishflow.learning.domain;

import java.time.Instant;
import java.time.ZoneId;
import java.util.Map;
import java.math.BigDecimal;

/** Pure result of one deterministic SM-2 calculation; it does not mutate a fact. */
public record Sm2ReviewResult(
        SrsStage beforeStage,
        SrsStage afterStage,
        int rawQuality,
        int effectiveQuality,
        double easinessFactor,
        int repetitions,
        int intervalDays,
        int lapseCount,
        Instant dueAt,
        Instant reviewedAt,
        int nextStateVersion) {

    public Sm2ReviewResult {
        if (rawQuality < 0 || rawQuality > 3 || effectiveQuality < 0 || effectiveQuality > 3) {
            throw new IllegalArgumentException("quality must be between 0 and 3");
        }
        if (easinessFactor < 1.3 || repetitions < 0 || intervalDays < 1 || lapseCount < 0) {
            throw new IllegalArgumentException("SM-2 result contains invalid values");
        }
        if (nextStateVersion < 1) {
            throw new IllegalArgumentException("nextStateVersion must be positive");
        }
    }

    /** Durable, versioned inputs and outputs for a server-verified transition. */
    public Map<String, Object> audit(SrsState before) {
        if (before.stage() != beforeStage || before.stateVersion() + 1 != nextStateVersion) {
            throw new IllegalArgumentException("review evidence does not match the source state");
        }
        ZoneId zone = ZoneId.of(before.timeZoneId());
        return Map.ofEntries(
                Map.entry("algorithmVersion", Sm2Scheduler.ALGORITHM_VERSION),
                Map.entry("timePolicyVersion", "P1_TIME_SYNC_V1"),
                Map.entry("roundingMode", "ROUND_HALF_UP"),
                Map.entry("reviewedAt", reviewedAt.toString()),
                Map.entry("reviewedLocalDate", reviewedAt.atZone(zone).toLocalDate().toString()),
                Map.entry("scheduleTimezoneId", zone.getId()),
                Map.entry("dueLocalDate", dueAt.atZone(zone).toLocalDate().toString()),
                Map.entry("dueAt", dueAt.toString()),
                Map.entry("rawQuality", rawQuality), Map.entry("effectiveQuality", effectiveQuality),
                Map.entry("before", Map.of("stage", beforeStage.name(), "stateVersion", before.stateVersion(),
                        "easeFactor", BigDecimal.valueOf(before.easinessFactor()).setScale(2),
                        "repetitions", before.repetitions(), "lapseCount", before.lapseCount(),
                        "intervalDays", before.intervalDays(), "dueAt", before.dueAt().toString())),
                Map.entry("after", Map.of("stage", afterStage.name(), "stateVersion", nextStateVersion,
                        "easeFactor", BigDecimal.valueOf(easinessFactor).setScale(2), "repetitions", repetitions,
                        "lapseCount", lapseCount, "intervalDays", intervalDays)));
    }
}
