package com.englishflow.adminops.support;

import com.englishflow.adminops.domain.AdminOpsException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="local.support.files.enabled",havingValue="true")
public final class HttpLocalTicketMedia implements LocalTicketMedia {
    private final ObjectMapper mapper;
    private final String secret;
    private final URI tokenUrl;
    private final URI objectUrl;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2))
            .followRedirects(HttpClient.Redirect.NEVER).build();
    private String current;
    private Instant refreshAt = Instant.EPOCH;

    public HttpLocalTicketMedia(ObjectMapper mapper,
            @Value("${ADMIN_OPS_SUPPORT_MEDIA_CLIENT_SECRET:}") String secret,
            @Value("${ADMIN_OPS_SUPPORT_MEDIA_IAM_BASE_URL:}") String iam,
            @Value("${ADMIN_OPS_SUPPORT_MEDIA_BASE_URL:}") String media) {
        this.mapper = mapper;
        this.secret = secret;
        this.tokenUrl = iam.matches("https://127[.]0[.]0[.]1:[1-9][0-9]{0,4}")
                ? URI.create(iam + "/internal/v1/iam/service-token") : null;
        this.objectUrl = media.matches("http://127[.]0[.]0[.]1:[1-9][0-9]{0,4}")
                ? URI.create(media + "/internal/v1/media/local-support-objects") : null;
    }

    @Override
    public String exchange(String operation,String objectId,String ticketId,String requester,String text) {
        if (objectUrl == null) throw unavailable();
        Map<String,String> request = new LinkedHashMap<>();
        request.put("action",operation);
        request.put("objectId",objectId);
        request.put("ticketId",ticketId);
        request.put("requesterRef",requester);
        if (text != null) request.put("text",text);
        String key = "local-ticket-" + objectId + "-" + operation;
        var reply = post(objectUrl,request,token(),key).path("data");
        String status = operation.equals("REVOKE") ? "REVOKED" : "READY";
        if (!objectId.equals(reply.path("objectId").asString("")) || !status.equals(reply.path("status").asString(""))) {
            throw unavailable();
        }
        if (!operation.equals("READ")) return null;
        String value = reply.path("text").asString("");
        if (value.isBlank() || value.length() > 1024) throw unavailable();
        return value;
    }

    private synchronized String token() {
        if (tokenUrl == null || secret.isBlank()) throw unavailable();
        if (current != null && Instant.now().isBefore(refreshAt)) return current;
        JsonNode response = post(tokenUrl,Map.of("clientId","admin-ops-service","clientSecret",secret),null,null);
        var body = response.has("accessToken") ? response : response.path("data");
        String token = body.path("accessToken").asString("");
        if (!token.matches("[A-Za-z0-9_.-]{1,8192}")) throw unavailable();
        refreshAt = Instant.now().plusSeconds(Math.max(1,body.path("expiresIn").asLong(60)-30));
        current = token;
        return token;
    }

    private JsonNode post(URI url,Object body,String bearer,String key) {
        try {
            var request = HttpRequest.newBuilder(url).timeout(Duration.ofSeconds(4))
                    .header("Content-Type","application/json").header("Accept","application/json");
            if (bearer != null) request.header("Authorization","Bearer " + bearer).header("Idempotency-Key",key);
            var response = http.send(request.POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body))).build(),
                    HttpResponse.BodyHandlers.limiting(HttpResponse.BodyHandlers.ofByteArray(),16384));
            if (response.statusCode() != 200) {
                if (response.statusCode()==401 || response.statusCode()==403) {
                    synchronized (this) { current=null; }
                }
                throw unavailable();
            }
            return mapper.readTree(response.body());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (RuntimeException | java.io.IOException failed) {
            throw unavailable();
        }
    }

    static AdminOpsException unavailable() {
        return new AdminOpsException("LOCAL_SUPPORT_MEDIA_UNAVAILABLE","private file owner unavailable",503,true);
    }
}
