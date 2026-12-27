package com.englishflow.learning.adapter.http;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

import com.englishflow.learning.domain.ZeroMistakeProjection;

import tools.jackson.databind.ObjectMapper;

/** Writes admitted assessment mistakes into the learning-owned interaction trail. */
public final class AssessmentMistakeQueueProjector {
    private static final String TENANT = "platform";

    private final HttpAssessmentMistakeFeed feed;
    private final ObjectMapper mapper;

    private AssessmentMistakeQueueProjector(HttpAssessmentMistakeFeed feed, ObjectMapper mapper) {
        this.feed = feed;
        this.mapper = mapper;
    }

    public static AssessmentMistakeQueueProjector disabled() {
        return new AssessmentMistakeQueueProjector(null, null);
    }

    public static AssessmentMistakeQueueProjector http(ObjectMapper mapper, String assessmentBaseUrl) {
        return new AssessmentMistakeQueueProjector(new HttpAssessmentMistakeFeed(mapper, assessmentBaseUrl), mapper);
    }

    static AssessmentMistakeQueueProjector of(HttpAssessmentMistakeFeed feed, ObjectMapper mapper) {
        return new AssessmentMistakeQueueProjector(feed, mapper);
    }

    /** Return this owner's snapshot so the list can match source versions without a second fetch. */
    public List<Map<String, Object>> project(JdbcTemplate jdbc, String subject, String bearer) {
        if (feed == null || jdbc == null || subject == null || subject.isBlank()) return List.of();
        List<Map<String, Object>> admitted;
        try {
            admitted = feed.list(bearer);
        } catch (AssessmentMistakeFeedException exception) {
            throw toResponse(exception);
        }
        write(jdbc, subject, admitted);
        return admitted;
    }

    private static ResponseStatusException toResponse(AssessmentMistakeFeedException exception) {
        HttpStatus status = switch (exception.statusCode()) {
            case 401 -> HttpStatus.UNAUTHORIZED;
            case 403 -> HttpStatus.FORBIDDEN;
            case 408, 504 -> HttpStatus.GATEWAY_TIMEOUT;
            case 503 -> HttpStatus.SERVICE_UNAVAILABLE;
            default -> HttpStatus.BAD_GATEWAY;
        };
        return new ResponseStatusException(status, exception.getMessage(), exception);
    }

    public int write(JdbcTemplate jdbc, String subject, List<Map<String, Object>> admitted) {
        if (jdbc == null || mapper == null) return 0;
        int written = 0;
        for (Map<String, Object> row : ZeroMistakeProjection.rows(subject, admitted)) {
            String key = String.valueOf(row.get("idempotencyKey"));
            Integer existing = jdbc.queryForObject("""
                    SELECT COUNT(*) FROM b3_learning_interaction
                     WHERE tenant_id = ? AND principal_id = ? AND idempotency_key = ?
                    """, Integer.class, TENANT, subject, key);
            if (existing != null && existing > 0) {
                addQuestion(jdbc, subject, key, row);
                continue;
            }
            try {
                jdbc.update("""
                        INSERT INTO b3_learning_interaction
                            (interaction_id, tenant_id, principal_id, domain_code, action_code, resource_key,
                             idempotency_key, payload_json, result_json, status)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACCEPTED')
                        """,
                        UUID.randomUUID().toString(), TENANT, subject,
                        row.get("domainCode"), row.get("actionCode"), row.get("resourceKey"), key,
                        json(Map.of(
                                "sourceAttemptId", row.get("sourceAttemptId"),
                                "contentCode", row.get("contentCode"),
                                "itemId", row.get("resourceKey"))),
                        json(row.get("result")));
                written++;
            } catch (DuplicateKeyException ignored) {
                // The same target was projected by a concurrent read.
            }
        }
        return written;
    }

    /** Rows projected before the feed carried the question get its text and real domain once. */
    private void addQuestion(JdbcTemplate jdbc, String subject, String key, Map<String, Object> row) {
        if (!(row.get("result") instanceof Map<?, ?> result) || !(result.get("stem") instanceof String stem)) return;
        jdbc.update("""
                UPDATE b3_learning_interaction
                   SET domain_code = ?, result_json = JSON_SET(result_json, '$.stem', ?)
                 WHERE tenant_id = ? AND principal_id = ? AND idempotency_key = ?
                   AND JSON_EXTRACT(result_json, '$.stem') IS NULL
                """, row.get("domainCode"), stem, TENANT, subject, key);
    }

    private String json(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (Exception exception) {
            throw new IllegalStateException("mistake projection is not serializable", exception);
        }
    }
}
