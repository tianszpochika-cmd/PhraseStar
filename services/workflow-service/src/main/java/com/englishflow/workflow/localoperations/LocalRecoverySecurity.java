package com.englishflow.workflow.localoperations;

import java.util.List;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.web.SecurityFilterChain;

/** All other paths keep workflow's existing default-deny matcher and permissions. */
@Configuration(proxyBeanMethods=false)
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="local.operations.enabled",havingValue="true")
final class LocalRecoverySecurity {
    @Bean
    @Order(1)
    SecurityFilterChain localRecoveryChain(HttpSecurity http,JwtDecoder decoder) throws Exception {
        return http.securityMatcher(request -> "/internal/v1/workflow/local-lab".equals(request.getRequestURI())
                        && List.of("GET","POST").contains(request.getMethod()))
                .csrf(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(auth -> auth.anyRequest().authenticated())
                .oauth2ResourceServer(resource -> resource.jwt(jwt -> jwt.decoder(decoder)))
                .build();
    }
}
