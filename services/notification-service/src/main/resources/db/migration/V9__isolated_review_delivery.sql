-- ADR-0037. The synthetic-only consumer has its own receipts and no default route.
CREATE TABLE notification_local_review_delivery (
    run_id CHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    event_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    queue_item_id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    queue_version INT UNSIGNED NOT NULL,
    notification_id VARCHAR(160) NULL,
    event_json JSON NOT NULL,
    decision VARCHAR(32) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    PRIMARY KEY (run_id,event_id),
    UNIQUE KEY uk_local_delivery_version (run_id,tenant_id,principal_id,queue_item_id,queue_version),
    UNIQUE KEY uk_local_delivery_message (run_id,notification_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
