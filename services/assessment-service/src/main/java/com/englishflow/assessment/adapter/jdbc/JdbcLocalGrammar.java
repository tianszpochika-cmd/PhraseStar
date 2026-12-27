package com.englishflow.assessment.adapter.jdbc;

import com.englishflow.assessment.adapter.content.HttpLocalGrammarMaterials;
import com.englishflow.assessment.domain.LocalGrammarMaterials;
import com.englishflow.assessment.domain.LocalGrammarMaterials.Kind;
import com.englishflow.assessment.domain.LocalGrammarMaterials.Topic;
import com.englishflow.assessment.domain.SafePayloads;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Supplier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

/** A version-specific grammar checkpoint and review queue. No mutation of placement, plan or vocabulary facts. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name={"assessment.local.grammar.enabled","assessment.persistence.enabled"},havingValue="true")
public final class JdbcLocalGrammar {
    private static final String TENANT="platform";
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final Clock clock;
    private final Supplier<LocalGrammarMaterials> source;

    @Autowired
    public JdbcLocalGrammar(JdbcTemplate jdbc, Clock clock, HttpLocalGrammarMaterials source) {
        this(jdbc,clock,(Supplier<LocalGrammarMaterials>)source);
    }

    JdbcLocalGrammar(JdbcTemplate jdbc, Clock clock, Supplier<LocalGrammarMaterials> source) {
        this.jdbc=jdbc;
        this.clock=clock;
        this.source=source;
        this.tx=new TransactionTemplate(new DataSourceTransactionManager(Objects.requireNonNull(jdbc.getDataSource())));
    }

    private record State(long revision, String phase, String code, long version, String digest, int variant, boolean review) {
        boolean matches(Topic topic) {
            return topic.topicCode().equals(code) && topic.contentVersionId()==version && topic.digest().equals(digest);
        }
    }
    private record Progress(String code,long version,String digest,long answered,long correct,
                            int variant,boolean right,long completed,String stage,Long due) {
        boolean matches(Topic topic) {
            return topic.topicCode().equals(code) && topic.contentVersionId()==version && topic.digest().equals(digest);
        }
        Map<String,Object> feedback(Topic topic) {
            var rule=topic.exercises().get(variant);
            var result=new LinkedHashMap<String,Object>();
            result.put("correct",right);
            result.put("completedAt",Instant.ofEpochMilli(completed).toString());
            result.put("example",rule.example(Kind.valueOf(topic.kind())));
            result.put("explanation",rule.explanation());
            if(!right)result.put("errorCategory",rule.errorCategory().name());
            return result;
        }
    }

    public Map<String,Object> read(String subject) {
        var material=source.get();
        return tx.execute(status->{
            State state=state(subject,false);
            var prior=progress(subject);
            var data=new LinkedHashMap<String,Object>();
            data.put("version",material.version());
            data.put("serverTime",clock.instant().toString());
            data.put("revision",state.revision);
            data.put("phase","IDLE");
            var topics=new ArrayList<Map<String,Object>>();
            for(Topic topic:material.topics()) {
                var record=prior.stream().filter(p->p.matches(topic)).findFirst().orElse(null);
                boolean active=state.matches(topic);
                var item=new LinkedHashMap<String,Object>();
                item.put("topicCode",topic.topicCode());
                item.put("point",topic.point());
                item.put("cefrLevel",topic.cefrLevel());
                item.put("contentCode",topic.contentCode());
                item.put("contentVersionId",topic.contentVersionId());
                item.put("kind",topic.kind());
                item.put("answered",record==null?0:record.answered);
                item.put("correct",record==null?0:record.correct);
                item.put("reviewStage",record==null?"NONE":record.stage);
                if(record!=null) {
                    if(record.due!=null)item.put("dueAt",Instant.ofEpochMilli(record.due).toString());
                    // No reference, answer or explanation for an item that can still be answered.
                    if(!active || !"QUESTION".equals(state.phase))item.put("latest",record.feedback(topic));
                }
                topics.add(item);
                if(!active)continue;
                var current=new LinkedHashMap<String,Object>();
                current.put("topicCode",topic.topicCode());
                current.put("review",state.review);
                current.put("exercise",topic.exercises().get(state.variant).visible());
                if("FEEDBACK".equals(state.phase)) {
                    if(record==null || record.variant!=state.variant)throw conflict();
                    current.put("feedback",record.feedback(topic));
                }
                data.put("current",current);
                data.put("phase",state.phase);
            }
            data.put("topics",topics);
            return data;
        });
    }

    public Map<String,Object> command(String subject,String key,Map<String,Object> body) {
        if(body==null || key==null || !key.matches("[a-zA-Z0-9._:-]{16,192}"))throw invalid();
        String action=String.valueOf(body.get("action"));
        boolean answer="ANSWER".equals(action);
        if(!Set.of("OPEN","REVIEW","NEXT","CLOSE","ANSWER").contains(action) || !body.keySet().equals(answer
                ? Set.of("action","expectedRevision","topicCode","contentVersionId","answer")
                : Set.of("action","expectedRevision","topicCode","contentVersionId")))throw invalid();
        long expected=number(body.get("expectedRevision"),0);
        long version=number(body.get("contentVersionId"),1);
        var material=source.get();
        var topic=material.topics().stream().filter(t->t.topicCode().equals(body.get("topicCode"))).findFirst()
                .orElseThrow(()->new ResponseStatusException(HttpStatus.NOT_FOUND,"grammar topic unavailable"));
        if(topic.contentVersionId()!=version)throw conflict();
        String request=SafePayloads.digest(body);
        String pin=topic.digest();
        return tx.execute(status->{
            var state=state(subject,true);
            var stored=jdbc.queryForList("""
                    SELECT request_digest,material_digest,revision FROM assessment_local_grammar_operation
                     WHERE tenant_id=? AND principal_id=? AND idempotency_key=?
                    """,TENANT,subject,key);
            if(!stored.isEmpty()) {
                var prior=stored.getFirst();
                if(!request.equals(prior.get("request_digest")) || !pin.equals(prior.get("material_digest")))throw conflict();
                return receipt(action,topic,((Number)prior.get("revision")).longValue());
            }
            if(state.revision!=expected)throw conflict();
            var previous=progress(subject).stream().filter(p->p.matches(topic)).findFirst().orElse(null);
            long now=clock.millis();
            long revision=state.revision+1;
            boolean review=state.review;
            int variant=state.variant;
            String phase;
            Boolean right=null;
            String cause=null;
            boolean starting="OPEN".equals(action) || "REVIEW".equals(action);
            if(starting) {
                // A withdrawn task must never strand the learner or let a different version inherit an answer.
                if(material.topics().stream().anyMatch(state::matches))throw conflict();
                review="REVIEW".equals(action);
                boolean pending=previous!=null && previous.due!=null;
                if(review!=pending || (review && previous.due>now))throw conflict();
                variant=review ? (previous.variant==1 ? 2 : 1) : 0;
                phase="QUESTION";
            } else {
                if(!state.matches(topic))throw conflict();
                if(answer) {
                    if(!"QUESTION".equals(state.phase))throw conflict();
                    var result=score(topic,variant,body.get("answer"));
                    right=result.correct();
                    if(!right)cause=result.errorCauseCandidates().getFirst();
                    record(subject,topic,pin,previous,variant,review,right,now);
                    phase="FEEDBACK";
                } else {
                    if(!("CLOSE".equals(action) && "QUESTION".equals(state.phase))
                            && !("NEXT".equals(action) && "FEEDBACK".equals(state.phase)))throw conflict();
                    phase="IDLE";
                }
            }
            boolean idle="IDLE".equals(phase);
            int changed=jdbc.update("""
                    UPDATE assessment_local_grammar_state
                       SET revision=?, phase=?, topic_code=?, content_version_id=?, material_digest=?, variant_no=?, review_mode=?
                     WHERE tenant_id=? AND principal_id=? AND revision=?
                    """,revision,phase,idle?null:topic.topicCode(),idle?null:version,idle?null:pin,
                    idle?null:variant,!idle&&review,TENANT,subject,expected);
            if(changed!=1)throw conflict();
            jdbc.update("""
                    INSERT INTO assessment_local_grammar_operation
                    (tenant_id,principal_id,idempotency_key,request_digest,revision,action_code,topic_code,content_version_id,
                     material_digest,variant_no,review_mode,correct,error_category,committed_ms)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                    """,TENANT,subject,key,request,revision,action,topic.topicCode(),version,pin,variant,review,right,cause,now);
            return receipt(action,topic,revision);
        });
    }

    private static com.englishflow.assessment.domain.ScoringResult score(Topic topic,int variant,Object raw) {
        if(!(raw instanceof Map<?,?> answer) || answer.size()!=1)throw invalid();
        var one=answer.entrySet().iterator().next();
        if(!(one.getKey() instanceof String key) || one.getValue()==null)throw invalid();
        try {
            return topic.score(variant,Map.of(key,one.getValue()));
        } catch (IllegalArgumentException malformed) {
            throw invalid();
        }
    }

    private static Map<String,Object> receipt(String action,Topic topic,long revision) {
        return Map.of("revision",revision,"action",action,"topicCode",topic.topicCode(),"contentVersionId",topic.contentVersionId());
    }

    private State state(String subject,boolean lock) {
        if(lock)jdbc.update("""
                INSERT INTO assessment_local_grammar_state (tenant_id,principal_id)
                VALUES (?,?) ON DUPLICATE KEY UPDATE revision=revision
                """,TENANT,subject);
        var rows=jdbc.query("""
                SELECT revision,phase,topic_code,content_version_id,material_digest,variant_no,review_mode
                  FROM assessment_local_grammar_state WHERE tenant_id=? AND principal_id=?
                """+(lock?" FOR UPDATE":""),(rs,i)->new State(rs.getLong(1),rs.getString(2),rs.getString(3),rs.getLong(4),
                rs.getString(5),rs.getInt(6),rs.getBoolean(7)),TENANT,subject);
        return rows.isEmpty()?new State(0,"IDLE",null,0,null,0,false):rows.getFirst();
    }

    private java.util.List<Progress> progress(String subject) {
        return jdbc.query("""
                SELECT topic_code,content_version_id,material_digest,answered,correct,last_variant,last_correct,completed_ms,
                       review_stage,next_due_ms
                  FROM assessment_local_grammar_topic WHERE tenant_id=? AND principal_id=?
                """,(rs,i)->new Progress(rs.getString(1),rs.getLong(2),rs.getString(3),rs.getLong(4),rs.getLong(5),
                        rs.getInt(6),rs.getBoolean(7),rs.getLong(8),rs.getString(9),rs.getObject(10,Long.class)),TENANT,subject);
    }

    private void record(String subject,Topic topic,String pin,Progress prior,int variant,boolean review,boolean right,long now) {
        String stage=!right ? "IMMEDIATE" : !review ? "NONE" : switch(prior.stage) {
            case "IMMEDIATE" -> "NEXT_DAY";
            case "NEXT_DAY" -> "WEEK";
            case "WEEK" -> "COMPLETED";
            default -> throw conflict();
        };
        Long due=switch(stage) {
            case "IMMEDIATE" -> now;
            case "NEXT_DAY" -> now+Duration.ofDays(1).toMillis();
            case "WEEK" -> now+Duration.ofDays(6).toMillis();
            default -> null;
        };
        jdbc.update("""
                INSERT INTO assessment_local_grammar_topic
                    (tenant_id,principal_id,topic_code,content_version_id,material_digest,answered,correct,last_variant,
                     last_correct,completed_ms,review_stage,next_due_ms)
                VALUES (?,?,?,?,?,1,?,?,?,?,?,?)
                ON DUPLICATE KEY UPDATE answered=answered+1,correct=correct+?,last_variant=?,last_correct=?,completed_ms=?,
                     review_stage=?,next_due_ms=?
                """,TENANT,subject,topic.topicCode(),topic.contentVersionId(),pin,right?1:0,variant,right,now,stage,due,
                right?1:0,variant,right,now,stage,due);
    }
    private static long number(Object raw,int min) {
        if(!(raw instanceof Integer || raw instanceof Long) || ((Number)raw).longValue()<min)throw invalid();
        return ((Number)raw).longValue();
    }
    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"invalid grammar operation");
    }
    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT,"grammar version, checkpoint or review stage changed");
    }
}
