package com.englishflow.iam.adapter.mail;

import com.englishflow.iam.domain.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class LocalMailboxConfirmationTest {
    private final Instant start=Instant.parse("2026-12-26T07:00:00Z");
    private final JdbcTemplate jdbc=new JdbcTemplate(new DriverManagerDataSource(
            "jdbc:h2:mem:mail"+UUID.randomUUID()+";MODE=MySQL;DB_CLOSE_DELAY=-1"));
    private final LocalMailpitDelivery mail=mock(LocalMailpitDelivery.class);
    private final AtomicReference<String> delivered=new AtomicReference<>();
    private final IdempotencyService bindings=new IdempotencyService(new InMemoryIdempotencyStore(),
            new ObjectMapper(),IamTransactionRunner.direct(),UUID.randomUUID().toString()+UUID.randomUUID(),
            UUID.randomUUID().toString()+UUID.randomUUID(),Duration.ofHours(1));

    LocalMailboxConfirmationTest() throws Exception {
        jdbc.execute("CREATE TABLE iam_account(principal_id CHAR(36) PRIMARY KEY,identifier VARCHAR(128),status VARCHAR(16))");
        jdbc.execute(Files.readString(Path.of("src/main/resources/db/migration/V21__local_mailbox_confirmation.sql")));
        doAnswer(call->{delivered.set(call.getArgument(1));return null;}).when(mail)
                .confirmation(anyString(),anyString(),any(Instant.class));
    }

    private AccountRecord owner(String identifier) {
        var principal=PrincipalId.random();
        jdbc.update("INSERT INTO iam_account VALUES (?,?,'ACTIVE')",principal.toString(),identifier);
        return new AccountRecord(principal,identifier,"test-only",Set.of(),Set.of(),
                AccountStatus.ACTIVE,0,null,start,start);
    }

    private LocalMailboxConfirmation at(long seconds) {
        return new LocalMailboxConfirmation(Clock.fixed(start.plusSeconds(seconds),ZoneOffset.UTC),jdbc,mail,bindings);
    }

    @Test void singleUseWithOwnerIsolationAndNoStoredPlaintext() {
        var a=owner("lab-first-0123456789@local.invalid");
        var other=owner("lab-other-aabbccddee@local.invalid");
        assertEquals("NOT_STARTED",at(0).read(a));
        assertEquals("SENT",at(0).change(a,true,null));
        String value=delivered.get();
        assertTrue(value.matches("[0-9]{8}"));
        assertTrue(jdbc.queryForObject("SELECT LENGTH(code_binding) FROM iam_local_mailbox_confirmation",Integer.class)>64);
        assertEquals("NOT_STARTED",at(2).change(other,false,value));
        assertEquals("RATE_LIMITED",at(59).change(a,true,null));
        assertEquals("VERIFIED",at(599).change(a,false,value));
        assertNull(jdbc.queryForObject("SELECT code_binding FROM iam_local_mailbox_confirmation",String.class));
        assertEquals("ALREADY_USED",at(600).change(a,false,value));
        assertEquals("VERIFIED",at(86400).read(a));
        verify(mail,times(1)).confirmation(eq(a.identifier()),anyString(),any(Instant.class));
    }
    @Test void fiveFailuresLockUntilExpiryAndDoNotGrantAccountRights() {
        var a=owner("lab-window-0123456789@local.invalid");
        at(0).change(a,true,null);
        String wrong="00000000".equals(delivered.get())?"11111111":"00000000";
        for (int i=1;i<=5;i++) assertEquals(i==5?"LOCKED":"REJECTED",at(i).change(a,false,wrong));
        assertEquals("LOCKED",at(599).change(a,false,delivered.get()));
        assertEquals("LOCKED",at(599).change(a,true,null));
        assertEquals("EXPIRED",at(600).change(a,false,delivered.get()));
        assertEquals("SENT",at(600).change(a,true,null));
        assertEquals("VERIFIED",at(601).change(a,false,delivered.get()));
        assertTrue(a.permissions().isEmpty());
    }
    @Test void refusesOtherAddressesAndRechecksAccountUnderLock() {
        var ordinary=owner("sample@example.invalid");
        assertThrows(IamPolicyException.class,()->at(0).change(ordinary,true,null));
        var a=owner("lab-changed-fedcba9876@local.invalid");
        assertThrows(IamPolicyException.class,()->at(0).change(a,false,"1"));
        jdbc.update("UPDATE iam_account SET status='DISABLED'");
        assertThrows(IamPolicyException.class,()->at(0).change(a,true,null));
        verifyNoInteractions(mail);
    }
}
