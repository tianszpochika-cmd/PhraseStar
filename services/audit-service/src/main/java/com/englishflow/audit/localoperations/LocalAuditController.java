package com.englishflow.audit.localoperations;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** Narrow local export owner. No general audit store lookup, query syntax, URL or free text. */
@RestController
@RequestMapping("/internal/v1/audit/local-lab")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name={"local.operations.enabled","audit.persistence.enabled"},havingValue="true")
@EnableScheduling
public final class LocalAuditController {
    private static final String CLIENT = "workflow-service";
    private static final String UUID = "[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}";
    private static final List<String> HISTORY = List.of("FILE","TRIAGE","ISOLATE","ESCALATE","CLOSE");
    private static final Set<String> KEYS = Set.of("action","jobId","caseId","eventId","traceId","reviewDigest","expiresAt","history");
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final Clock clock;
    private final TransactionTemplate tx;

    @Autowired
    public LocalAuditController(JdbcTemplate jdbc,ObjectMapper mapper) {
        this(jdbc,mapper,Clock.systemUTC());
    }

    LocalAuditController(JdbcTemplate jdbc,ObjectMapper mapper,Clock clock) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.clock = clock;
        tx = new TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource()));
    }

    private record Row(String binding,Instant expiry,String report) {}
    private record Report(String caseDigest,String traceDigest,String reviewDigest,List<String> history,
                          String issuedAt,String expiresAt,boolean redacted) {}

    @PostMapping
    public ResponseEntity<Map<String,Object>> run(Authentication authentication,
            @RequestHeader(name="Idempotency-Key",required=false) String key,
            @RequestBody(required=false) Map<String,Object> body) {
        if (!(authentication instanceof JwtAuthenticationToken principal) || !principal.isAuthenticated()) {
            throw error(HttpStatus.UNAUTHORIZED);
        }
        var token = principal.getToken();
        if (!CLIENT.equals(token.getSubject()) || !CLIENT.equals(token.getClaim("service_id"))
                || !CLIENT.equals(token.getClaim("client_id")) || !"service".equals(token.getClaim("token_type"))
                || !"platform".equals(token.getClaim("tenant_id"))
                || !List.of("audit:local:export").equals(token.getClaim("permissions"))) {
            throw error(HttpStatus.FORBIDDEN);
        }
        if (body == null || !KEYS.equals(body.keySet()) || !HISTORY.equals(body.get("history"))) throw error(HttpStatus.BAD_REQUEST);
        String job = field(body,"jobId",UUID), action = field(body,"action","CREATE|READ");
        String target = field(body,"caseId","rsk_[0-9a-f]{32}"), event = field(body,"eventId",UUID);
        String trace = field(body,"traceId","[0-9a-f]{32}"), review = field(body,"reviewDigest","[0-9a-f]{16}");
        if (!("local-audit-" + job + "-" + action).equals(key)) throw error(HttpStatus.BAD_REQUEST);
        Instant expires;
        try { expires = Instant.parse(field(body,"expiresAt","[0-9TZ:-]{20}")); }
        catch (java.time.DateTimeException invalid) { throw error(HttpStatus.BAD_REQUEST); }
        Instant now = clock.instant();
        if (!expires.isAfter(now)) throw error(HttpStatus.GONE);
        if (expires.isAfter(now.plusSeconds(600))) throw error(HttpStatus.BAD_REQUEST);
        boolean create = action.equals("CREATE");
        String hash = digest(String.join("|",job,target,event,trace,review,expires.toString()));
        return tx.execute(status -> {
            if (create) {
                var report = new Report(digest(target).substring(0,16),digest(trace).substring(0,16),
                        review,HISTORY,now.toString(),expires.toString(),true);
                jdbc.update("""
                        INSERT INTO audit_local_ops_summary(job_id,binding_hash,issued_at,expires_at,report_json)
                         VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE job_id=job_id
                        """,job,hash,Timestamp.from(now),Timestamp.from(expires),mapper.writeValueAsString(report));
            }
            Row row = jdbc.query("""
                    SELECT binding_hash,expires_at,report_json FROM audit_local_ops_summary WHERE job_id=? FOR UPDATE
                    """,(rs,n) -> new Row(rs.getString(1),rs.getTimestamp(2).toInstant(),rs.getString(3)),job)
                    .stream().findFirst().orElseThrow(() -> error(HttpStatus.NOT_FOUND));
            if (!hash.equals(row.binding) || !expires.equals(row.expiry)) throw error(HttpStatus.CONFLICT);
            if (!expires.isAfter(clock.instant()) || row.report == null) throw error(HttpStatus.GONE);
            Map<String,Object> result = create ? Map.of("jobId",job,"expiresAt",expires.toString())
                    : Map.of("jobId",job,"expiresAt",expires.toString(),"report",mapper.readValue(row.report,Report.class));
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data",result));
        });
    }

    @Scheduled(initialDelay=15000,fixedDelay=15000)
    public void purge() {
        var now = Timestamp.from(clock.instant());
        jdbc.update("""
                UPDATE audit_local_ops_summary SET report_json=NULL,cleared_at=?
                 WHERE expires_at<=? AND report_json IS NOT NULL
                """,now,now);
    }

    private static String field(Map<String,Object> data,String name,String pattern) {
        if (data.get(name) instanceof String text && text.matches(pattern)) return text;
        throw error(HttpStatus.BAD_REQUEST);
    }

    private static String digest(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException missing) { throw new IllegalStateException(missing); }
    }

    private static ResponseStatusException error(HttpStatus status) {
        return new ResponseStatusException(status,"local audit job rejected");
    }
}
