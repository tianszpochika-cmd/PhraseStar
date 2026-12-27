-- ADR-0037, intentionally separate from both shared relay tables. No backfill.
CREATE TABLE learning_local_review_outbox (
    run_id CHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    event_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    practice_ref VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    queue_item_id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    queue_version INT UNSIGNED NOT NULL,
    event_json JSON NOT NULL,
    status VARCHAR(16) NOT NULL,
    created_at DATETIME(6) NOT NULL,
    published_at DATETIME(6) NULL,
    PRIMARY KEY (run_id,event_id),
    UNIQUE KEY uk_local_due_version (run_id,tenant_id,principal_id,queue_item_id,queue_version),
    CONSTRAINT chk_local_due_status CHECK (status IN ('PENDING','PUBLISHED','CANCELLED'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
