-- L17-05. Never store messages, user identifiers, export contents or bearer credentials.
CREATE TABLE workflow_local_ops_task (
    job_id CHAR(36) PRIMARY KEY,
    case_id VARCHAR(40) NOT NULL,
    event_id CHAR(36) NOT NULL,
    trace_id CHAR(32) NOT NULL,
    action_kind VARCHAR(12) NOT NULL,
    status VARCHAR(12) NOT NULL,
    maker_hash CHAR(64) NOT NULL,
    reviewer_hash CHAR(64) NULL,
    runner_hash CHAR(64) NULL,
    requested_at DATETIME(6) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    KEY idx_ops_task_opened(requested_at),
    CONSTRAINT chk_ops_role_split CHECK (
        (reviewer_hash IS NULL OR reviewer_hash <> maker_hash)
        AND (runner_hash IS NULL OR (runner_hash <> maker_hash AND runner_hash <> reviewer_hash))),
    CONSTRAINT chk_ops_kind CHECK (action_kind IN ('REPLAY','EXPORT')),
    CONSTRAINT chk_ops_status CHECK (status IN ('REQUESTED','APPROVED','REJECTED','EXECUTED'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- One row models the rehearsal effect, keyed by original event across independent replay runs.
CREATE TABLE workflow_local_ops_effect (
    event_id CHAR(36) PRIMARY KEY,
    trace_id CHAR(32) NOT NULL,
    case_id VARCHAR(40) NOT NULL,
    job_id CHAR(36) NOT NULL,
    applied_at DATETIME(6) NOT NULL,
    compensated_at DATETIME(6) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE workflow_local_ops_command (
    key_hash CHAR(64) PRIMARY KEY,
    fingerprint CHAR(64) NOT NULL,
    action_code VARCHAR(24) NOT NULL,
    actor_hash CHAR(64) NOT NULL,
    job_id CHAR(36) NULL,
    is_duplicate BOOLEAN NOT NULL DEFAULT FALSE,
    recorded_at DATETIME(6) NOT NULL,
    KEY idx_ops_task_actions(job_id,recorded_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
