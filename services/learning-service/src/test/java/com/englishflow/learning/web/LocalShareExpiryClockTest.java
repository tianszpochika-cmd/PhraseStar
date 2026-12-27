package com.englishflow.learning.web;

import com.englishflow.learning.application.PlanningInputAssembler;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class LocalShareExpiryClockTest {
    private static final Instant START=Instant.parse("2026-12-27T08:00:00.123456Z");
    private static final Instant EXPIRY=START.plus(7,ChronoUnit.DAYS);
    private static final String OWNER="synthetic-owner";
    private static final String OTHER="synthetic-other";
    private static final String REQUEST="WEEKLY|EXPLICIT|"+LocalDate.MAX+"|"+"b".repeat(64);
    @TempDir Path temp;
    private Path dir;
    private LocalShareExpiryClock clock;
    private String binding;

    @BeforeEach
    void setup() throws Exception {
        dir=Files.createDirectories(temp.resolve(".runtime/local-share-expiry-123456789abc"));
        Files.writeString(dir.resolve("owners.txt"),PlanningInputAssembler.sha256(OWNER)+"\n"
                +PlanningInputAssembler.sha256(OTHER)+"\n");
        phase("REAL");
        clock=new LocalShareExpiryClock(dir.toString());
        binding=clock.bind("platform",OWNER,REQUEST);
    }

    private void phase(String value) throws Exception { Files.writeString(dir.resolve("phase.txt"),value); }
    private Instant time() {
        return LocalShareExpiryClock.publicTime(clock,"platform",OWNER,binding,START,EXPIRY.toString());
    }
    private Map<String,Object> read(LocalShareExpiryClock source,boolean revoked) {
        var jdbc=mock(JdbcTemplate.class);
        String ref="14".repeat(16);
        var row=new java.util.LinkedHashMap<String,Object>();
        row.put("principal_id",OWNER);
        row.put("snapshot_json","{\"availability\":\"READY\",\"newItems\":1}");
        row.put("request_binding",binding);
        row.put("expires_at",java.sql.Timestamp.from(EXPIRY));
        if(revoked) row.put("revoked_at",java.sql.Timestamp.from(START));
        doReturn(List.of(row)).when(jdbc).queryForList(contains("b25_learning_report_share"),eq(ref),eq("platform"));
        var controller=new B25LearningJdbcController(jdbc,Clock.fixed(START,java.time.ZoneOffset.UTC));
        if(source!=null) controller.setExpiryTrial(source);
        return controller.readReportShare(ref);
    }

    @Test
    void boundedBindingKeepsPayloadEqualityAndOrdinarySharesDoNotUseTheClock() throws Exception {
        assertTrue(binding.length()<=160);
        assertTrue(LocalShareExpiryClock.sameRequest(binding,REQUEST));
        assertTrue(LocalShareExpiryClock.sameRequest(REQUEST,REQUEST));
        assertFalse(LocalShareExpiryClock.sameRequest(binding,REQUEST.replace("WEEKLY","DAILY")));
        assertFalse(LocalShareExpiryClock.sameRequest(binding,REQUEST.substring(1)));
        assertFalse(LocalShareExpiryClock.sameRequest(binding+"x",REQUEST));
        assertFalse(LocalShareExpiryClock.sameRequest(null,REQUEST));
        assertThrows(ResponseStatusException.class,()->clock.bind("platform",OWNER,"x".repeat(161)));
        assertEquals(REQUEST,clock.bind("another",OWNER,REQUEST));
        assertEquals(REQUEST,clock.bind("platform","unrelated",REQUEST));
        assertNotEquals(REQUEST,clock.bind("platform",OTHER,REQUEST));
        phase("AT");
        assertEquals(START,LocalShareExpiryClock.publicTime(clock,"platform",OWNER,REQUEST,START,EXPIRY.toString()));
        assertEquals(START,LocalShareExpiryClock.publicTime(null,"platform",OWNER,null,START,EXPIRY.toString()));
        assertEquals(EXPIRY,LocalShareExpiryClock.publicTime(clock,"another",OWNER,binding,START,EXPIRY.toString()));
        assertThrows(ResponseStatusException.class,()->clock.bind("platform",OWNER,REQUEST));
    }

    @Test
    void activeBeforeExpiresAtDeadlineAndNeverResurrectsAfterRollbackOrRestart() throws Exception {
        assertEquals("ACTIVE",read(clock,false).get("status"));
        assertEquals(START,time());
        phase("BEFORE");
        assertEquals(EXPIRY.minusNanos(1000),time());
        assertEquals("ACTIVE",read(clock,false).get("status"));
        phase("AT");
        assertEquals(EXPIRY,time());
        assertEquals(Map.of("status","EXPIRED"),read(clock,false));
        phase("AFTER");
        assertEquals(EXPIRY.plusNanos(1000),time());
        phase("REAL");
        assertEquals(Map.of("status","EXPIRED"),read(clock,false));
        assertEquals(Map.of("status","EXPIRED"),read(null,false));
        assertEquals(Map.of("status","EXPIRED"),read(new LocalShareExpiryClock(dir.toString()),false));
        assertEquals(Map.of("status","REVOKED"),read(clock,true));
        assertEquals(Map.of("status","REVOKED"),read(null,true));
    }

    @Test
    void purgingOrReplacingTheDirectoryCannotReenableExistingTickets() throws Exception {
        phase("garbled");
        assertEquals(Map.of("status","EXPIRED"),read(clock,false));
        phase("REAL");
        assertEquals(Map.of("status","EXPIRED"),read(clock,false));
        clock=new LocalShareExpiryClock(dir.toString());
        binding=clock.bind("platform",OWNER,REQUEST);
        Files.delete(dir.resolve("phase.txt"));
        assertEquals(Map.of("status","EXPIRED"),read(clock,false));
        phase("REAL");
        assertThrows(ResponseStatusException.class,()->clock.bind("platform",OWNER,REQUEST));
        clock=new LocalShareExpiryClock(dir.toString());
        binding=clock.bind("platform",OWNER,REQUEST);
        Files.writeString(dir.resolve("owners.txt"),"invalid");
        assertEquals(Map.of("status","EXPIRED"),read(clock,false));
        assertThrows(IllegalArgumentException.class,()->new LocalShareExpiryClock(dir.toString()));
        assertThrows(IllegalArgumentException.class,()->new LocalShareExpiryClock(temp.toString()));
    }

    @Test
    void evenARealWallClockRollbackCannotReopenAnExpiredScopedLink() {
        assertEquals(EXPIRY,LocalShareExpiryClock.publicTime(clock,"platform",OWNER,binding,EXPIRY,EXPIRY.toString()));
        assertEquals(Map.of("status","EXPIRED"),read(clock,false));
    }
}
