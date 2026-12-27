package com.englishflow.adminops.support;

import com.englishflow.adminops.domain.AdminOpsException;
import com.englishflow.adminops.domain.AdminPermission;
import com.englishflow.adminops.security.AdminOpsAuthenticationToken;
import com.englishflow.adminops.security.AdminOpsJwtAuthenticationConverter;
import java.sql.Connection;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.security.oauth2.jwt.Jwt;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class LocalTicketFilesJdbcTest {
    private final String ticket = key();
    private final String first = key(), second = key();
    private final AdminOpsAuthenticationToken owner = actor("learner-a",AdminPermission.SUPPORT_TICKET_CREATE);
    private final AdminOpsAuthenticationToken other = actor("learner-b",AdminPermission.SUPPORT_TICKET_CREATE);
    private final AdminOpsAuthenticationToken support = actor("support-agent",AdminPermission.SUPPORT_TICKET_READ);
    private final Map<String,String> bytes = new HashMap<>();
    private final Set<String> removed = new java.util.HashSet<>();
    private final Clock clock = Clock.fixed(Instant.parse("2026-12-26T04:01:02Z"),ZoneOffset.UTC);
    private JdbcTemplate jdbc;
    private Connection connection;
    private LocalTicketFiles files;
    private boolean offline;

    @BeforeEach
    void setup() throws Exception {
        var db = new DriverManagerDataSource("jdbc:h2:mem:" + key() + ";MODE=MySQL","sa","");
        connection = db.getConnection();
        jdbc = new JdbcTemplate(db);
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V9__local_ticket_files.sql")).populate(connection);
        jdbc.execute("CREATE TABLE support_ticket(ticket_id CHAR(36), requestER_subject VARCHAR(128), tenant_id VARCHAR(64), ticket_status VARCHAR(20),text_content BOOLEAN)");
        jdbc.update("INSERT INTO support_ticket VALUES (?, 'learner-a','platform','OPEN',TRUE)",ticket);
        jdbc.execute("""
                CREATE TABLE support_ticket_message(message_id CHAR(36),ticket_id CHAR(36),requester_subject VARCHAR(128),
                  tenant_id VARCHAR(64),sequence_id BIGINT,author_type VARCHAR(32))
                """);
        var tickets = mock(SupportTicketService.class);
        var summary = mock(SupportTicketView.class);
        when(summary.textContent()).thenReturn(true);
        when(tickets.detail(any(),eq(ticket),anyBoolean())).thenReturn(summary);
        files = new LocalTicketFiles(jdbc,tickets,(action,id,ticket,owner,content) -> {
            if (action.equals("CREATE")) bytes.put(id,content);
            if (offline) throw HttpLocalTicketMedia.unavailable();
            if (action.equals("REVOKE")) { removed.add(id); bytes.remove(id); return null; }
            return bytes.get(id);
        },clock);
    }

    @AfterEach
    void close() throws Exception { if (connection != null) connection.close(); }

    @Test
    void attachmentsRequireOwnershipAndClosedTicketsRemainReadOnly() {
        var key = key();
        var sample = add("本机合成截图说明。");
        var receipt = files.apply(owner,ticket,key,sample);
        assertEquals(receipt,files.apply(owner,ticket,key,sample));
        assertEquals(409,assertThrows(AdminOpsException.class,() -> files.apply(owner,ticket,key,add("another"))).status());
        assertEquals(404,assertThrows(AdminOpsException.class,() -> files.read(other,ticket,false)).status());
        assertEquals(403,assertThrows(AdminOpsException.class,() -> files.read(other,ticket,true)).status());
        assertEquals(403,assertThrows(AdminOpsException.class,() -> files.apply(support,ticket,key(),sample)).status());
        assertEquals("本机合成截图说明。",visible(support,true).get("text"));
        files.apply(owner,ticket,key(),add("second"));
        assertEquals(false,files.read(owner,ticket,false).get("canAttach"));
        assertEquals(409,assertThrows(AdminOpsException.class,() -> files.apply(owner,ticket,key(),add("third"))).status());
        jdbc.update("UPDATE support_ticket SET ticket_status='CLOSED'");
        var revoke = Map.of("action","REVOKE","attachmentId",receipt.get("ref"));
        assertEquals("REVOKED",files.apply(owner,ticket,key(),revoke).get("status"));
        assertEquals("second",visible(support,true).get("text"));
        assertEquals(409,assertThrows(AdminOpsException.class,() -> files.apply(owner,ticket,key(),add("third"))).status());
        assertFalse(jdbc.queryForList("SELECT * FROM support_local_command").toString().contains("本机合成截图说明"));
    }

    @Test
    void timedOutUploadsAreInvisibleAndCompensatedWithoutHoldingTheBody() {
        offline = true;
        String key = key();
        assertEquals(503,assertThrows(AdminOpsException.class,() -> files.apply(owner,ticket,key,add("synthetic"))).status());
        assertEquals("PENDING",visible(support,true).get("status"));
        assertFalse(visible(support,true).containsKey("text"));
        assertEquals(1,bytes.size());
        jdbc.update("UPDATE support_local_command SET updated_at=TIMESTAMP '2026-12-26 02:00:00'");
        files.compensate();
        assertEquals("REVOKING",visible(support,true).get("status"));
        offline = false;
        files.compensate();
        assertTrue(bytes.isEmpty());
        assertEquals(1,removed.size());
        assertEquals(List.of(),files.read(support,ticket,true).get("files"));
        assertEquals(409,assertThrows(AdminOpsException.class,() -> files.apply(owner,ticket,key,add("synthetic"))).status());
    }

    @Test
    void interruptedRevokeImmediatelyStopsAllPreviewsAndRetriedOperationDoesNotDuplicate() {
        var initial = files.apply(owner,ticket,key(),add("synthetic"));
        offline = true;
        String key = key();
        var revoke = Map.of("action","REVOKE","attachmentId",initial.get("ref"));
        assertEquals("UNAVAILABLE",visible(owner,false).get("status"));
        assertEquals(503,assertThrows(AdminOpsException.class,() -> files.apply(owner,ticket,key,revoke)).status());
        assertEquals("REVOKING",visible(owner,false).get("status"));
        assertFalse(visible(support,true).containsKey("text"));
        offline = false;
        files.compensate();
        assertEquals("REVOKED",files.apply(owner,ticket,key,revoke).get("status"));
        assertEquals(1,removed.size());
    }

    @Test
    void replyReceiptsOnlyAdvanceForTheTicketOwnerAndNeverSkipANewerReply() {
        jdbc.update("INSERT INTO support_ticket_message VALUES (?,?, 'learner-a','platform',1,'SUPPORT_AGENT')",first,ticket);
        var snapshot = files.read(owner,ticket,false);
        assertEquals(1,snapshot.get("unreadReplies"));
        assertEquals(first,snapshot.get("latestReplyId"));
        assertEquals(0,files.read(support,ticket,true).get("unreadReplies"));
        jdbc.update("INSERT INTO support_ticket_message VALUES (?,?, 'learner-a','platform',2,'SUPPORT_AGENT')",second,ticket);
        var key = key();
        var ack = Map.<String,Object>of("action","ACK","replyId",first);
        assertEquals(404,assertThrows(AdminOpsException.class,() -> files.apply(other,ticket,key,ack)).status());
        files.apply(owner,ticket,key,ack);
        assertEquals(1,files.read(owner,ticket,false).get("unreadReplies"));
        files.apply(owner,ticket,key(),Map.of("action","ACK","replyId",second));
        files.apply(owner,ticket,key,ack);
        assertEquals(0,files.read(owner,ticket,false).get("unreadReplies"));
    }

    @Test
    void unsafeFilesNeverReachMedia() {
        for (var input : List.of(add("a".repeat(1025)),add("字".repeat(342)),add("\0"),add("<script>"),add("x@local.invalid"),
                Map.<String,Object>of("action","ADD","text","test","synthetic",false,"mime","text/plain"),
                Map.<String,Object>of("action","ADD","text","test","synthetic",true,"mime","text/html"))) {
            assertThrows(AdminOpsException.class,() -> files.apply(owner,ticket,key(),input));
        }
        assertTrue(bytes.isEmpty());
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM support_local_command",Integer.class));
    }

    @Test
    void ownerInboxCountsPlainTextRepliesOnThisPageWithoutLoadingFilesOrExposingOthers() {
        String otherTicket=key(),empty=key(),legacy=key();
        jdbc.update("INSERT INTO support_ticket VALUES (?,'learner-b','platform','OPEN',TRUE)",otherTicket);
        jdbc.update("INSERT INTO support_ticket VALUES (?,'learner-a','platform','OPEN',TRUE)",empty);
        jdbc.update("INSERT INTO support_ticket VALUES (?,'learner-a','platform','OPEN',FALSE)",legacy);
        jdbc.update("INSERT INTO support_ticket_message VALUES (?,?,'learner-a','platform',1,'SUPPORT_AGENT')",first,ticket);
        jdbc.update("INSERT INTO support_ticket_message VALUES (?,?,'learner-a','platform',2,'LEARNER')",key(),ticket);
        jdbc.update("INSERT INTO support_ticket_message VALUES (?,?,'learner-a','platform',3,'SUPPORT_AGENT')",second,ticket);
        jdbc.update("INSERT INTO support_ticket_message VALUES (?,?,'learner-b','platform',4,'SUPPORT_AGENT')",key(),otherTicket);
        var page=List.of(ticket,otherTicket,legacy,empty);
        assertEquals(Map.of(ticket,new LocalTicketFiles.ReplySummary(2,second),
                empty,new LocalTicketFiles.ReplySummary(0,null)),files.replySummaries(owner,page));
        assertEquals(Set.of(otherTicket),files.replySummaries(other,page).keySet());
        assertTrue(files.replySummaries(support,page).isEmpty());
        assertTrue(files.replySummaries(owner,List.of(otherTicket,legacy)).isEmpty());
        assertTrue(files.replySummaries(owner,List.of()).isEmpty());
        var old=Map.<String,Object>of("action","ACK","replyId",first);
        var id=key();
        files.apply(owner,ticket,id,old);
        files.apply(owner,ticket,id,old);
        assertEquals(new LocalTicketFiles.ReplySummary(1,second),files.replySummaries(owner,page).get(ticket));
        files.apply(owner,ticket,key(),Map.of("action","ACK","replyId",second));
        assertEquals(new LocalTicketFiles.ReplySummary(0,null),files.replySummaries(owner,page).get(ticket));
        assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM support_local_command WHERE operation='ADD'",Integer.class));
    }

    private Map<?,?> visible(AdminOpsAuthenticationToken who,boolean staff) {
        return (Map<?,?>)((List<?>)files.read(who,ticket,staff).get("files")).getFirst();
    }

    private static String key() { return UUID.randomUUID().toString(); }

    private static Map<String,Object> add(String text) {
        return Map.of("action","ADD","synthetic",true,"mime","text/plain","text",text);
    }

    private static AdminOpsAuthenticationToken actor(String name,String permission) {
        var jwt = Jwt.withTokenValue("test").header("alg","RS256").subject(name).claim("tenant_id","platform")
                .claim("permissions",List.of(permission)).claim("roles",List.of("learner"))
                .claim("adult_gate","PASSED").claim("consent_state","GRANTED").build();
        return new AdminOpsJwtAuthenticationConverter().convert(jwt);
    }
}
