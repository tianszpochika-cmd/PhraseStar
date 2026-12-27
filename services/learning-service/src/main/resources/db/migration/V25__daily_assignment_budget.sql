-- Version-pinned, owner-scoped estimates. Never infer elapsed time from this table.
CREATE TABLE learning_daily_assignment (
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    plan_id VARCHAR(64) NOT NULL,
    plan_version BIGINT UNSIGNED NOT NULL,
    study_day DATE NOT NULL,
    policy_version VARCHAR(64) NOT NULL,
    snapshot_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    snapshot_json MEDIUMTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    created_at DATETIME(6) NOT NULL,
    PRIMARY KEY (tenant_id, principal_id, plan_id, plan_version, study_day, policy_version),
    CONSTRAINT chk_daily_assignment_tenant CHECK (tenant_id='platform'),
    CONSTRAINT chk_daily_assignment_json CHECK (JSON_VALID(snapshot_json))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
