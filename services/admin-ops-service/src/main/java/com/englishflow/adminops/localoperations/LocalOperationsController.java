package com.englishflow.adminops.localoperations;

import com.englishflow.adminops.domain.AdminOpsException;
import com.englishflow.adminops.domain.AdminPermission;
import com.englishflow.adminops.domain.AdminPrincipal;
import com.englishflow.adminops.domain.ReferenceRedactor;
import com.englishflow.adminops.risk.*;
import com.englishflow.adminops.security.AdminOpsAuthenticationToken;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;

/** The fixed local partition has no route to IAM containment or a real learner record. */
@RestController
@RequestMapping("/internal/v1/admin-ops/local-lab")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="local.operations.enabled",havingValue="true")
public final class LocalOperationsController {
    private static final String PARTITION = "platform-local-ops";
    private static final List<String> STEPS = List.of("FILE","TRIAGE","ISOLATE","ESCALATE","CLOSE");
    private static final List<String> STATES = List.of("OPEN","TRIAGED","ACTIONED","ESCALATED","CLOSED");
    private final JdbcTemplate jdbc;
    private final RiskCaseService risks;
    private final TransactionTemplate tx;
    private final Clock clock;

    public LocalOperationsController(JdbcTemplate jdbc,RiskCaseService risks,Clock clock) {
        this.jdbc = jdbc;
        this.risks = risks;
        this.clock = clock;
        tx = new TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource()));
        tx.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    private record Sample(String id,String event,String trace,int stage,boolean isolated,Instant opened) {
        Map<String,Object> show(int step) {
            if (step < 1 || step > stage || stage > STEPS.size() || isolated != (stage >= 3)) throw conflict();
            return Map.of("caseId",id,"eventId",event,"traceId",trace,"state",STATES.get(step-1),
                    "history",STEPS.subList(0,step),"isolated",step>=3,"openedAt",opened.toString());
        }
    }

    private static AdminPrincipal actor(Authentication auth,boolean write) {
        if (!(auth instanceof AdminOpsAuthenticationToken token) || !token.isAuthenticated()
                || !(token.getCredentials() instanceof Jwt jwt)) throw AdminOpsException.unauthenticated();
        var principal = token.adminPrincipal();
        if (!"access".equals(jwt.getClaimAsString("token_type")) || !"platform".equals(principal.tenantId())
                || principal.isWorkload() || !principal.hasPermission("ops.local.read")
                || write && !principal.hasPermission("ops.local.make")) {
            throw AdminOpsException.forbidden("LOCAL_OPS_DENIED","local permission required");
        }
        // Scoped adapter for this partition only. A read never grants risk writes.
        var scopes = write ? Set.of(AdminPermission.RISK_CASE_READ,AdminPermission.RISK_CASE_WRITE)
                : Set.of(AdminPermission.RISK_CASE_READ);
        return new AdminPrincipal(ReferenceRedactor.opaque("ops",principal.subjectId()),PARTITION,scopes,Set.of(),null);
    }

    @GetMapping
    public ResponseEntity<Map<String,Object>> read(Authentication auth,
            @RequestParam(name="caseId",required=false) String caseId,
            @RequestParam(name="cursor",required=false) String cursor,
            @RequestParam(name="pageSize",defaultValue="20") int size,
            @RequestHeader(name="X-Request-Id",required=false) String requestId,
            @RequestHeader(name="X-Trace-Id",required=false) String traceId) {
        var principal = actor(auth,false);
        if (size<1 || size>100 || (caseId!=null && cursor!=null)) throw invalid();
        if (cursor!=null) validId(cursor);
        if (caseId != null) validId(caseId);
        var cases = tx.execute(status -> {
            List<String> samples;
            if (caseId!=null) samples=List.of(caseId);
            else if (cursor==null) samples=jdbc.queryForList(
                    "SELECT case_id FROM local_ops_case ORDER BY opened_at DESC,case_id LIMIT ?",String.class,size+1);
            else {
                var anchor=jdbc.queryForList("SELECT opened_at FROM local_ops_case WHERE case_id=?",Timestamp.class,cursor);
                if (anchor.size()!=1) throw invalid();
                samples=jdbc.queryForList("""
                        SELECT case_id FROM local_ops_case WHERE opened_at < ? OR (opened_at = ? AND case_id > ?)
                        ORDER BY opened_at DESC,case_id LIMIT ?
                        """,String.class,anchor.getFirst(),anchor.getFirst(),cursor,size+1);
            }
            return samples.stream().map(id -> {
                var sample = sample(id);
                verify(sample,risks.get(principal,id));
                return sample.show(sample.stage);
            }).toList();
        });
        return page(cases,size,requestId,traceId);
    }

    private ResponseEntity<Map<String,Object>> page(List<Map<String,Object>> rows,int size,String requestId,String traceId) {
        boolean more=rows.size()>size;
        String request=requestId!=null && requestId.matches("[A-Za-z][A-Za-z0-9._-]{7,127}") ? requestId : "req_"+UUID.randomUUID();
        String trace=traceId!=null && traceId.matches("[a-f0-9]{32}") ? traceId : UUID.randomUUID().toString().replace("-","");
        var meta=new java.util.LinkedHashMap<String,Object>();
        meta.put("requestId",request);
        meta.put("traceId",trace);
        meta.put("apiVersion","v1");
        meta.put("schemaVersion","1.0.0");
        meta.put("serverTime",clock.instant().toString());
        meta.put("pageSize",size);
        meta.put("hasMore",more);
        meta.put("nextCursor",more ? rows.get(size-1).get("caseId") : null);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header("X-Request-Id",request)
                .header("X-Trace-Id",trace).header("X-API-Version","v1")
                .body(Map.of("data",Map.of("cases",rows.stream().limit(size).toList()),"meta",meta));
    }


    @PostMapping
    public ResponseEntity<Map<String,Object>> handle(Authentication auth,
            @RequestHeader(name="Idempotency-Key",required=false) String key,
            @RequestBody(required=false) Map<String,Object> body) {
        var principal = actor(auth,true);
        if (key == null || key.isBlank() || key.length()<16 || key.length()>160 || body == null
                || !(body.get("action") instanceof String action) || !STEPS.contains(action)) throw invalid();
        boolean file = action.equals("FILE");
        if (!body.keySet().equals(file ? Set.of("action") : Set.of("action","caseId"))) throw invalid();
        String target = file ? null : validId(body.get("caseId"));
        String hash = ReferenceRedactor.sha256(principal.subjectId() + "|" + key);
        return tx.execute(status -> {
            Instant now = clock.instant();
            Timestamp time = Timestamp.from(now);
            jdbc.update("""
                    INSERT INTO local_ops_write(key_hash,operation,applied_at) VALUES (?,?,?)
                    ON DUPLICATE KEY UPDATE key_hash=key_hash
                    """,hash,action,time);
            String prior = jdbc.queryForObject("""
                    SELECT operation,case_id FROM local_ops_write WHERE key_hash=? FOR UPDATE
                    """,(row,n) -> {
                if (!action.equals(row.getString("operation"))) throw conflict();
                return row.getString("case_id");
            },hash);
            int step = STEPS.indexOf(action)+1;
            if (prior != null) {
                if (!file && !target.equals(prior)) throw conflict();
                return ok(sample(prior).show(step));
            }
            Sample value;
            if (file) {
                String event = UUID.randomUUID().toString();
                String trace = UUID.randomUUID().toString().replace("-","");
                var draft = new RiskFileDraft(RiskCategory.EXPORT_ANOMALY,RiskSeverity.MEDIUM,
                        "Local synthetic export review","sample-" + event,List.of("fixture-" + trace),null);
                var result = risks.file(principal,draft,hash,trace);
                jdbc.update("""
                        INSERT INTO local_ops_case(case_id,event_id,trace_id,stage_no,opened_at) VALUES (?,?,?,1,?)
                        """,result.kase().caseId(),event,trace,time);
                value = sample(result.kase().caseId());
                verify(value,result.kase());
            } else {
                var before = sample(target);
                if (before.stage != step-1) throw conflict();
                verify(before,risks.get(principal,target));
                // The isolated object is our own synthetic row. Never submit an account or media owner command.
                if (jdbc.update("""
                        UPDATE local_ops_case SET stage_no=?,isolated_at=CASE WHEN ?=3 THEN ? ELSE isolated_at END
                         WHERE case_id=? AND stage_no=?
                        """,step,step,time,target,step-1) != 1) throw conflict();
                RiskCommand command = RiskCommand.valueOf(action);
                var input = new RiskCaseService.RiskDecisionInput(command,"LOCAL_SAMPLE_" + action,null,
                        step==3 ? "sample-" + before.event : null,step==4 ? "AUDIT" : null,
                        step==4 ? "sample-review-" + before.trace : null);
                var result = risks.decide(principal,target,command,input,hash,before.trace);
                value = sample(target);
                verify(value,result.kase());
            }
            jdbc.update("UPDATE local_ops_write SET case_id=? WHERE key_hash=?",value.id,hash);
            return ok(value.show(step));
        });
    }

    private Sample sample(String id) {
        return jdbc.query("""
                SELECT case_id,event_id,trace_id,stage_no,isolated_at,opened_at FROM local_ops_case
                 WHERE case_id=? FOR UPDATE
                """,(row,n) -> new Sample(row.getString(1),row.getString(2),row.getString(3),row.getInt(4),
                row.getTimestamp(5)!=null,row.getTimestamp(6).toInstant()),id).stream().findFirst()
                .orElseThrow(() -> AdminOpsException.notFound("LOCAL_CASE_UNKNOWN","local case unavailable"));
    }

    private static void verify(Sample sample,RiskCaseView view) {
        if (!sample.id.equals(view.caseId()) || !("sample-" + sample.event).equals(view.subjectRef())
                || !STATES.get(sample.stage-1).equals(view.status().name())
                || !STEPS.subList(1,sample.stage).equals(view.decisions().stream().map(d -> d.command().name()).toList())
                || sample.isolated && !view.subjectRef().equals(view.containmentRef())) throw conflict();
    }

    private static ResponseEntity<Map<String,Object>> ok(Object data) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data",data));
    }
    private static String validId(Object raw) {
        if (raw instanceof String value && value.matches("rsk_[a-f0-9]{32}")) return value;
        throw invalid();
    }
    private static AdminOpsException conflict() {
        return AdminOpsException.conflict("LOCAL_CASE_CHANGED","local sample state changed");
    }
    private static AdminOpsException invalid() {
        return AdminOpsException.invalid("LOCAL_CASE_INVALID","invalid local case command");
    }
}
