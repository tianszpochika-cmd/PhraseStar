package com.englishflow.commerce.adapter.http;

import com.englishflow.commerce.domain.CommerceException;
import com.englishflow.commerce.domain.CommercePrincipal;
import java.util.Collection;
import java.util.Set;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.stereotype.Component;

/** A normal learner or a general platform admin is insufficient for these local exercises. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = {"commerce.local.sandbox.enabled","commerce.security.resource-server-enabled"}, havingValue = "true")
public final class LocalSandboxAccess {
    private static final Set<String> STUDY = Set.of("commerce:local:practice","commerce:order:read",
            "commerce:order:write","commerce:payment:write","commerce:refund:write",
            "commerce:activation:redeem","commerce:entitlement:read");
    private static final Set<String> MANAGE = Set.of("commerce:local:manage","admin.commerce.read",
            "commerce:activation:write","commerce:sku:write","commerce:reconciliation:read");
    private final CommercePrincipalResolver principals;

    public LocalSandboxAccess(CommercePrincipalResolver principals) {
        this.principals = principals;
    }

    CommercePrincipal verify(Authentication authentication, boolean admin) {
        CommercePrincipal actor = principals.requireUser(authentication);
        if (!(authentication instanceof JwtAuthenticationToken jwt) || !"platform".equals(actor.tenantId())
                || "service".equals(jwt.getToken().getClaimAsString("token_type"))
                || !"PASSED".equals(jwt.getToken().getClaimAsString("adult_gate"))
                || !"GRANTED".equals(jwt.getToken().getClaimAsString("consent_state"))
                || !actor.permissions().containsAll(admin ? MANAGE : STUDY)
                || actor.has(admin ? "commerce:local:practice" : "commerce:local:manage")
                || !admin && (!(jwt.getToken().getClaim("roles") instanceof Collection<?> roles) || !roles.contains("learner"))) {
            throw CommerceException.forbidden("dedicated sandbox account and eligibility required");
        }
        return actor;
    }
}
