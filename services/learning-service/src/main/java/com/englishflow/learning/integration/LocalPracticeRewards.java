package com.englishflow.learning.integration;

import com.englishflow.learning.adapter.jdbc.JdbcLearningOutboxRelay;
import com.englishflow.learning.application.PlanningInputAssembler;
import com.englishflow.learning.domain.LearningTenantScope;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

/** M1-014 / M5-013: produce only newly server-settled work of the dedicated
 * local fixture. No goal estimate, UI request or client reward enters the payload. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="learning.local.rewards.enabled",havingValue="true")
public final class LocalPracticeRewards {
    private static final String RULE="P1_TASK_COMPLETION_V1";
    private final String run;
    private final String ownerHash;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final LearningOutboxKafkaRelay relay;

    public LocalPracticeRewards(@Value("${learning.local.rewards.run}") String run,
            @Value("${learning.local.rewards.owner}") String ownerHash,JdbcTemplate jdbc,
            TransactionTemplate tx, ObjectMapper json,LearningEventRelayProperties normal,
            @Qualifier("learningEventKafkaTemplate") KafkaTemplate<String,String> kafka) {
        if (!run.matches("[0-9a-f]{16}") || !ownerHash.matches("[0-9a-f]{64}")
                || !normal.getBootstrapServers().equals("127.0.0.1:19092")) throw new IllegalArgumentException("invalid local fixture");
        this.run=run;
        this.ownerHash=ownerHash;
        this.jdbc=jdbc;
        this.json=json;
        var props=new LearningEventRelayProperties();
        props.setTopic("local.phrasestar.completion."+run);
        props.setInstanceId("local-completion-"+run);
        props.setBatchSize(10);
        relay=new LearningOutboxKafkaRelay(new JdbcLearningOutboxRelay(jdbc,tx,run),kafka,props,Clock.systemUTC());
    }

    @Scheduled(fixedDelay=3000,initialDelay=10000)
    public void publish() { relay.poll(); }

    public void append(String subject,String practice,String attempt,String outcome,Map<?,?> snapshot,Instant time) {
        if (!PlanningInputAssembler.sha256(subject).equals(ownerHash)) return;
        if (!TransactionSynchronizationManager.isActualTransactionActive()) throw new IllegalStateException("settlement transaction required");
        var scope=LearningTenantScope.forPhaseOne(subject,LearningTenantScope.stableUserIdFor(subject));
        String event=UUID.randomUUID().toString();
        String trace=event.replace("-","");
        String completion="practice-"+run+"-"+practice;
        var stamp=Timestamp.from(time);
        var payload=payload(subject,completion,attempt,outcome,snapshot,time,event);
        jdbc.update("""
                INSERT INTO learning_local_completion_outbox
                  (event_id,tenant_id,principal_id,user_id,aggregate_type,aggregate_id,
                   event_type,event_name,schema_version,event_version,actor_id,dedupe_key,payload_json,
                   request_id,trace_id,occurred_at,status,attempt_count,available_at,created_at)
                VALUES (?,?,?,?,'learning_task_completion',?,'learning.task.completed.v2',
                        'learning.task.completed.v2','2.0.0',2,?,?,?, ?,?,?,'PENDING',0,?,?)
                """,event,scope.tenantId(),subject,scope.userId(),completion,subject,completion,
                json.writeValueAsString(payload),"req_"+trace,trace,stamp,stamp,stamp);
    }

    static Map<String,Object> payload(String subject,String completion,String attempt,String grade,
            Map<?,?> snapshot,Instant at,String event) {
        if (!completion.matches("practice-[a-f0-9]{16}-fact_[a-f0-9]{32}") ||
                !attempt.matches("aatm_[A-Za-z0-9._:-]{8,127}") || !("FULL".equals(grade)||"ZERO".equals(grade)) ||
                !"PINNED".equals(snapshot.get("pinStatus")) ||
                !(snapshot.get("snapshotHash") instanceof String hash) || !hash.matches("[a-f0-9]{64}") ||
                !(snapshot.get("contentVersionId") instanceof Number version) || version.longValue()<1 ||
                !(snapshot.get("contentEpoch") instanceof Number epoch) || epoch.longValue()<0 ||
                !(snapshot.get("snapshotId") instanceof Number pin) || pin.longValue()<1) {
            throw new IllegalArgumentException("missing learning evidence");
        }
        var content=Map.of("contentVersionId",version.longValue(),"contentEpoch",epoch.longValue(),
                "snapshotId",pin.toString(),"snapshotHash",hash);
        String rule=PlanningInputAssembler.sha256(RULE+"|ASSESSED|ONE_ATTEMPT|PINNED|READY|FULL_OR_ZERO");
        return Map.ofEntries(Map.entry("completionId",completion),Map.entry("subjectRef",subject),
                Map.entry("taskId",completion),Map.entry("completionVersion","1"),
                Map.entry("taskStatus","COMPLETED"),Map.entry("completionFact","SERVER_SETTLED"),
                Map.entry("completedAt",at.toString()),Map.entry("rootEventId",event),Map.entry("contentPin",content),
                Map.entry("rulePin",Map.of("completionRuleVersion",RULE,"ruleDigest",rule)),
                Map.entry("outcomeDigest",PlanningInputAssembler.sha256(completion+"|"+attempt+"|"+grade+"|"+hash)));
    }
}
