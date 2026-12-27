package com.englishflow.learning.domain;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Objects;

/**
 * Deterministic SM-2/review rule interpreter. The algorithm version is part of the event facts so
 * future rule changes can replay historical reviews with the correct interpreter.
 */
public final class Sm2Scheduler {

    public static final String ALGORITHM_VERSION = "SM2_Q03_V1";
    private static final BigDecimal MIN_EASE = new BigDecimal("1.30");
    private static final BigDecimal MAX_EASE = new BigDecimal("2.50");
    private static final BigDecimal BONUS = new BigDecimal("0.10");
    private static final BigDecimal BASE_PENALTY = new BigDecimal("0.08");
    private static final BigDecimal PENALTY_STEP = new BigDecimal("0.02");
    private static final int[] INTERVAL_ANCHORS = {0, 1, 3, 7, 15, 30, 90};

    private Sm2Scheduler() {
    }

    public static Sm2ReviewResult review(SrsState state, int rawQuality,
            ReviewConfidence confidence, Instant reviewedAt) {
        Objects.requireNonNull(state, "state is required");
        Objects.requireNonNull(confidence, "confidence is required");
        Objects.requireNonNull(reviewedAt, "reviewedAt is required");
        if (rawQuality < 0 || rawQuality > 3) {
            throw new LearningDomainException(LearningDecisionCode.INVALID_REVIEW,
                    "quality must be between 0 and 3");
        }
        if (state.lastReviewedAt() != null && reviewedAt.isBefore(state.lastReviewedAt())) {
            throw new LearningDomainException(LearningDecisionCode.REVIEW_OUT_OF_ORDER,
                    "reviewedAt cannot move backwards for an SRS state");
        }

        int effectiveQuality = confidence.capQuality(rawQuality);
        BigDecimal distance = BigDecimal.valueOf(3 - effectiveQuality);
        BigDecimal penalty = distance.multiply(BASE_PENALTY.add(distance.multiply(PENALTY_STEP)));
        BigDecimal nextEf = BigDecimal.valueOf(state.easinessFactor()).add(BONUS).subtract(penalty)
                .setScale(2, RoundingMode.HALF_UP).max(MIN_EASE).min(MAX_EASE);

        int repetitions;
        int intervalDays;
        int lapseCount = state.lapseCount();
        if (effectiveQuality < 2) {
            repetitions = 0;
            intervalDays = 1;
            lapseCount++;
        } else {
            repetitions = state.repetitions() + 1;
            intervalDays = repetitions <= 6
                    ? INTERVAL_ANCHORS[repetitions]
                    : Math.max(1, Math.min(365,
                            nextEf.multiply(BigDecimal.valueOf(state.intervalDays()))
                                    .setScale(0, RoundingMode.HALF_UP).intValueExact()));
        }

        SrsStage after = effectiveQuality < 3 && state.stage() != SrsStage.NEW
                ? SrsStage.LEARNING
                : SrsStage.from(repetitions, intervalDays, effectiveQuality);
        SrsStage.assertTransition(state.stage(), after);
        ZoneId zone = ZoneId.of(state.timeZoneId());
        LocalDateTime local = reviewedAt.atZone(zone).toLocalDateTime().plusDays(intervalDays);
        Instant dueAt = resolveLocalTime(local, zone);
        return new Sm2ReviewResult(
                state.stage(), after, rawQuality, effectiveQuality, nextEf.doubleValue(), repetitions,
                intervalDays, lapseCount, dueAt, reviewedAt, state.stateVersion() + 1);
    }

    /** P1_TIME_SYNC_V1 shared by SRS and delayed verification. */
    static Instant resolveLocalTime(LocalDateTime local, ZoneId zone) {
        var transition = zone.getRules().getTransition(local);
        if (transition != null && transition.isGap()) local = transition.getDateTimeAfter();
        return local.atZone(zone).withEarlierOffsetAtOverlap().toInstant();
    }
}
