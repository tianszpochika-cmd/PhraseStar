package com.englishflow.iam.config;

import com.englishflow.iam.domain.*;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.junit.jupiter.api.Assertions.*;

class LocalAcceptanceConsentTest {
    private ConsentPolicyPort policy(String... profiles) {
        var environment = new MockEnvironment().withProperty("iam.local-acceptance-documents", "true");
        environment.setActiveProfiles(profiles);
        return new IamRuntimeConfiguration().consentPolicyPort(environment, new IamServiceProperties(),
                new DefaultListableBeanFactory().getBeanProvider(JdbcTemplate.class), null);
    }

    @Test void bothDevelopmentProfilesAreRequired() {
        for (var profile : new String[] {"test", "local", "local-real", "prod"}) {
            assertTrue(policy(profile).activePublishedDocuments().isEmpty());
        }
        var local = policy("v2", "local-real", "local");
        var docs = local.activePublishedDocuments().orElseThrow();
        assertEquals(3, docs.size());
        for (var doc : docs) {
            var descriptor = doc.descriptor();
            assertEquals(descriptor, local.descriptor(descriptor.type()));
            assertTrue(doc.body().contains("本地验收样例"));
            assertEquals(SecretDigests.sha256Hex(doc.body()), descriptor.documentDigest());
            assertFalse(descriptor.runtimeVerified());
        }
    }
}
