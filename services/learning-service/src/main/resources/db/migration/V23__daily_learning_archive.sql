-- Append-only owner versions. Account erasure is the only delete path.
CREATE TABLE learning_daily_archive (
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    study_day DATE NOT NULL,
    report_version INT UNSIGNED NOT NULL,
    previous_version INT UNSIGNED NULL,
    change_reason VARCHAR(12) NOT NULL,
    request_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    watermark CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    snapshot_json JSON NOT NULL,
    sealed_at DATETIME(6) NOT NULL,
    PRIMARY KEY (tenant_id, principal_id, study_day, report_version),
    UNIQUE KEY uq_daily_archive_request (tenant_id,principal_id,request_key),
    CONSTRAINT chk_daily_archive_tenant CHECK (tenant_id='platform'),
    CONSTRAINT chk_daily_archive_lineage CHECK (
        (report_version = 1 AND previous_version IS NULL AND change_reason = 'SEAL')
        OR (report_version > 1 AND previous_version IS NOT NULL
            AND previous_version+1=report_version AND change_reason='CORRECT'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
