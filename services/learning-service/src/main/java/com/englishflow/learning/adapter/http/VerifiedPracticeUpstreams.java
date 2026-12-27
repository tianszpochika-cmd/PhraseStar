package com.englishflow.learning.adapter.http;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import com.englishflow.learning.domain.LearningPeriodReport.Activity;

import tools.jackson.databind.ObjectMapper;

/** Separate owner calls carry the same verified learner identity as the originating Learning request. */
@Component
@ConditionalOnProperty(prefix = "learning.persistence", name = "mode", havingValue = "jdbc")
public class VerifiedPracticeUpstreams {
    private static final org.slf4j.Logger LOG=org.slf4j.LoggerFactory.getLogger(VerifiedPracticeUpstreams.class);
    private final ObjectMapper mapper;
    private final String assessment;
    private final String content;
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();

    public VerifiedPracticeUpstreams(ObjectMapper mapper,
            @Value("${learning.ports.assessment-base-url}") String assessment,
            @Value("${learning.ports.content-base-url}") String content) {
        this.mapper = mapper;
        this.assessment = assessment.replaceAll("/+$", "") + "/internal/v1/assessment";
        this.content = content.replaceAll("/+$", "") + "/internal/v1/content/placement-bank";
    }

    public Map<?, ?> planItems(String bearer) {
        return read(content + "/plan-items", bearer);
    }

    public Map<?, ?> curriculum(String bearer, long placementVersionId) {
        return read(content + "/plan-items?includeCurriculum=true&includeRepairAvailability=true&placementVersionId="
                + placementVersionId, bearer);
    }

    public Map<?, ?> repairAvailability(String bearer) {
        return read(content + "/plan-items?includeRepairAvailability=true&includeCurriculum=true", bearer);
    }

    public Map<?, ?> variant(String bearer, long sourceItem, long version) {
        return read(content + "/repair-variant?originalItemId=" + sourceItem + "&contentVersionId=" + version, bearer);
    }

    public Map<?, ?> variant(String bearer, long sourceItem, long version,
                             com.englishflow.learning.domain.RepairSchedule.Stage stage) {
        return read(content + "/repair-variant?originalItemId=" + sourceItem + "&contentVersionId=" + version
                + "&verificationStage=" + stage.name(), bearer);
    }

    public Map<?, ?> open(String bearer, String key, String code, long version, String question, String mode) {
        HttpRequest request = request(assessment + "/sessions", bearer)
                .header("Content-Type", "application/json").header("Idempotency-Key", key)
                .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(
                        Map.of("contentCode", code, "contentVersionId", version,
                                "itemIds", List.of(question), "mode", mode))))
                .build();
        return send(request);
    }

    public Map<?, ?> session(String bearer, String sessionId) {
        return read(assessment + "/sessions/" + sessionId, bearer);
    }

    public Map<?, ?> report(String bearer, String reportId) {
        if (!reportId.matches("rpt_[A-Za-z0-9._:-]{8,127}")) throw conflict();
        return read(assessment + "/reports/" + reportId, bearer);
    }

    public Map<?, ?> mistakeSource(String bearer, String attemptId) {
        if (!attemptId.matches("aatm_[A-Za-z0-9._:-]{8,127}")) throw conflict();
        return read(assessment + "/attempts/" + attemptId + "/learning-source", bearer);
    }

    private static final int PROJECTED_ATTEMPTS_PER_READ = 100;

    public record ReadingActivities(List<Activity> activities, Set<String> protectedAttempts) {
    }

    public ReadingActivities protectedReading(String bearer, Instant from, Instant to, List<String> candidates) {
        // Assessment limits a read to seven days. No client-side averaging of
        // percentages: obtain disjoint windows and aggregate the objective items once.
        if (!from.isBefore(to) || to.isAfter(from.plus(Duration.ofDays(31)))) throw unavailable();
        if (!to.isAfter(from.plus(Duration.ofDays(7)))) return readWindow(bearer,from,to,candidates);
        List<Activity> items=new ArrayList<>();
        Set<String> attempts=new LinkedHashSet<>();
        for (Instant start=from; start.isBefore(to); start=start.plus(Duration.ofDays(7))) {
            Instant end=start.plus(Duration.ofDays(7));
            // The lookup by owner and projected attempt ID is independent of the time filter.
            var part=readWindow(bearer,start,end.isAfter(to)?to:end,start.equals(from)?candidates:List.of());
            items.addAll(part.activities());
            attempts.addAll(part.protectedAttempts());
        }
        return new ReadingActivities(List.copyOf(items),Set.copyOf(attempts));
    }

    private ReadingActivities readWindow(String bearer, Instant from, Instant to, List<String> candidates) {
        String uri = assessment + "/protected-reading-activities?from=" + from + "&to=" + to;
        List<String> first = candidates.subList(0, Math.min(candidates.size(), PROJECTED_ATTEMPTS_PER_READ));
        Map<?, ?> body = readReading(uri, bearer, first);
        if (!(body.get("items") instanceof List<?> items)) throw unavailable();
        List<Activity> activities = new ArrayList<>();
        for (Object item : items) {
            if (!(item instanceof Map<?, ?> fact)) throw unavailable();
            activities.add(readingActivity(fact, from, to));
        }
        Set<String> found = new LinkedHashSet<>(protectedAttempts(body, first));
        for (int offset = first.size(); offset < candidates.size(); offset += PROJECTED_ATTEMPTS_PER_READ) {
            List<String> batch = candidates.subList(offset, Math.min(offset + PROJECTED_ATTEMPTS_PER_READ, candidates.size()));
            found.addAll(protectedAttempts(readReading(uri, bearer, batch), batch));
        }
        return new ReadingActivities(List.copyOf(activities), Set.copyOf(found));
    }

    private Map<?, ?> readReading(String uri, String bearer, List<String> candidates) {
        String query = candidates.isEmpty() ? uri : uri + "&projectedAttempts=" + String.join(",", candidates);
        try {
            return read(query, bearer);
        } catch (ResponseStatusException error) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "protected reading owner is unavailable", error);
        }
    }

    private static List<String> protectedAttempts(Map<?, ?> body, List<String> candidates) {
        if (!(body.get("protectedAttempts") instanceof List<?> ids)) throw unavailable();
        List<String> matched = new ArrayList<>();
        for (Object id : ids) {
            if (!(id instanceof String value) || !candidates.contains(value)) throw unavailable();
            matched.add(value);
        }
        return matched;
    }

    private static Activity readingActivity(Map<?, ?> fact, Instant from, Instant to) {
        if (!(fact.get("sessionId") instanceof String id) || id.isBlank()
                || !(fact.get("completedAt") instanceof String completedAt)
                || !(fact.get("mode") instanceof String mode) || !Set.of("PRACTICE", "REVIEW").contains(mode)
                || !(fact.get("scoreBucket") instanceof String bucket)
                || !(fact.get("objectiveItems") instanceof Integer objective) || objective <= 0
                || !(fact.get("correctItems") instanceof Integer correct) || correct < 0 || correct > objective) {
            throw unavailable();
        }
        String expectedBucket = correct == 0 ? "ZERO" : correct.equals(objective) ? "FULL" : "PARTIAL";
        if (!expectedBucket.equals(bucket)) throw unavailable();
        try {
            Instant completed = Instant.parse(completedAt);
            if (completed.isBefore(from) || !completed.isBefore(to)) throw unavailable();
            return new Activity("protected-reading:" + id, completed, "REVIEW".equals(mode) ? "REVIEW" : "NEW",
                    correct, objective, null, null);
        } catch (DateTimeParseException error) {
            throw unavailable();
        }
    }

    private Map<?, ?> read(String uri, String bearer) {
        return send(request(uri, bearer).GET().build());
    }

    private static HttpRequest.Builder request(String uri, String bearer) {
        if (bearer == null || bearer.isBlank()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "verified learner token required");
        }
        return HttpRequest.newBuilder(URI.create(uri)).timeout(Duration.ofSeconds(5))
                .header("Authorization", "Bearer " + bearer).header("Accept", "application/json");
    }

    private Map<?, ?> send(HttpRequest request) {
        long started=System.nanoTime();
        String outcome="invalid-response";
        int statusCode=0;
        try {
            HttpResponse<String> result = client.send(request, HttpResponse.BodyHandlers.ofString());
            statusCode=result.statusCode();
            HttpStatus status = HttpStatus.resolve(result.statusCode());
            if (status != null && status.is4xxClientError()) {
                outcome=statusCode==429?"rate-limited":"request-denied";
                throw new ResponseStatusException(status, "assigned practice is unavailable");
            }
            if (status == null || !status.is2xxSuccessful()) {
                outcome="upstream-status";
                throw unavailable();
            }
            Object value = mapper.readValue(result.body(), Map.class).get("data");
            if (!(value instanceof Map<?, ?> body)) throw unavailable();
            outcome="ok";
            return body;
        } catch (InterruptedException error) {
            outcome="interrupted";
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (java.net.http.HttpTimeoutException timeout) {
            outcome=timeout instanceof java.net.http.HttpConnectTimeoutException?"connection-timeout":"response-timeout";
            throw unavailable();
        } catch (IOException transport) {
            outcome="transport";
            throw unavailable();
        } catch (tools.jackson.core.JacksonException malformed) {
            throw unavailable();
        } finally {
            long elapsed=java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-started);
            if (elapsed>=2000 || statusCode==429 || statusCode>=500 || statusCode==0 || outcome.equals("invalid-response")) {
                LOG.warn("Practice upstream operation={} method={} status={} outcome={} elapsedMs={}",
                        routeLabel(request.uri()),request.method(),statusCode,outcome,elapsed);
            }
        }
    }

    // Only stable route labels. URLs, query values, credentials, remote errors and payloads stay private.
    static String routeLabel(URI uri) {
        String path=uri.getPath();
        if (path.endsWith("/plan-items")) return "content.plan-items";
        if (path.endsWith("/repair-variant")) return "content.repair-variant";
        if (path.endsWith("/protected-reading-activities")) return "assessment.reading-activities";
        if (path.endsWith("/learning-source")) return "assessment.learning-source";
        if (path.contains("/reports/")) return "assessment.report";
        if (path.endsWith("/sessions")) return "assessment.open";
        if (path.contains("/sessions/")) return "assessment.session";
        return "other";
    }

    private static ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "practice owner is unavailable");
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "UNTRUSTED_REVIEW_EVIDENCE");
    }
}
