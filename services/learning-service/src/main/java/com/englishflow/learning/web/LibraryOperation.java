package com.englishflow.learning.web;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** A replay receipt and its library edit commit in the controller's single owner transaction. */
record LibraryOperation(JdbcTemplate jdbc, String subject, String key) {
    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final String TENANT = LearningHttpPrincipals.PLATFORM_TENANT;

    Map<String, Object> begin(String... canonical) {
        String digest;
        try {
            digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(MAPPER.writeValueAsBytes(canonical)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
        jdbc.update("""
                INSERT INTO learning_library_operation (tenant_id,principal_id,idempotency_key,request_digest)
                VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE request_digest=request_digest
                """, TENANT, subject, key, digest);
        var row = jdbc.queryForMap("""
                SELECT request_digest, receipt_json FROM learning_library_operation
                 WHERE tenant_id=? AND principal_id=? AND idempotency_key=? FOR UPDATE
                """, TENANT, subject, key);
        if (!digest.equals(row.get("request_digest"))) throw conflict();
        if (row.get("receipt_json") != null) return parse(row.get("receipt_json").toString());
        // Existing pre-ledger keys do not have a verifiable payload. They must never be repurposed.
        if (!jdbc.queryForList("""
                SELECT entry_id FROM b25_learning_library_entry
                 WHERE tenant_id=? AND principal_id=? AND idempotency_key=?
                """, TENANT, subject, key).isEmpty()) throw conflict();
        return null;
    }

    Map<String, Object> finish(Map<String, Object> data) {
        String json = MAPPER.writeValueAsString(Map.of("source", "mysql", "data", data));
        if (jdbc.update("""
                UPDATE learning_library_operation SET receipt_json=?
                 WHERE tenant_id=? AND principal_id=? AND idempotency_key=? AND receipt_json IS NULL
                """, json, TENANT, subject, key) != 1) throw conflict();
        return parse(json);
    }

    private static Map<String, Object> parse(String json) {
        return MAPPER.readValue(json, new tools.jackson.core.type.TypeReference<Map<String, Object>>() {});
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "library operation cannot be replayed with this key");
    }
}
