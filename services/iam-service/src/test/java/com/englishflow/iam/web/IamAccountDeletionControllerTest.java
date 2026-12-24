package com.englishflow.iam.web;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.englishflow.iam.config.IamServiceProperties;
import com.englishflow.iam.domain.AccountDeletionService;
import com.englishflow.iam.domain.DeviceId;
import com.englishflow.iam.domain.IamPolicyException;
import com.englishflow.iam.domain.InMemoryAuditFactPort;
import com.englishflow.iam.domain.InMemorySessionStore;
import com.englishflow.iam.domain.PrincipalId;
import com.englishflow.iam.domain.ReauthenticationService;
import com.englishflow.iam.domain.ServerPrincipalContext;
import com.englishflow.iam.domain.SessionRecord;
import com.englishflow.iam.domain.SessionService;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.server.ResponseStatusException;

class IamAccountDeletionControllerTest {
    private static final String KEY = "delete-request-0001";
    private static final IamAccountDeletionController.DeletionRequest BODY =
            new IamAccountDeletionController.DeletionRequest("reauth_12345678", "DELETE_ACCOUNT", "USER_REQUEST");

    private final SessionService sessions = new SessionService(new InMemorySessionStore(), new InMemoryAuditFactPort(),
            Clock.fixed(Instant.parse("2026-12-24T00:00:00Z"), ZoneOffset.UTC), new IamServiceProperties());
    private final AccountDeletionService service = mock(AccountDeletionService.class);
    private final PrincipalId learner = PrincipalId.random();

    @Test
    void thePersonComesFromTheTokenAndTheConfirmationMustBeSpelledOut() {
        IamAccountDeletionController controller = new IamAccountDeletionController(provider(service), sessions);
        when(service.request(eq(learner), eq("platform"), eq("reauth_12345678"), eq(KEY))).thenReturn(Map.of("status", "PENDING_COOLING_OFF"));

        assertEquals(HttpStatus.ACCEPTED, controller.request(BODY, KEY, signedIn()).getStatusCode());
        verify(service).request(learner, "platform", "reauth_12345678", KEY);
        assertThrows(IamPolicyException.class, () -> controller.request(
                new IamAccountDeletionController.DeletionRequest("reauth_12345678", "yes", "USER_REQUEST"), KEY, signedIn()));
        assertThrows(IamPolicyException.class, () -> controller.request(BODY, "short", signedIn()));
    }

    @Test
    void aSignedOutSessionCannotAskEvenWhileItsTokenIsStillValid() {
        IamAccountDeletionController controller = new IamAccountDeletionController(provider(service), sessions);
        JwtAuthenticationToken token = signedIn();
        sessions.revokeAll(learner, "signed_out");
        assertThrows(IamPolicyException.class, () -> controller.request(BODY, KEY, token));
        verifyNoInteractions(service);
    }

    @Test
    void withoutPersistenceItSaysSoInsteadOfAccepting() {
        IamAccountDeletionController controller = new IamAccountDeletionController(provider(null), sessions);
        assertEquals(HttpStatus.SERVICE_UNAVAILABLE, assertThrows(ResponseStatusException.class,
                () -> controller.request(BODY, KEY, signedIn())).getStatusCode());
    }

    @Test
    void onlyAServiceWithThePermissionMayUseAPasswordConfirmation() {
        ReauthenticationService reauthentication = mock(ReauthenticationService.class);
        when(reauthentication.consume(anyString(), any(), any())).thenReturn(true);
        IamReauthenticationController controller = new IamReauthenticationController(provider(reauthentication), sessions);
        var body = new IamReauthenticationController.ConsumeRequest("reauth_12345678", learner.toString(), "DATA_EXPORT");

        assertThrows(IamPolicyException.class, () -> controller.consume(body, signedIn()));
        assertThrows(IamPolicyException.class, () -> controller.consume(body, workload("iam.consent.read")));
        assertEquals(HttpStatus.OK, controller.consume(body, workload(IamReauthenticationController.CONSUME)).getStatusCode());
    }

    @SuppressWarnings("unchecked")
    private static <T> ObjectProvider<T> provider(T value) {
        ObjectProvider<T> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(value);
        return provider;
    }

    private JwtAuthenticationToken signedIn() {
        SessionRecord session = sessions.open(ServerPrincipalContext.forPlatform(learner, Set.of()), new DeviceId("web-device-0001")).session();
        return new JwtAuthenticationToken(Jwt.withTokenValue("test-access").header("alg", "none").subject(learner.toString())
                .claim("tenant_id", "platform").claim("session_id", session.sessionId().toString()).build(),
                List.of(new SimpleGrantedAuthority("TOKEN_TYPE_access")));
    }

    private static JwtAuthenticationToken workload(String permission) {
        return new JwtAuthenticationToken(Jwt.withTokenValue("test-service").header("alg", "none").subject("learner-service")
                .claim("permissions", List.of(permission)).build(), List.of(new SimpleGrantedAuthority("TOKEN_TYPE_service")));
    }
}
