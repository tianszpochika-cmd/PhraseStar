package com.englishflow.notification.localreview;

import static com.englishflow.notification.localreview.LocalReviewWire.*;
import com.englishflow.notification.adapter.jdbc.JdbcNotificationFactStore;
import com.englishflow.notification.domain.*;
import java.time.*;
import java.util.*;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

/** Explicit self refresh for the allowlisted local experiment. No shared
 * topic subscriptions, background task or unverified recipient fields. */
@Service
@Profile("local-real & !prod & !production")
@ConditionalOnProperty(name="local.review.delivery.enabled", havingValue="true")
@ConditionalOnProperty(name="local.review.reminders.enabled", havingValue="true")
public final class LocalReviewRefreshService {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final JdbcNotificationFactStore facts;
    private final String directory;
    @Value("${local.review.srs.enabled:false}")
    private boolean srsEnabled;
    private final JsonMapper json=JsonMapper.builder().enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).build();

    public LocalReviewRefreshService(JdbcTemplate jdbc, TransactionTemplate tx,
            @Value("${LEARNING_REPAIR_CLOCK_DIRECTORY}") String directory) {
        this.jdbc=jdbc;
        this.tx=tx;
        this.directory=directory;
        this.facts=new JdbcNotificationFactStore(jdbc,json);
    }

    record Grant(int version,String decision,boolean includeSrs) {
        boolean permits(String stage) { return !"SRS".equals(stage) || includeSrs; }
    }

    private Grant grant(NotificationPrincipalContext owner, boolean lock) {
        var rows=jdbc.queryForList("""
                SELECT version_no,granted,include_srs FROM notification_local_review_consent
                 WHERE tenant_id=? AND principal_id=? ORDER BY version_no DESC LIMIT 1
                """ + (lock ? " FOR UPDATE" : ""),owner.tenantId(),owner.principalId());
        if (rows.isEmpty()) return new Grant(0,"DECLINED",false);
        var value=rows.getFirst();
        int version=((Number)value.get("version_no")).intValue();
        var allowed=value.get("granted");
        if (!(Boolean.TRUE.equals(allowed) || allowed instanceof Number n && n.intValue()==1)) return new Grant(version,"DECLINED",false);
        var choice=value.get("include_srs");
        boolean includeSrs=srsEnabled && (Boolean.TRUE.equals(choice) || choice instanceof Number n && n.intValue()==1);
        if (lock) jdbc.queryForList("""
                SELECT enabled FROM notification_preference
                 WHERE tenant_id=? AND principal_id=? AND category='REVIEW' AND channel='IN_APP' FOR UPDATE
                """,owner.tenantId(),owner.principalId());
        var pref=facts.findPreference(owner.tenantId(),owner.principalId(),NotificationCategory.REVIEW,NotificationChannel.IN_APP)
                .orElse(null);
        if (pref==null || !pref.enabled() || pref.frequencyPolicy()!=NotificationFrequencyPolicy.IMMEDIATE) {
            return new Grant(version,"DECLINED",false);
        }
        return new Grant(version,pref.dndWindow().contains(LocalTime.now(ZoneId.of("Asia/Shanghai"))) ? "QUIET" : "AUTHORIZED",includeSrs);
    }

    Consent authorize(NotificationPrincipalContext owner, Check check) {
        var channel=LocalReviewChannel.resolve(directory,owner.principalId());
        if (!channel.alias().equals(check.principalId()) || !owner.tenantId().equals(check.tenantId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        var consent=grant(owner,false);
        return new Consent(check.eventId(),check.sourceDigest(),Instant.now(),
                consent.permits(check.verificationStage()) ? consent.decision() : "DECLINED");
    }

    private String eligibility(JwtAuthenticationToken user, LocalReviewChannel channel, Due due) {
        Check request=LocalReviewDelivery.checkFor(due);
        if (!request.principalId().equals(channel.alias())) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        Eligibility reply=json.readValue(LocalReviewChannel.post(user,"recheck",json.writeValueAsString(request)),Eligibility.class);
        if (!reply.eventId().equals(due.eventId()) || !reply.sourceDigest().equals(request.sourceDigest())
                || Duration.between(reply.checkedAt(),Instant.now()).abs().compareTo(Duration.ofSeconds(30))>0
                || Set.of("NOT_DUE","UNAVAILABLE").contains(reply.status())) throw unavailable();
        return reply.status();
    }

    private record Delivery(Due due,String decision) {}

    synchronized Map<String,Object> refresh(NotificationPrincipalContext owner, JwtAuthenticationToken user, String key, int version) {
        var channel=LocalReviewChannel.resolve(directory,owner.principalId());
        var previous=jdbc.queryForList("""
                SELECT consent_version, outcome, item_count FROM notification_local_review_refresh
                 WHERE run_id=? AND tenant_id=? AND principal_id=? AND request_key=?
                """,channel.run(),owner.tenantId(),owner.principalId(),key);
        if (!previous.isEmpty()) {
            var row=previous.getFirst();
            if (((Number)row.get("consent_version")).intValue()!=version) throw conflict();
            return receipt(String.valueOf(row.get("outcome")),((Number)row.get("item_count")).intValue(),true);
        }
        Grant consent=grant(owner,false);
        if (consent.version()!=version) throw conflict();
        Long cursor=jdbc.queryForObject("""
                SELECT COALESCE(MAX(next_offset),0) FROM notification_local_review_refresh
                 WHERE run_id=? AND tenant_id=? AND principal_id=?
                """,Long.class,channel.run(),owner.tenantId(),owner.principalId());
        if (!"AUTHORIZED".equals(consent.decision())) {
            return save(owner,key,consent,channel,cursor,List.of(),0);
        }
        var response=json.readTree(LocalReviewChannel.post(user,"publish",
                json.writeValueAsString(Map.of("expectedConsentVersion",version))));
        if (!response.path("due").isInt() || response.path("due").asInt()<0) throw unavailable();
        int due=response.get("due").asInt();
        var props=Map.<String,Object>of("bootstrap.servers","127.0.0.1:19092","enable.auto.commit",false,
                "auto.offset.reset","none","allow.auto.create.topics",false,"default.api.timeout.ms",6000,
                "group.id","local.phrasestar.inbox."+channel.run()+"."+channel.topic().substring(channel.topic().length()-1));
        var reader=new KafkaConsumer<String,String>(props,new StringDeserializer(),new StringDeserializer());
        try {
            var partition=new TopicPartition(channel.topic(),0);
            reader.assign(List.of(partition));
            long end=reader.endOffsets(List.of(partition)).get(partition);
            if (cursor==null || end<cursor || end-cursor>100) throw unavailable();
            reader.seek(partition,cursor);
            var deliveries=new ArrayList<Delivery>();
            // Retire a daily summary on a confirmed completion/withdrawal,
            // not just when the original Kafka record first arrives. A failed
            // recheck leaves both the delivery decision and cursor unchanged.
            if(consent.includeSrs()) {
                var prior=jdbc.queryForList("""
                        SELECT event_json FROM notification_local_review_delivery
                         WHERE run_id=? AND tenant_id=? AND principal_id=? AND decision='APPLIED'
                           AND notification_id LIKE 'lr-srs-%' ORDER BY updated_at LIMIT 8
                        """,channel.run(),owner.tenantId(),owner.principalId());
                for(var row:prior) {
                    var event=json.readValue(String.valueOf(row.get("event_json")),Due.class);
                    String status=eligibility(user,channel,event);
                    if(!"ACTIVE".equals(status)) deliveries.add(new Delivery(event,status));
                }
            }
            long next=cursor;
            long deadline=System.nanoTime()+Duration.ofSeconds(5).toNanos();
            while (next<end && System.nanoTime()<deadline) {
                for (var raw:reader.poll(Duration.ofMillis(200))) {
                    if (raw.offset()>=end) break;
                    if (!channel.topic().equals(raw.topic()) || raw.partition()!=0 || raw.offset()!=next++) throw unavailable();
                    var event=json.readValue(raw.value(),Due.class);
                    if (!event.aggregateId().equals(raw.key())) throw unavailable();
                    deliveries.add(new Delivery(event,eligibility(user,channel,event)));
                }
            }
            if (next!=end) throw unavailable();
            var receipt=save(owner,key,consent,channel,next,deliveries,due);
            if (next>cursor) reader.commitSync(Map.of(partition,new org.apache.kafka.clients.consumer.OffsetAndMetadata(next)));
            return receipt;
        } catch(org.apache.kafka.common.KafkaException failed) { throw unavailable(); }
        finally { reader.close(Duration.ofSeconds(1)); }
    }

    private Map<String,Object> save(NotificationPrincipalContext owner,String key,Grant consent,
                LocalReviewChannel channel,long cursor,List<Delivery> deliveries,int count) {
        return tx.execute(status -> {
            if (!grant(owner,true).equals(consent)) throw conflict();
            for (var delivery:deliveries) {
                Due event=delivery.due();
                String stage=event.payload().verificationStage();
                String decision=consent.permits(stage) ? delivery.decision() : "DECLINED";
                if ("SRS".equals(stage) && !"ACTIVE".equals(decision)) {
                    jdbc.update("""
                            UPDATE notification_local_review_delivery SET decision=?,updated_at=CURRENT_TIMESTAMP(6)
                             WHERE run_id=? AND tenant_id=? AND principal_id=? AND event_id=? AND decision='APPLIED'
                            """,decision,channel.run(),owner.tenantId(),owner.principalId(),event.eventId());
                }
                if ("STALE".equals(decision)) continue;
                String messageId="ACTIVE".equals(decision) ? ("SRS".equals(stage)?"lr-srs-":"lr-")+event.eventId() : null;
                int inserted=jdbc.update("""
                        INSERT INTO notification_local_review_delivery
                        (run_id,event_id,tenant_id,principal_id,queue_item_id,queue_version,notification_id,event_json,decision,updated_at)
                        VALUES (?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE event_id=event_id
                        """,channel.run(),event.eventId(),owner.tenantId(),owner.principalId(),
                        event.aggregateId(),event.payload().queueVersion(),messageId,json.writeValueAsString(event),
                        messageId==null ? decision : "APPLIED");
                var stored=jdbc.queryForMap("""
                        SELECT event_json,notification_id,decision FROM notification_local_review_delivery
                         WHERE run_id=? AND tenant_id=? AND principal_id=? AND queue_item_id=? AND queue_version=? FOR UPDATE
                        """,channel.run(),owner.tenantId(),owner.principalId(),event.aggregateId(),event.payload().queueVersion());
                if(!event.equals(json.readValue(String.valueOf(stored.get("event_json")),Due.class))) throw conflict();
                if (inserted>0 && messageId!=null && messageId.equals(stored.get("notification_id"))
                        && "APPLIED".equals(stored.get("decision")) && facts.findMessage(owner.tenantId(),owner.principalId(),messageId).isEmpty()) {
                    Instant now=Instant.now();
                    facts.saveMessage(NotificationMessage.trustedTemplate(messageId,owner.tenantId(),owner.principalId(),
                            "learning.review.due",NotificationChannel.IN_APP,"learning.review.due","v1","zh-CN",
                            Map.of("queueItemId",event.aggregateId(),"verificationStage",event.payload().verificationStage()),
                            "v1",1,now,now));
                }
            }
            String outcome="AUTHORIZED".equals(consent.decision()) ? count==0 ? "NO_DUE" : "READY" : consent.decision();
            jdbc.update("""
                    INSERT INTO notification_local_review_refresh
                    (run_id,tenant_id,principal_id,request_key,consent_version,outcome,item_count,next_offset,completed_at)
                    VALUES (?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP(6))
                    """,channel.run(),owner.tenantId(),owner.principalId(),key,consent.version(),outcome,count,cursor);
            return receipt(outcome,count,false);
        });
    }

    /** Re-check on every controlled read and before changing read state. */
    public boolean visible(NotificationPrincipalContext owner, JwtAuthenticationToken user, String messageId) {
        if (!messageId.startsWith("lr-")) return true;
        var channel=LocalReviewChannel.resolve(directory,owner.principalId());
        var consent=grant(owner,false);
        if (!"AUTHORIZED".equals(consent.decision())) return false;
        var rows=jdbc.queryForList("""
                SELECT event_json FROM notification_local_review_delivery
                 WHERE run_id=? AND tenant_id=? AND principal_id=? AND notification_id=? AND decision='APPLIED'
                """,channel.run(),owner.tenantId(),owner.principalId(),messageId);
        if (rows.isEmpty()) return false;
        var event=json.readValue(String.valueOf(rows.getFirst().get("event_json")),Due.class);
        return consent.permits(event.payload().verificationStage()) && "ACTIVE".equals(eligibility(user,channel,event));
    }

    private static Map<String,Object> receipt(String status,int count,boolean replayed) {
        return Map.of("data",Map.of("status",status,"count",count,"replayed",replayed));
    }

    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT,"reminder setting has changed");
    }

    private static ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,"reminder source unavailable");
    }
}
