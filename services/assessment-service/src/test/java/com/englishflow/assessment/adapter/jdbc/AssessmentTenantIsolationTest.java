package com.englishflow.assessment.adapter.jdbc;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.englishflow.assessment.port.AssessmentStatePort;
import com.englishflow.assessment.web.AssessmentAdminController;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.http.HttpHeaders;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

@EnabledIfSystemProperty(named = "assessment.tenant.integration", matches = "true")
class AssessmentTenantIsolationTest {

    @Test
    void tenantScopedIdempotencyAndSchemaWritesAreIsolated() throws Exception {
        String adminUrl = required("ASSESSMENT_TENANT_TEST_ADMIN_URL");
        String adminUser = required("ASSESSMENT_TENANT_TEST_ADMIN_USER");
        String adminPassword = required("ASSESSMENT_TENANT_TEST_ADMIN_PASSWORD");
        String suffix = Long.toString(System.currentTimeMillis());
        String schema = "assessment_tenant_test_" + suffix;
        String guardSchema = "assessment_tenant_guard_" + suffix;
        String guardUser = "assessment_guard_" + suffix;
        execute(adminUrl, adminUser, adminPassword, "CREATE DATABASE " + schema
                + " CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        execute(adminUrl, adminUser, adminPassword, "CREATE DATABASE " + guardSchema
                + " CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        execute(adminUrl, adminUser, adminPassword, "CREATE TABLE " + guardSchema
                + ".guard_marker (id INT PRIMARY KEY)");
        try {
            DriverManagerDataSource adminDataSource = new DriverManagerDataSource(adminUrl, adminUser, adminPassword);
            Flyway.configure()
                    .dataSource(adminDataSource)
                    .schemas(schema)
                    .createSchemas(false)
                    .locations("classpath:db/migration")
                    .load()
                    .migrate();

            String schemaUrl = databaseUrl(adminUrl, schema);
            DriverManagerDataSource schemaDataSource = new DriverManagerDataSource(schemaUrl, adminUser, adminPassword);
            JdbcTemplate jdbc = new JdbcTemplate(schemaDataSource);
            AssessmentStatePort port = new JdbcAssessmentStatePort(jdbc, new ObjectMapper(), schema);

            assertTrue(port.load().sessions().isEmpty(), "an empty schema must restore an empty state");
            AssessmentStatePort.IdempotencyRecord recordA = new AssessmentStatePort.IdempotencyRecord(
                    "tenant-a", "prn_assessment-a-000001", "attempt.submit", "idem-key-000000001",
                    "a".repeat(64), Map.of("outcome", "tenant-a"), Instant.now());
            port.saveIdempotency(recordA);
            assertTrue(port.findIdempotency("tenant-a", "prn_assessment-a-000001", "attempt.submit",
                    "idem-key-000000001").isPresent(), "the owning tenant must read its idempotency record");
            assertTrue(port.findIdempotency("tenant-b", "prn_assessment-b-000001", "attempt.submit",
                    "idem-key-000000001").isEmpty(), "another tenant must not read the idempotency record");
            AssessmentStatePort.IdempotencyRecord recordB = new AssessmentStatePort.IdempotencyRecord(
                    "tenant-b", "prn_assessment-b-000001", "attempt.submit", "idem-key-000000001",
                    "b".repeat(64), Map.of("outcome", "tenant-b"), Instant.now());
            AssessmentStatePort.IdempotencyRecord storedB = port.saveIdempotency(recordB);
            assertEquals("tenant-b", storedB.tenantId(), "the same key in another tenant must be independent");
            assertEquals(Map.of("outcome", "tenant-b"), storedB.response());
            assertEquals(Map.of("outcome", "tenant-a"), port.findIdempotency("tenant-a", "prn_assessment-a-000001",
                    "attempt.submit", "idem-key-000000001").orElseThrow().response());

            execute(adminUrl, adminUser, adminPassword, "CREATE USER IF NOT EXISTS " + quote(guardUser)
                    + "@'%' IDENTIFIED BY " + quote("assessment-guard-test"));
            execute(adminUrl, adminUser, adminPassword, "ALTER USER " + quote(guardUser)
                    + "@'%' IDENTIFIED BY " + quote("assessment-guard-test"));
            execute(adminUrl, adminUser, adminPassword, "GRANT SELECT, INSERT, UPDATE, DELETE ON " + schema + ".* TO "
                    + quote(guardUser) + "@'%'");
            DriverManagerDataSource guardDataSource = new DriverManagerDataSource(schemaUrl, guardUser,
                    "assessment-guard-test");
            JdbcTemplate guardJdbc = new JdbcTemplate(guardDataSource);
            verifyPlacementProjection(guardJdbc);
            guardJdbc.update("""
                    INSERT INTO assessment_idempotency
                        (tenant_id, subject_id, operation, idempotency_key, request_digest, response_json, created_at)
                    VALUES ('tenant-c', 'prn_assessment-c-000001', 'attempt.submit', 'idem-key-000000002', ?, '{}', NOW(6))
                    """, "c".repeat(64));
            assertThrows(DataAccessException.class, () -> guardJdbc.update("INSERT INTO " + guardSchema
                    + ".guard_marker (id) VALUES (1)"), "a schema-scoped credential must not write another schema");
        } finally {
            execute(adminUrl, adminUser, adminPassword, "DROP DATABASE IF EXISTS " + schema);
            execute(adminUrl, adminUser, adminPassword, "DROP DATABASE IF EXISTS " + guardSchema);
            try {
                execute(adminUrl, adminUser, adminPassword, "DROP USER IF EXISTS " + quote(guardUser) + "@'%'");
            } catch (Exception ignored) {
                // the credential may never have been created
            }
        }
    }

    // Exercise the JSON paths under the same schema-scoped grant as the service.
    private static void verifyPlacementProjection(JdbcTemplate jdbc) {
        String learner = "prn_assessment-a-000001";
        String other = "prn_assessment-b-000001";
        String insert = """
                INSERT INTO p1_placement_result
                (placement_result_id,session_id,report_id,principal_id,tenant_id,result_kind,
                 result_json,report_json,completed_at)
                VALUES (?,?,?,?,'platform',?,?,?, '2026-12-01 03:00:00')
                """;
        String legacy = "{\"referenceLevel\":\"B1\",\"aggregateScore\":65}";
        String snapshot = "{\"referenceLevel\":\"A1\",\"aggregateScore\":0,\"outcomes\":[{}]}";
        jdbc.update(insert,"plr_1","s1","r1",learner,"ASSESSED",legacy,"{}");
        jdbc.update(insert,"plr_2","s2","r2",learner,"ASSESSED","{\"itemCount\":10}",snapshot);
        jdbc.update(insert,"plr_3","s3","r3",learner,"SKIPPED","{}",snapshot);
        jdbc.update(insert,"plr_4","s4","r4",other,"ASSESSED",legacy,"{}");
        Jwt viewer = Jwt.withTokenValue("synthetic").header("typ","JWT").subject("prn_assessment-staff-000001")
                .claim("tenant_id","platform").claim("permissions",List.of("admin.assessment.read")).build();
        var response = new AssessmentAdminController(jdbc).assessments(learner,
                new JwtAuthenticationToken(viewer,List.of()),new HttpHeaders());
        var data = (Map<?,?>)response.getBody().get("data");
        var placements = (List<?>)data.get("placements");
        assertEquals(3,placements.size());
        for (Object record : placements) {
            assertEquals(Set.of("resultKind","referenceLevel","aggregateScore","completedAt"),
                    ((Map<?,?>)record).keySet());
        }
        var skipped = (Map<?,?>)placements.get(0);
        assertEquals("SKIPPED",skipped.get("resultKind"));
        assertEquals(null,skipped.get("referenceLevel"));
        assertEquals(null,skipped.get("aggregateScore"));
        assertEquals("A1",((Map<?,?>)placements.get(1)).get("referenceLevel"));
        assertEquals("0",((Map<?,?>)placements.get(1)).get("aggregateScore"));
        assertEquals("B1",((Map<?,?>)placements.get(2)).get("referenceLevel"));
        assertEquals("65",((Map<?,?>)placements.get(2)).get("aggregateScore"));
    }

    private static String databaseUrl(String adminUrl, String schema) {
        return adminUrl.endsWith("/") ? adminUrl + schema : adminUrl + "/" + schema;
    }

    private static String quote(String value) {
        return "'" + value.replace("'", "''") + "'";
    }

    private static void execute(String url, String user, String password, String sql) throws Exception {
        try (Connection connection = DriverManager.getConnection(url, user, password);
             Statement statement = connection.createStatement()) {
            statement.execute(sql);
        }
    }

    private static String required(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) {
            value = System.getProperty(name);
        }
        if (value == null || value.isBlank()) {
            throw new AssertionError(name + " is required");
        }
        return value;
    }
}
