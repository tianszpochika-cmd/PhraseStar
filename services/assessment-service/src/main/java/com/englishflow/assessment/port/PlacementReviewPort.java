package com.englishflow.assessment.port;

import java.util.Map;

/**
 * Right option and explanation of every item in one placement bank version.
 * Content-service owns both. Callers read this only for a completed placement.
 */
public interface PlacementReviewPort {
    /** Keyed by item id. */
    Map<Long, ItemReview> review(long contentVersionId);

    /** Explanation text by locale. Empty when the item has none. */
    record ItemReview(String answerOptionId, Map<String, String> explanation) {
        public ItemReview {
            if (answerOptionId == null || answerOptionId.isBlank()) {
                throw new IllegalArgumentException("placement review needs the right option");
            }
            explanation = explanation == null ? Map.of() : Map.copyOf(explanation);
        }
    }
}
