package com.englishflow.learning.localreview;

import com.englishflow.learning.application.PlanningInputAssembler;
import com.englishflow.learning.domain.CurriculumSchedule;
import com.englishflow.learning.domain.LearningPeriodReport;
import com.englishflow.learning.domain.Sm2Scheduler;
import java.time.Instant;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;

/** An in-app summary of the learner's current, authorized vocabulary queue.
 * Its immutable source is the prior assessed receipt for the first due item.
 * Reading the first item does not dismiss the rest of the same day's queue. */
final class LocalSrsQueue {
    record Anchor(String reference,String attempt,String question,String code,long version,Instant due) {}
    private final JdbcTemplate jdbc;
    private final String owner;
    private final LocalReviewChannel channel;
    private final String queue;
    private final List<CurriculumSchedule.Task> tasks;

    LocalSrsQueue(JdbcTemplate jdbc,LocalReviewChannel channel,String owner,String plan,
                  Instant now,List<CurriculumSchedule.Task> ready) {
        this.jdbc=jdbc;
        this.channel=channel;
        this.owner=owner;
        var day=now.atZone(LearningPeriodReport.LEARNING_DAY).toLocalDate();
        queue="rq_"+hash(String.join("|",channel.run(),owner,"SRS",plan,day.toString())).substring(0,32);
        tasks=ready.stream().filter(t->t.revision()>1 && !now.isBefore(t.due())
                && t.seed().skill()==CurriculumSchedule.Skill.VOCABULARY
                && t.seed().course().startsWith("lab.practice.")).toList();
    }

    boolean hasReviews() { return !tasks.isEmpty(); }

    Anchor first(boolean lock) {
        for (var task:tasks) {
            var seed=task.seed();
            var anchors=jdbc.query("""
                    SELECT s.last_idempotency_key,p.attempt_id,s.due_at
                      FROM b25_learning_srs_state s JOIN learning_verified_practice p
                        ON p.tenant_id=s.tenant_id AND p.principal_id=s.principal_id
                       AND p.practice_ref=CAST(s.last_idempotency_key AS BINARY)
                     WHERE s.tenant_id='platform' AND s.principal_id=? AND s.item_id=?
                       AND s.verified_algorithm_version=? AND s.review_count=?
                       AND p.content_code=? AND p.content_version_id=? AND p.question_item_id=?
                       AND p.practice_kind IN ('TODAY','VOCABULARY') AND p.curriculum_dimension='VOCABULARY'
                       AND p.settled_at IS NOT NULL AND p.attempt_id IS NOT NULL AND p.receipt_json IS NOT NULL
                       AND p.curriculum_outcome IN ('FULL','ZERO')
                    """+(lock?" FOR UPDATE":""),(r,n)->new Anchor(r.getString(1),r.getString(2),seed.id(),
                            seed.course(),seed.version(),r.getTimestamp(3).toInstant()),
                    owner,seed.id(),Sm2Scheduler.ALGORITHM_VERSION,task.revision()-1,seed.course(),seed.version(),seed.id());
            if(anchors.size()==1 && task.due().equals(anchors.getFirst().due())) return anchors.getFirst();
        }
        return null;
    }

    LocalReviewWire.Payload payload(Anchor anchor) {
        String digest=hash(String.join("|",queue,anchor.question(),anchor.code(),String.valueOf(anchor.version()),
                anchor.attempt(),anchor.reference(),anchor.due().toString(),Sm2Scheduler.ALGORITHM_VERSION));
        return new LocalReviewWire.Payload("platform",channel.alias(),queue,1,"SRS",anchor.due(),digest);
    }

    String recheck(LocalReviewWire.Payload expected,String reference,Instant now) {
        if (!queue.equals(expected.queueItemId()) || expected.queueVersion()!=1 || !"SRS".equals(expected.verificationStage())) return "STALE";
        if (now.isBefore(expected.dueAt())) return "NOT_DUE";
        if (!hasReviews()) return "STALE";
        var rows=jdbc.query("""
                SELECT practice_ref,attempt_id,question_item_id,content_code,content_version_id
                  FROM learning_verified_practice
                 WHERE tenant_id='platform' AND principal_id=? AND practice_ref=?
                   AND practice_kind IN ('TODAY','VOCABULARY') AND curriculum_dimension='VOCABULARY'
                   AND settled_at IS NOT NULL AND receipt_json IS NOT NULL AND attempt_id IS NOT NULL
                   AND curriculum_outcome IN ('FULL','ZERO')
                """,(r,n)->new Anchor(r.getString(1),r.getString(2),r.getString(3),r.getString(4),r.getLong(5),expected.dueAt()),
                owner,reference);
        if (rows.size()!=1 || !payload(rows.getFirst()).equals(expected)) return "STALE";
        return first(false)!=null ? "ACTIVE" : "STALE";
    }

    private static String hash(String value) { return PlanningInputAssembler.sha256(value); }
}
