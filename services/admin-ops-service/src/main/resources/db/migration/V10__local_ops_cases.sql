-- L17-05. Synthetic sample isolation belongs to admin-ops, never to an IAM account.
CREATE TABLE local_ops_case (
    case_id VARCHAR(40) PRIMARY KEY,
    event_id CHAR(36) NOT NULL UNIQUE,
    trace_id CHAR(32) NOT NULL,
    stage_no INT NOT NULL,
    isolated_at DATETIME(6) NULL,
    opened_at DATETIME(6) NOT NULL,
    KEY idx_local_ops_opened(opened_at),
    CONSTRAINT chk_ops_stage CHECK (stage_no BETWEEN 1 AND 5 AND
        ((stage_no < 3 AND isolated_at IS NULL) OR (stage_no >= 3 AND isolated_at IS NOT NULL)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE local_ops_write (
    key_hash CHAR(64) PRIMARY KEY,
    operation VARCHAR(16) NOT NULL,
    case_id VARCHAR(40) NULL,
    applied_at DATETIME(6) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
