-- L14 local synthetic exercises. No raw dictation, writing, audio, identity input or client score is retained.
CREATE TABLE assessment_local_skill_state (
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    revision BIGINT NOT NULL DEFAULT 0,
    checkpoint_unlocked BOOLEAN NOT NULL DEFAULT FALSE,
    attempt_id VARCHAR(64) NULL,
    paper VARCHAR(24) NULL,
    material_digest CHAR(64) NULL,
    deadline_ms BIGINT NULL,
    paused_remaining_ms INT NULL,
    selections VARCHAR(64) NULL,
    PRIMARY KEY (tenant_id, principal_id),
    KEY idx_local_skills_deadline (deadline_ms),
    CONSTRAINT chk_local_skills_active CHECK (
        (attempt_id IS NULL AND deadline_ms IS NULL AND paused_remaining_ms IS NULL AND paper IS NULL
            AND selections IS NULL AND material_digest IS NULL)
        OR (attempt_id IS NOT NULL AND paper IS NOT NULL AND material_digest IS NOT NULL AND selections IS NOT NULL
            AND ((deadline_ms IS NOT NULL AND paused_remaining_ms IS NULL)
              OR (deadline_ms IS NULL AND paused_remaining_ms IS NOT NULL AND paused_remaining_ms BETWEEN 1 AND 180000))))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE assessment_local_skill_attempt (
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    attempt_id VARCHAR(64) NOT NULL,
    material_version VARCHAR(64) NOT NULL,
    activity VARCHAR(24) NOT NULL,
    completed_ms BIGINT NOT NULL,
    revision BIGINT NOT NULL,
    result_json MEDIUMTEXT NOT NULL,
    PRIMARY KEY (tenant_id, principal_id, attempt_id),
    UNIQUE KEY uk_local_skills_revision (tenant_id, principal_id, revision)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
