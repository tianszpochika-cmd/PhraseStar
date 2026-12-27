package com.englishflow.media.security;

import com.englishflow.media.config.MediaResourceServerProperties;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtAudienceValidator;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.util.matcher.RequestMatcher;

/** Only this exact POST accepts a service principal. Other media endpoints remain access-token only. */
@Configuration(proxyBeanMethods=false)
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name={"local.support.files.enabled","security.resource-server.enabled"},havingValue="true")
final class LocalSupportMediaSecurity {
    private static final String CLIENT = "admin-ops-service";
    private static final String PERMISSION = "media:support:local";
    static final RequestMatcher OBJECT_ENDPOINT = request -> "POST".equals(request.getMethod())
            && "/internal/v1/media/local-support-objects".equals(request.getRequestURI());

    @Bean
    @Order(1)
    SecurityFilterChain supportObjects(HttpSecurity http,MediaResourceServerProperties properties,
            MediaAuthorityAttemptFilter authorityFilter,MediaJwtAuthenticationConverter converter,
            MediaSecurityErrorWriter errors) throws Exception {
        var decoder = IamEnvelopedJwkSource.decoder(properties.getJwkSetUri(),Clock.systemUTC());
        decoder.setJwtValidator(workload(properties.getIssuerUri(),properties.getAudience()));
        return http.securityMatcher(OBJECT_ENDPOINT)
                .csrf(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .addFilterBefore(authorityFilter,AuthorizationFilter.class)
                .authorizeHttpRequests(auth -> auth.anyRequest().hasAuthority(PERMISSION))
                .oauth2ResourceServer(resource -> resource
                        .authenticationEntryPoint((request,response,error) ->
                                errors.write(response,401,"UNAUTHENTICATED","service authentication required"))
                        .accessDeniedHandler((request,response,error) ->
                                errors.write(response,403,"FORBIDDEN","service access denied"))
                        .jwt(jwt -> jwt.decoder(decoder).jwtAuthenticationConverter(converter)))
                .build();
    }

    static OAuth2TokenValidator<Jwt> workload(String issuer,String audience) {
        OAuth2TokenValidator<Jwt> actor = token -> {
            Instant now = Instant.now(), issued = token.getIssuedAt(), expires = token.getExpiresAt();
            boolean authorized = "RS256".equals(token.getHeaders().get("alg"))
                    && "service".equals(token.getClaim("token_type"))
                    && CLIENT.equals(token.getSubject()) && CLIENT.equals(token.getClaim("client_id"))
                    && CLIENT.equals(token.getClaim("service_id")) && "platform".equals(token.getClaim("tenant_id"))
                    && List.of(PERMISSION).equals(token.getClaim("permissions")) && PERMISSION.equals(token.getClaim("scope"))
                    && issued != null && !issued.isAfter(now) && expires != null && expires.isAfter(now)
                    && !expires.isAfter(issued.plusSeconds(300));
            return authorized ? OAuth2TokenValidatorResult.success()
                    : OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token","bad support workload",null));
        };
        return new DelegatingOAuth2TokenValidator<>(JwtValidators.createDefaultWithIssuer(issuer),
                new JwtAudienceValidator(audience),actor);
    }
}
