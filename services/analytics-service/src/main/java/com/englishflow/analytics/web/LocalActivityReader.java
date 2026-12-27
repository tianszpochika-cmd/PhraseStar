package com.englishflow.analytics.web;

import com.englishflow.analytics.domain.AnalyticsDomainException;
import com.englishflow.analytics.domain.AnalyticsErrorCode;
import com.englishflow.analytics.domain.DailyActivityMetrics.Ratio;
import com.englishflow.analytics.domain.StudyIntervals;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

/** Opt-in read-through projection. Never send a JWT to a client-selected destination. */
@Component
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="local.activity.metrics.enabled", havingValue="true")
final class LocalActivityReader {
    static final String VERSION = "local.activity.v1";
    private static final Set<String> FIELDS = Set.of("day","active","opened","completed","timed",
            "studySeconds","returningD1","returningD7");
    private static final ObjectMapper JSON = new ObjectMapper();
    private final URI destination;
    private final HttpClient client;

    LocalActivityReader(Environment config) {
        String origin=config.getRequiredProperty("analytics.local.learning.origin");
        URI base=URI.create(origin);
        if (!origin.equals("http://127.0.0.1:" + base.getPort()) || base.getPort()<1 || base.getPort()>65535)
            throw new IllegalArgumentException("A fixed Learning loopback origin is required");
        destination=base.resolve("/internal/v1/learning/admin/local-activity");
        client=HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY).followRedirects(HttpClient.Redirect.NEVER)
                .connectTimeout(Duration.ofSeconds(3)).build();
    }

    List<Map<String,Object>> query(JwtAuthenticationToken jwt, LocalDate start, LocalDate end, List<String> ids) {
        if (start.isAfter(end) || ChronoUnit.DAYS.between(start,end)>=120)
            throw AnalyticsDomainException.rejected(AnalyticsErrorCode.RECOMPUTE_RANGE_INVALID,
                    "expected an inclusive range of one to 120 dates");
        HttpRequest request=HttpRequest.newBuilder(URI.create(destination+"?from="+start+"&to="+end))
                .timeout(Duration.ofSeconds(8)).header("Accept","application/json")
                .header("Authorization","Bearer "+jwt.getToken().getTokenValue()).GET().build();
        try {
            var response=client.send(request,HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            switch (response.statusCode()) {
                case 401 -> throw AnalyticsDomainException.rejected(AnalyticsErrorCode.UNAUTHENTICATED,"session invalid");
                case 403 -> throw AnalyticsDomainException.rejected(AnalyticsErrorCode.FORBIDDEN,"access denied");
                case 200 -> {
                    if (response.body().length()>128000) throw unavailable();
                    return rows(JSON.readValue(response.body(),Map.class),start,end,ids);
                }
                default -> throw unavailable();
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (AnalyticsDomainException ex) {
            throw ex;
        } catch (IOException | RuntimeException ex) {
            throw unavailable();
        }
    }

    static List<Map<String,Object>> rows(Map<?,?> sample, LocalDate start, LocalDate end, List<String> ids) {
        if (!sample.keySet().equals(Set.of("capturedAt","scope","days")) ||
                !"LAB_PRACTICE_TODAY".equals(sample.get("scope")) || !(sample.get("days") instanceof List<?> days)
                || days.size()>120) throw unavailable();
        Instant at=Instant.parse(String.valueOf(sample.get("capturedAt")));
        LocalDate now=at.atZone(StudyIntervals.BEIJING).toLocalDate();
        Set<LocalDate> dates=new HashSet<>();
        List<Map<String,Object>> result=new ArrayList<>();
        for (Object item:days) {
            if (!(item instanceof Map<?,?> row) || !FIELDS.containsAll(row.keySet())) throw unavailable();
            LocalDate day=LocalDate.parse(String.valueOf(row.get("day")));
            if (day.isBefore(start) || day.isAfter(end) || !dates.add(day)) throw unavailable();
            long active=count(row,"active"), timed=count(row,"timed"), seconds=count(row,"studySeconds");
            if (timed>active || seconds<timed || seconds>Math.multiplyExact(timed,86400L)) throw unavailable();
            // This denominator covers explicitly opened practices, not all possible plan assignments.
            Ratio done=ratio(count(row,"completed"),count(row,"opened"));
            Map<String,Long> values=new LinkedHashMap<>();
            values.put("active",active);
            values.put("opened",done.denominator());
            values.put("completed_opened",done.numerator());
            values.put("timed",timed);
            if (timed>0) values.put("study_ms",Math.multiplyExact(seconds,1000L));
            for (int offset:List.of(1,7)) {
                String name="returningD"+offset;
                boolean mature=active>0 && day.plusDays(offset).isBefore(now);
                if (row.containsKey(name)!=mature) throw unavailable();
                if (mature) values.put("returning_d"+offset,ratio(count(row,name),active).numerator());
            }
            Instant opened=day.atStartOfDay(StudyIntervals.BEIJING).toInstant();
            Instant closed=day.plusDays(1).atStartOfDay(StudyIntervals.BEIJING).toInstant();
            values.forEach((code,value)->{
                String metric="local.activity."+code;
                if (ids.isEmpty() || ids.contains(metric)) result.add(Map.of("metricCode",metric,
                        "metricVersion",VERSION,"periodStart",opened.toString(),"periodEnd",closed.toString(),
                        "value",value,"state","READY","generatedAt",at.toString()));
            });
        }
        return result;
    }

    private static Ratio ratio(long numerator,long denominator) {
        if (numerator>denominator) throw unavailable();
        return new Ratio(numerator,denominator);
    }
    private static long count(Map<?,?> value,String key) {
        Object field=value.get(key);
        if (!(field instanceof Integer || field instanceof Long) || ((Number)field).longValue()<0) throw unavailable();
        return ((Number)field).longValue();
    }
    private static AnalyticsDomainException unavailable() {
        return AnalyticsDomainException.transientFailure(AnalyticsErrorCode.PROJECTION_READ_FAILED,
                "local practice projection unavailable");
    }
}
