package com.englishflow.adminops.support;

import com.englishflow.adminops.domain.AdminOpsException;
import com.englishflow.adminops.domain.AdminPermission;
import com.englishflow.adminops.security.AdminOpsJwtAuthenticationConverter;
import java.time.Clock;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.security.oauth2.jwt.Jwt;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** Reproduce the three coexisting MySQL 8 collations in the owner, V8 and V9
 * tables. The synthetic database lives inside the isolated test container. */
@EnabledIfSystemProperty(named="adminops.replies.integration",matches="true")
class LocalTicketRepliesMySqlTest {
    private static String key() { return UUID.randomUUID().toString(); }

    @Test
    void mixedCollationTextTicketsKeepExactUnreadSequencesAndThePageBoundary() throws Exception {
        String url=Objects.requireNonNull(System.getenv("ADMINOPS_FLYWAY_TEST_ADMIN_URL"));
        String user=Objects.requireNonNull(System.getenv("ADMINOPS_FLYWAY_TEST_ADMIN_USER"));
        String password=Objects.requireNonNull(System.getenv("ADMINOPS_FLYWAY_TEST_ADMIN_PASSWORD"));
        assertTrue(url.matches("jdbc:mysql://127[.]0[.]0[.]1:[0-9]{4,5}/"));
        String schema="adminops_replies_"+key().replace("-","");
        new JdbcTemplate(new DriverManagerDataSource(url,user,password))
                .execute("CREATE DATABASE "+schema+" CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        var source=new DriverManagerDataSource(url+schema+"?serverTimezone=UTC&useSSL=false&allowPublicKeyRetrieval=true",user,password);
        var jdbc=new JdbcTemplate(source);
        assertEquals(schema,jdbc.queryForObject("SELECT DATABASE()",String.class));
        jdbc.execute("""
                CREATE TABLE support_ticket(
                    ticket_id CHAR(36) PRIMARY KEY, requester_subject VARCHAR(128), tenant_id VARCHAR(128),
                    ticket_status VARCHAR(20)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
                """);
        try(var connection=source.getConnection()) {
            new ResourceDatabasePopulator(
                    new ClassPathResource("db/migration/V8__support_ticket_message.sql"),
                    new ClassPathResource("db/migration/V9__local_ticket_files.sql")).populate(connection);
        }
        assertEquals(3,jdbc.queryForObject("""
                SELECT COUNT(DISTINCT collation_name) FROM information_schema.columns
                WHERE table_schema=database() AND column_name='ticket_id'
                """,Integer.class));
        var owner=new AdminOpsJwtAuthenticationConverter().convert(Jwt.withTokenValue("synthetic")
                .header("alg","RS256").subject("learner").claim("tenant_id","platform")
                .claim("permissions",List.of(AdminPermission.SUPPORT_TICKET_CREATE)).claim("roles",List.of("learner"))
                .claim("adult_gate","PASSED").claim("consent_state","GRANTED").build());
        var ids=IntStream.range(0,101).mapToObj(i->key()).toList();
        var ticket=ids.getFirst();
        jdbc.batchUpdate("INSERT INTO support_ticket VALUES (?,?,'platform','OPEN',TRUE)",ids,101,
                (ps,id)->{ ps.setString(1,id); ps.setString(2,ids.getLast().equals(id)?"other":"learner"); });
        var messages=IntStream.range(0,200).mapToObj(i->key()).toList();
        jdbc.batchUpdate("""
                INSERT INTO support_ticket_message(message_id,tenant_id,ticket_id,requester_subject,author_type,body,created_at)
                VALUES(?,'platform',?,'learner',?,'synthetic text',UTC_TIMESTAMP(6))
                """,messages,200,(ps,id)->{
                    ps.setString(1,id); ps.setString(2,ticket);
                    ps.setString(3,messages.getFirst().equals(id)?"LEARNER":"SUPPORT_AGENT");
                });

        var service=mock(SupportTicketService.class);
        var summary=mock(SupportTicketView.class);
        when(summary.textContent()).thenReturn(true);
        when(service.detail(any(),eq(ticket),eq(false))).thenReturn(summary);
        var files=new LocalTicketFiles(jdbc,service,(action,id,t,subject,body)->fail("no media for a text ticket"),Clock.systemUTC());
        var page=files.replySummaries(owner,ids.subList(0,100));
        assertEquals(100,page.size());
        assertEquals(new LocalTicketFiles.ReplySummary(199,messages.getLast()),page.get(ticket));
        assertEquals(new LocalTicketFiles.ReplySummary(0,null),page.get(ids.get(1)));
        assertEquals(Map.of(),files.replySummaries(owner,List.of(ids.getLast())));
        assertEquals(400,assertThrows(AdminOpsException.class,()->files.replySummaries(owner,ids)).status());
        assertEquals(199,files.read(owner,ticket,false).get("unreadReplies"));

        var first=Map.<String,Object>of("action","ACK","replyId",messages.get(198));
        var next=Map.<String,Object>of("action","ACK","replyId",messages.getLast());
        var id=key();
        var receipt=files.apply(owner,ticket,id,first);
        assertEquals(receipt,files.apply(owner,ticket,id,first));
        assertEquals(409,assertThrows(AdminOpsException.class,()->files.apply(owner,ticket,id,next)).status());
        assertEquals(new LocalTicketFiles.ReplySummary(1,messages.getLast()),files.replySummaries(owner,List.of(ticket)).get(ticket));
        files.apply(owner,ticket,key(),next);
        assertEquals(receipt,files.apply(owner,ticket,id,first));
        assertEquals(new LocalTicketFiles.ReplySummary(0,null),files.replySummaries(owner,List.of(ticket)).get(ticket));
        assertEquals(0,files.read(owner,ticket,false).get("unreadReplies"));
        assertEquals(2,jdbc.queryForObject("SELECT COUNT(*) FROM support_local_command WHERE operation='ACK'",Integer.class));
    }
}
