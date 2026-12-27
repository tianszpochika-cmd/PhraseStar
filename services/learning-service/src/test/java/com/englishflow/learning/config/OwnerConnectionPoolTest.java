package com.englishflow.learning.config;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class OwnerConnectionPoolTest {
    @Test
    void ownerRequiresConfigurationAndUsesBoundedReusableConnections() {
        var runtime = new LearningRuntimeConfiguration();
        var config = new LearningPersistenceProperties();
        assertThrows(IllegalStateException.class, () -> runtime.learningDataSource(config));
        var owner = config;
        owner.setJdbcUrl("jdbc:mysql://127.0.0.1:13306/learning_service");
        owner.setUsername("fixture");
        owner.setPassword("");
        var pool = runtime.learningDataSource(config);
        try (pool) {
            assertEquals("learning-owner-jdbc", pool.getPoolName());
            assertEquals(1, pool.getMinimumIdle());
            assertEquals(8, pool.getMaximumPoolSize());
            assertEquals(10_000, pool.getConnectionTimeout());
            assertEquals(owner.getJdbcUrl(), pool.getJdbcUrl());
            assertTrue(pool.isAutoCommit());
        }
        assertTrue(pool.isClosed());
    }
}
