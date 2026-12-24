package com.englishflow.learner.web;

import java.time.Instant;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import com.englishflow.learner.privacy.PrivacyExportService;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * A person's own data exports (ADR-0033). It asks for the self-service account permission only: someone who has
 * withdrawn the learning consent, or asked for the account to be deleted, may still take their data with them.
 */
@RestController
@RequestMapping("/internal/v1/learner/privacy/exports")
public class PrivacyExportController {
    private final ObjectProvider<PrivacyExportService> exports;

    public PrivacyExportController(ObjectProvider<PrivacyExportService> exports) { this.exports = exports; }

    record Caller(String principal, String tenant) { }
    public record ExportRequest(String reauthenticationRef, String scope, String purposeCode) { }

    static final class Failure extends RuntimeException {
        final HttpStatus status;
        final String code;
        Failure(HttpStatus status, String code, String message) { super(message); this.status = status; this.code = code; }
    }

    @PostMapping
    public ResponseEntity<Map<String, Object>> create(@RequestBody ExportRequest body,
            @RequestHeader(value = "Idempotency-Key", required = false) String key, Authentication authentication, HttpServletRequest request) {
        Caller caller = caller(authentication, "iam.self.write");
        if (!"ACCOUNT_AND_LEARNER_DATA".equals(body.scope()) || !"DATA_EXPORT".equals(body.purposeCode())) {
            throw new Failure(HttpStatus.UNPROCESSABLE_CONTENT, "VALIDATION_ERROR", "privacy.export.scope_invalid");
        }
        return success(HttpStatus.ACCEPTED, service().request(caller.principal(), caller.tenant(), body.reauthenticationRef(), key(key)), request);
    }

    @GetMapping("/current")
    public ResponseEntity<Map<String, Object>> current(Authentication authentication, HttpServletRequest request) {
        Caller caller = caller(authentication, "iam.self.read");
        return success(HttpStatus.OK, found(service().current(caller.principal(), caller.tenant())), request);
    }

    @GetMapping("/{exportId}")
    public ResponseEntity<Map<String, Object>> status(@PathVariable String exportId, Authentication authentication, HttpServletRequest request) {
        Caller caller = caller(authentication, "iam.self.read");
        return success(HttpStatus.OK, found(service().status(caller.principal(), caller.tenant(), exportId)), request);
    }

    @GetMapping("/{exportId}/receipt")
    public ResponseEntity<Map<String, Object>> receipt(@PathVariable String exportId, Authentication authentication, HttpServletRequest request) {
        Caller caller = caller(authentication, "iam.self.read");
        return success(HttpStatus.OK, found(service().receipt(caller.principal(), caller.tenant(), exportId)), request);
    }

    @PostMapping("/{exportId}/download")
    public ResponseEntity<Map<String, Object>> grant(@PathVariable String exportId,
            @RequestHeader(value = "Idempotency-Key", required = false) String key, Authentication authentication, HttpServletRequest request) {
        Caller caller = caller(authentication, "iam.self.write");
        return success(HttpStatus.OK, found(service().grant(caller.principal(), caller.tenant(), exportId, key(key))), request);
    }

    @GetMapping("/{exportId}/files/{grantId}")
    public ResponseEntity<byte[]> file(@PathVariable String exportId, @PathVariable String grantId, Authentication authentication) {
        Caller caller = caller(authentication, "iam.self.read");
        PrivacyExportService.File file = found(service().download(caller.principal(), caller.tenant(), exportId, grantId));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + file.name() + "\"")
                .header("X-Content-Type-Options", "nosniff").body(file.body());
    }

    @ExceptionHandler(PrivacyExportService.Refused.class)
    public ResponseEntity<Map<String, Object>> refused(PrivacyExportService.Refused refused, HttpServletRequest request) {
        return switch (refused.refusal()) {
            case REAUTHENTICATION_REQUIRED -> failure(HttpStatus.FORBIDDEN, "FORBIDDEN", "iam.reauthentication.required", request);
            case NOT_READY -> failure(HttpStatus.CONFLICT, "CONFLICT", "privacy.export.not_ready", request);
            case EXPIRED -> failure(HttpStatus.GONE, "NOT_FOUND", "privacy.export.expired", request);
        };
    }

    @ExceptionHandler(Failure.class)
    public ResponseEntity<Map<String, Object>> failed(Failure failure, HttpServletRequest request) {
        return failure(failure.status, failure.code, failure.getMessage(), request);
    }

    private PrivacyExportService service() {
        PrivacyExportService service = exports.getIfAvailable();
        if (service == null) throw new Failure(HttpStatus.SERVICE_UNAVAILABLE, "SERVICE_UNAVAILABLE", "privacy.export.unavailable");
        return service;
    }

    private static <T> T found(Optional<T> value) {
        return value.orElseThrow(() -> new Failure(HttpStatus.NOT_FOUND, "NOT_FOUND", "privacy.export.not_found"));
    }

    private static String key(String value) {
        if (value == null || value.length() < 16 || value.length() > 128) {
            throw new Failure(HttpStatus.UNPROCESSABLE_CONTENT, "IDEMPOTENCY_REQUIRED", "privacy.export.idempotency_key_invalid");
        }
        return value;
    }

    private static Caller caller(Authentication authentication, String permission) {
        if (authentication instanceof JwtAuthenticationToken token && token.isAuthenticated()) {
            Jwt jwt = token.getToken();
            String tenant = jwt.getClaimAsString("tenant_id");
            if (jwt.getClaims().get("permissions") instanceof Collection<?> granted && granted.contains(permission)
                    && jwt.getSubject() != null && tenant != null) return new Caller(jwt.getSubject(), tenant);
        }
        throw new Failure(HttpStatus.FORBIDDEN, "FORBIDDEN", "privacy.export.permission_required");
    }

    private static ResponseEntity<Map<String, Object>> success(HttpStatus status, Map<String, Object> data, HttpServletRequest request) {
        return answer(status, "data", data, request);
    }

    private static ResponseEntity<Map<String, Object>> failure(HttpStatus status, String code, String message, HttpServletRequest request) {
        return answer(status, "error", Map.of("errorCode", code, "message", message, "retryable", status.is5xxServerError()), request);
    }

    private static ResponseEntity<Map<String, Object>> answer(HttpStatus status, String field, Map<String, Object> value, HttpServletRequest request) {
        Map<String, Object> meta = new LinkedHashMap<>();
        meta.put("requestId", correlation(request, "X-Request-Id"));
        meta.put("traceId", correlation(request, "X-Trace-Id"));
        meta.put("apiVersion", "v1");
        meta.put("schemaVersion", "1.0.0");
        meta.put("serverTime", Instant.now().toString());
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore())
                .header("X-Request-Id", (String) meta.get("requestId")).header("X-Trace-Id", (String) meta.get("traceId"))
                .header("X-API-Version", "v1").body(Map.of(field, value, "meta", meta));
    }

    private static String correlation(HttpServletRequest request, String header) {
        String value = request.getHeader(header);
        return value != null && value.matches("[A-Za-z0-9._:-]{8,128}") ? value : UUID.randomUUID().toString();
    }
}
