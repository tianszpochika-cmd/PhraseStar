// ADR-0037 isolated integration harness. There is no application registration.
import com.englishflow.learning.localreview.LocalReviewOutbox;
import com.englishflow.notification.localreview.LocalReviewDelivery;
import com.englishflow.notification.adapter.jdbc.*;
import com.englishflow.notification.adapter.memory.InMemoryDeliveryTransport;
import com.englishflow.notification.adapter.memory.InMemoryNotificationIdGenerator;
import com.englishflow.notification.application.NotificationApplicationService;
import com.englishflow.notification.application.TrustedEventApplicationService;
import com.englishflow.notification.domain.*;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.apache.kafka.common.serialization.StringSerializer;
import org.flywaydb.core.Flyway;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

class LocalReviewExperiment {
    static final String RUN = System.getenv("LOCAL_REVIEW_RUN");
    static final String BROKER = "127.0.0.1:19092";
    static final String TOPIC = "local.phrasestar.review." + RUN;
    static final String GROUP = "local.phrasestar.notify." + RUN;
    static final String TENANT = "platform";
    static final String OWNER = UUID.randomUUID().toString();
    static final String OTHER = UUID.randomUUID().toString();
    static final Clock CLOCK = Clock.fixed(Instant.parse("2026-12-26T05:00:00Z"), ZoneOffset.UTC);
    static final ObjectMapper JSON = new ObjectMapper();
    static final Set<String> SYNTHETIC = Set.of(OWNER,OTHER);

    record Store(JdbcTemplate jdbc, TransactionTemplate tx) {}

    static Store fresh(String domain) {
        String schema = domain + "_review_test_" + RUN;
        String user = System.getenv("LOCAL_REVIEW_" + domain.toUpperCase(Locale.ROOT) + "_USER");
        String secret = System.getenv("LOCAL_REVIEW_" + domain.toUpperCase(Locale.ROOT) + "_PASSWORD");
        var ds = new DriverManagerDataSource("jdbc:mysql://127.0.0.1:13306/" + schema
                + "?serverTimezone=UTC&useSSL=false&allowPublicKeyRetrieval=true",user,secret);
        var jdbc = new JdbcTemplate(ds);
        require(schema.equals(jdbc.queryForObject("SELECT DATABASE()",String.class)), "wrong schema");
        require(jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=?",
                Integer.class,schema)==0,"a fresh schema is mandatory");
        var flyway = Flyway.configure().dataSource(ds).schemas(schema).createSchemas(false)
                .locations("filesystem:services/" + domain + "-service/src/main/resources/db/migration").load();
        require(flyway.migrate().success && flyway.migrate().migrationsExecuted == 0, "migrations");
        return new Store(jdbc,new TransactionTemplate(new DataSourceTransactionManager(ds)));
    }

    static void require(boolean ok, String code) {
        if (!ok) throw new AssertionError(code);
    }

    static void rejected(Runnable task) {
        try { task.run(); } catch (RuntimeException expected) { return; }
        throw new AssertionError("negative case was accepted");
    }

    static void repair(Store store, int target, int revision, Instant due, boolean completed) {
        String stage = revision == 2 ? "D7" : "D1";
        var state = new LinkedHashMap<String,Object>();
        state.put("version",revision+1);
        state.put("stage",stage);
        state.put("state",completed ? "MASTERED" : "DELAY_VERIFY_" + stage);
        if (!completed) state.put("due", Map.of("dueAt",due.toString()));
        var context = Map.of("sourceQuestionId",String.valueOf(target),"contentVersionId",74001,
                "variantCatalogDigest","d".repeat(64));
        var outcome = Map.of("policy","P1_MISTAKE_REPAIR_V1","progress",state);
        String marker = UUID.randomUUID().toString().replace("-", "");
        store.jdbc.update("""
                INSERT INTO learning_verified_practice
                  (practice_ref,tenant_id,principal_id,practice_kind,target_id,target_version,content_code,
                   content_version_id,question_item_id,attempt_id,receipt_json,settled_at,repair_context_json,repair_outcome_json)
                VALUES (?,?,?,'REPAIR',?,?,'lab.practice.notification',74001,?,?,'{"status":"PASSED","scoreBucket":"FULL"}',?,?,?)
                ""","fact_"+marker,TENANT,OWNER,String.valueOf(target),revision,String.valueOf(target+1),
                "aatm_"+marker,Timestamp.from(due.minus(Duration.ofDays(1))),JSON.writeValueAsString(context),
                JSON.writeValueAsString(outcome));
    }

    static LocalReviewDelivery delivery(Store store) {
        var facts = new JdbcNotificationFactStore(store.jdbc, JSON);
        var consents = new JdbcNotificationConsentStore(store.jdbc);
        var workflow = new JdbcWorkflowPort(store.jdbc);
        var outbox = new JdbcNotificationOutboxEventPort(store.jdbc, JSON);
        var ids = new InMemoryNotificationIdGenerator();
        var access = new NotificationAccessPolicy();
        var audit = new JdbcNotificationAuditEventStore(store.jdbc, JSON);
        var service = new NotificationApplicationService(facts,workflow,new InMemoryDeliveryTransport(),outbox,
                ids,access,CLOCK,5,Duration.ofSeconds(1),audit,consents);
        var events = new TrustedEventApplicationService(service,facts,new JdbcTrustedEventReceiptStore(store.jdbc),
                consents,LocalReviewDelivery.allowlist(),access,outbox,audit,ids,workflow,CLOCK);
        return new LocalReviewDelivery(store.jdbc, store.tx, RUN, SYNTHETIC, events, CLOCK);
    }

    static void consent(Store store, boolean grant) {
        new JdbcNotificationConsentStore(store.jdbc).saveConsent(TENANT,OWNER,NotificationChannel.IN_APP,grant,
                "synthetic-local-review", UUID.randomUUID().toString(), CLOCK.instant());
    }

    static void preference(Store store, int version, boolean enabled, String from, String to) {
        var pref = new NotificationPreference(TENANT,OWNER,NotificationCategory.REVIEW,NotificationChannel.IN_APP,
                enabled,"zh-CN",1,NotificationDndWindow.parse(from,to),NotificationFrequencyPolicy.IMMEDIATE,
                version,CLOCK.instant());
        require(new JdbcNotificationFactStore(store.jdbc,JSON).compareAndSetPreference(pref,version-1),"preference CAS");
    }

    static int count(Store store, String table) {
        return store.jdbc.queryForObject("SELECT COUNT(*) FROM " + table, Integer.class);
    }

    public static void main(String[] args) {
        require(RUN != null && RUN.matches("[a-f0-9]{16}") && args.length==0, "invalid run");
        Store learning = fresh("learning");
        Store notification = fresh("notification");
        var availability = new AtomicReference<>(LocalReviewOutbox.Access.ACTIVE);
        var outbox = new LocalReviewOutbox(learning.jdbc, learning.tx, RUN, SYNTHETIC,
                (owner,code,version,source,digest) -> availability.get(), CLOCK);
        var inbox = delivery(notification);
        var actor = new NotificationPrincipalContext(TENANT,"svc.notification-service","local-review",
                Set.of("service"),Set.of("notification.event.consume"));
        var learner = new NotificationPrincipalContext(TENANT,OWNER,"test",Set.of("learner"),Set.of("notification.read"));
        var other = new NotificationPrincipalContext(TENANT,OTHER,"test",Set.of("learner"),Set.of("notification.read"));
        Function<String,String> authorize = inbox::authorizationJson;
        Function<String,String> verify = outbox::recheckJson;
        Instant now = CLOCK.instant();
        repair(learning,101,1,now.minusSeconds(10),false);
        repair(learning,201,1,now.plusSeconds(1),false);
        require(outbox.issue(OWNER,"101",authorize)==null,"missing consent");
        consent(notification,true);
        require(outbox.issue(OWNER,"101",authorize)==null,"missing preference");
        preference(notification,1,false,"00:00","00:00");
        require(outbox.issue(OWNER,"101",authorize)==null,"disabled preference");
        preference(notification,2,true,"12:00","14:00");
        require(outbox.issue(OWNER,"101",authorize)==null,"quiet hours");
        preference(notification,3,true,"23:00","07:00");
        require(outbox.issue(OWNER,"201",authorize)==null,"future reminder");
        require(outbox.issue(OTHER,"101",authorize)==null,"foreign target");
        require(count(learning,"learning_local_review_outbox")==0,"ineligible rows were written");
        String id = outbox.issue(OWNER,"101",authorize);
        require(id!=null && id.equals(outbox.issue(OWNER,"101",authorize)),"source replay");
        String[] ids = new String[4];
        ids[0] = id;
        for (int i=1;i<4;i++) {
            int target=301+i;
            repair(learning,target,i==3 ? 2 : 1,now.minusSeconds(60),false);
            ids[i] = outbox.issue(OWNER,String.valueOf(target),authorize);
        }
        rejected(() -> outbox.publish(id,(key,value) -> { throw new IllegalStateException("synthetic failed broker ack"); }));
        require(count(learning,"learning_local_review_outbox")==4,"outbox duplicate");
        try (var producer = new KafkaProducer<String,String>(Map.of("bootstrap.servers",BROKER,
                "acks","all","enable.idempotence",true,"max.block.ms",15000),new StringSerializer(),new StringSerializer());
             var consumer = new KafkaConsumer<String,String>(Map.of("bootstrap.servers",BROKER,
                "group.id",GROUP,"enable.auto.commit",false,"allow.auto.create.topics",false,
                "auto.offset.reset","none","default.api.timeout.ms",20000),new StringDeserializer(),new StringDeserializer())) {
            var partition = new TopicPartition(TOPIC,0);
            var partitions = List.of(partition);
            consumer.assign(partitions);
            require(consumer.endOffsets(partitions).get(partition)==0L, "expected a new empty isolated topic");
            consumer.seek(partition,0);
            for (String event : ids) require(outbox.publish(event,(key,value) -> {
                try {
                    var metadata = producer.send(new ProducerRecord<>(TOPIC,0,key,value)).get(15,TimeUnit.SECONDS);
                    require(metadata.topic().equals(TOPIC) && metadata.partition()==0,"unexpected topic");
                } catch (Exception failed) { throw new IllegalStateException("broker acknowledgement failed",failed); }
            }),"publish failed");
            require(!outbox.publish(id,(k,v) -> { throw new AssertionError("republished"); }), "republished source");
            var records = new ArrayList<String>();
            long deadline = System.nanoTime() + Duration.ofSeconds(20).toNanos();
            while (records.size()<ids.length && System.nanoTime()<deadline) {
                for (var record : consumer.poll(Duration.ofMillis(500))) {
                    require(record.topic().equals(TOPIC) && record.offset()==records.size(),"wrong transport");
                    records.add(record.value());
                }
            }
            require(records.size()==4,"missing records");
            String first = records.getFirst();
            rejected(() -> inbox.consume(learner,first,verify));
            rejected(() -> inbox.consume(actor, first.replaceFirst("}$",",\"answer\":\"invalid\"}"),verify));
            require("STALE".equals(inbox.consume(actor,first.replace("\"D1\"","\"D7\""),verify)), "unbound payload accepted");
            availability.set(LocalReviewOutbox.Access.UNAVAILABLE);
            rejected(() -> inbox.consume(actor,first,verify));
            availability.set(LocalReviewOutbox.Access.ACTIVE);
            notification.tx.executeWithoutResult(status -> {
                require("APPLIED".equals(inbox.consume(actor,first,verify)), "initial consumer decision");
                status.setRollbackOnly();
            });
            require(count(notification,"notification_message")==0
                    && count(notification,"notification_local_review_delivery")==0
                    && count(notification,"notification_trusted_event_receipt")==0,"rollback leaked facts");
            require("APPLIED".equals(inbox.consume(actor,first,verify)), "accept retry");
            require("DUPLICATE".equals(inbox.consume(actor,first,verify)), "consumer replay");
            require(inbox.visible(other,id,verify).isEmpty(),"cross-owner message");
            require(inbox.visible(learner,id,verify).orElseThrow().templateOnly(),"template-only message");
            consent(notification,false);
            require(inbox.visible(learner,id,verify).isEmpty(),"revoked message visible");
            require("DECLINED".equals(inbox.consume(actor,records.get(1),verify)),"revocation before delivery");
            consent(notification,true);
            require(inbox.visible(learner,id,verify).isEmpty(),"resurrected message");
            availability.set(LocalReviewOutbox.Access.WITHDRAWN);
            require("WITHDRAWN".equals(inbox.consume(actor,records.get(2),verify)),"withdrawal before delivery");
            availability.set(LocalReviewOutbox.Access.ACTIVE);
            repair(learning,304,3,now,true);
            require("STALE".equals(inbox.consume(actor,records.get(3),verify)),"old revision after completion");
            consumer.commitSync();
            require(consumer.committed(Set.of(partition)).get(partition).offset()==4L, "consumer checkpoint missing");
            consumer.seek(partition,0L);
            int replays=0;
            deadline=System.nanoTime()+Duration.ofSeconds(10).toNanos();
            while(replays<4 && System.nanoTime()<deadline) {
                for(var record : consumer.poll(Duration.ofMillis(500))) {
                    String decision=inbox.consume(actor,record.value(),verify);
                    require(Set.of("DUPLICATE","STALE").contains(decision),"replay created a side effect");
                    replays++;
                }
            }
            require(replays==4 && count(notification,"notification_message")==1,"wrong delivery count");
            consumer.commitSync();
            System.out.println("REVIEW_OK run="+RUN+" kafka=4 replay=4 messages=1 visibleAfterRevoke=0 rollback=ok");
        }
    }
}
