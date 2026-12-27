package com.englishflow.gateway.filter;

import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Profile;
import org.springframework.core.Ordered;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;
import org.springframework.web.server.WebFilter;
import org.springframework.web.server.WebFilterChain;
import reactor.core.publisher.Mono;
import reactor.core.publisher.SignalType;

/** Correlate local ingress, IAM verification and owner responses. No request URI,
 * query, body, identity, credential, stack trace or arbitrary header value is logged.
 * This is independent of the immutable platform audit record. */
@Component
@Profile("local-real & !prod & !production")
final class LocalSessionDiagnostics implements WebFilter, Ordered {
    private static final Logger log = LoggerFactory.getLogger(LocalSessionDiagnostics.class);
    private static final Pattern ID = Pattern.compile("(?:req[-_])?(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})");
    private static final String RESULT = LocalSessionDiagnostics.class.getName()+".result";

    enum Verdict { ACTIVE, MISMATCH, REFUSED, RATE_LIMIT, IAM_ERROR, EMPTY, INVALID_DATA, TIMEOUT, UNREACHABLE }
    record Check(Verdict verdict,int status,long elapsedMs) {}

    static void checked(ServerWebExchange exchange, Verdict verdict, int status, long started) {
        exchange.getAttributes().put(RESULT,new Check(verdict,status,elapsed(started)));
    }

    private static long elapsed(long start) { return TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start); }
    private static String id(String raw) { return raw!=null && ID.matcher(raw).matches() ? raw : "unavailable"; }

    @Override public int getOrder() { return Ordered.HIGHEST_PRECEDENCE+2; }

    @Override public Mono<Void> filter(ServerWebExchange exchange, WebFilterChain chain) {
        final long start=System.nanoTime();
        return chain.filter(exchange).doFinally(signal->{
            try {
                var status=exchange.getResponse().getStatusCode();
                int http=status!=null?status.value():signal==SignalType.ON_COMPLETE?200:0;
                var check=exchange.<Check>getAttribute(RESULT);
                long elapsed=elapsed(start);
                String operation=operation(exchange.getRequest().getPath().pathWithinApplication().value());
                if (http>=400 || http==0 || elapsed>=1000 || !"OTHER".equals(operation)) {
                    log.info("{}",line(exchange,operation,check,http,elapsed,signal));
                }
            } catch (RuntimeException ignored) {
                // A diagnostic failure must never change the HTTP result.
            }
        });
    }

    static String line(ServerWebExchange exchange,String operation,Check check,int http,long elapsed,SignalType signal) {
        var headers=exchange.getResponse().getHeaders();
        String stage = check==null ? (http==401?"INGRESS":"NOT_CHECKED")
                : check.verdict()!=Verdict.ACTIVE ? "IAM" : http==401?"AFTER_VERIFICATION":"VERIFIED";
        return "local_session service=gateway operation="+operation
                +" requestId="+id(headers.getFirst("X-Request-Id"))+" traceId="+id(headers.getFirst("X-Trace-Id"))
                +" status="+http+" stage="+stage+" verdict="+(check==null?"NONE":check.verdict())
                +" iamStatus="+(check==null?0:check.status())+" iamMs="+(check==null?0:check.elapsedMs())
                +" elapsedMs="+elapsed+" terminal="+signal.name();
    }

    static String operation(String path) {
        return switch(path) {
            case "/api/v1/learner/home" -> "HOME";
            case "/api/v1/content/learner/catalog" -> "CATALOG";
            case "/api/v1/iam/principal/me" -> "PRINCIPAL";
            case "/api/v1/assessment/sessions" -> "ASSESSMENT_OPEN";
            case "/api/v1/learning/today" -> "TODAY";
            case "/api/v1/auth/token/refresh" -> "REFRESH";
            case "/api/v1/auth/logout" -> "LOGOUT";
            default -> path.startsWith("/api/v1/assessment/sessions/") && path.endsWith("/attempts")
                    ? "SUBMIT" : path.startsWith("/api/v1/assessment/placement") ? "PLACEMENT"
                    : path.startsWith("/api/v1/iam/devices/") && path.endsWith("/kickout") ? "REVOKE" : "OTHER";
        };
    }
}
