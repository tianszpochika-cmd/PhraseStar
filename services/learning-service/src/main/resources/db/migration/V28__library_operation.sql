-- A bookmark can be removed and later added again. Replaying an older command
-- must return the original receipt without repeating that change of state.
CREATE TABLE learning_library_operation (
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    idempotency_key VARCHAR(192) NOT NULL,
    request_digest CHAR(64) NOT NULL,
    receipt_json JSON NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (tenant_id, principal_id, idempotency_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
