package com.englishflow.learning.web;

import java.util.List;
import java.util.Map;

import com.englishflow.learning.adapter.http.AssessmentMistakeQueueProjector;
import com.englishflow.learning.adapter.http.VerifiedPracticeUpstreams;
import com.englishflow.learning.domain.RepairAvailability;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class MistakeRepairAvailabilityTest {
    private static final String SUBJECT = "learner";
    private static final String BANK = "p1.placement.v1";
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final AssessmentMistakeQueueProjector feed = mock(AssessmentMistakeQueueProjector.class);
    private final VerifiedPracticeUpstreams content = mock(VerifiedPracticeUpstreams.class);
    private B3LearningJdbcController controller;

    @BeforeEach
    void setUp() {
        StaticListableBeanFactory beans = new StaticListableBeanFactory(Map.of("feed", feed));
        controller = new B3LearningJdbcController(jdbc, new ObjectMapper(),
                beans.getBeanProvider(AssessmentMistakeQueueProjector.class), content);
        when(feed.project(jdbc, SUBJECT, "test-token")).thenReturn(List.of(fact(1), fact(2), fact(3)));
        when(jdbc.queryForList(contains("FROM b3_learning_interaction"), eq("platform"), eq(SUBJECT)))
                .thenReturn(List.of(row(1), row(2), row(3)));
        when(jdbc.queryForList(contains("FROM learning_verified_practice"), eq(String.class),
                eq("platform"), eq(SUBJECT))).thenReturn(List.of(String.valueOf(B3LearningJdbcController.mistakeId(SUBJECT, "3"))));
    }

    @Test
    void legacyReadsAreUnchangedAndOptInChecksTheBankOnceWithoutCreatingAnAssignment() {
        assertEquals(List.of("CHECK_PUBLISHED", "CHECK_PUBLISHED", "PASSED"), statuses(false));
        verifyNoInteractions(content);
        doReturn(bank(90, List.of(seed(1, false), seed(2, true), seed(3, true))))
                .when(content).repairAvailability("test-token");
        assertEquals(List.of("NO_VARIANT", "AVAILABLE", "PASSED"), statuses(true));
        verify(content).repairAvailability("test-token");
        verifyNoMoreInteractions(content);
    }

    @Test
    void staleOrIncompleteOwnerDataCannotBePresentedAsAvailability() {
        RepairAvailability source = RepairAvailability.fromAssessment(List.of(fact(1)));
        assertEquals("CHECK_PUBLISHED", source.match(bank(91, List.of(seed(1, false)))).status("1", "source-1"));
        assertEquals("CHECK_PUBLISHED", source.match(bank(90, List.of(seed(1, true)))).status("1", "other"));
        assertEquals("CHECK_PUBLISHED", source.match(bank(90, List.of(seed(1, false), seed(1, true)))).status("1", "source-1"));
        assertEquals("CHECK_PUBLISHED", source.match(bank(90, List.of(Map.of("itemId", 1)))).status("1", "source-1"));
        when(feed.project(jdbc, SUBJECT, "test-token")).thenReturn(List.of());
        assertEquals(List.of("CHECK_PUBLISHED", "CHECK_PUBLISHED", "PASSED"), statuses(true));
        verifyNoInteractions(content);
    }

    @Test
    void contentOutageIsUnknownButUnauthorizedAndForbiddenStayVisible() {
        when(content.repairAvailability("test-token"))
                .thenThrow(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE))
                .thenThrow(new ResponseStatusException(HttpStatus.UNAUTHORIZED))
                .thenThrow(new ResponseStatusException(HttpStatus.FORBIDDEN));
        assertEquals(List.of("CHECK_PUBLISHED", "CHECK_PUBLISHED", "PASSED"), statuses(true));
        for (HttpStatus expected : List.of(HttpStatus.UNAUTHORIZED, HttpStatus.FORBIDDEN)) {
            assertEquals(expected, assertThrows(ResponseStatusException.class, () -> statuses(true)).getStatusCode());
        }
    }

    private List<String> statuses(boolean include) {
        Jwt jwt = Jwt.withTokenValue("test-token").header("alg", "RS256").subject(SUBJECT)
                .claim("tenant_id", "platform").claim("roles", List.of("learner"))
                .claim("permissions", List.of("learning.mastery.read"))
                .claim("adult_gate", "PASSED").claim("consent_state", "GRANTED")
                .claim("phase", "phase-1").claim("account_status", "ACTIVE").build();
        Map<String, Object> body = controller.mistakes(new JwtAuthenticationToken(jwt, List.of(), SUBJECT), include);
        return ((List<?>) body.get("items")).stream().map(item -> (String) ((Map<?, ?>) item).get("variantStatus")).toList();
    }

    private static Map<String, Object> fact(int id) {
        return Map.of("itemId", id, "sourceAttemptId", "source-" + id, "scoreBucket", "ZERO",
                "contentCode", BANK, "contentVersionId", 90);
    }

    private static Map<String, Object> row(int id) {
        return Map.of("resource_key", String.valueOf(id), "result_json", "{\"sourceAttemptId\":\"source-" + id + "\"}");
    }

    private static Map<String, Object> seed(int id, boolean available) {
        return Map.of("itemId", id, "hasRepairVariant", available, "practiceRef", Map.of("contentCode", BANK,
                "questionItemId", String.valueOf(id), "contentVersionId", 90));
    }

    private static Map<String, Object> bank(int version, List<?> items) {
        return Map.of("bankCode", "P1_PLACEMENT_V1", "contentVersionId", version, "items", items);
    }
}
