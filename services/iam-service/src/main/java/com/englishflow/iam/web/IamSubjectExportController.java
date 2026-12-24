package com.englishflow.iam.web;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.englishflow.iam.domain.IamDecisionCode;
import com.englishflow.iam.domain.IamPolicyException;
import com.englishflow.iam.domain.SecretDigests;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/** IAM's part of a personal data export (ADR-0033). Columns are named one by one so that no hash can slip in. */
@RestController
public final class IamSubjectExportController {
    static final String EXPORT = "privacy.subject.export";
    private static final Map<String, String> QUERIES = new LinkedHashMap<>();
    static {
        QUERIES.put("iam_account", "SELECT identifier, status, created_at, updated_at FROM iam_account WHERE principal_id = ?");
        QUERIES.put("iam_principal", "SELECT status, adult_gate_status, adult_gate_version, adult_verified_at, created_at FROM iam_principal WHERE principal_id = ?");
        QUERIES.put("iam_consent", "SELECT consent_type, purpose, document_version, policy_version, status, granted_at, effective_at, revoked_at FROM iam_consent WHERE principal_id = ? ORDER BY granted_at");
        QUERIES.put("iam_device", "SELECT device_type, status, last_seen_at, revoked_at, created_at FROM iam_device WHERE principal_id = ? ORDER BY created_at");
        QUERIES.put("iam_session", "SELECT status, issued_at, expires_at, revoked_at, revoke_reason FROM iam_session WHERE principal_id = ? ORDER BY issued_at");
        QUERIES.put("iam_account_deletion", "SELECT deletion_request_id, status, execute_at, created_at, decided_at FROM iam_account_deletion WHERE principal_id = ? ORDER BY created_at");
    }

    private final ObjectProvider<JdbcTemplate> jdbc;

    public IamSubjectExportController(ObjectProvider<JdbcTemplate> jdbc) { this.jdbc = jdbc; }

    @PostMapping("/internal/v1/privacy/subjects/{subjectId}/exports")
    public ResponseEntity<Map<String, Object>> export(@PathVariable String subjectId, Authentication authentication) {
        IamSelfServiceSupport.requireServicePermission(authentication, EXPORT);
        String principal;
        try { principal = UUID.fromString(subjectId).toString(); }
        catch (IllegalArgumentException invalid) { throw new IamPolicyException(IamDecisionCode.INVALID_REQUEST, "iam.principal.invalid"); }
        JdbcTemplate template = jdbc.getIfAvailable();
        if (template == null) throw new IamPolicyException(IamDecisionCode.IAM_PERSISTENCE_UNAVAILABLE, "iam.persistence.unavailable");
        Map<String, Object> tables = new LinkedHashMap<>();
        QUERIES.forEach((table, sql) -> {
            List<Map<String, Object>> rows = template.query(sql, (rs, index) -> {
                Map<String, Object> row = new LinkedHashMap<>();
                for (int i = 1; i <= rs.getMetaData().getColumnCount(); i++) row.put(rs.getMetaData().getColumnLabel(i), rs.getString(i));
                return row;
            }, principal);
            if (!rows.isEmpty()) tables.put(table, rows);
        });
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("receiptId", "rcpt_" + UUID.randomUUID().toString().replace("-", ""));
        data.put("ownerService", "iam-service");
        data.put("outcome", tables.isEmpty() ? "NO_DATA" : "COLLECTED");
        data.put("artifactDigest", "sha256:" + SecretDigests.sha256Hex(tables.toString()));
        data.put("completedAt", java.time.Instant.now().toString());
        data.put("tables", tables);
        return IamSelfServiceSupport.success(HttpStatus.OK, data);
    }

    @ExceptionHandler(IamPolicyException.class)
    public ResponseEntity<IamAuthenticationController.ErrorEnvelope> refused(IamPolicyException exception, HttpServletRequest request) {
        return IamSelfServiceSupport.policyFailure(request, exception);
    }
}
