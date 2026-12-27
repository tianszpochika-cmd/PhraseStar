package com.englishflow.learning.domain;

import java.time.Instant;
import java.util.*;

/**
 * P1_DAILY_PLAN_V1, deterministic allocation over already authorized, version-pinned
 * owner candidates. No stored due date or completed fact is modified by allocation.
 * Endpoints without per-item time estimates keep the legacy ReviewBudget policy.
 */
public final class DailyAllocation {
    private DailyAllocation() {}

    public enum Priority {
        RECOVERY_REQUIRED, DELAY_VERIFICATION_DUE, SRS_OVERDUE_OR_DUE, MISTAKE_REPAIR,
        GOAL_CRITICAL, NEW_CORE, OPTIONAL
    }

    public record Candidate(String id, Priority priority, int estimatedMinutes, Instant dueAt,
                            int risk, int goalAffinity, Instant lastEvidenceAt, String reason) {
        public Candidate {
            Objects.requireNonNull(priority);
            if (id == null || id.isBlank() || reason == null || reason.isBlank() ||
                    estimatedMinutes < 1 || estimatedMinutes > 45 || risk < 0 || goalAffinity < 0)
                throw new IllegalArgumentException("invalid daily candidate");
            if ((priority == Priority.DELAY_VERIFICATION_DUE || priority == Priority.SRS_OVERDUE_OR_DUE)
                    && dueAt == null) throw new IllegalArgumentException("review requires a due date");
        }
        boolean review() { return priority.compareTo(Priority.MISTAKE_REPAIR) <= 0; }
    }

    public record Plan(List<Candidate> today, List<Candidate> deferred, int usedMinutes,
                       int reviewLimit, boolean catchUp, int catchUpDays) {
        public Plan {
            today = List.copyOf(today);
            deferred = List.copyOf(deferred);
        }
    }

    private static final Comparator<Candidate> ORDER = Comparator.comparing(Candidate::priority)
            .thenComparing(Candidate::dueAt, Comparator.nullsLast(Comparator.naturalOrder()))
            .thenComparing(Comparator.comparingInt(Candidate::risk).reversed())
            .thenComparing(Comparator.comparingInt(Candidate::goalAffinity).reversed())
            .thenComparing(Candidate::lastEvidenceAt, Comparator.nullsFirst(Comparator.naturalOrder()))
            .thenComparing(Candidate::id);

    public static Plan allocate(int minutes, Instant now, Collection<Candidate> candidates) {
        if (minutes != 5 && minutes != 15 && minutes != 30 && minutes != 45)
            throw new IllegalArgumentException("unknown daily budget");
        Objects.requireNonNull(now);
        var ids = new HashSet<String>();
        var ordered = new ArrayList<Candidate>();
        for (var item : candidates) {
            if (!ids.add(item.id())) throw new IllegalArgumentException("duplicate candidate");
            if (item.priority() != Priority.OPTIONAL && (item.dueAt() == null || !item.dueAt().isAfter(now)))
                ordered.add(item);
        }
        ordered.sort(ORDER);
        int normal = minutes * 2 / 5;
        int workload = ordered.stream().filter(Candidate::review).mapToInt(Candidate::estimatedMinutes).sum();
        boolean catchUp = workload > normal * 2;
        boolean urgent = ordered.stream().anyMatch(c -> c.review() && (c.priority() == Priority.DELAY_VERIFICATION_DUE
                || c.priority() == Priority.RECOVERY_REQUIRED || (c.dueAt() != null && c.dueAt().isBefore(now))));
        int cap = catchUp || urgent ? minutes * 7 / 10 : normal;
        var today = new ArrayList<Candidate>();
        var deferred = new ArrayList<Candidate>();
        int used = 0;
        for (var item : ordered) {
            if (!item.review()) continue;
            if (used + item.estimatedMinutes() <= cap) {
                today.add(item);
                used += item.estimatedMinutes();
            } else deferred.add(item);
        }
        int newLimit = catchUp ? minutes / 5 : minutes - used;
        int goalLimit = Math.max(0, newLimit - (catchUp ? 0 : minutes / 5));
        int goalUsed = 0;
        for (var item : ordered) {
            if (item.priority() != Priority.GOAL_CRITICAL) continue;
            if (goalUsed + item.estimatedMinutes() <= goalLimit) {
                today.add(item);
                goalUsed += item.estimatedMinutes();
                if (catchUp) break; // Retain one light goal instead of refilling a review backlog.
            }
        }
        // Rotate skills, then fill spare minutes with whole goal items. Never split
        // an exercise or reserve a slot for a game to make a budget appear full.
        int freshUsed = goalUsed;
        for (var tier : List.of(Priority.NEW_CORE, Priority.GOAL_CRITICAL)) {
            if (catchUp && tier == Priority.GOAL_CRITICAL) break;
            for (var item : ordered) {
                if (item.priority() != tier || today.contains(item)) continue;
                if (freshUsed + item.estimatedMinutes() <= newLimit) {
                    today.add(item);
                    freshUsed += item.estimatedMinutes();
                }
            }
        }
        today.sort(ORDER);
        int days = catchUp ? Math.clamp(Math.ceilDiv(workload, cap), 2, 7) : 0;
        return new Plan(today, deferred, used + freshUsed, cap, catchUp, days);
    }
}
