package com.englishflow.media.web;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Only tiny, opt-in, private synthetic text. A tombstone also blocks late arrivals after compensation. */
@RestController
@RequestMapping("/internal/v1/media/local-support-objects")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = "local.support.files.enabled",havingValue = "true")
public final class LocalSupportObjectController {
    private static final Pattern REJECT = Pattern.compile(
            "[<>@]|://|(?i:javascript:|data:|www\\.|bearer\\s|password|private.key|access.token|cookie:)|[0-9]{7}");
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transaction;

    public LocalSupportObjectController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
        transaction = new TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource()));
    }

    @PostMapping
    public ResponseEntity<Map<String,Object>> manage(Authentication authentication,
            @RequestBody(required = false) Map<String,Object> request,
            @RequestHeader(name="Idempotency-Key",required=false) String key) {
        var principal = MediaHttpPrincipals.requireJwt(authentication);
        if (!(authentication instanceof JwtAuthenticationToken jwt)
                || !"service".equals(jwt.getToken().getClaimAsString("token_type"))
                || !"admin-ops-service".equals(principal.subject())
                || !principal.subject().equals(jwt.getToken().getClaimAsString("service_id"))
                || !principal.permissions().contains("media:support:local")) throw error(HttpStatus.FORBIDDEN);
        if (request == null || !(request.get("action") instanceof String action)
                || !Set.of("CREATE","READ","REVOKE").contains(action)) throw error(HttpStatus.BAD_REQUEST);
        boolean create = "CREATE".equals(action);
        if (!request.keySet().equals(create ? Set.of("action","objectId","ticketId","requesterRef","text")
                : Set.of("action","objectId","ticketId","requesterRef"))) throw error(HttpStatus.BAD_REQUEST);
        String objectId = id(request.get("objectId")), ticketId = id(request.get("ticketId"));
        if (!("local-ticket-" + objectId + "-" + action).equals(key)
                || !(request.get("requesterRef") instanceof String requester)
                || !requester.matches("[A-Za-z0-9._:-]{2,128}")) throw error(HttpStatus.BAD_REQUEST);
        byte[] content = create ? checked(request.get("text")) : null;
        Map<String,Object> data = transaction.execute(tx -> {
            if (!"READ".equals(action)) {
                jdbc.update("""
                        INSERT INTO media_local_support_object(object_id,tenant_id,ticket_id,requester_subject,body_bytes,revoked_at)
                         VALUES (?,'platform',?,?,?,?) ON DUPLICATE KEY UPDATE object_id=object_id
                        """,objectId,ticketId,requester,content,create ? null : java.sql.Timestamp.from(java.time.Instant.now()));
            }
            var values = jdbc.query("""
                    SELECT body_bytes, revoked_at FROM media_local_support_object
                     WHERE tenant_id='platform' AND object_id=? AND ticket_id=? AND requester_subject=? FOR UPDATE
                    """,(row,n) -> new Stored(row.getBytes("body_bytes"),row.getTimestamp("revoked_at") != null),
                    objectId,ticketId,requester);
            if (values.isEmpty()) throw error(HttpStatus.NOT_FOUND);
            Stored stored = values.getFirst();
            if ("REVOKE".equals(action)) {
                if (!stored.revoked) jdbc.update("""
                        UPDATE media_local_support_object SET body_bytes=NULL,revoked_at=CURRENT_TIMESTAMP(6)
                         WHERE tenant_id='platform' AND object_id=? AND ticket_id=? AND requester_subject=?
                        """,objectId,ticketId,requester);
                return Map.of("objectId",objectId,"status","REVOKED");
            }
            if (stored.revoked) throw error(HttpStatus.GONE);
            if (create) {
                if (!Arrays.equals(content,stored.bytes)) throw error(HttpStatus.CONFLICT);
                return Map.of("objectId",objectId,"status","READY");
            }
            String text = new String(stored.bytes,StandardCharsets.UTF_8);
            if (!Arrays.equals(checked(text),stored.bytes)) throw error(HttpStatus.GONE);
            return Map.of("objectId",objectId,"status","READY","text",text);
        });
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("data",data));
    }

    private record Stored(byte[] bytes,boolean revoked) {}

    private static String id(Object value) {
        if (value instanceof String text && text.matches("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")) {
            return UUID.fromString(text).toString();
        }
        throw error(HttpStatus.BAD_REQUEST);
    }

    private static byte[] checked(Object value) {
        if (!(value instanceof String text) || text.isBlank() || text.length() > 1024
                || !StandardCharsets.UTF_8.newEncoder().canEncode(text) || REJECT.matcher(text).find()
                || text.codePoints().anyMatch(c -> Character.getType(c) == Character.FORMAT
                || Character.isISOControl(c) && c != '\n' && c != '\t' && c != '\r')) {
            throw error(HttpStatus.UNPROCESSABLE_ENTITY);
        }
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > 1024) throw error(HttpStatus.UNPROCESSABLE_ENTITY);
        return bytes;
    }

    private static ResponseStatusException error(HttpStatus status) {
        return new ResponseStatusException(status,"local support object rejected");
    }
}
