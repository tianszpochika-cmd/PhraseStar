-- L17-05. No operator identities, narrative, business payloads or general audit queries.
CREATE TABLE audit_local_ops_summary (
    job_id CHAR(36) NOT NULL PRIMARY KEY,
    binding_hash CHAR(64) NOT NULL,
    issued_at DATETIME(6) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    report_json VARCHAR(1024) NULL,
    cleared_at DATETIME(6) NULL,
    KEY idx_local_audit_expiry(expires_at,cleared_at),
    CONSTRAINT chk_local_ops_ttl CHECK (expires_at > issued_at AND
      ((report_json IS NULL AND cleared_at IS NOT NULL) OR (report_json IS NOT NULL AND cleared_at IS NULL)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
