package com.englishflow.learning.application;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Objects;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import com.englishflow.learning.domain.IdempotencyKey;
import com.englishflow.learning.domain.LearningItemType;
import com.englishflow.learning.domain.LearningRequestMetadata;
import com.englishflow.learning.domain.LearningTenantScope;
import com.englishflow.learning.domain.VerificationStage;
import com.englishflow.learning.port.AssessmentLearningEvent;

/** Consumes objective item outcomes from the Assessment-owned v2 subscription.
 * No report, task completion, SRS or reward is synthesized from this message. */
@Component
@ConditionalOnProperty(name = "learning.events.assessment.enabled", havingValue = "true")
public final class AssessmentDelivery {
    static final String EVENT = "assessment.item.assessed.v2";
    static final String TOPIC = "platform.assessment.v1";
    static final String GROUP = "cg.learning-from-assessment.v1";
    private final ObjectMapper mapper;
    private final LearningMasteryService mastery;

    public AssessmentDelivery(ObjectMapper mapper, LearningMasteryService mastery) {
        this.mapper = mapper;
        this.mastery = mastery;
    }

    @KafkaListener(topics = TOPIC, groupId = GROUP, containerFactory = "assessmentInboxFactory")
    public void receive(ConsumerRecord<String, String> record) {
        require(TOPIC.equals(record.topic()) && record.value() != null && record.value().length() <= 262144);
        JsonNode envelope = mapper.readTree(record.value());
        String name = string(envelope, "eventName");
        // Subscriptions sharing the domain topic must not reinterpret sibling events.
        if (!EVENT.equals(name)) return;
        require("assessment.event.v2".equals(string(envelope, "schemaVersion"))
                && "assessment.event.v2".equals(string(envelope, "schema"))
                && envelope.path("version").asInt(-1) == 2
                && "assessment_item".equals(string(envelope, "aggregateType")));
        for (String field : new String[]{"eventId", "eventName", "schemaVersion", "requestId", "traceId", "dedupeKey"}) {
            var header = record.headers().lastHeader(field);
            require(header != null && header.value() != null
                    && string(envelope, field).equals(new String(header.value(), StandardCharsets.UTF_8)));
        }
        JsonNode payload = envelope.path("payload");
        String eventId = string(envelope, "eventId");
        String item = string(payload, "itemAssessmentId");
        String owner = string(payload, "principalId");
        require(item.equals(record.key()) && item.equals(string(envelope, "aggregateId"))
                && item.matches("aitm_[A-Za-z0-9._:-]{8,127}")
                && owner.equals(string(envelope, "actorId"))
                && "platform".equals(string(payload, "tenantId")) && "platform".equals(string(envelope, "tenantId")));
        String logical = string(payload, "logicalItemId");
        // Only the existing numeric exercise namespace has a durable item mapping.
        require(logical.matches("li_[1-9][0-9]{7,17}"));
        long id = Long.parseLong(logical.substring(3));
        String version = string(payload.path("rulePin"), "assessmentVersion");
        String digest = string(payload, "outcomeDigest");
        require(digest.matches("[0-9a-fA-F]{64}"));
        var correct = payload.path("objectiveCorrect");
        require(correct.isBoolean() && payload.path("objectiveDenominator").asInt(-1) == 1
                && payload.path("objectiveNumerator").asInt(-1) == (correct.asBoolean() ? 1 : 0)
                && payload.path("objectivePolicyPin").path("objectiveExpected").asBoolean(false));
        String outcome = string(payload, "objectiveOutcome");
        require(Objects.equals(outcome, correct.asBoolean() ? "CORRECT_VERIFIED" : "INCORRECT"));
        var stage = switch (string(payload, "verificationStage")) {
            case "NONE", "IMMEDIATE_REPAIR" -> VerificationStage.D0;
            case "D1" -> VerificationStage.D1;
            case "D7" -> VerificationStage.D7;
            default -> throw new IllegalArgumentException("invalid verification stage");
        };
        var scope = LearningTenantScope.forPhaseOne(owner, LearningTenantScope.stableUserIdFor(owner));
        var metadata = new LearningRequestMetadata(string(envelope, "requestId"), string(envelope, "traceId"));
        long content = payload.path("contentPin").path("contentVersionId").asLong(-1);
        var fact = new AssessmentLearningEvent(eventId, scope, LearningItemType.EXERCISE, id, content,
                correct.asBoolean(), correct.asBoolean() ? 100 : 0, outcome, version, stage,
                Instant.parse(string(payload, "assessedAt")));
        String identity = item + "|" + version;
        String fingerprint = PlanningInputAssembler.sha256(identity + "|" + digest + "|" + logical + "|"
                + content + "|" + outcome + "|" + stage + "|" + string(payload, "attemptId"));
        mastery.acceptDelivery(new ApplyAssessmentLearningCommand(fact, new IdempotencyKey(
                "assessed:" + PlanningInputAssembler.sha256(identity)), metadata), fingerprint,
                new IdempotencyKey("delivery:" + PlanningInputAssembler.sha256(GROUP + "|" + eventId)));
    }

    private static String string(JsonNode object, String key) {
        JsonNode field = object.path(key);
        require(field.isString() && !field.asString().isBlank());
        return field.asString();
    }

    private static void require(boolean condition) {
        if (!condition) throw new IllegalArgumentException("invalid assessment event");
    }
}
