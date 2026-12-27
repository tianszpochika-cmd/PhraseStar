package com.englishflow.learning.integration;

import java.time.Instant;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class LocalPracticeRewardsTest {
    @Test void onlyServerPinnedObjectiveResultsProducePracticeFacts() {
        var owner=UUID.randomUUID().toString();
        var event=UUID.randomUUID().toString();
        var at=Instant.parse("2026-12-26T06:00:00Z");
        String id="practice-"+"f".repeat(16)+"-fact_"+"a".repeat(32);
        var snapshot=Map.of("contentVersionId",99L,"contentEpoch",2,"snapshotId",77L,
                "snapshotHash","e".repeat(64),"pinStatus","PINNED");
        for (String grade:Set.of("FULL","ZERO")) {
            var payload=LocalPracticeRewards.payload(owner,id,"aatm_0123456789",grade,snapshot,at,event);
            assertEquals(Set.of("completionId","taskId","completionVersion","completedAt","subjectRef","taskStatus",
                    "completionFact","rootEventId","contentPin","rulePin","outcomeDigest"),payload.keySet());
            assertEquals("SERVER_SETTLED",payload.get("completionFact"));
            assertEquals("77",((Map<?,?>)payload.get("contentPin")).get("snapshotId"));
            assertEquals("P1_TASK_COMPLETION_V1",((Map<?,?>)payload.get("rulePin")).get("completionRuleVersion"));
            assertEquals(owner,payload.get("subjectRef"));
            assertEquals(event,payload.get("rootEventId"));
        }
        assertThrows(IllegalArgumentException.class,()->LocalPracticeRewards.payload(owner,id,"aatm_0123456789","PASS",snapshot,at,event));
        assertThrows(IllegalArgumentException.class,()->LocalPracticeRewards.payload(owner,id,"aatm_0123456789","FULL",Map.of(),at,event));
    }
}
