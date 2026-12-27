package com.englishflow.workflow.localoperations;

import com.englishflow.workflow.domain.ManualRecoveryRequest;
import com.englishflow.workflow.domain.ManualRecoveryRequest.Status;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import static com.englishflow.workflow.localoperations.LocalOperationsOwners.*;

/** Manual, time-bound rehearsal for a single synthetic event. No broker credentials or real DLQ access. */
@RestController
@RequestMapping("/internal/v1/workflow/local-lab")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="local.operations.enabled",havingValue="true")
public final class LocalRecoveryController {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final LocalOperationsOwners owners;
    private final Clock clock;

    @Autowired
    public LocalRecoveryController(JdbcTemplate jdbc,LocalOperationsOwners owners) {
        this(jdbc,owners,Clock.systemUTC());
    }

    LocalRecoveryController(JdbcTemplate jdbc,LocalOperationsOwners owners,Clock clock) {
        this.jdbc = jdbc;
        this.owners = owners;
        this.clock = clock;
        tx = new TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource()));
        tx.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    private record Task(String job,Source source,String kind,ManualRecoveryRequest request,String runner,Instant expires) {
        AuditJob audit(String executor) {
            String binding = String.join("|",job,request.requestedBy(),request.approvedBy(),executor);
            return new AuditJob(job,source,digest(binding).substring(0,16),expires);
        }
    }
    private record Prior(String job,boolean duplicate) {}

    private static String actor(Jwt token,String operation) {
        if (token == null || token.getSubject() == null || token.getSubject().isBlank()) throw problem(HttpStatus.UNAUTHORIZED);
        var permissions = token.getClaimAsStringList("permissions");
        if (!"access".equals(token.getClaim("token_type")) || !"platform".equals(token.getClaim("tenant_id"))
                || permissions == null || !permissions.contains("ops.local.read")
                || !permissions.contains("ops.local." + operation)) throw problem(HttpStatus.FORBIDDEN);
        return digest("ops|" + token.getSubject());
    }

    @GetMapping
    public ResponseEntity<Map<String,Object>> list(@AuthenticationPrincipal Jwt token,
            @RequestParam(name="cursor",required=false) String cursor,
            @RequestParam(name="pageSize",defaultValue="20") int size,
            @RequestHeader(name="X-Request-Id",required=false) String requestId,
            @RequestHeader(name="X-Trace-Id",required=false) String traceId) {
        actor(token,"read");
        if (size<1 || size>100) throw problem(HttpStatus.BAD_REQUEST);
        List<Task> tasks;
        if (cursor==null) tasks=jdbc.query("SELECT * FROM workflow_local_ops_task ORDER BY requested_at DESC,job_id LIMIT ?",
                this::task,size+1);
        else {
            if (!cursor.matches(UUID_PATTERN)) throw problem(HttpStatus.BAD_REQUEST);
            var anchor=jdbc.queryForList("SELECT requested_at FROM workflow_local_ops_task WHERE job_id=?",Timestamp.class,cursor);
            if (anchor.size()!=1) throw problem(HttpStatus.BAD_REQUEST);
            tasks=jdbc.query("""
                    SELECT * FROM workflow_local_ops_task WHERE requested_at < ? OR (requested_at = ? AND job_id > ?)
                    ORDER BY requested_at DESC,job_id LIMIT ?
                    """,this::task,anchor.getFirst(),anchor.getFirst(),cursor,size+1);
        }
        return page(tasks.stream().map(this::view).toList(),size,requestId,traceId);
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
        meta.put("nextCursor",more ? rows.get(size-1).get("jobId") : null);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header("X-Request-Id",request)
                .header("X-Trace-Id",trace).header("X-API-Version","v1")
                .body(Map.of("data",Map.of("tasks",rows.stream().limit(size).toList()),"meta",meta));
    }


    @PostMapping
    public ResponseEntity<Map<String,Object>> apply(@AuthenticationPrincipal Jwt token,
            @RequestHeader(name="Idempotency-Key",required=false) String key,
            @RequestBody(required=false) Map<String,Object> body) {
        actor(token,"read");
        if (key == null || key.isBlank() || key.length()<16 || key.length()>160 || body == null
                || !(body.get("action") instanceof String action)) throw problem(HttpStatus.BAD_REQUEST);
        String role = switch(action) {
            case "REQUEST_REPLAY","REQUEST_EXPORT" -> "make";
            case "APPROVE","REJECT" -> "review";
            case "EXECUTE","DOWNLOAD","APPLY","COMPENSATE" -> "run";
            default -> throw problem(HttpStatus.BAD_REQUEST);
        };
        String user = actor(token,role);
        boolean create = role.equals("make");
        boolean effect = action.equals("APPLY") || action.equals("COMPENSATE");
        var keys = create ? Set.of("action","caseId") : effect ? Set.of("action","jobId","eventId","traceId")
                : Set.of("action","jobId");
        if (!keys.equals(body.keySet())) throw problem(HttpStatus.BAD_REQUEST);
        String target = create ? field(body,"caseId","rsk_[a-f0-9]{32}") : field(body,"jobId",UUID_PATTERN);
        String evidence = effect ? field(body,"eventId",UUID_PATTERN) + "|" + field(body,"traceId","[a-f0-9]{32}") : "";
        String hash = digest(user + "|" + key);
        String fingerprint = digest(action + "|" + target + "|" + evidence);
        try {
            return tx.execute(transaction -> {
                Instant now = clock.instant();
                var prior = reserve(hash,fingerprint,user,action,now);
                boolean replay = prior.job != null;
                Task task;
                boolean duplicate = prior.duplicate;
                if (!replay && create) {
                    String kind = action.equals("REQUEST_REPLAY") ? "REPLAY" : "EXPORT";
                    Source source = owners.closed(target,token.getTokenValue());
                    String id = UUID.randomUUID().toString();
                    var request = ManualRecoveryRequest.requested(id,user);
                    Instant expires = now.plusSeconds(600).truncatedTo(ChronoUnit.SECONDS);
                    jdbc.update("""
                            INSERT INTO workflow_local_ops_task
                             (job_id,case_id,event_id,trace_id,action_kind,status,maker_hash,requested_at,expires_at)
                             VALUES (?,?,?,?,?,?,?,?,?)
                            """,id,source.caseId(),source.eventId(),source.traceId(),kind,request.status().name(),user,
                            Timestamp.from(now),Timestamp.from(expires));
                    task = get(id);
                } else {
                    task = get(replay ? prior.job : target);
                    if (!task.expires.isAfter(now)) throw problem(HttpStatus.GONE);
                    if (!replay && role.equals("review")) {
                        if (user.equals(task.request.requestedBy())) throw problem(HttpStatus.FORBIDDEN);
                        if (action.equals("APPROVE")) task.request.approve(user);
                        else task.request.reject(user,"LOCAL_REJECTED");
                        jdbc.update("UPDATE workflow_local_ops_task SET status=?,reviewer_hash=? WHERE job_id=?",
                                task.request.status().name(),user,task.job);
                    }
                    if (role.equals("run")) {
                        if (user.equals(task.request.requestedBy()) || user.equals(task.request.approvedBy())
                                || task.runner != null && !user.equals(task.runner)) throw problem(HttpStatus.FORBIDDEN);
                        if (!replay && action.equals("EXECUTE")) {
                            task.request.execute();
                            if (!owners.closed(task.source.caseId(),token.getTokenValue()).equals(task.source)) {
                                throw problem(HttpStatus.CONFLICT);
                            }
                            if (task.kind.equals("EXPORT")) owners.report(task.audit(user),false);
                            jdbc.update("UPDATE workflow_local_ops_task SET status='EXECUTED',runner_hash=? WHERE job_id=?",
                                    user,task.job);
                        } else if (task.request.status()!=Status.EXECUTED || task.runner == null) {
                            throw problem(HttpStatus.CONFLICT);
                        }
                        if (effect) {
                            if (!task.kind.equals("REPLAY") || !evidence.equals(task.source.eventId() + "|" + task.source.traceId())) {
                                throw problem(HttpStatus.CONFLICT);
                            }
                            if (!replay) duplicate = applyEffect(task,action,now);
                        }
                    }
                }
                if (!replay) jdbc.update("UPDATE workflow_local_ops_command SET job_id=?,is_duplicate=? WHERE key_hash=?",
                        task.job,duplicate,hash);
                Map<String,Object> data;
                if (action.equals("DOWNLOAD")) {
                    if (!task.kind.equals("EXPORT")) throw problem(HttpStatus.CONFLICT);
                    var result = owners.report(task.audit(user),true);
                    data = Map.of("task",view(task),"duplicate",duplicate,"report",result);
                } else {
                    data = Map.of("task",view(task),"duplicate",duplicate);
                }
                if (!task.expires.isAfter(clock.instant())) throw problem(HttpStatus.GONE);
                return ok(data);
            });
        } catch (ManualRecoveryRequest.RecoveryNotAllowed denied) {
            throw problem(HttpStatus.CONFLICT);
        }
    }

    private Prior reserve(String hash,String fingerprint,String user,String action,Instant now) {
        jdbc.update("""
                INSERT INTO workflow_local_ops_command(key_hash,fingerprint,actor_hash,action_code,recorded_at)
                 VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE key_hash=key_hash
                """,hash,fingerprint,user,action,Timestamp.from(now));
        return jdbc.queryForObject("""
                SELECT fingerprint,job_id,is_duplicate FROM workflow_local_ops_command WHERE key_hash=? FOR UPDATE
                """,(row,n) -> {
            if (!fingerprint.equals(row.getString(1))) throw problem(HttpStatus.CONFLICT);
            return new Prior(row.getString(2),row.getBoolean(3));
        },hash);
    }

    private boolean applyEffect(Task task,String action,Instant now) {
        var source = task.source;
        if (action.equals("APPLY")) {
            try {
                jdbc.update("""
                        INSERT INTO workflow_local_ops_effect(event_id,trace_id,case_id,job_id,applied_at)
                         VALUES (?,?,?,?,?)
                        """,source.eventId(),source.traceId(),source.caseId(),task.job,Timestamp.from(now));
                return false;
            } catch (org.springframework.dao.DuplicateKeyException duplicate) {
                // An independently approved second replay must not re-apply a compensated effect.
            }
        }
        var rows = jdbc.query("""
                SELECT compensated_at FROM workflow_local_ops_effect
                 WHERE event_id=? AND trace_id=? AND case_id=? FOR UPDATE
                """,(row,n) -> row.getTimestamp(1)!=null,source.eventId(),source.traceId(),source.caseId());
        if (rows.size()!=1) throw problem(HttpStatus.CONFLICT);
        if (action.equals("APPLY") || rows.getFirst()) return true;
        jdbc.update("UPDATE workflow_local_ops_effect SET compensated_at=? WHERE event_id=?",
                Timestamp.from(now),source.eventId());
        return false;
    }

    private Task task(ResultSet row,int index) throws SQLException {
        String id = row.getString("job_id");
        var request = ManualRecoveryRequest.rehydrated(id,row.getString("maker_hash"),
                Status.valueOf(row.getString("status")),row.getString("reviewer_hash"),null);
        var source = new Source(row.getString("case_id"),row.getString("event_id"),row.getString("trace_id"));
        return new Task(id,source,row.getString("action_kind"),request,row.getString("runner_hash"),
                row.getTimestamp("expires_at").toInstant());
    }

    private Task get(String id) {
        return jdbc.query("SELECT * FROM workflow_local_ops_task WHERE job_id=? FOR UPDATE",this::task,id)
                .stream().findFirst().orElseThrow(() -> problem(HttpStatus.NOT_FOUND));
    }

    private Map<String,Object> view(Task task) {
        var source = task.source;
        String effect = !task.kind.equals("REPLAY") ? "NONE" : jdbc.query("""
                SELECT compensated_at FROM workflow_local_ops_effect WHERE event_id=? AND trace_id=? AND case_id=?
                """,(row,n) -> row.getTimestamp(1) == null ? "APPLIED" : "COMPENSATED",
                source.eventId(),source.traceId(),source.caseId()).stream().findFirst().orElse("NONE");
        String state = task.expires.isAfter(clock.instant()) ? task.request.status().name() : "EXPIRED";
        return Map.of("jobId",task.job,"caseId",source.caseId(),"eventId",source.eventId(),"traceId",source.traceId(),
                "kind",task.kind,"status",state,"effect",effect,"expiresAt",task.expires.toString());
    }

    private static String field(Map<String,Object> body,String name,String pattern) {
        if (body.get(name) instanceof String text && text.matches(pattern)) return text;
        throw problem(HttpStatus.BAD_REQUEST);
    }

    private static ResponseEntity<Map<String,Object>> ok(Map<String,Object> data) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data",data));
    }
}
