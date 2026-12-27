package com.englishflow.learning.web;

import com.englishflow.learning.domain.PracticeActivity;
import com.englishflow.learning.web.LocalActivityController.Started;
import com.englishflow.learning.web.LocalActivityController.Timed;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;

class LocalActivityControllerTest {
    private static final LocalDate DAY=LocalDate.of(2026,12,1);
    private static final long END=DAY.plusDays(1).atStartOfDay(PracticeActivity.ZONE).toInstant().toEpochMilli();

    @Test
    void mergedOverlappingSignalsSplitAtBeijingMidnightAndReturnsMatureOnlyAfterObservationCloses() {
        var sessions=List.of(new Started("person-A",DAY,DAY),new Started("person-A",DAY,DAY.plusDays(1)),
                new Started("person-B",DAY,null),new Started("person-C",DAY,DAY),
                new Started("person-C",DAY.plusDays(7),DAY.plusDays(7)));
        var times=List.of(new Timed("person-A",new PracticeActivity.Window(END-6000,END+2000)),
                new Timed("person-A",new PracticeActivity.Window(END-4000,END+3000)),
                new Timed("person-B",new PracticeActivity.Window(END-1000,END)));
        var cutoff=DAY.plusDays(8).atStartOfDay(PracticeActivity.ZONE).toInstant();
        var rows=LocalActivityController.counts(DAY,DAY.plusDays(1),cutoff,sessions,times);
        var base=rows.getFirst();
        assertEquals(4,base.get("opened"));
        assertEquals(2,base.get("completed"));
        assertEquals(3,base.get("active"));
        assertEquals(2,base.get("timed"));
        assertEquals(7000L,1000L*(long)base.get("studySeconds"));
        assertEquals(1L,base.get("returningD1"));
        assertEquals(1L,base.get("returningD7"));
        assertFalse(rows.toString().contains("person-"));
        assertEquals(3L,rows.getLast().get("studySeconds"));
        assertEquals(0,rows.getLast().get("opened"));
        assertFalse(rows.getLast().containsKey("returningD7"));
        var partial=LocalActivityController.counts(DAY,DAY,cutoff.minusMillis(1),sessions,times);
        assertFalse(partial.getFirst().containsKey("returningD7"));
    }

    @Test
    void noBaseCohortHasNoReturnRateAndNoSamplesStayEmpty() {
        var at=DAY.plusDays(9).atStartOfDay(PracticeActivity.ZONE).toInstant();
        var empty=LocalActivityController.counts(DAY,DAY,at,List.of(),List.of());
        assertTrue(empty.isEmpty());
        var row=LocalActivityController.counts(DAY,DAY,at,List.of(new Started("unsettled",DAY,null)),List.of()).getFirst();
        assertEquals(0,row.get("active"));
        assertFalse(row.containsKey("returningD1"));
        assertFalse(row.containsKey("returningD7"));
    }

    @Test
    void rejectUnknownSubjectScopeOrOversizeRangeBeforeAnyJdbcAccess() {
        var controller=new LocalActivityController(null);
        assertEquals(HttpStatus.UNAUTHORIZED,assertThrows(ResponseStatusException.class,
                () -> controller.read(null,DAY,DAY)).getStatusCode());
        for (String tenant:List.of("elsewhere","platform")) {
            var jwt=Jwt.withTokenValue("synthetic").subject("operator").header("alg","RS256")
                    .claim("tenant_id",tenant).claim("phase","phase-1").claim("account_status","ACTIVE")
                    .claim("permissions",tenant.equals("platform")?List.of("admin.dashboard.read"):List.of("analytics.read")).build();
            assertEquals(HttpStatus.FORBIDDEN,assertThrows(ResponseStatusException.class,
                    () -> controller.read(new JwtAuthenticationToken(jwt,Set.of()),DAY,DAY)).getStatusCode());
        }
        var operator=Jwt.withTokenValue("synthetic").subject("operator").header("alg","RS256")
                .claim("tenant_id","platform").claim("phase","phase-1").claim("account_status","ACTIVE")
                .claim("permissions",List.of("analytics.read")).build();
        assertEquals(422,assertThrows(ResponseStatusException.class, () -> controller.read(
                new JwtAuthenticationToken(operator,Set.of()),DAY,DAY.plusDays(120))).getStatusCode().value());
    }
}
