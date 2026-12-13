package com.englishflow.learning.integration;

import java.util.Map;
import org.apache.kafka.clients.consumer.ConsumerConfig;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.kafka.annotation.EnableKafka;
import org.springframework.kafka.config.ConcurrentKafkaListenerContainerFactory;
import org.springframework.kafka.core.DefaultKafkaConsumerFactory;
import org.springframework.kafka.listener.ContainerProperties;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.util.backoff.FixedBackOff;

/** Opt in only on an ACL-protected assessment topic, after provisioning the Learning schema.
 * No consumer or automatic historical replay is started by default. */
@Configuration(proxyBeanMethods = false)
@EnableKafka
@ConditionalOnProperty(name = "learning.events.assessment.enabled", havingValue = "true")
class AssessmentDeliveryConfiguration {
    @Bean
    ConcurrentKafkaListenerContainerFactory<String, String> assessmentInboxFactory(JdbcTemplate jdbc,
            @Value("${learning.events.assessment.bootstrap-servers}") String brokers,
            @Value("${learning.events.assessment.start-position:latest}") String position) {
        var factory = new ConcurrentKafkaListenerContainerFactory<String, String>();
        factory.setConsumerFactory(new DefaultKafkaConsumerFactory<>(Map.of(
                ConsumerConfig.BOOTSTRAP_SERVERS_CONFIG, brokers,
                ConsumerConfig.KEY_DESERIALIZER_CLASS_CONFIG, StringDeserializer.class,
                ConsumerConfig.VALUE_DESERIALIZER_CLASS_CONFIG, StringDeserializer.class,
                ConsumerConfig.AUTO_OFFSET_RESET_CONFIG, position,
                ConsumerConfig.ENABLE_AUTO_COMMIT_CONFIG, false,
                ConsumerConfig.ALLOW_AUTO_CREATE_TOPICS_CONFIG, false,
                ConsumerConfig.ISOLATION_LEVEL_CONFIG, "read_committed",
                ConsumerConfig.MAX_POLL_RECORDS_CONFIG, 10)));
        factory.getContainerProperties().setAckMode(ContainerProperties.AckMode.RECORD);
        factory.setCommonErrorHandler(new DefaultErrorHandler((record, error) -> jdbc.update("""
                INSERT INTO learning_assessment_delivery_failure (source_partition, source_offset, reason_code)
                VALUES (?, ?, 'ASSESSMENT_DELIVERY_REJECTED')
                ON DUPLICATE KEY UPDATE reason_code = VALUES(reason_code)
                """, record.partition(), record.offset()), new FixedBackOff(1000, 3)));
        return factory;
    }
}
