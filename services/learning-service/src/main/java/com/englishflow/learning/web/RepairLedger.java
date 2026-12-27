package com.englishflow.learning.web;

import com.englishflow.learning.domain.CurriculumSchedule.Check;
import com.englishflow.learning.domain.RepairSchedule;
import com.englishflow.learning.domain.RepairSchedule.Availability;
import com.englishflow.learning.domain.RepairSchedule.Calendar;
import com.englishflow.learning.domain.RepairSchedule.Progress;
import com.englishflow.learning.domain.RepairSchedule.Stage;
import com.englishflow.learning.domain.RepairSchedule.Workflow;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** Verified repair facts live on the assignment that owns the actual Assessment
 * session. A later verification is a new assignment. Old receipts never change. */
final class RepairLedger {
    private static final String TENANT = "platform";
    private static final ObjectMapper JSON = new ObjectMapper();

    private RepairLedger() {}

    record Context(String sourceQuestionId, String sourceAttempt, String contentCode, long contentVersionId,
                   Progress progress, List<LocalDate> priorPasses, String variantId,
                   String variantSelectionRuleVersion, String variantCatalogDigest, String relationship,
                   int contentVariantRank) {
        Context {
            priorPasses = List.copyOf(priorPasses);
            if (!sourceQuestionId.matches("[1-9][0-9]{0,14}") || !sourceAttempt.matches("aatm_[a-zA-Z0-9._:-]{8,127}")
                    || contentVersionId < 1 || contentCode.isBlank() || sourceQuestionId.equals(variantId)
                    || !variantId.matches("[1-9][0-9]{0,14}") || !"P1_VARIANT_V1".equals(variantSelectionRuleVersion)
                    || !variantCatalogDigest.matches("[a-f0-9]{64}") || contentVariantRank < 1
                    || !Set.of("LEGAL_VARIANT", "CONTEXTUAL_EQUIVALENT").contains(relationship)) {
                throw conflict();
            }
        }

        Outcome settle(String score, Instant now) {
            Progress next;
            try {
                next = progress.settle(score, now, priorPasses);
            } catch (IllegalStateException rejected) {
                throw conflict();
            }
            List<LocalDate> passed = new ArrayList<>(priorPasses);
            if (next.state() == Workflow.REOPENED || next.state() == Workflow.REVIEW_QUEUE) passed.clear();
            else passed.add(now.atZone(ZoneId.of(progress.calendar().timezoneId())).toLocalDate());
            return new Outcome(RepairSchedule.RULE, next, List.copyOf(passed));
        }
    }

    record Outcome(String policy, Progress progress, List<LocalDate> passes) {}
    /** A new error is a separate verified practice, not a rewrite of the
     * previous D7 receipt. Its first repair will freeze the new source. */
    record Reopening(String attempt, Progress step) {}
    record Latest(Context selection, Outcome outcome, Reopening reopening) {
        Progress progress() {
            if (reopening != null) return reopening.step();
            return outcome == null ? selection.progress() : outcome.progress();
        }
        String sourceAttempt() { return reopening == null ? selection.sourceAttempt() : reopening.attempt(); }
        String status() {
            return switch (progress().state()) {
                case REVIEW_QUEUE, LEARNING -> "PENDING_RETRY";
                default -> progress().state().name();
            };
        }

        void project(Map<String, Object> item, Availability availability, Instant now) {
            item.put("mistakeStatus", status());
            item.put("contentVersionId", selection.contentVersionId());
            item.put("repairProgress", view(progress(), availability, now));
            if (!progress().isDue(now)) item.put("variantStatus", "PASSED");
            else if (availability != Availability.ACTIVE) item.put("variantStatus", "NO_VARIANT");
            else item.put("variantStatus", "AVAILABLE");
        }
    }

    record Snapshot(Map<String, Latest> byTarget, Set<String> verifiedToday, Set<String> repairAttempts) {
        List<Check> due(Map<?, ?> bank, Instant now) {
            if (byTarget.isEmpty()) return List.of();
            Set<Pin> published = published(bank);
            var checks = new ArrayList<Check>();
            byTarget.forEach((target, row) -> {
                Progress progress = row.progress();
                if (progress.due() == null || !progress.isDue(now) || availability(row.selection(), published) != Availability.ACTIVE) return;
                checks.add(new Check(row.selection().sourceQuestionId(), target, progress, row.outcome() == null));
            });
            return checks;
        }
    }

    record Pin(String original, String code, long version) {}

    record Book(Map<String, Latest> entries, Set<Pin> live, Set<String> repairAttempts, Instant now) {
        static final Book EMPTY = new Book(Map.of(), Set.of(), Set.of(), Instant.EPOCH);

        void project(String target, Map<String, Object> row) {
            var entry = entries.get(target);
            if (entry == null) return;
            entry.project(row, availability(entry.selection(), live), now);
            // A delay state is a repair workflow fact. It does not upgrade
            // the learner's global mastery projection.
            row.put("masteryStatus", "LEARNING");
        }
    }

    static Set<Pin> published(Map<?, ?> bank) {
        Set<Pin> approved = new HashSet<>();
        for (String key : List.of("items", "curriculumItems")) {
            if (!(bank.get(key) instanceof List<?> seeds)) continue;
            for (Object row : seeds) {
                if (!(row instanceof Map<?, ?> seed) || !Boolean.TRUE.equals(seed.get("hasRepairVariant"))
                        || !(seed.get("practiceRef") instanceof Map<?, ?> ref)
                        || !(ref.get("contentCode") instanceof String code) || code.isBlank()
                        || !(ref.get("contentVersionId") instanceof Number version) || version.longValue() < 1
                        || !(ref.get("questionItemId") instanceof String original)
                        || !original.equals(String.valueOf(seed.get("itemId")))) continue;
                approved.add(new Pin(original, code, version.longValue()));
            }
        }
        return approved;
    }

    static Availability availability(Context context, Set<Pin> published) {
        return published.contains(new Pin(context.sourceQuestionId(), context.contentCode(), context.contentVersionId()))
                ? Availability.ACTIVE : Availability.WAITING_FOR_CONTENT;
    }

    static Snapshot read(JdbcTemplate jdbc, String subject, Instant dayStart) {
        var rows = jdbc.queryForList("""
                SELECT target_id, target_version, attempt_id, repair_context_json, repair_outcome_json,
                       settled_at >= ? AS verified_today
                  FROM learning_verified_practice
                 WHERE tenant_id = ? AND principal_id = ? AND practice_kind = 'REPAIR'
                   AND repair_context_json IS NOT NULL
                 ORDER BY target_version DESC
                """, java.sql.Timestamp.from(dayStart), TENANT, subject);
        var latest = new LinkedHashMap<String, Latest>();
        var today = new HashSet<String>();
        var attempts = new HashSet<String>();
        for (Map<String, Object> row : rows) {
            var step = latest(row);
            if (row.get("attempt_id") instanceof String attempt && !attempt.isBlank()) attempts.add(attempt);
            var target = String.valueOf(row.get("target_id"));
            latest.putIfAbsent(target, step);
            if (step.selection().progress().stage() != Stage.IMMEDIATE_REPAIR && step.outcome() != null
                    && row.get("verified_today") instanceof Number ok && ok.intValue() == 1) {
                today.add(step.selection().sourceQuestionId());
            }
        }
        return new Snapshot(afterMastery(jdbc,subject,latest), Set.copyOf(today), Set.copyOf(attempts));
    }

    static Latest forOpen(JdbcTemplate jdbc,String subject,String target,Map<String,Object> row) {
        Latest step=latest(row);
        return step==null ? null : afterMastery(jdbc,subject,Map.of(target,step)).get(target);
    }

    // Only an owner-settled, ordinary ZERO on the same immutable question
    // and edition can start another cycle. Never infer it from a mutable
    // assessment status, delivery time, regraded variant or client signal.
    private static Map<String,Latest> afterMastery(JdbcTemplate jdbc,String subject,Map<String,Latest> latest) {
        if (latest.values().stream().noneMatch(step->step.progress().state()==Workflow.MASTERED)) {
            return Map.copyOf(latest);
        }
        var failures=jdbc.queryForList("""
                SELECT r.target_id, r.target_version, p.attempt_id
                  FROM learning_verified_practice r JOIN learning_verified_practice p
                    ON p.tenant_id=r.tenant_id AND p.principal_id=r.principal_id
                   AND p.question_item_id=r.repair_context_json->>'$.sourceQuestionId'
                   AND p.content_version_id=r.content_version_id
                   AND CAST(p.content_code AS BINARY)=CAST(r.content_code AS BINARY)
                   AND p.settled_at>r.settled_at
                 WHERE r.tenant_id=? AND r.principal_id=? AND r.practice_kind='REPAIR'
                   AND r.repair_outcome_json->>'$.progress.state'='MASTERED'
                   AND p.practice_kind IN ('TODAY','VOCABULARY') AND p.curriculum_outcome='ZERO'
                   AND p.curriculum_dimension IS NOT NULL AND p.curriculum_item_code IS NOT NULL
                   AND p.attempt_id IS NOT NULL AND p.session_id IS NOT NULL AND p.settlement_key IS NOT NULL
                   AND p.receipt_json->>'$.status'='COMPLETED'
                 ORDER BY p.settled_at DESC, p.target_version DESC, p.attempt_id DESC
                """,TENANT,subject);
        if (failures.isEmpty()) return Map.copyOf(latest);
        var updated=new LinkedHashMap<>(latest);
        Calendar current=null;
        for (var row:failures) {
            var target=String.valueOf(row.get("target_id"));
            var last=updated.get(target);
            if (last==null || last.progress().state()!=Workflow.MASTERED ||
                    last.selection().progress().version()!=((Number)row.get("target_version")).longValue()) continue;
            if (current==null) current=calendar(jdbc,subject);
            if (current==null) throw conflict();
            var step=new Progress(Workflow.REOPENED,Stage.IMMEDIATE_REPAIR,current,null,last.progress().version()+1);
            updated.put(target,new Latest(last.selection(),last.outcome(),new Reopening((String)row.get("attempt_id"),step)));
        }
        return Map.copyOf(updated);
    }

    static Latest latest(Map<String, Object> row) {
        if (row == null || row.get("repair_context_json") == null) return null;
        Context selection = JSON.readValue(String.valueOf(row.get("repair_context_json")), Context.class);
        Outcome outcome = row.get("repair_outcome_json") == null ? null
                : JSON.readValue(String.valueOf(row.get("repair_outcome_json")), Outcome.class);
        if (selection.progress().version() != ((Number) row.get("target_version")).longValue()
                || outcome != null && outcome.progress().version() != selection.progress().version() + 1) throw conflict();
        return new Latest(selection, outcome, null);
    }

    static Calendar calendar(JdbcTemplate jdbc, String subject) {
        var inputs = jdbc.queryForList("""
                SELECT i.input_json FROM learning_plan_input_snapshot i JOIN b25_learning_plan p
                  ON p.tenant_id=i.tenant_id AND p.principal_id=i.principal_id AND p.plan_id=CONCAT('plan-',i.plan_id)
                 WHERE i.tenant_id=? AND i.principal_id=? AND p.status='ACTIVE'
                 ORDER BY i.pin_version DESC LIMIT 1
                """, TENANT, subject);
        if (inputs.isEmpty()) return null;
        var data = JSON.readValue(String.valueOf(inputs.getFirst().get("input_json")), Map.class);
        if (!(data.get("timezone") instanceof String zone) || !(data.get("weeklyStudyDays") instanceof List<?> days)
                || !days.stream().allMatch(Integer.class::isInstance)) throw conflict();
        return new Calendar(zone, days.stream().map(Integer.class::cast).toList());
    }

    static Map<String, Object> view(Progress progress, Availability available, Instant now) {
        return view(progress, available, progress.isDue(now));
    }

    static Map<String, Object> view(Progress progress, Availability available, boolean due) {
        var view = new LinkedHashMap<String, Object>();
        view.put("workflowState", progress.state().name());
        view.put("verificationStage", progress.stage().name());
        view.put("repairAvailability", available.name());
        view.put("isDue", due);
        view.put("timezoneId", progress.calendar().timezoneId());
        view.put("weeklyStudyDays", progress.calendar().weeklyStudyDays());
        view.put("stateVersion", progress.version());
        if (progress.due() != null) {
            view.put("nominalDueLocalDate", progress.due().nominalDueLocalDate().toString());
            view.put("scheduledDueLocalDate", progress.due().scheduledDueLocalDate().toString());
            view.put("dueAt", progress.due().dueAt().toString());
        }
        return Map.copyOf(view);
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "repair verification is unavailable");
    }
}
