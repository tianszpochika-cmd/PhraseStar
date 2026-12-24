package com.englishflow.iam.config;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Clock;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.englishflow.iam.auth.ServiceTokenService;
import com.englishflow.iam.domain.AccountDeletionService;
import com.englishflow.iam.domain.AuditFactPort;
import com.englishflow.iam.domain.IamTransactionRunner;
import com.englishflow.iam.domain.PasswordAccountService;
import com.englishflow.iam.domain.ReauthenticationService;
import com.englishflow.iam.domain.SessionService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

/** Wires account deletion (ADR-0033). Without durable persistence none of it exists and the endpoints answer 503. */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(prefix = "iam.persistence", name = "enabled", havingValue = "true")
@EnableScheduling
public class AccountDeletionConfiguration {

    /**
     * @param settleDelay pause before every owner is asked the second time
     * @param owners service name to base URL; every service that keeps personal data must be listed
     */
    @ConfigurationProperties(prefix = "account-deletion")
    public record AccountDeletionProperties(@DefaultValue("PT10M") Duration settleDelay, Map<String, URI> owners) {
        public AccountDeletionProperties {
            owners = owners == null ? Map.of() : new LinkedHashMap<>(owners);
        }
    }

    @Bean
    ReauthenticationService reauthenticationService(PasswordAccountService passwords, JdbcTemplate jdbc, Clock iamClock) {
        return new ReauthenticationService(passwords, jdbc, iamClock);
    }

    @Bean
    AccountDeletionService accountDeletionService(JdbcTemplate jdbc, IamTransactionRunner transactions, SessionService sessions,
            ReauthenticationService reauthentication, AuditFactPort audit, ServiceTokenService tokens,
            AccountDeletionProperties properties, Clock iamClock) {
        if (properties.owners().isEmpty()) throw new IllegalStateException("account-deletion.owners must list every owning service");
        return new AccountDeletionService(jdbc, transactions, sessions, reauthentication, audit,
                new HttpOwners(properties.owners(), tokens), iamClock, properties.settleDelay());
    }

    @Bean
    Worker accountDeletionWorker(AccountDeletionService deletions) { return new Worker(deletions); }

    static final class Worker {
        private final AccountDeletionService deletions;
        Worker(AccountDeletionService deletions) { this.deletions = deletions; }
        @Scheduled(initialDelayString = "PT30S", fixedDelayString = "${account-deletion.poll-interval:PT30S}")
        void run() { deletions.runDue(); }
    }

    static final class HttpOwners implements AccountDeletionService.OwnerPort {
        private final Map<String, URI> owners;
        private final ServiceTokenService tokens;
        private final ObjectMapper json = new ObjectMapper();
        private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3))
                .followRedirects(HttpClient.Redirect.NEVER).build();

        HttpOwners(Map<String, URI> owners, ServiceTokenService tokens) {
            this.owners = owners;
            this.tokens = tokens;
        }

        @Override public List<String> owners() { return List.copyOf(owners.keySet()); }

        @Override public AccountDeletionService.Receipt erase(String ownerService, String principalId) {
            URI base = owners.get(ownerService);
            if (base == null) throw new IllegalStateException("owner is not configured: " + ownerService);
            HttpRequest request = HttpRequest.newBuilder(base.resolve("/internal/v1/privacy/subjects/" + principalId + "/erasures"))
                    .timeout(Duration.ofSeconds(60))
                    .header("Authorization", "Bearer " + tokens.issueForIam(List.of("privacy.subject.erase")).value())
                    .header("Accept", "application/json")
                    .POST(HttpRequest.BodyPublishers.noBody()).build();
            try {
                HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
                if (response.statusCode() != 200) throw new IllegalStateException("owner answered " + response.statusCode());
                JsonNode data = json.readTree(response.body()).path("data");
                if (!ownerService.equals(data.path("ownerService").asText()) || !data.path("receiptId").asText().startsWith("rcpt_")) {
                    throw new IllegalStateException("owner receipt is invalid");
                }
                return new AccountDeletionService.Receipt(data.path("receiptId").asText(), data.path("outcome").asText(),
                        data.path("artifactDigest").asText());
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("interrupted", interrupted);
            } catch (IOException unreachable) {
                throw new java.io.UncheckedIOException(unreachable);
            }
        }
    }
}
