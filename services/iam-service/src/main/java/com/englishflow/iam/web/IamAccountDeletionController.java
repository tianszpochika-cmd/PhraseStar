package com.englishflow.iam.web;

import java.util.Map;
import java.util.Optional;

import com.englishflow.iam.domain.AccountDeletionService;
import com.englishflow.iam.domain.IamDecisionCode;
import com.englishflow.iam.domain.IamPolicyException;
import com.englishflow.iam.domain.SessionService;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * A person's own deletion request: ask, look, cancel within seven days (ADR-0033). The caller comes from the
 * verified token; nothing in the body can name someone else. Execution is background work in
 * {@link AccountDeletionService}, so there is no endpoint that starts it early.
 */
@RestController
public final class IamAccountDeletionController {
    private final ObjectProvider<AccountDeletionService> deletions;
    private final SessionService sessions;

    public IamAccountDeletionController(ObjectProvider<AccountDeletionService> deletions, SessionService sessions) {
        this.deletions = deletions;
        this.sessions = sessions;
    }

    @PostMapping("/api/v1/iam/account-deletions")
    public ResponseEntity<Map<String, Object>> request(@RequestBody DeletionRequest body,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey, Authentication authentication) {
        IamSelfServiceSupport.Caller caller = IamSelfServiceSupport.caller(authentication, sessions);
        if (!"DELETE_ACCOUNT".equals(body.confirmation()) || !"USER_REQUEST".equals(body.reasonCode())) {
            throw new IamPolicyException(IamDecisionCode.INVALID_REQUEST, "iam.account_deletion.confirmation_required");
        }
        return IamSelfServiceSupport.success(HttpStatus.ACCEPTED, service().request(caller.principal(), caller.tenantId(),
                body.reauthenticationRef(), IamSelfServiceSupport.requireKey(idempotencyKey)));
    }

    @GetMapping("/api/v1/iam/account-deletions/current")
    public ResponseEntity<?> current(Authentication authentication, HttpServletRequest request) {
        IamSelfServiceSupport.Caller caller = IamSelfServiceSupport.caller(authentication, sessions);
        return found(service().current(caller.principal(), caller.tenantId()), request);
    }

    @GetMapping("/api/v1/iam/account-deletions/{deletionRequestId}")
    public ResponseEntity<?> status(@PathVariable String deletionRequestId, Authentication authentication, HttpServletRequest request) {
        IamSelfServiceSupport.Caller caller = IamSelfServiceSupport.caller(authentication, sessions);
        return found(service().find(caller.principal(), caller.tenantId(), deletionRequestId), request);
    }

    @PostMapping("/api/v1/iam/account-deletions/{deletionRequestId}/cancel")
    public ResponseEntity<?> cancel(@PathVariable String deletionRequestId, @RequestBody CancelRequest body,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            Authentication authentication, HttpServletRequest request) {
        IamSelfServiceSupport.Caller caller = IamSelfServiceSupport.caller(authentication, sessions);
        IamSelfServiceSupport.requireKey(idempotencyKey);
        return found(service().cancel(caller.principal(), caller.tenantId(), deletionRequestId, body.reauthenticationRef()), request);
    }

    @GetMapping("/internal/v1/iam/account-deletions/{deletionRequestId}/owner-receipts")
    public ResponseEntity<?> ownerReceipts(@PathVariable String deletionRequestId, HttpServletRequest request) {
        return found(service().receipts(deletionRequestId), request);
    }

    @ExceptionHandler(AccountDeletionService.Refused.class)
    public ResponseEntity<IamAuthenticationController.ErrorEnvelope> refused(AccountDeletionService.Refused refused, HttpServletRequest request) {
        return switch (refused.refusal()) {
            case REAUTHENTICATION_REQUIRED -> IamSelfServiceSupport.failure(request, HttpStatus.FORBIDDEN, "FORBIDDEN", "iam.reauthentication.required");
            case NOT_CANCELLABLE -> IamSelfServiceSupport.failure(request, HttpStatus.CONFLICT, "CONFLICT", "iam.account_deletion.not_cancellable");
        };
    }

    @ExceptionHandler(IamPolicyException.class)
    public ResponseEntity<IamAuthenticationController.ErrorEnvelope> refused(IamPolicyException exception, HttpServletRequest request) {
        return IamSelfServiceSupport.policyFailure(request, exception);
    }

    private static ResponseEntity<?> found(Optional<Map<String, Object>> value, HttpServletRequest request) {
        return value.isPresent() ? IamSelfServiceSupport.success(HttpStatus.OK, value.get())
                : IamSelfServiceSupport.failure(request, HttpStatus.NOT_FOUND, "NOT_FOUND", "iam.account_deletion.not_found");
    }

    private AccountDeletionService service() {
        AccountDeletionService service = deletions.getIfAvailable();
        if (service == null) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "IAM persistence is not configured");
        return service;
    }

    public record DeletionRequest(String reauthenticationRef, String confirmation, String reasonCode) { }
    public record CancelRequest(String reauthenticationRef) { }
}
