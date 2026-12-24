package com.englishflow.learning.adapter.jdbc;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.englishflow.learning.domain.IdempotencyKey;
import com.englishflow.learning.domain.LearningTenantScope;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.transaction.support.TransactionCallback;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

/** A missing-key FOR UPDATE takes a gap lock, which deadlocked learners creating plans together. */
class JdbcIdempotencyLookupLockTest {
    @Test
    void firstIdempotencyLookupTakesNoLock() {
        List<String> lookups = new ArrayList<>();
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        when(jdbc.query(contains("learning_runtime_idempotency_record"), any(RowMapper.class), any(Object[].class)))
                .thenAnswer(call -> {
                    lookups.add(call.getArgument(0));
                    return List.of();
                });
        TransactionTemplate transactions = mock(TransactionTemplate.class);
        when(transactions.execute(any())).thenAnswer(
                call -> ((TransactionCallback<?>) call.getArgument(0)).doInTransaction(null));
        JdbcLearningFactStore store = new JdbcLearningFactStore(jdbc, transactions, JsonMapper.builder().build());
        try {
            store.executeIdempotently(new LearningTenantScope("platform", "6dcec28c-5afc-4816-9ed7-3e522d3e10a0", 7L), "plan.create",
                    new IdempotencyKey("ensure-lookup-key-1"), "fingerprint", () -> {
                        throw new IllegalStateException("stop after lookup");
                    });
        } catch (IllegalStateException expected) {
            assertTrue(expected.getMessage().contains("stop after lookup"));
        }
        assertTrue(lookups.size() == 1 && !lookups.getFirst().isBlank());
        assertFalse(lookups.getFirst().contains("FOR UPDATE"));
    }
}
