package com.englishflow.learning.web;

import com.englishflow.learning.domain.IdempotencyKey;
import com.englishflow.learning.adapter.http.BearerTokens;
import com.englishflow.learning.domain.PracticeActivity;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/learning")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name = "learning.local.study-time.enabled", havingValue = "true")
@ConditionalOnProperty(prefix = "learning.persistence", name = "mode", havingValue = "jdbc")
public class StudyTimeController {
    private final StudyTimeLedger ledger;
    private final CurriculumPractice clock;
    private final B25LearningJdbcController reports;

    StudyTimeController(StudyTimeLedger ledger, CurriculumPractice clock, B25LearningJdbcController reports) {
        this.ledger = ledger;
        this.clock = clock;
        this.reports = reports;
    }

    @PostMapping("/stats/study-time")
    public Map<String, Object> record(Authentication authentication, @RequestHeader("Idempotency-Key") String rawKey,
                                      @RequestParam(defaultValue = "false") boolean recover,
                                      @RequestBody Map<String, Object> body) {
        String subject = LearningHttpPrincipals.require(authentication, "learning.progress.write").subject();
        if (!body.keySet().equals(Set.of("practiceRef", "stream", "sequence", "kind"))
                || !(body.get("practiceRef") instanceof String ref) || !ref.matches("fact_[a-f0-9]{32}")
                || !(body.get("stream") instanceof String stream) || !stream.matches("[a-f0-9]{32}")
                || !(body.get("sequence") instanceof Integer sequence) || sequence < 1 || sequence > 100000
                || !(body.get("kind") instanceof String value)) throw invalid();
        String key;
        PracticeActivity.Kind kind;
        try {
            key = new IdempotencyKey(rawKey).value();
            kind = PracticeActivity.Kind.valueOf(value);
        } catch (IllegalArgumentException e) {
            throw invalid();
        }
        return ledger.accept(subject, key, new StudyTimeLedger.Signal(ref, stream, sequence, kind), recover);
    }

    @GetMapping("/stats/study-time")
    @org.springframework.transaction.annotation.Transactional(readOnly=true)
    public Map<String, Object> month(Authentication authentication,
                                     @RequestParam(required = false) LocalDate date,
                                     @RequestParam(required = false) String include) {
        String subject = LearningHttpPrincipals.require(authentication, "learning.progress.read").subject();
        var today = clock.now(subject).atZone(PracticeActivity.ZONE).toLocalDate();
        LocalDate start = (date == null ? today : date).withDayOfMonth(1);
        if (start.getYear() < 2000 || start.isAfter(today) || include!=null && !"learning".equals(include)) throw invalid();
        LocalDate end = start.plusMonths(1);
        var windows = ledger.windows(subject, start, end);
        var days = new ArrayList<Map<String, Object>>();
        long total = 0;
        for (LocalDate day = start; day.isBefore(end) && !day.isAfter(today); day = day.plusDays(1)) {
            long seconds = PracticeActivity.seconds(windows, day, day.plusDays(1));
            days.add(Map.of("date", day.toString(), "creditedSeconds", seconds));
            total += seconds;
        }
        var data = new LinkedHashMap<String,Object>();
        data.put("policy",PracticeActivity.POLICY);
        data.put("days",days);
        data.put("creditedSeconds",total);
        if (include!=null) {
            LocalDate until=end.isAfter(today.plusDays(1))?today.plusDays(1):end;
            var period=reports.period(subject,BearerTokens.current(authentication),"MONTHLY",start,until,null);
            if (Set.of("FAILED","NOT_READY").contains(period.get("availability"))) {
                throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"month report unavailable");
            }
            var summary=new LinkedHashMap<String,Object>();
            for(String field:List.of("availability","periodStart","periodEndExclusive","newItems","reviewItems","accuracy"))
                summary.put(field,period.get(field));
            data.put("learning",summary);
        }
        return Map.of("data",data);
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, "invalid practice signal or period");
    }
}
