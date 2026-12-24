package com.englishflow.content.web;

import com.englishflow.content.adapter.jdbc.JdbcContentIdempotency;
import com.englishflow.content.adapter.jdbc.JdbcContentRepository;
import com.englishflow.content.adapter.memory.InMemoryContentOutbox;
import com.englishflow.content.adapter.memory.InMemoryPublicProjectionStore;
import com.englishflow.content.adapter.memory.InMemoryValidationReportStore;
import com.englishflow.content.adapter.memory.RecordingContentCacheInvalidator;
import com.englishflow.content.application.ContentCommandService;
import com.englishflow.content.application.ContentItemCommandService;
import com.englishflow.content.application.LexemeCommandService;
import com.englishflow.content.application.ScheduledPublishService;
import com.englishflow.content.domain.ContentOperationException;
import com.englishflow.content.domain.ContentPayloadHash;
import com.englishflow.content.domain.ContentProjectionPolicy;
import com.englishflow.content.domain.ContentRights;
import com.englishflow.content.domain.ContentVersion;
import com.englishflow.content.domain.ContentVersionStatus;
import com.englishflow.content.domain.CopyrightStatus;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.security.SecureRandom;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Opt-in owner readback for one gradable draft. The editor token is synthetic;
 * this test never calls IAM, a publisher, or a broker.
 * A manual run supplies the three dedicated variables and a pre-created empty schema.
 * The gated runner leaves those unset; its scan only sees literal admin required() calls.
 * An auto-run schema is csmobilegq plus 16 lowercase hex, with no '_' or '%'.
 */
@EnabledIfSystemProperty(named = "content.gradableDraft.integration", matches = "true")
class B9GradableDraftMySqlTest {

    private static final Pattern SCHEMA_NAME = Pattern.compile("cs_mobile_gq_[a-f0-9]+");
    /** Auto schema allowlist. GRANT treats '_' and '%' as wildcards even inside backticks. */
    private static final Pattern AUTO_SCHEMA_NAME = Pattern.compile("csmobilegq[a-f0-9]{16}");
    /** Auto account allowlist. Manual owner names are never created or dropped. */
    private static final Pattern AUTO_ACCOUNT_NAME = Pattern.compile("gq[a-f0-9]{16}");
    private static final Pattern OWNER_NAME = Pattern.compile("[A-Za-z_][A-Za-z0-9_]{0,31}");
    private static final String SCHEMA_ENV = "CONTENT_GRADABLE_DRAFT_SCHEMA";
    private static final String USER_ENV = "CONTENT_GRADABLE_DRAFT_USERNAME";
    private static final String PASSWORD_ENV = "CONTENT_GRADABLE_DRAFT_PASSWORD";
    private static final String JDBC_URL_PREFIX = "jdbc:mysql://127.0.0.1:13306/";
    private static final String ACCOUNT_HOST = "%";
    /** MySQL ER_DB_CREATE_EXISTS. A hit is someone else's schema and is not dropped or granted. */
    private static final int SCHEMA_EXISTS = 1007;
    /** MySQL ER_CANNOT_USER. A hit is someone else's account and is not dropped or granted. */
    private static final int ACCOUNT_EXISTS = 1396;
    private static final SecureRandom RANDOM = new SecureRandom();

    private static JdbcTemplate jdbc;
    private static TransactionTemplate transaction;
    private static ObjectMapper mapper;
    /** Set only after this run's CREATE DATABASE succeeds. */
    private static String scratchSchema;
    /** Set only after this run's CREATE USER succeeds. */
    private static String scratchUser;
    private static String adminUser;
    private static String adminPassword;

    @BeforeAll
    static void requireEmptyMysqlAndMigrateToLatest() throws Exception {
        try {
            Dedicated dedicated = resolveDedicated();
            installDedicated(dedicated.schema, dedicated.user, dedicated.password);
        } catch (Throwable failure) {
            cleanupThenRethrow(failure);
        }
    }

    @AfterAll
    static void dropResourcesCreatedByThisRun() {
        enforceCleanup();
    }

    /**
     * Dedicated names are read through constants. Literal getenv/required calls would make the
     * runner provision them and this class would treat root as the manual owner.
     */
    private static Dedicated resolveDedicated() throws Exception {
        String schema = System.getenv(SCHEMA_ENV);
        String user = System.getenv(USER_ENV);
        String password = System.getenv(PASSWORD_ENV);
        boolean schemaSet = present(schema);
        boolean userSet = present(user);
        boolean passwordSet = present(password);
        int presentCount = (schemaSet ? 1 : 0) + (userSet ? 1 : 0) + (passwordSet ? 1 : 0);
        if (presentCount != 0 && presentCount != 3) {
            rejectPartial(schemaSet, userSet, passwordSet);
        }
        if (presentCount == 3) {
            String schemaName = requiredEnv(SCHEMA_ENV).trim();
            String userName = requiredEnv(USER_ENV).trim();
            String dedicatedPassword = requiredEnv(PASSWORD_ENV);
            if (!SCHEMA_NAME.matcher(schemaName).matches()) {
                throw new AssertionError(SCHEMA_ENV + " must match cs_mobile_gq_[a-f0-9]+");
            }
            if (!OWNER_NAME.matcher(userName).matches()) {
                throw new AssertionError(USER_ENV + " must be one dedicated owner account name");
            }
            return new Dedicated(schemaName, userName, dedicatedPassword);
        }
        return provisionRunnerScope();
    }

    private static Dedicated provisionRunnerScope() throws Exception {
        // Literal required(...) names are the gated runner's source scan. They run only when every
        // dedicated variable is absent, and they must stay written exactly like the other Content tests.
        String adminUrl = required("CONTENT_FLYWAY_TEST_ADMIN_URL");
        String user = required("CONTENT_FLYWAY_TEST_ADMIN_USER");
        String password = required("CONTENT_FLYWAY_TEST_ADMIN_PASSWORD");
        if (!JDBC_URL_PREFIX.equals(adminUrl) || adminUrl.contains("@")) {
            throw new AssertionError("CONTENT_FLYWAY_TEST_ADMIN_URL must be " + JDBC_URL_PREFIX);
        }
        adminUser = user;
        adminPassword = password;
        String schema = allocateSchema();
        String accountPassword = allocateAccount();
        grantOnlySchema(schema, scratchUser);
        return new Dedicated(schema, scratchUser, accountPassword);
    }

    private static void installDedicated(String schema, String user, String password) throws Exception {
        DriverManagerDataSource dataSource = new DriverManagerDataSource();
        dataSource.setDriverClassName("com.mysql.cj.jdbc.Driver");
        dataSource.setUrl(JDBC_URL_PREFIX + schema
                + "?useUnicode=true&characterEncoding=utf8&connectionTimeZone=UTC"
                + "&allowPublicKeyRetrieval=true&sslMode=DISABLED&connectTimeout=5000");
        dataSource.setUsername(user);
        dataSource.setPassword(password);
        try (Connection connection = dataSource.getConnection()) {
            DatabaseMetaData meta = connection.getMetaData();
            if (!"MySQL".equalsIgnoreCase(meta.getDatabaseProductName())) {
                throw new AssertionError("expected MySQL, got " + meta.getDatabaseProductName());
            }
            String reported = meta.getURL() == null ? "" : meta.getURL();
            if (!reported.startsWith(JDBC_URL_PREFIX + schema) || reported.contains("@")) {
                throw new AssertionError("connection must stay on " + JDBC_URL_PREFIX + schema);
            }
        }
        jdbc = new JdbcTemplate(dataSource);
        transaction = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        mapper = new ObjectMapper();
        assertEquals(schema, jdbc.queryForObject("SELECT DATABASE()", String.class));
        int existing = jdbc.queryForList("SHOW TABLES").size();
        if (existing != 0) {
            throw new AssertionError("baseline schema must be empty before Flyway, found " + existing + " tables");
        }
        var migrated = Flyway.configure()
                .dataSource(dataSource)
                .schemas(schema)
                .defaultSchema(schema)
                .createSchemas(false)
                .cleanDisabled(true)
                .locations("classpath:db/migration")
                .load()
                .migrate();
        assertTrue(migrated.success);
        assertTrue(migrated.migrationsExecuted >= 1);
        assertEquals(1, count(
                "SELECT COUNT(*) FROM flyway_schema_history WHERE version = '34' AND success = 1"));
        // Later migrations must apply on top of V34; which one is newest is not this test's concern.
        assertEquals(Flyway.configure().dataSource(dataSource).schemas(schema).defaultSchema(schema)
                        .locations("classpath:db/migration").load().info().all().length,
                count("SELECT COUNT(*) FROM flyway_schema_history WHERE success = 1 AND version IS NOT NULL"));
        assertEquals(0, count("SELECT COUNT(*) FROM flyway_schema_history WHERE success = 0"));
    }

    @Test
    void ownerReadbackKeepsFirstPayloadAndReplaysTheDraft() throws Exception {
        String code = "gq-order-1";
        Map<String, Object> createdDraft = questions(List.of(
                question(20, "  Second stem  ", List.of(option("beta", "Bee"), option("alpha", "Aye")), "beta"),
                question(10L, "First stem", List.of(option("alpha", "Aye"), option("beta", "Bee")), "alpha")));
        Map<String, Object> created = command(controller(), "CREATE_DRAFT", code, 0L, null,
                createdDraft, "gq-create-order-0001");
        assertEquals(1, ((Number) created.get("stateVersion")).intValue());
        B9ContentAdminController other = controller();
        Map<String, Object> replay = command(other, "CREATE_DRAFT", code, 0L, null,
                createdDraft, "gq-create-order-0001");
        assertSameJson(created, replay);
        ContentOperationException changed = assertThrows(ContentOperationException.class,
                () -> command(other, "CREATE_DRAFT", code, 0L, null,
                        questions(List.of(question(20, "Different stem",
                                List.of(option("alpha", "Aye"), option("beta", "Bee")), "alpha"))),
                        "gq-create-order-0001"));
        assertEquals(409, changed.status());
        assertEquals("IDEMPOTENCY_KEY_REUSE", changed.code());

        ContentVersion first = version(code, 1);
        String firstHash = first.contentHash();
        assertOwnerQuestion(first, 0, 20L, "  Second stem  ", List.of("beta", "alpha"),
                List.of("Bee", "Aye"), "beta");
        assertOwnerQuestion(first, 1, 10L, "First stem", List.of("alpha", "beta"),
                List.of("Aye", "Bee"), "alpha");

        Map<String, Object> revised = questions(List.of(
                question(10L, "First stem", List.of(option("beta", "Bee"), option("alpha", "Aye")), "beta"),
                question(20, "  Second stem  ", List.of(option("alpha", "Aye"), option("beta", "Bee")), "alpha")));
        Map<String, Object> saved = command(controller(), "SAVE_DRAFT", code, 1L, 1,
                revised, "gq-save-order-000001");
        assertEquals(2, ((Number) saved.get("stateVersion")).intValue());
        Map<String, Object> savedReplay = command(controller(), "SAVE_DRAFT", code, 1L, 1,
                revised, "gq-save-order-000001");
        assertSameJson(saved, savedReplay);
        ContentOperationException saveConflict = assertThrows(ContentOperationException.class,
                () -> command(controller(), "SAVE_DRAFT", code, 1L, 1,
                        questions(List.of(question(10L, "Changed again",
                                List.of(option("alpha", "Aye"), option("beta", "Bee")), "alpha"))),
                        "gq-save-order-000001"));
        assertEquals(409, saveConflict.status());
        assertEquals("IDEMPOTENCY_KEY_REUSE", saveConflict.code());

        JdbcContentRepository fresh = repository();
        var stored = fresh.findByCode(code).orElseThrow();
        assertEquals(2, stored.versions().size());
        assertEquals(2, stored.stateVersion());
        ContentVersion reloadedFirst = stored.versions().getFirst();
        ContentVersion second = stored.versions().get(1);
        assertEquals(1, reloadedFirst.versionNumber());
        assertEquals(2, second.versionNumber());
        assertEquals(firstHash, reloadedFirst.contentHash());
        assertOwnerQuestion(reloadedFirst, 0, 20L, "  Second stem  ", List.of("beta", "alpha"),
                List.of("Bee", "Aye"), "beta");
        assertOwnerQuestion(reloadedFirst, 1, 10L, "First stem", List.of("alpha", "beta"),
                List.of("Aye", "Bee"), "alpha");
        assertOwnerQuestion(second, 0, 10L, "First stem", List.of("beta", "alpha"),
                List.of("Bee", "Aye"), "beta");
        assertOwnerQuestion(second, 1, 20L, "  Second stem  ", List.of("alpha", "beta"),
                List.of("Aye", "Bee"), "alpha");
        assertNotEquals(reloadedFirst.contentHash(), second.contentHash());
        Map<String, Object> detail = controller().get(code, editor(), new HttpHeaders()).getBody();
        assertNotNull(detail);
        assertNoAnswer(detail);
    }

    @Test
    void invalidOptInWritesNothingAndLegacyAbsenceStaysValid() {
        String rejected = "gq-invalid-1";
        String key = "gq-invalid-key-0001";
        int definitions = count("SELECT COUNT(*) FROM content_definition WHERE content_code = ?", rejected);
        int versions = count("SELECT COUNT(*) FROM content_version WHERE content_id = ?", rejected);
        int receipts = count(
                "SELECT COUNT(*) FROM content_idempotency_record WHERE idempotency_key = ?", key);
        Map<String, Object> broken = draft();
        broken.put("gradableQuestions", List.of(question(4, "Stem",
                List.of(option("beta", "Bee"), option("alpha", "Aye")), "gamma")));
        ContentOperationException error = assertThrows(ContentOperationException.class,
                () -> command(controller(), "CREATE_DRAFT", rejected, 0L, null, broken, key));
        assertEquals(400, error.status());
        assertEquals("GRADABLE_QUESTIONS_INVALID", error.code());
        assertEquals(definitions, count(
                "SELECT COUNT(*) FROM content_definition WHERE content_code = ?", rejected));
        assertEquals(versions, count(
                "SELECT COUNT(*) FROM content_version WHERE content_id = ?", rejected));
        assertEquals(receipts, count(
                "SELECT COUNT(*) FROM content_idempotency_record WHERE idempotency_key = ?", key));
        assertTrue(repository().findByCode(rejected).isEmpty());

        String code = "gq-legacy-1";
        command(controller(), "CREATE_DRAFT", code, 0L, null, draft(), "gq-legacy-key-00001");
        ContentVersion version = repository().findByCode(code).orElseThrow().versions().getFirst();
        assertEquals(Set.of("summary", "contentLocale", "targetLevel", "items"),
                Set.copyOf(version.payload().raw().keySet()));
        assertFalse(version.payload().raw().containsKey("gradableQuestions"));
        assertPendingDraft(version);
        assertEquals(ContentPayloadHash.sha256(version.payload().raw()), version.contentHash());
        assertEquals("Read this sentence.", ((Map<?, ?>) ((List<?>) version.payload().raw()
                .get("items")).getFirst()).get("displayText"));
        Map<String, Object> detail = controller().get(code, editor(), new HttpHeaders()).getBody();
        assertNotNull(detail);
        assertNoAnswer(detail);
        assertFalse(hasKey(detail, "gradableQuestions"));
    }

    /** Object key order is not significant. Array order and parsed number values are. */
    private static void assertSameJson(Object fresh, Object replay) throws Exception {
        JsonNode left = mapper.readTree(mapper.writeValueAsString(fresh));
        JsonNode right = mapper.readTree(mapper.writeValueAsString(replay));
        assertEquals(left, right);
    }

    private static ContentVersion version(String code, int number) {
        return repository().findByCode(code).orElseThrow().versions().stream()
                .filter(candidate -> candidate.versionNumber() == number)
                .findFirst()
                .orElseThrow();
    }

    private static void assertOwnerQuestion(ContentVersion version, int index, long itemId, String stem,
                                            List<String> optionIds, List<String> labels, String correct) {
        assertPendingDraft(version);
        assertEquals(ContentPayloadHash.sha256(version.payload().raw()), version.contentHash());
        assertEquals("Read this sentence.", ((Map<?, ?>) ((List<?>) version.payload().raw()
                .get("items")).getFirst()).get("displayText"));
        List<?> questions = (List<?>) version.payload().raw().get("gradableQuestions");
        Map<?, ?> question = (Map<?, ?>) questions.get(index);
        assertEquals(itemId, ((Number) question.get("itemId")).longValue());
        assertEquals(stem, question.get("stem"));
        List<?> options = (List<?>) question.get("options");
        assertEquals(optionIds.size(), options.size());
        for (int optionIndex = 0; optionIndex < optionIds.size(); optionIndex++) {
            Map<?, ?> option = (Map<?, ?>) options.get(optionIndex);
            assertEquals(optionIds.get(optionIndex), option.get("optionId"));
            assertEquals(labels.get(optionIndex), option.get("label"));
        }
        assertEquals(correct, ((Map<?, ?>) question.get("answerRule")).get("correctOption"));
    }

    private static void assertPendingDraft(ContentVersion version) {
        ContentRights rights = version.rights().orElseThrow();
        assertEquals(CopyrightStatus.PENDING, rights.status());
        assertFalse(rights.allowsLearning());
        assertEquals(Set.of(), rights.permittedChannels());
        assertEquals("SOURCE-GQ", rights.sourceCode());
        assertEquals("LICENSE-GQ", rights.licenseCode());
        assertNull(rights.authorizationEvidenceRef());
        assertEquals(ContentVersionStatus.DRAFT, version.status());
        assertEquals("editor-gq", version.editor());
        assertTrue(version.publisher().isEmpty());
    }

    private static void assertNoAnswer(Object node) {
        assertFalse(hasAnswer(node), "response contains an answer");
    }

    private static boolean hasAnswer(Object node) {
        if (node instanceof Map<?, ?> map) {
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                String key = String.valueOf(entry.getKey());
                if (ContentProjectionPolicy.isAnswerRuleKey(key) || "correctOption".equals(key)) {
                    return true;
                }
                if (hasAnswer(entry.getValue())) {
                    return true;
                }
            }
        } else if (node instanceof List<?> list) {
            for (Object item : list) {
                if (hasAnswer(item)) {
                    return true;
                }
            }
        }
        return false;
    }

    private static boolean hasKey(Object node, String key) {
        if (node instanceof Map<?, ?> map) {
            if (map.containsKey(key)) {
                return true;
            }
            for (Object value : map.values()) {
                if (hasKey(value, key)) {
                    return true;
                }
            }
        } else if (node instanceof List<?> list) {
            for (Object item : list) {
                if (hasKey(item, key)) {
                    return true;
                }
            }
        }
        return false;
    }

    private static JdbcContentRepository repository() {
        return new JdbcContentRepository(jdbc, mapper, transaction);
    }

    private static B9ContentAdminController controller() {
        JdbcContentRepository store = repository();
        JdbcContentIdempotency idempotency = new JdbcContentIdempotency(
                jdbc, transaction, mapper, Clock.systemUTC());
        ContentCommandService commands = new ContentCommandService(store,
                new InMemoryContentOutbox(), idempotency, new InMemoryPublicProjectionStore(),
                new RecordingContentCacheInvalidator(), new InMemoryValidationReportStore(),
                Clock.systemUTC());
        ScheduledPublishService schedules = mock(ScheduledPublishService.class);
        when(schedules.listByPack(anyString(), anyInt(), any())).thenReturn(List.of());
        return new B9ContentAdminController(commands, mock(LexemeCommandService.class),
                mock(ContentItemCommandService.class), schedules, store,
                new VerifiedContentPrincipalFactory(), idempotency, new InMemoryValidationReportStore());
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> command(B9ContentAdminController controller,
            String operation, String code, long expected, Integer target,
            Map<String, Object> draft, String key) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("command", operation);
        body.put("contentCode", code);
        body.put("expectedStateVersion", expected);
        body.put("content", draft);
        if (target != null) {
            body.put("targetVersionNumber", target);
        }
        ResponseEntity<Map<String, Object>> response = controller.command(
                body, editor(), key, new HttpHeaders());
        assertEquals(HttpStatus.ACCEPTED, response.getStatusCode());
        assertNotNull(response.getBody());
        assertNoAnswer(response.getBody());
        return (Map<String, Object>) response.getBody().get("data");
    }

    private static Map<String, Object> questions(List<Map<String, Object>> questions) {
        Map<String, Object> result = draft();
        result.put("gradableQuestions", questions);
        return result;
    }

    private static Map<String, Object> draft() {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("contentType", "COURSE_UNIT");
        result.put("title", "Reading draft");
        result.put("contentLocale", "en-US");
        result.put("targetLevel", "A1");
        result.put("sourceCode", "SOURCE-GQ");
        result.put("licenseCode", "LICENSE-GQ");
        result.put("summary", "Owner draft");
        result.put("items", List.of(Map.of("displayText", "Read this sentence.")));
        return result;
    }

    private static Map<String, Object> question(Object itemId, String stem,
                                                List<Map<String, Object>> options, String correct) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("itemId", itemId);
        result.put("stem", stem);
        result.put("options", options);
        result.put("answerRule", Map.of("correctOption", correct));
        return result;
    }

    private static Map<String, Object> option(String optionId, String label) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("optionId", optionId);
        result.put("label", label);
        return result;
    }

    private static JwtAuthenticationToken editor() {
        Instant now = Instant.parse("2026-11-06T00:00:00Z");
        Jwt jwt = Jwt.withTokenValue("synthetic-test-token")
                .header("alg", "RS256")
                .subject("editor-gq")
                .issuedAt(now)
                .expiresAt(now.plusSeconds(300))
                .claim("tenant_id", "platform")
                .claim("permissions", List.of("content:write"))
                .build();
        return new JwtAuthenticationToken(jwt, Set.of(), "editor-gq");
    }

    private static int count(String sql, Object... args) {
        Number value = jdbc.queryForObject(sql, Number.class, args);
        return value == null ? 0 : value.intValue();
    }

    private static String requiredEnv(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) {
            throw new AssertionError(name + " is required");
        }
        return value;
    }

    /** Same env-then-property lookup as the other Content Flyway tests. */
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

    private static boolean present(String value) {
        return value != null && !value.isBlank();
    }

    private static void rejectPartial(boolean schemaSet, boolean userSet, boolean passwordSet) {
        List<String> missing = new ArrayList<>();
        if (!schemaSet) {
            missing.add(SCHEMA_ENV);
        }
        if (!userSet) {
            missing.add(USER_ENV);
        }
        if (!passwordSet) {
            missing.add(PASSWORD_ENV);
        }
        throw new AssertionError(String.join(", ", missing)
                + " must be set together with the other dedicated credentials, or all three left unset");
    }

    private static String allocateSchema() throws SQLException {
        String name = "csmobilegq" + randomHex(8);
        if (!exactAutoSchema(name)) {
            throw new AssertionError("could not allocate a unique scratch schema");
        }
        try {
            adminExecute("CREATE DATABASE " + quoteIdent(name)
                    + " CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
        } catch (SQLException ex) {
            if (ex.getErrorCode() == SCHEMA_EXISTS) {
                throw new AssertionError("could not allocate a unique scratch schema");
            }
            throw ex;
        }
        scratchSchema = name;
        return name;
    }

    private static String allocateAccount() throws SQLException {
        String name = "gq" + randomHex(8);
        String password = randomHex(16);
        if (!exactAutoAccount(name)) {
            throw new AssertionError("could not allocate a unique scratch account");
        }
        try {
            adminExecute("CREATE USER " + accountAtHost(name) + " IDENTIFIED BY " + quoteLiteral(password));
        } catch (SQLException ex) {
            if (ex.getErrorCode() == ACCOUNT_EXISTS) {
                throw new AssertionError("could not allocate a unique scratch account");
            }
            throw ex;
        }
        scratchUser = name;
        return password;
    }

    private static void grantOnlySchema(String schema, String account) throws SQLException {
        if (!exactAutoSchema(schema) || !schema.equals(scratchSchema)
                || !exactAutoAccount(account) || !account.equals(scratchUser)) {
            throw new AssertionError("refusing to grant outside the scratch schema");
        }
        adminExecute("GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, ALTER, INDEX, REFERENCES ON "
                + quoteIdent(schema) + ".* TO " + accountAtHost(account));
    }

    /** True only for this run's schema shape. Manual cs_mobile_gq_ names fail it. */
    private static boolean exactAutoSchema(String name) {
        return name != null
                && AUTO_SCHEMA_NAME.matcher(name).matches()
                && name.indexOf('_') < 0
                && name.indexOf('%') < 0
                && !SCHEMA_NAME.matcher(name).matches();
    }

    private static boolean exactAutoAccount(String name) {
        return name != null && AUTO_ACCOUNT_NAME.matcher(name).matches() && !reservedAccount(name);
    }

    private static boolean reservedAccount(String name) {
        return name.equalsIgnoreCase(adminUser)
                || name.equalsIgnoreCase("root")
                || name.equalsIgnoreCase("mysql.sys")
                || name.equalsIgnoreCase("mysql.session")
                || name.equalsIgnoreCase("mysql.infoschema");
    }

    private static void cleanupThenRethrow(Throwable failure) throws Exception {
        try {
            enforceCleanup();
        } catch (Throwable cleanupFailure) {
            failure.addSuppressed(cleanupFailure);
        }
        if (failure instanceof Error error) {
            throw error;
        }
        if (failure instanceof Exception exception) {
            throw exception;
        }
        throw new AssertionError("setup failed");
    }

    /** Drops only names this run created. Attempts every pending drop, then fails if any drop failed. */
    private static void enforceCleanup() {
        List<String> problems = new ArrayList<>();
        dropSchemaBestEffort(problems);
        dropAccountBestEffort(problems);
        if (scratchSchema == null && scratchUser == null) {
            adminUser = null;
            adminPassword = null;
        }
        if (!problems.isEmpty()) {
            throw new AssertionError(String.join("; ", problems));
        }
    }

    private static void dropSchemaBestEffort(List<String> problems) {
        if (scratchSchema == null) {
            return;
        }
        if (!exactAutoSchema(scratchSchema)) {
            problems.add("refusing to drop a schema outside this run");
            return;
        }
        try {
            adminExecute("DROP DATABASE IF EXISTS " + quoteIdent(scratchSchema));
            scratchSchema = null;
        } catch (SQLException ex) {
            problems.add("scratch schema cleanup failed (mysql " + ex.getErrorCode() + ")");
        }
    }

    private static void dropAccountBestEffort(List<String> problems) {
        if (scratchUser == null) {
            return;
        }
        if (!exactAutoAccount(scratchUser)) {
            problems.add("refusing to drop an account outside this run");
            return;
        }
        try {
            adminExecute("DROP USER IF EXISTS " + accountAtHost(scratchUser));
            scratchUser = null;
        } catch (SQLException ex) {
            problems.add("scratch account cleanup failed (mysql " + ex.getErrorCode() + ")");
        }
    }

    private static void adminExecute(String sql) throws SQLException {
        try (Connection connection = openAdmin();
             Statement statement = connection.createStatement()) {
            statement.execute(sql);
        } catch (SQLException ex) {
            throw redact(ex);
        }
    }

    private static Connection openAdmin() throws SQLException {
        if (adminUser == null || adminPassword == null) {
            throw new SQLException("mysql error 0", "08001", 0);
        }
        Properties properties = new Properties();
        properties.setProperty("user", adminUser);
        properties.setProperty("password", adminPassword);
        properties.setProperty("connectTimeout", "5000");
        properties.setProperty("allowPublicKeyRetrieval", "true");
        properties.setProperty("sslMode", "DISABLED");
        try {
            return DriverManager.getConnection(JDBC_URL_PREFIX, properties);
        } catch (SQLException ex) {
            throw redact(ex);
        }
    }

    private static SQLException redact(SQLException failure) {
        return new SQLException("mysql error " + failure.getErrorCode(), failure.getSQLState(), failure.getErrorCode());
    }

    private static String accountAtHost(String user) {
        return quoteLiteral(user) + "@" + quoteLiteral(ACCOUNT_HOST);
    }

    private static String quoteLiteral(String value) {
        return "'" + value.replace("'", "''") + "'";
    }

    private static String quoteIdent(String value) {
        return "`" + value.replace("`", "``") + "`";
    }

    private static String randomHex(int bytes) {
        byte[] buffer = new byte[bytes];
        RANDOM.nextBytes(buffer);
        return HexFormat.of().formatHex(buffer);
    }

    private static final class Dedicated {
        private final String schema;
        private final String user;
        private final String password;

        private Dedicated(String schema, String user, String password) {
            this.schema = schema;
            this.user = user;
            this.password = password;
        }
    }
}
