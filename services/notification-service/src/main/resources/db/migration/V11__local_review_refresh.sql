CREATE TABLE notification_local_review_refresh (
    run_id CHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    request_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    consent_version INT UNSIGNED NOT NULL,
    outcome VARCHAR(24) NOT NULL,
    item_count INT UNSIGNED NOT NULL,
    next_offset BIGINT UNSIGNED NOT NULL,
    completed_at DATETIME(6) NOT NULL,
    PRIMARY KEY (run_id,tenant_id,principal_id,request_key),
    CONSTRAINT chk_reminder_outcome CHECK (outcome IN ('READY','NO_DUE','DECLINED','QUIET'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
