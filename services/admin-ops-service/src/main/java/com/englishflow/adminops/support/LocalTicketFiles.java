package com.englishflow.adminops.support;

import com.englishflow.adminops.domain.AdminOpsException;
import com.englishflow.adminops.domain.AdminPermission;
import com.englishflow.adminops.domain.AdminPrincipal;
import com.englishflow.adminops.domain.ReferenceRedactor;
import com.englishflow.adminops.security.AdminOpsAuthenticationToken;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/** Local ADR-0034 extension. The ticket owner holds links and read receipts, never attachment contents. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="local.support.files.enabled",havingValue="true")
@EnableScheduling
public final class LocalTicketFiles {
    private static final String TENANT = "platform";
    private static final Pattern REJECT = Pattern.compile(
            "[<>@]|://|(?i:javascript:|data:|www\\.|bearer\\s|password|private.key|access.token|cookie:)|[0-9]{7}");
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transaction;
    private final SupportTicketService tickets;
    private final LocalTicketMedia media;
    private final Clock clock;

    public LocalTicketFiles(JdbcTemplate jdbc, SupportTicketService tickets, LocalTicketMedia media, Clock clock) {
        this.jdbc = jdbc;
        this.tickets = tickets;
        this.media = media;
        this.clock = clock;
        this.transaction = new TransactionTemplate(new DataSourceTransactionManager(jdbc.getDataSource()));
    }

    private record Owner(String ticket, String subject, boolean closed) {}
    private record Link(String object, int size, String digest, String state) {}
    private record Reservation(Owner owner,String object,String state) {}

    /** Reuse the exact staff reply and acknowledgement boundary of the
     * conversation. The list never loads bodies, file links or media. */
    public Map<String,ReplySummary> replySummaries(Authentication auth,List<String> page) {
        if (page.isEmpty()) return Map.of();
        if (page.size()>100) throw invalid();
        if (!(auth instanceof AdminOpsAuthenticationToken token) || !token.isAuthenticated()
                || !(token.getCredentials() instanceof Jwt jwt)) throw AdminOpsException.unauthenticated();
        var actor=token.adminPrincipal();
        if (!TENANT.equals(actor.tenantId()) || actor.isWorkload() || "service".equals(jwt.getClaimAsString("token_type"))
                || !actor.hasRole("learner") || !actor.hasPermission(AdminPermission.SUPPORT_TICKET_CREATE)
                || !"PASSED".equals(jwt.getClaimAsString("adult_gate")) || !"GRANTED".equals(jwt.getClaimAsString("consent_state"))) {
            return Map.of();
        }
        var args=new ArrayList<Object>(List.of(TENANT,actor.subjectId()));
        args.addAll(page);
        String slots=String.join(",",java.util.Collections.nCopies(page.size(),"?"));
        var result=new LinkedHashMap<String,ReplySummary>();
        // The original owner table and later message table can use different
        // utf8mb4 collations. Bind the authorized page instead of joining or
        // coercing identifiers. This also keeps a true zero for an empty thread.
        var visible=jdbc.queryForList("""
                SELECT ticket_id FROM support_ticket
                 WHERE tenant_id=? AND requester_subject=? AND text_content=TRUE AND ticket_id IN (%s)
                """.formatted(slots),String.class,args.toArray());
        if(visible.isEmpty()) return Map.of();
        visible.forEach(id->result.put(id,new ReplySummary(0,null)));
        args=new ArrayList<Object>(List.of(TENANT,actor.subjectId()));
        args.addAll(visible);
        slots=String.join(",",java.util.Collections.nCopies(visible.size(),"?"));
        jdbc.query("""
                SELECT ticket_id,unread_count,message_id FROM (
                  SELECT m.ticket_id,m.message_id,
                    COUNT(*) OVER (PARTITION BY m.ticket_id) AS unread_count,
                    ROW_NUMBER() OVER (PARTITION BY m.ticket_id ORDER BY m.sequence_id DESC) AS reply_rank
                  FROM support_ticket_message m
                  WHERE m.tenant_id=? AND m.requester_subject=? AND m.ticket_id IN (%s)
                    AND m.author_type='SUPPORT_AGENT'
                    AND m.sequence_id>COALESCE((SELECT MAX(c.reply_sequence) FROM support_local_command c
                      WHERE c.tenant_id=m.tenant_id AND c.ticket_id=m.ticket_id AND c.requester_subject=m.requester_subject
                        AND c.operation='ACK' AND c.state='READ'),0)
                ) ranked WHERE reply_rank=1
                """.formatted(slots),(org.springframework.jdbc.core.RowCallbackHandler) row -> {
            int count=row.getInt("unread_count");
            String latest=row.getString("message_id");
            String id=row.getString("ticket_id");
            if(!result.containsKey(id) || count<1 || count>200 || latest==null) throw conflict();
            result.put(id,new ReplySummary(count,latest));
        },args.toArray());
        return Map.copyOf(result);
    }

    public record ReplySummary(int unreadReplies,String latestReplyId) {}

    private AdminPrincipal authorize(Authentication authentication,String ticket,boolean staff) {
        if (!(authentication instanceof AdminOpsAuthenticationToken token) || !token.isAuthenticated()
                || !(token.getCredentials() instanceof Jwt jwt)) throw AdminOpsException.unauthenticated();
        var actor = token.adminPrincipal();
        if (!TENANT.equals(actor.tenantId()) || actor.isWorkload() || "service".equals(jwt.getClaimAsString("token_type"))
                || !actor.hasPermission(staff ? AdminPermission.SUPPORT_TICKET_READ : AdminPermission.SUPPORT_TICKET_CREATE)
                || !staff && (!actor.hasRole("learner") || !"PASSED".equals(jwt.getClaimAsString("adult_gate"))
                              || !"GRANTED".equals(jwt.getClaimAsString("consent_state")))) {
            throw AdminOpsException.forbidden("LOCAL_TICKET_DENIED","verified ticket permissions required");
        }
        if (!tickets.detail(actor,id(ticket),staff).textContent()) throw missing();
        return actor;
    }

    public Map<String,Object> read(Authentication auth,String ticket,boolean staff) {
        var actor = authorize(auth,ticket,staff);
        var current = owner(ticket,staff ? null : actor.subjectId(),false);
        var files = new ArrayList<Map<String,Object>>();
        for (var link : links(current)) {
            var view = new LinkedHashMap<String,Object>();
            view.put("attachmentId",link.object);
            view.put("sizeBytes",link.size);
            view.put("mime","text/plain");
            view.put("status",link.state);
            if ("READY".equals(link.state)) {
                try {
                    String value = media.exchange("READ",link.object,ticket,current.subject,null);
                    if (checked(value) != link.size || !hash("ADD",value).equals(link.digest)) throw conflict();
                    // A revoke that raced the media read takes precedence over displaying its response.
                    if (!isVisible(current,link.object)) continue;
                    view.put("text",value);
                } catch (AdminOpsException failure) {
                    view.put("status","UNAVAILABLE");
                }
            }
            files.add(view);
        }
        var result = new LinkedHashMap<String,Object>();
        result.put("files",files);
        result.put("canAttach",!staff && !current.closed && files.size() < 2);
        var unread = staff ? List.<String>of() : jdbc.queryForList("""
                SELECT m.message_id FROM support_ticket_message m
                 WHERE m.tenant_id=? AND m.ticket_id=? AND m.requester_subject=? AND m.author_type='SUPPORT_AGENT'
                   AND m.sequence_id > COALESCE((SELECT MAX(c.reply_sequence) FROM support_local_command c
                     WHERE c.tenant_id=m.tenant_id AND c.ticket_id=m.ticket_id AND c.requester_subject=m.requester_subject
                       AND c.operation='ACK' AND c.state='READ'),0)
                 ORDER BY m.sequence_id
                """,String.class,TENANT,ticket,current.subject);
        result.put("unreadReplies",unread.size());
        if (!unread.isEmpty()) result.put("latestReplyId",unread.getLast());
        return result;
    }

    public Map<String,Object> apply(Authentication auth,String ticket,String key,Map<String,Object> body) {
        var actor = authorize(auth,ticket,false);
        if (body == null || key == null || key.length() < 16 || key.length() > 192 || key.isBlank()
                || !(body.get("action") instanceof String action)) throw invalid();
        String value;
        switch (action) {
            case "ADD" -> {
                if (!body.keySet().equals(Set.of("action","synthetic","mime","text"))
                        || !Boolean.TRUE.equals(body.get("synthetic")) || !"text/plain".equals(body.get("mime"))) throw invalid();
                checked(body.get("text"));
                value = (String)body.get("text");
            }
            case "REVOKE" -> {
                if (!body.keySet().equals(Set.of("action","attachmentId"))) throw invalid();
                value = id(body.get("attachmentId"));
            }
            case "ACK" -> {
                if (!body.keySet().equals(Set.of("action","replyId"))) throw invalid();
                value = id(body.get("replyId"));
            }
            default -> throw invalid();
        }
        var reserved = transaction.execute(tx -> reserve(owner(ticket,actor.subjectId(),true),
                ReferenceRedactor.sha256(key),action,value));
        String state = reserved.state;
        if ("PENDING".equals(state)) {
            media.exchange("CREATE",reserved.object,ticket,reserved.owner.subject,value);
            int saved = jdbc.update("""
                    UPDATE support_local_command SET state='READY',updated_at=?
                     WHERE tenant_id=? AND ticket_id=? AND requester_subject=? AND reference_id=?
                       AND operation='ADD' AND state='PENDING'
                    """,timestamp(),TENANT,ticket,reserved.owner.subject,reserved.object);
            if (saved == 0 && !isVisible(reserved.owner,reserved.object)) {
                revoke(reserved.owner,reserved.object);
                throw conflict();
            }
            state = "READY";
        } else if ("REVOKING".equals(state)) {
            revoke(reserved.owner,reserved.object);
            state = "REVOKED";
        }
        return Map.of("action",action,"ref",reserved.object,"status",state);
    }

    private Reservation reserve(Owner owner,String key,String action,String value) {
        String digest = hash(action,value);
        var previous = jdbc.query("""
                SELECT reference_id,request_hash,state FROM support_local_command
                 WHERE tenant_id=? AND ticket_id=? AND requester_subject=? AND key_hash=?
                """,(row,index) -> {
            if (!digest.equals(row.getString("request_hash"))) throw conflict();
            String state = row.getString("state");
            if ("ADD".equals(action) && !Set.of("PENDING","READY").contains(state)) throw conflict();
            return new Reservation(owner,row.getString("reference_id"),state);
        },TENANT,owner.ticket,owner.subject,key);
        if (!previous.isEmpty()) return previous.getFirst();
        String ref = value;
        String state;
        Long sequence = null;
        Integer size = null;
        if ("ADD".equals(action)) {
            if (owner.closed || links(owner).size() >= 2) throw conflict();
            ref = UUID.randomUUID().toString();
            size = checked(value);
            state = "PENDING";
        } else if ("ACK".equals(action)) {
            sequence = jdbc.queryForList("""
                    SELECT sequence_id FROM support_ticket_message
                     WHERE tenant_id=? AND ticket_id=? AND requester_subject=?
                       AND message_id=? AND author_type='SUPPORT_AGENT'
                    """,Long.class,TENANT,owner.ticket,owner.subject,value).stream().findFirst().orElseThrow(LocalTicketFiles::missing);
            state = "READ";
        } else {
            if (jdbc.update("""
                    UPDATE support_local_command SET state='REVOKING',updated_at=?
                     WHERE tenant_id=? AND ticket_id=? AND requester_subject=? AND reference_id=?
                       AND operation='ADD' AND state IN ('READY','PENDING')
                    """,timestamp(),TENANT,owner.ticket,owner.subject,ref) != 1) throw missing();
            state = "REVOKING";
        }
        jdbc.update("""
                INSERT INTO support_local_command
                    (tenant_id,ticket_id,requester_subject,key_hash,operation,reference_id,request_hash,
                     byte_count,reply_sequence,state,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)
                """,TENANT,owner.ticket,owner.subject,key,action,ref,digest,size,sequence,state,timestamp());
        return new Reservation(owner,ref,state);
    }

    /** Claim abandoned uploads before deleting anything. Delayed creates then collide with a media tombstone. */
    @Scheduled(fixedDelay=30000,initialDelay=30000)
    public void compensate() {
        Timestamp before = Timestamp.from(clock.instant().minusSeconds(120));
        jdbc.update("""
                UPDATE support_local_command SET state='REVOKING',updated_at=?
                 WHERE tenant_id=? AND operation='ADD' AND state='PENDING' AND updated_at < ?
                """,timestamp(),TENANT,before);
        var work = jdbc.query("""
                SELECT ticket_id,requester_subject,reference_id FROM support_local_command
                 WHERE tenant_id=? AND operation='ADD' AND state='REVOKING' ORDER BY updated_at LIMIT 25
                """,(row,n) -> new Reservation(new Owner(row.getString("ticket_id"),
                row.getString("requester_subject"),false),row.getString("reference_id"),"REVOKING"),TENANT);
        for (var item : work) {
            try { revoke(item.owner,item.object); }
            catch (AdminOpsException unavailable) {
                // The durable marker remains non-readable. Retry later without retaining the original text.
                if (!unavailable.retryable()) throw unavailable;
                break;
            }
        }
    }

    private void revoke(Owner owner,String id) {
        media.exchange("REVOKE",id,owner.ticket,owner.subject,null);
        jdbc.update("""
                UPDATE support_local_command SET state='REVOKED',updated_at=?
                 WHERE tenant_id=? AND ticket_id=? AND requester_subject=? AND reference_id=? AND state='REVOKING'
                """,timestamp(),TENANT,owner.ticket,owner.subject,id);
    }

    private List<Link> links(Owner owner) {
        return jdbc.query("""
                SELECT reference_id,byte_count,request_hash,state FROM support_local_command
                 WHERE tenant_id=? AND ticket_id=? AND requester_subject=? AND operation='ADD'
                   AND state <> 'REVOKED' ORDER BY updated_at,reference_id
                """,(row,n) -> new Link(row.getString("reference_id"),row.getInt("byte_count"),
                row.getString("request_hash"),row.getString("state")),TENANT,owner.ticket,owner.subject);
    }

    private boolean isVisible(Owner owner,String id) {
        return jdbc.queryForObject("""
                SELECT COUNT(*) FROM support_local_command WHERE tenant_id=? AND ticket_id=? AND requester_subject=?
                 AND operation='ADD' AND reference_id=? AND state='READY'
                """,Integer.class,TENANT,owner.ticket,owner.subject,id) == 1;
    }

    private Owner owner(String ticket,String expected,boolean lock) {
        var who = jdbc.query("SELECT requester_subject,ticket_status FROM support_ticket "
                + "WHERE tenant_id=? AND ticket_id=? AND text_content=TRUE" + (lock ? " FOR UPDATE" : ""),
                (row,n) -> new Owner(ticket,row.getString("requester_subject"),"CLOSED".equals(row.getString("ticket_status"))),
                TENANT,ticket).stream().findFirst().orElseThrow(LocalTicketFiles::missing);
        if (expected != null && !expected.equals(who.subject)) throw missing();
        return who;
    }

    private Timestamp timestamp() { return Timestamp.from(clock.instant()); }

    private static String id(Object value) {
        if (value instanceof String id && id.matches("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")) return id;
        throw invalid();
    }

    private static int checked(Object raw) {
        if (!(raw instanceof String text) || text.isBlank() || text.length()>1024
                || !StandardCharsets.UTF_8.newEncoder().canEncode(text) || REJECT.matcher(text).find()
                || text.codePoints().anyMatch(c -> Character.getType(c)==Character.FORMAT
                    || Character.isISOControl(c) && c!='\n' && c!='\r' && c!='\t')) {
            throw AdminOpsException.unprocessable("LOCAL_FILE_INVALID","safe synthetic text required");
        }
        int length = text.getBytes(StandardCharsets.UTF_8).length;
        if (length > 1024) throw AdminOpsException.unprocessable("LOCAL_FILE_TOO_LARGE","text exceeds one KiB");
        return length;
    }

    private static String hash(String action,String value) { return ReferenceRedactor.sha256(action + "|" + value); }
    private static AdminOpsException invalid() {
        return AdminOpsException.invalid("LOCAL_TICKET_INVALID","invalid local ticket command");
    }
    private static AdminOpsException missing() {
        return AdminOpsException.notFound("SUPPORT_TICKET_NOT_FOUND","ticket or reference not visible");
    }
    private static AdminOpsException conflict() {
        return AdminOpsException.conflict("LOCAL_TICKET_CONFLICT","ticket or reference has changed");
    }
}
