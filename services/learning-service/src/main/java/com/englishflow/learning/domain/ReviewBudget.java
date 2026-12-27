package com.englishflow.learning.domain;

import java.util.List;
import java.util.Map;

/** Due reviews stay on today's list. Minutes past the budget are postponed, not debt. */
public final class ReviewBudget {
    public static final int MINUTES_PER_ITEM = 5;
    public static final String DUE = "DUE";
    public static final String DEFERRED = "DEFERRED";
    public static final String DEFERRED_COPY = "今天排不下，已顺延，这不是欠账。";

    private ReviewBudget() {
    }

    /** Settled TODAY receipts count even after they leave the due queue. */
    public static int remainingMinutes(int targetMinutes, int completedToday) {
        if (completedToday < 0) throw new IllegalArgumentException("negative completed count");
        return (int) Math.max(0L, (long) targetMinutes - (long) completedToday * MINUTES_PER_ITEM);
    }

    public static int arrange(List<Map<String, Object>> items, int targetMinutes) {
        int budget = Math.max(0, targetMinutes);
        int used = 0;
        int deferred = 0;
        for (Map<String, Object> item : items) {
            if (used + MINUTES_PER_ITEM <= budget) {
                item.put("arrangement", DUE);
                used += MINUTES_PER_ITEM;
            } else {
                item.put("arrangement", DEFERRED);
                item.put("arrangementCopy", DEFERRED_COPY);
                deferred++;
            }
        }
        return deferred;
    }
}
