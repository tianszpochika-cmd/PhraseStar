-- Consent for local review reminders only; no updates to global IN_APP grants.
CREATE TABLE notification_local_review_consent (
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    version_no INT UNSIGNED NOT NULL,
    granted BOOLEAN NOT NULL,
    request_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    accepted_at DATETIME(6) NOT NULL,
    PRIMARY KEY (tenant_id,principal_id,version_no),
    UNIQUE KEY uq_local_review_choice (tenant_id,principal_id,request_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
