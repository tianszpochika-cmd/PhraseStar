package com.englishflow.learning.localreview;

import com.englishflow.learning.web.CurriculumPractice;
import com.englishflow.learning.web.LearningHttpPrincipals;
import java.time.Clock;
import java.time.ZoneOffset;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.serialization.StringSerializer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** Authenticated, loopback-only refresh. Never schedules a background scan. */
@RestController
@RequestMapping("/internal/v1/learning/local-review")
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="local.review.delivery.enabled", havingValue="true")
public final class LocalReviewPublisher {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final CurriculumPractice curriculum;
    private final String directory;
    private final ObjectMapper mapper;
    @Value("${local.review.srs.enabled:false}")
    private boolean srsEnabled;

    public LocalReviewPublisher(JdbcTemplate jdbc, TransactionTemplate tx, CurriculumPractice curriculum,
            @Value("${LEARNING_REPAIR_CLOCK_DIRECTORY}") String directory, ObjectMapper mapper) {
        this.jdbc=jdbc;
        this.tx=tx;
        this.curriculum=curriculum;
        this.directory=directory;
        this.mapper=mapper;
    }

    private record Scope(String owner, LocalReviewChannel channel, LocalReviewOutbox outbox,List<String> targets) {}

    private Scope scope(JwtAuthenticationToken user) {
        var owner = LearningHttpPrincipals.require(user, "learning.review.read").subject();
        if (!curriculum.repairEnabled()) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        var channel=LocalReviewChannel.resolve(directory,owner);
        var plans=jdbc.queryForList("""
                SELECT plan_id FROM b25_learning_plan
                 WHERE tenant_id='platform' AND principal_id=? AND status='ACTIVE'
                """,String.class,owner);
        var targets=new LinkedHashMap<String,String>();
        LocalSrsQueue srs=null;
        var now=curriculum.now(owner);
        if (!plans.isEmpty()) {
            var day=curriculum.read(owner,user.getToken().getTokenValue(),plans.getFirst());
            for (var check:day.checks()) targets.put(check.target(),check.original());
            if(srsEnabled && day.budget()!=null) srs=new LocalSrsQueue(jdbc,channel,owner,plans.getFirst(),now,day.ready());
        }
        var outbox = new LocalReviewOutbox(jdbc,tx,channel.run(),Set.of(owner),
                (subject,code,version,source,catalog) -> targets.containsValue(source)
                        ? LocalReviewOutbox.Access.ACTIVE : LocalReviewOutbox.Access.WITHDRAWN,
                Clock.fixed(now, ZoneOffset.UTC),channel,srs);
        return new Scope(owner,channel,outbox,List.copyOf(targets.keySet()));
    }

    @PostMapping("/publish")
    public Map<String,Object> publish(JwtAuthenticationToken user,
            @RequestHeader("Idempotency-Key") String key, @RequestBody Map<String,Object> command) {
        if (!key.matches("reminder-[0-9a-f]{64}") || !command.keySet().equals(Set.of("expectedConsentVersion"))
                || !(command.get("expectedConsentVersion") instanceof Integer requested) || requested<1) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        LearningHttpPrincipals.require(user, "learning.mastery.write");
        var scope = scope(user);
        var events=new ArrayList<String>();
        for(String target:scope.targets()) {
            String event=scope.outbox().issue(scope.owner(),target,raw->LocalReviewChannel.post(user,"authorization",raw));
            if(event!=null) events.add(event);
        }
        String srs=scope.outbox().issueSrs(scope.owner(),raw->LocalReviewChannel.post(user,"authorization",raw));
        if(srs!=null) events.add(srs);
        int count=0;
        if (!events.isEmpty()) {
            var props=Map.<String,Object>of("bootstrap.servers","127.0.0.1:19092","acks","all","enable.idempotence",true,
                    "max.block.ms",5000,"request.timeout.ms",4000,"delivery.timeout.ms",6000,"linger.ms",1);
            var producer=new KafkaProducer<String,String>(props,new StringSerializer(),new StringSerializer());
            try {
                for (String event:events) {
                    scope.outbox().publish(event,(id,json) -> {
                        try {
                            var receipt=producer.send(new ProducerRecord<>(scope.channel().topic(),0,id,json))
                                    .get(6,TimeUnit.SECONDS);
                            if (receipt.partition()!=0 || !scope.channel().topic().equals(receipt.topic())) throw new IllegalStateException();
                        } catch (Exception ex) {
                            if (ex instanceof InterruptedException) Thread.currentThread().interrupt();
                            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"reminder delivery failed");
                        }
                    });
                    count++;
                }
            } finally { producer.close(Duration.ofSeconds(1)); }
        }
        return Map.of("due",count);
    }

    @PostMapping("/recheck")
    public LocalReviewWire.Eligibility recheck(JwtAuthenticationToken user, @RequestBody LocalReviewWire.Check check) {
        var scope=scope(user);
        return mapper.readValue(scope.outbox().recheckJson(mapper.writeValueAsString(check)),LocalReviewWire.Eligibility.class);
    }
}
