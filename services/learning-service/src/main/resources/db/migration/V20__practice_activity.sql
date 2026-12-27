-- R1-060…069 / BC-065. Immutable owner decisions, including zero-credit interruptions.
-- No client timestamp, client duration, device identifier or answer is stored.
CREATE TABLE learning_practice_signal (
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    practice_ref VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    stream_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    seq_no INT UNSIGNED NOT NULL,
    request_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    signal_kind VARCHAR(16) NOT NULL,
    accepted_ms BIGINT NOT NULL,
    interaction_ms BIGINT NULL,
    credited_seconds INT UNSIGNED NOT NULL,
    policy_version VARCHAR(32) NOT NULL,
    PRIMARY KEY (tenant_id, principal_id, practice_ref, stream_id, seq_no),
    UNIQUE KEY uq_signal_receipt (tenant_id, principal_id, request_key),
    KEY ix_signal_period (tenant_id, principal_id, accepted_ms),
    CONSTRAINT chk_signal_tenant CHECK (tenant_id='platform'),
    CONSTRAINT chk_signal_credit CHECK (credited_seconds <= 15),
    CONSTRAINT chk_signal_kind CHECK (signal_kind IN ('INTERACTION','HEARTBEAT','BLUR','PAUSE','OFFLINE','STOP'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
