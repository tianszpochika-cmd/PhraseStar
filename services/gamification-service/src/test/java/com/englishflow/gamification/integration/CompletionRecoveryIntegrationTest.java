package com.englishflow.gamification.integration;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.jupiter.api.Assertions.*;
import com.englishflow.gamification.adapter.jdbc.JdbcGamificationFactStore;
import com.englishflow.gamification.adapter.jdbc.JdbcUserTimeZonePort;
import com.englishflow.gamification.application.GamificationApplicationService;
import com.englishflow.gamification.config.GamificationConsumerConfiguration;
import com.englishflow.gamification.config.GamificationServiceConfiguration;
import com.englishflow.gamification.domain.TrustedCompletionEvent;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.CountDownLatch;
import org.apache.kafka.common.config.ConfigResource;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.apache.kafka.clients.admin.*;
import org.apache.kafka.clients.consumer.*;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.core.env.MapPropertySource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

/** L47. This test can run only on the fresh network-none broker created by
 * isolated-mysql-suites. No host topic, application account or shared DB. */
@EnabledIfSystemProperty(named="gamification.recovery.integration", matches="true")
class CompletionRecoveryIntegrationTest {
    private static final String SERVERS = "127.0.0.1:19092";
    private final String run = hexId().substring(0,16);
    private final String source = "local.phrasestar.completion." + run;
    private final String group = source + ".consumer";
    private final String dlq = source + ".dlq";
    private final String subject = "prn_recovery_" + run;
    private final String completion = "practice-" + run + "-fact_" + hexId();
    private final String event = UUID.randomUUID().toString();
    private final String trace = hexId();
    private final Map<String,String> headers = Map.of("eventId",event,"traceId",trace,"eventName","learning.task.completed.v2",
            "dedupeKey",completion,"eventVersion","2","schemaVersion","2.0.0","requestId","req_"+trace);
    private final ObjectMapper mapper = new ObjectMapper();

    private static String hexId() { return UUID.randomUUID().toString().replace("-",""); }
    private static String sha(String text) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(UTF_8)));
    }
    private static String required(String name) {
        String value=System.getenv(name);
        assertTrue(value!=null && !value.isBlank(),name);
        return value;
    }
    private String payload() throws Exception {
        String hash=sha(run), version=TrustedCompletionEvent.RULE_VERSION_V2;
        return mapper.writeValueAsString(Map.ofEntries(Map.entry("completionId",completion),
                Map.entry("subjectRef",subject),Map.entry("taskId",completion),Map.entry("completionVersion","1"),
                Map.entry("taskStatus","COMPLETED"),Map.entry("completionFact","SERVER_SETTLED"),
                Map.entry("completedAt",Instant.now().toString()),Map.entry("rootEventId",event),
                Map.entry("contentPin",Map.of("contentVersionId",1,"contentEpoch",1,"snapshotId","1","snapshotHash",hash)),
                Map.entry("rulePin",Map.of("completionRuleVersion",version,
                        "ruleDigest",sha(version+"|ASSESSED|ONE_ATTEMPT|PINNED|READY|FULL_OR_ZERO"))),
                Map.entry("outcomeDigest",sha(completion+"|aatm_"+run+"|FULL|"+hash))));
    }

    @Test
    @SuppressWarnings("unchecked")
    void realWriteFailsFiveTimesThenTheDeadLetterSettlesOnlyOnce() throws Exception {
        String cluster=required("ISOLATED_GAMIFICATION_CLUSTER");
        assertTrue(cluster.matches("[A-Za-z0-9_-]{22}"));
        try (Admin kafka=Admin.create(Map.of("bootstrap.servers",SERVERS));
             var spring=new AnnotationConfigApplicationContext()) {
            assertEquals(cluster,kafka.describeCluster().clusterId().get(45,TimeUnit.SECONDS));
            assertTrue(kafka.listTopics().names().get(15,TimeUnit.SECONDS).isEmpty());
            kafka.createTopics(List.of(new NewTopic(source,1,(short)1),new NewTopic(dlq,1,(short)1)))
                    .all().get(30,TimeUnit.SECONDS);
            String url=required("GAMIFICATION_RECOVERY_TEST_ADMIN_URL");
            assertEquals("jdbc:mysql://127.0.0.1:13306/",url);
            String user=required("GAMIFICATION_RECOVERY_TEST_ADMIN_USER");
            String password=required("GAMIFICATION_RECOVERY_TEST_ADMIN_PASSWORD");
            String schema="gamification_recovery_test_"+run;
            new JdbcTemplate(new DriverManagerDataSource(url,user,password)).execute(
                    "CREATE DATABASE "+schema+" CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
            var db=new DriverManagerDataSource(url+schema+"?serverTimezone=UTC&useSSL=false&allowPublicKeyRetrieval=true",user,password);
            var jdbc=new JdbcTemplate(db);
            assertEquals(schema,jdbc.queryForObject("SELECT DATABASE()",String.class));
            assertTrue(Flyway.configure().dataSource(db).locations("classpath:db/migration").load().migrate().success);
            // Fail at the last write of the transaction, after both ledgers. A real
            // MySQL transaction rollback must remove every partial effect.
            jdbc.execute("CREATE TRIGGER recovery_fault BEFORE INSERT ON reward_grant FOR EACH ROW "
                    +"SIGNAL SQLSTATE '40001' SET MYSQL_ERRNO=1213,MESSAGE_TEXT='isolated recovery test'");
            spring.getEnvironment().getPropertySources().addFirst(new MapPropertySource("isolated",Map.of(
                    "gamification.events.consumer.enabled","true","gamification.events.consumer.topic",source,
                    "gamification.events.consumer.group-id",group,"gamification.events.consumer.dlq-topic",dlq,
                    "gamification.events.consumer.bootstrap-servers",SERVERS,"GAMIFICATION_LOCAL_COMPLETION_OWNER",sha(subject))));
            spring.registerBean(JdbcGamificationFactStore.class,()->new JdbcGamificationFactStore(jdbc,
                    new TransactionTemplate(new DataSourceTransactionManager(db)),mapper));
            spring.registerBean(JdbcUserTimeZonePort.class,()->new JdbcUserTimeZonePort(jdbc,ZoneId.of("Asia/Shanghai")));
            spring.register(GamificationServiceConfiguration.class,GamificationConsumerConfiguration.class);
            spring.refresh();
            KafkaTemplate<String,String> sender=spring.getBean(KafkaTemplate.class);
            String body=payload();
            var record=new ProducerRecord<String,String>(source,completion,body);
            headers.forEach((key,value)->record.headers().add(key,value.getBytes(UTF_8)));
            record.headers().add("private-test","omit".getBytes(UTF_8));
            sender.send(record).get(15,TimeUnit.SECONDS);
            awaitOffset(kafka,1);
            assertCounts(jdbc,0);
            var failed=readFailure(0);
            assertEquals(body,failed.value());
            assertEquals(completion,failed.key());
            headers.forEach((key,value)->assertEquals(value,header(failed,key)));
            assertEquals(completion,header(failed,"aggregateId"));
            assertEquals(group,header(failed,"consumerGroup"));
            assertEquals("5",header(failed,"attempt"));
            assertEquals("AWAITING_OPERATOR",header(failed,"recoveryState"));
            assertEquals(source,header(failed,"originalTopic"));
            assertFalse(header(failed,"failureCode").isBlank());
            assertNotNull(Instant.parse(header(failed,"failedAt")));
            assertNull(failed.headers().lastHeader("private-test"));
            jdbc.execute("DROP TRIGGER recovery_fault");
            // Operator approval is covered separately by the workflow UI. The only
            // replay input here is this test's single, verified, immutable record.
            String replayRunId=hexId();
            for(int i=0;i<2;i++) {
                var replay=new ProducerRecord<String,String>(source,failed.key(),failed.value());
                headers.keySet().forEach(name->replay.headers().add(name,failed.headers().lastHeader(name).value()));
                replay.headers().add("replayRunId",replayRunId.getBytes(UTF_8));
                sender.send(replay).get(15,TimeUnit.SECONDS);
                awaitOffset(kafka,2+i);
                assertCounts(jdbc,1);
                assertEquals(15L,spring.getBean(GamificationApplicationService.class).summary(subject).xp());
                assertEquals(1L,jdbc.queryForObject("SELECT SUM(delta) FROM coin_ledger",Long.class));
            }
            var tp=new TopicPartition(dlq,0);
            assertEquals(1,kafka.listOffsets(Map.of(tp,OffsetSpec.latest())).all().get(10,TimeUnit.SECONDS).get(tp).offset());
            verifyRejectedDeadLetter(kafka,spring,sender,jdbc);
        }
    }

    private void verifyRejectedDeadLetter(Admin kafka,AnnotationConfigApplicationContext spring,
            KafkaTemplate<String,String> sender,JdbcTemplate jdbc) throws Exception {
        var handler=spring.getBean(DefaultErrorHandler.class);
        assertFalse(handler.isAckAfterHandle());
        var failed=new CountDownLatch(1);
        handler.setRetryListeners((record,ex,delivery)->{
            if (source.equals(record.topic()) && record.offset()==3L) failed.countDown();
        });
        var config=new ConfigResource(ConfigResource.Type.TOPIC,dlq);
        var limit=new AlterConfigOp(new ConfigEntry("max.message.bytes","128"),AlterConfigOp.OpType.SET);
        kafka.incrementalAlterConfigs(Map.of(config,List.of(limit))).all().get(15,TimeUnit.SECONDS);
        var current=kafka.describeConfigs(List.of(config)).all().get(10,TimeUnit.SECONDS);
        assertEquals("128",current.get(config).get("max.message.bytes").value());
        // Keep the source healthy while the destination refuses a malformed
        // event. The consumer must not skip the record or copy raw headers.
        var bad=new ProducerRecord<String,String>(source,completion,"invalid-"+"a".repeat(2048));
        headers.forEach((name,value)->bad.headers().add(name,value.getBytes(UTF_8)));
        bad.headers().add("private-test","omit".getBytes(UTF_8));
        sender.send(bad).get(15,TimeUnit.SECONDS);
        assertTrue(failed.await(20,TimeUnit.SECONDS),"the broker must actually refuse the DLQ send");
        var offsets=kafka.listConsumerGroupOffsets(group).partitionsToOffsetAndMetadata().get(10,TimeUnit.SECONDS);
        assertEquals(3,offsets.get(new TopicPartition(source,0)).offset());
        var dest=new TopicPartition(dlq,0);
        assertEquals(1,kafka.listOffsets(Map.of(dest,OffsetSpec.latest())).all().get(10,TimeUnit.SECONDS).get(dest).offset());
        var restore=new AlterConfigOp(new ConfigEntry("max.message.bytes",null),AlterConfigOp.OpType.DELETE);
        kafka.incrementalAlterConfigs(Map.of(config,List.of(restore))).all().get(15,TimeUnit.SECONDS);
        awaitOffset(kafka,4);
        var recovered=readFailure(1);
        assertEquals(bad.value(),recovered.value());
        assertEquals("1",header(recovered,"attempt"));
        assertEquals(group,header(recovered,"consumerGroup"));
        assertEquals("AWAITING_OPERATOR",header(recovered,"recoveryState"));
        headers.forEach((name,value)->assertEquals(value,header(recovered,name)));
        assertNull(recovered.headers().lastHeader("private-test"));
        assertEquals(2,kafka.listOffsets(Map.of(dest,OffsetSpec.latest())).all().get(10,TimeUnit.SECONDS).get(dest).offset());
        assertCounts(jdbc,1);
    }

    private static void assertCounts(JdbcTemplate jdbc,int expected) {
        for(String table:List.of("xp_ledger","coin_ledger","gamification_active_date","gamification_season_fact",
                "gamification_event_record","gamification_idempotency_record","reward_grant")) {
            assertEquals(expected,jdbc.queryForObject("SELECT COUNT(*) FROM "+table,Integer.class),table);
        }
    }
    private static String header(ConsumerRecord<String,String> record,String key) {
        var header=record.headers().lastHeader(key);
        assertNotNull(header,key);
        return new String(header.value(),UTF_8);
    }
    private ConsumerRecord<String,String> readFailure(long offset) {
        try(var reader=new KafkaConsumer<String,String>(Map.of("bootstrap.servers",SERVERS,"enable.auto.commit",false),
                new StringDeserializer(),new StringDeserializer())) {
            var part=new TopicPartition(dlq,0);
            reader.assign(List.of(part));
            reader.seek(part,offset);
            var records=reader.poll(Duration.ofSeconds(15));
            assertEquals(1,records.count());
            return records.iterator().next();
        }
    }
    private void awaitOffset(Admin admin,long expected) throws Exception {
        long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(75);
        while(System.nanoTime()<end) {
            var committed=admin.listConsumerGroupOffsets(group).partitionsToOffsetAndMetadata().get(10,TimeUnit.SECONDS)
                    .get(new TopicPartition(source,0));
            if(committed!=null && committed.offset()>=expected) {
                assertEquals(expected,committed.offset());
                return;
            }
            Thread.sleep(250);
        }
        fail("Listener did not commit the expected offset "+expected);
    }
}
