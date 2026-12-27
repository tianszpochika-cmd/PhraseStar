package com.englishflow.analytics.web;

import com.englishflow.analytics.domain.AnalyticsDomainException;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import static org.junit.jupiter.api.Assertions.*;

class LocalActivityReaderTest {
    private static final LocalDate DAY=LocalDate.of(2026,12,1);
    private static final Map<String,Object> BASE=Map.of("day",DAY.toString(),"active",3,
            "opened",4,"completed",2,"timed",1,"studySeconds",7);
    private static Map<String,Object> sample(Map<String,Object> row,String at) {
        return Map.of("scope","LAB_PRACTICE_TODAY","capturedAt",at,"days",List.of(row));
    }

    @Test
    void projectionPreservesDistinctCountersAndTheBeijingDay() {
        var data=sample(BASE,"2026-12-01T02:03:04Z");
        var rows=LocalActivityReader.rows(data,DAY,DAY,List.of());
        assertEquals(5,rows.size());
        assertTrue(rows.stream().allMatch(r->"2026-11-30T16:00:00Z".equals(r.get("periodStart")) &&
                "2026-12-01T16:00:00Z".equals(r.get("periodEnd")) && "local.activity.v1".equals(r.get("metricVersion"))));
        assertEquals(7000L,LocalActivityReader.rows(data,DAY,DAY,List.of("local.activity.study_ms")).getFirst().get("value"));
        var complete=new HashMap<>(BASE);
        complete.put("returningD1",0);
        complete.put("returningD7",2);
        assertEquals(7,LocalActivityReader.rows(sample(complete,"2026-12-08T16:00:00Z"),DAY,DAY,List.of()).size());
        complete.put("timed",0);
        complete.put("studySeconds",0);
        assertTrue(LocalActivityReader.rows(sample(complete,"2026-12-08T16:00:00Z"),DAY,DAY,
                List.of("local.activity.study_ms")).isEmpty());
    }

    @Test
    void invalidCountsIdentityFieldsAndPrematureRetentionFailClosed() {
        for (var patch:List.of(Map.of("principalId","person"),Map.of("completed",5),Map.of("timed",4),
                Map.of("returningD1",1),Map.of("active",-1),Map.of("studySeconds",0))) {
            var unsafe=new HashMap<>(BASE);
            unsafe.putAll(patch);
            assertThrows(AnalyticsDomainException.class,()->LocalActivityReader.rows(sample(unsafe,
                    "2026-12-01T15:00:00Z"),DAY,DAY,List.of()));
        }
    }

    @Test
    void noOriginsFromRemoteHostsOrSuppliedPaths() {
        for (String origin:List.of("https://example.invalid","http://127.0.0.1:18090/elsewhere",
                "http://localhost:18090","http://127.0.0.1:18090?a=1"))
            assertThrows(IllegalArgumentException.class,()->new LocalActivityReader(
                    new MockEnvironment().withProperty("analytics.local.learning.origin",origin)));
    }
}
