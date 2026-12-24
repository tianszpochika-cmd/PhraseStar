package com.englishflow.iam.web;

import java.util.Map;
import java.util.UUID;

import com.englishflow.iam.domain.IamDecisionCode;
import com.englishflow.iam.domain.IamPolicyException;
import com.englishflow.iam.domain.PrincipalId;
import com.englishflow.iam.domain.SessionId;
import com.englishflow.iam.domain.SessionRecord;
import com.englishflow.iam.domain.SessionService;
import com.englishflow.iam.domain.SessionStatus;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

/** What the account-privacy endpoints share: who is calling, from a session that is still open, and the envelopes. */
final class IamSelfServiceSupport {
    record Caller(PrincipalId principal, String tenantId) { }

    private IamSelfServiceSupport() { }

    static Caller caller(Authentication authentication, SessionService sessions) {
        try {
            Jwt jwt = ((JwtAuthenticationToken) authentication).getToken();
            PrincipalId principal = new PrincipalId(UUID.fromString(jwt.getSubject()));
            SessionRecord session = sessions.find(new SessionId(UUID.fromString(jwt.getClaimAsString("session_id"))));
            String tenant = jwt.getClaimAsString("tenant_id");
            // The signature alone outlives a sign-out; the session does not.
            if (tenant != null && session.status() == SessionStatus.ACTIVE && session.principalId().equals(principal)) {
                return new Caller(principal, tenant);
            }
        } catch (ClassCastException | NullPointerException | IllegalArgumentException malformed) {
            // Falls through to the same refusal.
        }
        throw new IamPolicyException(IamDecisionCode.SESSION_REVOKED, "iam.session.revoked");
    }

    static void requireServicePermission(Authentication authentication, String permission) {
        if (!(authentication instanceof JwtAuthenticationToken token)
                || token.getAuthorities().stream().noneMatch(value -> "TOKEN_TYPE_service".equals(value.getAuthority()))
                || !IamLearningConsentController.hasPermission(token.getToken(), permission)) {
            throw new IamPolicyException(IamDecisionCode.PDP_INVALID_SERVICE_IDENTITY, "iam.service.permission_required");
        }
    }

    static ResponseEntity<Map<String, Object>> success(HttpStatus status, Object data) {
        IamPolicyControlController.Meta meta = IamPolicyControlController.meta();
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore())
                .header("X-Request-Id", meta.requestId()).header("X-Trace-Id", meta.traceId())
                .header("X-API-Version", meta.apiVersion()).body(Map.of("data", data, "meta", meta));
    }

    static ResponseEntity<IamAuthenticationController.ErrorEnvelope> failure(HttpServletRequest request, HttpStatus status,
                                                                            String code, String message) {
        IamAuthenticationController.ErrorEnvelope envelope =
                IamAuthenticationController.ErrorEnvelope.of(request, code, message, status.is5xxServerError());
        ResponseEntity.BodyBuilder builder = ResponseEntity.status(status).cacheControl(CacheControl.noStore())
                .header("X-Request-Id", envelope.meta().requestId()).header("X-Trace-Id", envelope.meta().traceId());
        if (status == HttpStatus.TOO_MANY_REQUESTS) builder.header("Retry-After", "60");
        return builder.body(envelope);
    }

    static ResponseEntity<IamAuthenticationController.ErrorEnvelope> policyFailure(HttpServletRequest request,
                                                                                  IamPolicyException exception) {
        return switch (exception.code()) {
            // Not 401: the session is fine, only the password typed just now was wrong.
            case INVALID_CREDENTIALS -> failure(request, HttpStatus.UNPROCESSABLE_CONTENT, "VALIDATION_ERROR", "iam.reauthentication.failed");
            case INVALID_REQUEST -> failure(request, HttpStatus.UNPROCESSABLE_CONTENT, "VALIDATION_ERROR", exception.messageKey());
            case ACCOUNT_LOCKED -> failure(request, HttpStatus.LOCKED, "AUTH_REQUIRED", exception.messageKey());
            case RATE_LIMITED -> failure(request, HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED", exception.messageKey());
            case SESSION_REVOKED, SESSION_NOT_FOUND, SESSION_EXPIRED ->
                    failure(request, HttpStatus.UNAUTHORIZED, "AUTH_REQUIRED", exception.messageKey());
            case PDP_INVALID_SERVICE_IDENTITY -> failure(request, HttpStatus.FORBIDDEN, "FORBIDDEN", exception.messageKey());
            default -> failure(request, HttpStatus.SERVICE_UNAVAILABLE, "SERVICE_UNAVAILABLE", exception.messageKey());
        };
    }

    static String requireKey(String value) {
        if (value == null || value.isBlank() || value.length() < 16 || value.length() > 128) {
            throw new IamPolicyException(IamDecisionCode.INVALID_REQUEST, "iam.idempotency_key.invalid");
        }
        return value.trim();
    }
}
