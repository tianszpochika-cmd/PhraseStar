package com.englishflow.learning.application;

import java.nio.charset.StandardCharsets;
import java.util.List;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class AssessmentDeliveryTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private static final String KEY = "aitm_00abcdefgh";
    private final LearningMasteryService service = mock(LearningMasteryService.class);
    private final AssessmentDelivery consumer = new AssessmentDelivery(mapper, service);

    private ConsumerRecord<String, String> message(String subject, boolean correct) {
        var e = mapper.createObjectNode();
        e.put("eventId", "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa");
        e.put("aggregateId", KEY).put("aggregateType", "assessment_item");
        e.put("eventName", AssessmentDelivery.EVENT).put("schema", "assessment.event.v2");
        e.put("version", 2).put("schemaVersion", "assessment.event.v2");
        e.put("actorId", "prn_verified00000001").put("tenantId", "platform");
        e.put("traceId", "a".repeat(32)).put("requestId", "req-event-a").put("dedupeKey", "test-key");
        var p = e.putObject("payload");
        p.put("principalId", subject).put("tenantId", "platform").put("itemAssessmentId", KEY);
        p.put("logicalItemId", "li_12345678").put("outcomeDigest", "b".repeat(64));
        p.put("attemptId", "aatm_00000001").put("assessedAt", "2026-12-12T10:00:00Z");
        p.put("verificationStage", "NONE").put("objectiveCorrect", correct);
        p.put("objectiveOutcome", "CORRECT_VERIFIED").put("objectiveNumerator", 1).put("objectiveDenominator", 1);
        p.putObject("rulePin").put("assessmentVersion", "v1");
        p.putObject("contentPin").put("contentVersionId", 23);
        p.putObject("objectivePolicyPin").put("objectiveExpected", true);
        var record = new ConsumerRecord<>(AssessmentDelivery.TOPIC, 0, 0, KEY, e.toString());
        for (String name : List.of("eventId","eventName","schemaVersion","requestId","traceId","dedupeKey")) {
            record.headers().add(name, e.path(name).asString().getBytes(StandardCharsets.UTF_8));
        }
        return record;
    }

    @Test
    void separatesTrustedOwnerEvidenceFromInvalidMessages() {
        assertThrows(IllegalArgumentException.class, () -> consumer.receive(message("prn_other00000000000", true)));
        assertThrows(IllegalArgumentException.class, () -> consumer.receive(message("prn_verified00000001", false)));
        var missing = message("prn_verified00000001", true);
        missing.headers().remove("eventId");
        assertThrows(IllegalArgumentException.class, () -> consumer.receive(missing));
        verifyNoInteractions(service);
        consumer.receive(message("prn_verified00000001", true));
        verify(service).acceptDelivery(argThat(c -> c.event().correct() && c.event().itemId() == 12345678L),
                matches("[a-f0-9]{64}"), argThat(k -> k.value().startsWith("delivery:")));
    }
}
