package com.englishflow.notification.privacy;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

import javax.sql.DataSource;

import jakarta.servlet.DispatcherType;

import com.englishflow.notification.security.IamEnvelopedJwkSource;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtAudienceValidator;
import org.springframework.security.oauth2.jwt.JwtClaimValidator;
import org.springframework.security.oauth2.jwt.JwtTimestampValidator;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.servlet.function.RouterFunction;
import org.springframework.web.servlet.function.RouterFunctions;
import org.springframework.web.servlet.function.ServerRequest;
import org.springframework.web.servlet.function.ServerResponse;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * Deletes and exports one person's data in the tables this service owns (ADR-0033). The table list is
 * {@code privacy/subject-data.json}; the SQL comes only from that packaged file, never from a request.
 *
 * <p>Every service carries this file unchanged apart from its package, because each service is built on
 * its own. {@code tests/p1r/subject-data-owners.test.mjs} keeps the copies and the table lists honest.</p>
 */
@Configuration(proxyBeanMethods = false)
public class SubjectDataConfiguration {

    static final String ERASE = "privacy.subject.erase";
    static final String EXPORT = "privacy.subject.export";
    private static final String BASE = "/internal/v1/privacy/subjects/{subjectId}";
    private static final int MAX_ROWS_PER_TABLE = 20_000;
    /** Plumbing columns that say nothing about the person, plus anything that could reveal an answer key. */
    private static final Pattern NOT_EXPORTED = Pattern.compile(
            "tenant_id|.*idempotency_key.*|.*_hash|.*digest.*|.*fingerprint.*|locked_.*|dedupe_key"
                    + "|sealed_.*|answer_rule.*|source_partition|source_offset");

    private static final Pattern NOT_EXPORTED_KEY = Pattern.compile("(?i).*(digest|hash|fingerprint|answerRule|rulePin|correctOption|tenantId).*");

    /** Work outside the database that must finish before the rows naming it are removed. */
    public interface BeforeErase {
        void beforeErase(String subjectId);
    }

    @Bean
    @Order(-10)
    SecurityFilterChain subjectDataSecurityFilterChain(HttpSecurity http,
            @Value("${privacy.subject-data.issuer-uri}") String issuer,
            @Value("${privacy.subject-data.jwk-set-uri}") String jwks,
            @Value("${privacy.subject-data.audience}") String audience) throws Exception {
        NimbusJwtDecoder decoder = IamEnvelopedJwkSource.decoder(jwks, Clock.systemUTC());
        OAuth2TokenValidator<Jwt> algorithm = jwt -> "RS256".equals(jwt.getHeaders().get("alg"))
                ? OAuth2TokenValidatorResult.success()
                : OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token", "algorithm", null));
        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(
                JwtValidators.createDefaultWithIssuer(issuer), new JwtAudienceValidator(audience),
                new JwtTimestampValidator(Duration.ofSeconds(60)), algorithm,
                new JwtClaimValidator<String>("token_type", "service"::equals)));
        return http.securityMatcher("/internal/v1/privacy/subjects/**")
                .csrf(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(auth -> auth
                        .dispatcherTypeMatchers(DispatcherType.ERROR).permitAll()
                        .requestMatchers("/internal/v1/privacy/subjects/*/erasures").hasAuthority(ERASE)
                        .requestMatchers("/internal/v1/privacy/subjects/*/exports").hasAuthority(EXPORT)
                        .anyRequest().denyAll())
                .oauth2ResourceServer(oauth2 -> oauth2.jwt(jwt -> jwt.decoder(decoder)
                        .jwtAuthenticationConverter(SubjectDataConfiguration::workload)))
                .build();
    }

    /** Only IAM may erase and only learner-service may collect, whatever else a service token carries. */
    static JwtAuthenticationToken workload(Jwt jwt) {
        String service = jwt.getClaimAsString("service_id");
        List<SimpleGrantedAuthority> granted = new ArrayList<>();
        if (service != null && service.equals(jwt.getSubject())
                && jwt.getClaims().get("permissions") instanceof Iterable<?> permissions) {
            for (Object permission : permissions) {
                if (ERASE.equals(permission) && "iam-service".equals(service)
                        || EXPORT.equals(permission) && "learner-service".equals(service)) {
                    granted.add(new SimpleGrantedAuthority(permission.toString()));
                }
            }
        }
        return new JwtAuthenticationToken(jwt, granted, service);
    }

    @Bean
    RouterFunction<ServerResponse> subjectDataRoutes(ObjectProvider<DataSource> dataSource,
            ObjectProvider<BeforeErase> beforeErase) {
        SubjectData data = new SubjectData(Manifest.load(), dataSource, beforeErase);
        return RouterFunctions.route()
                .POST(BASE + "/erasures", request -> data.answer(request, data::erase))
                .POST(BASE + "/exports", request -> data.answer(request, data::export))
                .build();
    }

    record Table(String name, String action, String where, List<String> columns, boolean export, List<String> omit) { }

    record Manifest(String service, List<Table> tables) {
        static Manifest load() {
            try (InputStream input = new ClassPathResource("privacy/subject-data.json").getInputStream()) {
                JsonNode root = JsonMapper.builder().build().readTree(input);
                List<Table> tables = new ArrayList<>();
                for (JsonNode node : root.get("tables")) {
                    tables.add(new Table(node.get("table").asString(), node.get("action").asString(),
                            node.path("where").asString(""), strings(node.path("columns")),
                            node.path("export").asBoolean(false), strings(node.path("omit"))));
                }
                return new Manifest(root.get("service").asString(), List.copyOf(tables));
            } catch (IOException missing) {
                throw new IllegalStateException("privacy/subject-data.json is required", missing);
            }
        }

        private static List<String> strings(JsonNode node) {
            List<String> values = new ArrayList<>();
            for (JsonNode value : node) values.add(value.asString());
            return List.copyOf(values);
        }
    }

    static final class SubjectData {
        private interface Operation {
            Map<String, Object> run(String subjectId, DataSource source) throws Exception;
        }

        private final Manifest manifest;
        private final ObjectProvider<DataSource> dataSource;
        private final ObjectProvider<BeforeErase> beforeErase;
        private final JsonMapper json = JsonMapper.builder().build();

        SubjectData(Manifest manifest, ObjectProvider<DataSource> dataSource, ObjectProvider<BeforeErase> beforeErase) {
            this.manifest = manifest;
            this.dataSource = dataSource;
            this.beforeErase = beforeErase;
        }

        private ServerResponse answer(ServerRequest request, Operation operation) throws Exception {
            String subjectId;
            try {
                subjectId = UUID.fromString(request.pathVariable("subjectId")).toString();
            } catch (IllegalArgumentException notAPrincipal) {
                return body(HttpStatus.BAD_REQUEST, Map.of("code", "SUBJECT_INVALID"));
            }
            DataSource source = dataSource.getIfAvailable();
            if (source == null) return body(HttpStatus.SERVICE_UNAVAILABLE, Map.of("code", "PERSISTENCE_UNAVAILABLE"));
            return body(HttpStatus.OK, Map.of("data", operation.run(subjectId, source)));
        }

        private ServerResponse body(HttpStatus status, Map<String, Object> value) {
            return ServerResponse.status(status).contentType(MediaType.APPLICATION_JSON)
                    .header("Cache-Control", "no-store").body(json.writeValueAsString(value));
        }

        /** Repeating the call is safe: rows already gone are not found again. */
        Map<String, Object> erase(String subjectId, DataSource source) {
            beforeErase.orderedStream().forEach(work -> work.beforeErase(subjectId));
            NamedParameterJdbcTemplate jdbc = new NamedParameterJdbcTemplate(source);
            // A fresh random stand-in per run: it cannot be traced back to the person.
            MapSqlParameterSource parameters = new MapSqlParameterSource("subject", subjectId)
                    .addValue("standIn", UUID.randomUUID().toString());
            Map<String, Object> changed = new LinkedHashMap<>();
            int[] totals = new int[2];
            new TransactionTemplate(new DataSourceTransactionManager(source)).executeWithoutResult(status -> {
                for (Table table : manifest.tables()) {
                    int rows = 0;
                    if ("DELETE".equals(table.action())) {
                        rows = jdbc.update("DELETE FROM " + table.name() + " WHERE " + table.where(), parameters);
                        totals[0] += rows;
                    } else if ("PSEUDONYMIZE".equals(table.action())) {
                        for (String column : table.columns()) {
                            rows += jdbc.update("UPDATE " + table.name() + " SET " + column + " = :standIn WHERE "
                                    + column + " = :subject", parameters);
                        }
                        totals[1] += rows;
                    }
                    if (rows > 0) changed.put(table.name(), rows);
                }
            });
            String outcome = totals[1] > 0 ? "ANONYMIZED" : totals[0] > 0 ? "DELETED" : "NO_DATA";
            return receipt(outcome, changed, Map.of("deletedRows", totals[0], "pseudonymizedRows", totals[1]));
        }

        Map<String, Object> export(String subjectId, DataSource source) {
            NamedParameterJdbcTemplate jdbc = new NamedParameterJdbcTemplate(source);
            Map<String, Object> tables = new LinkedHashMap<>();
            for (Table table : manifest.tables()) {
                if (!table.export()) continue;
                List<Map<String, Object>> rows = jdbc.query("SELECT * FROM " + table.name() + " WHERE " + table.where()
                                + " LIMIT " + (MAX_ROWS_PER_TABLE + 1), Map.of("subject", subjectId),
                        (row, index) -> exported(row, table.omit()));
                if (rows.size() > MAX_ROWS_PER_TABLE) {
                    // Handing over part of the data as if it were everything would be untrue.
                    throw new IllegalStateException("subject export exceeds the row limit: " + table.name());
                }
                if (!rows.isEmpty()) tables.put(table.name(), rows);
            }
            return receipt(tables.isEmpty() ? "NO_DATA" : "COLLECTED", tables, Map.of("tables", tables));
        }

        private Map<String, Object> exported(ResultSet row, List<String> omit) throws SQLException {
            ResultSetMetaData meta = row.getMetaData();
            Map<String, Object> values = new LinkedHashMap<>();
            for (int i = 1; i <= meta.getColumnCount(); i++) {
                String column = meta.getColumnLabel(i);
                if (NOT_EXPORTED.matcher(column).matches() || omit.contains(column)) continue;
                Object value = row.getObject(i);
                if (value == null || value instanceof Number || value instanceof Boolean) values.put(column, value);
                else if (value instanceof byte[] bytes) values.put(column, Base64.getEncoder().encodeToString(bytes));
                else if ("JSON".equalsIgnoreCase(meta.getColumnTypeName(i))) values.put(column, visible(json.readTree(row.getString(i))));
                else values.put(column, row.getString(i));
            }
            return values;
        }

        /** Stored snapshots carry the same internal names as columns do, so they go through the same filter. */
        private static JsonNode visible(JsonNode node) {
            if (node instanceof ObjectNode object) {
                object.propertyNames().stream().toList().forEach(name -> {
                    if (NOT_EXPORTED_KEY.matcher(name).matches()) object.remove(name);
                    else visible(object.get(name));
                });
            } else if (node instanceof ArrayNode array) {
                array.forEach(SubjectData::visible);
            }
            return node;
        }

        private Map<String, Object> receipt(String outcome, Object digested, Map<String, Object> details) {
            Map<String, Object> receipt = new LinkedHashMap<>();
            receipt.put("receiptId", "rcpt_" + UUID.randomUUID().toString().replace("-", ""));
            receipt.put("ownerService", manifest.service());
            receipt.put("outcome", outcome);
            receipt.put("artifactDigest", "sha256:" + sha256(json.writeValueAsString(digested)));
            receipt.put("completedAt", Instant.now().toString());
            receipt.putAll(details);
            return receipt;
        }

        private static String sha256(String value) {
            try {
                return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                        .digest(value.getBytes(StandardCharsets.UTF_8)));
            } catch (java.security.NoSuchAlgorithmException missing) {
                throw new IllegalStateException("SHA-256 is required", missing);
            }
        }
    }
}
