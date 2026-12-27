package com.englishflow.iam.config;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class OwnerConnectionPoolTest {
    @Test
    void ownerRequiresConfigurationAndUsesBoundedReusableConnections() {
        var runtime = new IamRuntimeConfiguration();
        var config = new IamServiceProperties();
        assertThrows(IllegalStateException.class, () -> runtime.iamDataSource(config));
        var owner = config.getPersistence();
        owner.setJdbcUrl("jdbc:mysql://127.0.0.1:13306/iam_service");
        owner.setUsername("fixture");
        owner.setPassword("");
        var pool = runtime.iamDataSource(config);
        try (pool) {
            assertEquals("iam-owner-jdbc", pool.getPoolName());
            assertEquals(1, pool.getMinimumIdle());
            assertEquals(8, pool.getMaximumPoolSize());
            assertEquals(10_000, pool.getConnectionTimeout());
            assertEquals(owner.getJdbcUrl(), pool.getJdbcUrl());
            assertTrue(pool.isAutoCommit());
        }
        assertTrue(pool.isClosed());
    }
}
