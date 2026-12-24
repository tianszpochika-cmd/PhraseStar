package com.englishflow.iam.web;

import java.util.Map;
import java.util.UUID;

import com.englishflow.iam.domain.IamDecisionCode;
import com.englishflow.iam.domain.IamPolicyException;
import com.englishflow.iam.domain.PrincipalId;
import com.englishflow.iam.domain.ReauthenticationService;
import com.englishflow.iam.domain.ReauthenticationService.Purpose;
import com.englishflow.iam.domain.SessionService;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

/** The password goes straight to IAM, like sign-in, and never through the gateway. */
@RestController
public final class IamReauthenticationController {
    static final String CONSUME = "iam.reauthentication.consume";

    private final ObjectProvider<ReauthenticationService> reauthentication;
    private final SessionService sessions;

    public IamReauthenticationController(ObjectProvider<ReauthenticationService> reauthentication, SessionService sessions) {
        this.reauthentication = reauthentication;
        this.sessions = sessions;
    }

    @PostMapping("/api/v1/auth/reauthentications")
    public ResponseEntity<Map<String, Object>> confirm(@RequestBody ReauthenticationRequest body,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey, Authentication authentication) {
        IamSelfServiceSupport.Caller caller = IamSelfServiceSupport.caller(authentication, sessions);
        IamSelfServiceSupport.requireKey(idempotencyKey);
        if (body.password() == null || body.password().isEmpty() || body.password().length() > 128) {
            throw new IamPolicyException(IamDecisionCode.INVALID_REQUEST, "iam.reauthentication.failed");
        }
        ReauthenticationService.Reauthentication issued = service().confirm(caller.principal(), body.password(), purpose(body.purposeCode()));
        return IamSelfServiceSupport.success(HttpStatus.CREATED, Map.of("reauthenticationRef", issued.reference(),
                "purposeCode", issued.purpose().name(), "expiresAt", issued.expiresAt().toString()));
    }

    /** For the service that owns the action. The person and purpose must match what was confirmed. */
    @PostMapping("/internal/v1/iam/reauthentications/consume")
    public ResponseEntity<Map<String, Object>> consume(@RequestBody ConsumeRequest body, Authentication authentication) {
        IamSelfServiceSupport.requireServicePermission(authentication, CONSUME);
        PrincipalId principal;
        try { principal = new PrincipalId(UUID.fromString(body.principalId())); }
        catch (RuntimeException invalid) { throw new IamPolicyException(IamDecisionCode.INVALID_REQUEST, "iam.principal.invalid"); }
        Purpose purpose = purpose(body.purposeCode());
        return IamSelfServiceSupport.success(HttpStatus.OK, Map.of("principalId", principal.toString(),
                "purposeCode", purpose.name(), "accepted", service().consume(body.reauthenticationRef(), principal, purpose)));
    }

    @ExceptionHandler(IamPolicyException.class)
    public ResponseEntity<IamAuthenticationController.ErrorEnvelope> refused(IamPolicyException exception, HttpServletRequest request) {
        return IamSelfServiceSupport.policyFailure(request, exception);
    }

    private ReauthenticationService service() {
        ReauthenticationService service = reauthentication.getIfAvailable();
        if (service == null) throw new IamPolicyException(IamDecisionCode.IAM_PERSISTENCE_UNAVAILABLE, "iam.persistence.unavailable");
        return service;
    }

    private static Purpose purpose(String value) {
        try { return Purpose.valueOf(value); }
        catch (RuntimeException unknown) { throw new IamPolicyException(IamDecisionCode.INVALID_REQUEST, "iam.reauthentication.purpose_invalid"); }
    }

    public record ReauthenticationRequest(String password, String purposeCode) { }
    public record ConsumeRequest(String reauthenticationRef, String principalId, String purposeCode) { }
}
