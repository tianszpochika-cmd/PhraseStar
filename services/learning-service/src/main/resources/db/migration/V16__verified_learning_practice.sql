-- A verified practice round binds one learner target revision to one Assessment
-- session and consumes a durable assessment attempt at most once.
CREATE TABLE learning_verified_practice (
    practice_ref VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    practice_kind VARCHAR(16) NOT NULL,
    target_id VARCHAR(128) NOT NULL,
    target_version BIGINT UNSIGNED NOT NULL,
    content_code VARCHAR(128) NOT NULL,
    content_version_id BIGINT UNSIGNED NOT NULL,
    question_item_id VARCHAR(128) NOT NULL,
    relation_code VARCHAR(80) NULL,
    session_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NULL,
    snapshot_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    attempt_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NULL,
    settlement_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NULL,
    receipt_json JSON NULL,
    settled_at DATETIME(6) NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (practice_ref),
    UNIQUE KEY uq_verified_practice_target (tenant_id, principal_id, practice_kind, target_id, target_version),
    UNIQUE KEY uq_verified_practice_session (session_id),
    UNIQUE KEY uq_verified_practice_attempt (attempt_id),
    UNIQUE KEY uq_verified_practice_key (tenant_id, principal_id, settlement_key),
    CONSTRAINT chk_verified_practice_tenant CHECK (tenant_id = 'platform'),
    CONSTRAINT chk_verified_practice_kind CHECK (practice_kind IN ('TODAY','VOCABULARY','REPAIR'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE b25_learning_srs_state
    ADD COLUMN verified_stage VARCHAR(24) NULL,
    ADD COLUMN verified_repetitions INT UNSIGNED NOT NULL DEFAULT 0,
    ADD COLUMN verified_lapses INT UNSIGNED NOT NULL DEFAULT 0;
