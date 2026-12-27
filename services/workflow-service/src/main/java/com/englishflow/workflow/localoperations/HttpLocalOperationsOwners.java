package com.englishflow.workflow.localoperations;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import static com.englishflow.workflow.localoperations.LocalOperationsOwners.*;

@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="local.operations.enabled",havingValue="true")
final class HttpLocalOperationsOwners implements LocalOperationsOwners {
    private final ObjectMapper mapper;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2))
            .followRedirects(HttpClient.Redirect.NEVER).build();
    private final String admin;
    private final String audit;
    private final String iam;
    private final String secret;

    HttpLocalOperationsOwners(ObjectMapper mapper,
            @Value("${WORKFLOW_LOCAL_ADMIN_BASE_URL:}") String admin,
            @Value("${WORKFLOW_LOCAL_AUDIT_BASE_URL:}") String audit,
            @Value("${WORKFLOW_LOCAL_AUDIT_IAM_BASE_URL:}") String iam,
            @Value("${WORKFLOW_LOCAL_AUDIT_CLIENT_SECRET:}") String secret) {
        this.mapper = mapper;
        this.admin = admin;
        this.audit = audit;
        this.iam = iam;
        this.secret = secret;
    }

    @Override
    public Source closed(String id,String bearer) {
        if (!id.matches("rsk_[a-f0-9]{32}") || bearer == null || bearer.isBlank()) throw problem(HttpStatus.BAD_REQUEST);
        var result = send(admin,"/internal/v1/admin-ops/local-lab?caseId=" + id,null,bearer,null).path("data").path("cases");
        if (!result.isArray() || result.size() != 1) throw problem(HttpStatus.NOT_FOUND);
        var value = result.path(0);
        String event = value.path("eventId").asString(""), trace = value.path("traceId").asString("");
        if (!id.equals(value.path("caseId").asString("")) || !event.matches(UUID_PATTERN)
                || !trace.matches("[a-f0-9]{32}") || !"CLOSED".equals(value.path("state").asString(""))
                || !value.path("isolated").asBoolean(false)
                || !mapper.valueToTree(HISTORY).equals(value.path("history"))) throw problem(HttpStatus.CONFLICT);
        return new Source(id,event,trace);
    }

    @Override
    public Map<String,Object> report(AuditJob job,boolean read) {
        if (secret.isBlank()) throw problem(HttpStatus.SERVICE_UNAVAILABLE);
        JsonNode auth = send(iam,"/internal/v1/iam/service-token",
                Map.of("clientId","workflow-service","clientSecret",secret),null,null);
        String bearer = auth.path("accessToken").asString("");
        if (!bearer.matches("[a-zA-Z0-9._-]{1,8192}") || !"service".equals(auth.path("tokenType").asString(""))
                || !"workflow-service".equals(auth.path("serviceId").asString(""))) throw problem(HttpStatus.SERVICE_UNAVAILABLE);
        String action = read ? "READ" : "CREATE";
        var source = job.source();
        var request = Map.of("action",action,"jobId",job.jobId(),"caseId",source.caseId(),"eventId",source.eventId(),
                "traceId",source.traceId(),"reviewDigest",job.reviewDigest(),"history",HISTORY,"expiresAt",job.expiry().toString());
        var value = send(audit,"/internal/v1/audit/local-lab",request,bearer,"local-audit-" + job.jobId() + "-" + action)
                .path("data");
        if (!job.jobId().equals(value.path("jobId").asString(""))
                || !job.expiry().toString().equals(value.path("expiresAt").asString(""))) throw problem(HttpStatus.CONFLICT);
        if (!read) return Map.of();
        // Rebuild the small allowlist from known facts. Extra fields never enter the browser response.
        var raw = value.path("report");
        Instant issued;
        try { issued = Instant.parse(raw.path("issuedAt").asString("")); }
        catch (java.time.DateTimeException invalid) { throw problem(HttpStatus.SERVICE_UNAVAILABLE); }
        Map<String,Object> result = Map.of("caseDigest",digest(source.caseId()).substring(0,16),
                "traceDigest",digest(source.traceId()).substring(0,16),"reviewDigest",job.reviewDigest(),
                "history",HISTORY,"issuedAt",issued.toString(),"expiresAt",job.expiry().toString(),"redacted",true);
        if (!issued.isBefore(job.expiry()) || !mapper.valueToTree(result).equals(raw)) throw problem(HttpStatus.CONFLICT);
        return result;
    }

    private JsonNode send(String base,String path,Object data,String bearer,String key) {
        String protocol = bearer == null ? "https" : "http";
        if (!base.matches(protocol + "://127[.]0[.]0[.]1:[1-9][0-9]{0,4}")) throw problem(HttpStatus.SERVICE_UNAVAILABLE);
        try {
            var request = HttpRequest.newBuilder(URI.create(base + path)).timeout(Duration.ofSeconds(4))
                    .header("Accept","application/json");
            if (bearer != null) request.header("Authorization","Bearer " + bearer);
            if (key != null) request.header("Idempotency-Key",key);
            if (data != null) request.header("Content-Type","application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(data)));
            var result = http.send(request.build(),HttpResponse.BodyHandlers.limiting(HttpResponse.BodyHandlers.ofByteArray(),16384));
            if (result.statusCode() != 200) {
                if (Set.of(404,409,410).contains(result.statusCode()) || data == null && Set.of(401,403).contains(result.statusCode())) {
                    throw problem(HttpStatus.valueOf(result.statusCode()));
                }
                throw problem(HttpStatus.SERVICE_UNAVAILABLE);
            }
            return mapper.readTree(result.body());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw problem(HttpStatus.SERVICE_UNAVAILABLE);
        } catch (IOException | IllegalArgumentException | tools.jackson.core.JacksonException failure) {
            throw problem(HttpStatus.SERVICE_UNAVAILABLE);
        }
    }
}
