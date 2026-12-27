package com.englishflow.iam.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Profile;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/** Observe the local lifecycle without reading credentials, bodies, query data or identity. */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE+2)
@Profile("local-real & !prod & !production")
final class LocalIamLifecycleDiagnostics extends OncePerRequestFilter {
    private static final Logger log=LoggerFactory.getLogger(LocalIamLifecycleDiagnostics.class);
    private static final Pattern ID=Pattern.compile("(?:req[-_])?(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})");
    private static String id(String value) {
        return value!=null && ID.matcher(value).matches()?value:"unavailable";
    }
    private static String operation(String path) {
        return switch(path) {
            case "/api/v1/auth/register" -> "REGISTER";
            case "/api/v1/auth/login" -> "LOGIN";
            case "/api/v1/auth/token/refresh" -> "REFRESH";
            case "/api/v1/auth/logout" -> "LOGOUT";
            case "/api/v1/iam/principal/me" -> "PRINCIPAL";
            default -> path.startsWith("/api/v1/auth/sessions/") && path.endsWith("/revoke")
                    || path.startsWith("/api/v1/iam/devices/") && path.endsWith("/kickout") ? "REVOKE" : null;
        };
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request,HttpServletResponse response,FilterChain chain)
            throws ServletException,IOException {
        String action=operation(request.getRequestURI());
        long start=System.nanoTime();
        boolean returned=false;
        try {
            chain.doFilter(request,response);
            returned=true;
        } finally {
            if (action!=null && !"OPTIONS".equals(request.getMethod())) {
                long ms=TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start);
                log.info("local_session service=iam operation={} requestId={} traceId={} status={} elapsedMs={} completed={}",
                        action,id(response.getHeader("X-Request-Id")),id(response.getHeader("X-Trace-Id")),
                        response.getStatus(),ms,returned);
            }
        }
    }
}
