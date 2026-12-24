package com.englishflow.media.privacy;

import java.time.Clock;

import com.englishflow.media.adapter.objectstore.MinioObjectStorePort;
import com.englishflow.media.config.MediaServiceProperties;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

/** Only the database-backed profile keeps anything that could expire. */
@Configuration(proxyBeanMethods = false)
@Profile("local-real")
@EnableScheduling
public class RecordingRetentionConfiguration {

    @Bean
    RecordingRetention recordingRetention(JdbcTemplate jdbc, MediaServiceProperties media,
            @Value("${media-recording-retention.days:7}") int days) {
        RecordingRetention.ObjectRemoval objects = media.isObjectStoreEnabled()
                ? new MinioObjectStorePort(media.getObjectStoreEndpoint(), media.getObjectStorePublicEndpoint(),
                        media.getObjectStoreAccessKey(), media.getObjectStoreSecretKey(), media.getObjectStoreRegion())::remove
                : (bucket, key) -> { throw new IllegalStateException("object store is not configured"); };
        return new RecordingRetention(jdbc, objects, Clock.systemUTC(), days);
    }

    @Bean
    Worker recordingRetentionWorker(RecordingRetention retention) { return new Worker(retention); }

    static final class Worker {
        private final RecordingRetention retention;
        Worker(RecordingRetention retention) { this.retention = retention; }
        @Scheduled(initialDelayString = "PT1M", fixedDelayString = "${media-recording-retention.poll-interval:PT1H}")
        void run() { retention.removeExpired(); }
    }
}
