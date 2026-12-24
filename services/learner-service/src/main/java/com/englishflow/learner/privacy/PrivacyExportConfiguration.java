package com.englishflow.learner.privacy;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.englishflow.learner.config.LearnerServiceProperties;

import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Wires personal data exports (ADR-0033). Without a database there is no service and the endpoints answer 503. */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(prefix = "learner.persistence", name = "mode", havingValue = "jdbc")
@EnableConfigurationProperties(PrivacyExportConfiguration.ExportProperties.class)
@EnableScheduling
public class PrivacyExportConfiguration {

    /**
     * @param validFor how long a finished file can be downloaded before it is removed
     * @param owners service name to base URL; every service that keeps personal data must be listed
     */
    @ConfigurationProperties(prefix = "privacy.export")
    public record ExportProperties(@DefaultValue("PT72H") Duration validFor, Map<String, URI> owners) {
        public ExportProperties {
            owners = owners == null ? Map.of() : new LinkedHashMap<>(owners);
        }
    }

    @Bean
    PrivacyExportService privacyExportService(JdbcTemplate jdbc,
            @Qualifier("learnerTransactionManager") PlatformTransactionManager transactions,
            LearnerServiceProperties learner, ExportProperties properties, Clock learnerClock) {
        if (properties.owners().isEmpty()) throw new IllegalStateException("privacy.export.owners must list every owning service");
        return new PrivacyExportService(jdbc, new TransactionTemplate(transactions),
                new HttpOwners(properties.owners(), learner.getConsentRecheck(), learnerClock), learnerClock, properties.validFor());
    }

    @Bean
    Worker privacyExportWorker(PrivacyExportService exports) { return new Worker(exports); }

    static final class Worker {
        private final PrivacyExportService exports;
        Worker(PrivacyExportService exports) { this.exports = exports; }
        @Scheduled(initialDelayString = "PT15S", fixedDelayString = "${privacy.export.poll-interval:PT5S}")
        void run() { exports.runDue(); }
    }

    /** Calls the owning services and IAM with this service's own short-lived token. */
    static final class HttpOwners implements PrivacyExportService.Owners {
        private final Map<String, URI> owners;
        private final LearnerServiceProperties.ConsentRecheckProperties identity;
        private final Clock clock;
        private final JsonMapper json = JsonMapper.builder().build();
        private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3))
                .followRedirects(HttpClient.Redirect.NEVER).build();
        private String token;
        private Instant tokenUntil = Instant.EPOCH;

        HttpOwners(Map<String, URI> owners, LearnerServiceProperties.ConsentRecheckProperties identity, Clock clock) {
            this.owners = owners;
            this.identity = identity;
            this.clock = clock;
        }

        @Override public List<String> names() { return List.copyOf(owners.keySet()); }

        @Override public PrivacyExportService.Fragment collect(String owner, String principalId) {
            URI base = owners.get(owner);
            if (base == null) throw new IllegalStateException("owner is not configured: " + owner);
            JsonNode data = post(base.resolve("/internal/v1/privacy/subjects/" + principalId + "/exports"), "", token()).path("data");
            if (!owner.equals(data.path("ownerService").asString("")) || !data.path("receiptId").asString("").startsWith("rcpt_")) {
                throw new IllegalStateException("owner receipt is invalid");
            }
            return new PrivacyExportService.Fragment(data.path("receiptId").asString(), data.path("outcome").asString(),
                    data.path("artifactDigest").asString(), json.writeValueAsString(data.path("tables")));
        }

        @Override public boolean confirmedAgain(String reference, String principalId) {
            if (reference == null || reference.isBlank()) return false;
            return post(iam("/internal/v1/iam/reauthentications/consume"), json.writeValueAsString(Map.of(
                    "reauthenticationRef", reference, "principalId", principalId, "purposeCode", "DATA_EXPORT")), token())
                    .path("data").path("accepted").asBoolean(false);
        }

        private synchronized String token() {
            if (token == null || !tokenUntil.isAfter(Instant.now(clock).plusSeconds(60))) {
                JsonNode issued = post(iam("/internal/v1/iam/service-token"), json.writeValueAsString(Map.of(
                        "clientId", identity.getClientId(), "clientSecret", identity.getClientSecret())), null);
                token = issued.path("accessToken").asString();
                tokenUntil = Instant.parse(issued.path("expiresAt").asString());
            }
            return token;
        }

        private URI iam(String path) { return URI.create(identity.getIamBaseUrl()).resolve(path); }

        private JsonNode post(URI uri, String body, String bearer) {
            HttpRequest.Builder request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(60))
                    .header("Accept", "application/json").header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(body));
            if (bearer != null) request.header("Authorization", "Bearer " + bearer);
            try {
                HttpResponse<String> response = http.send(request.build(), HttpResponse.BodyHandlers.ofString());
                if (response.statusCode() != 200) throw new IllegalStateException(uri.getPath() + " answered " + response.statusCode());
                return json.readTree(response.body());
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("interrupted", interrupted);
            } catch (IOException unreachable) {
                throw new UncheckedIOException(unreachable);
            }
        }
    }
}
