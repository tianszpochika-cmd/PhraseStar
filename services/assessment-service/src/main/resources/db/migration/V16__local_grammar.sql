-- Rule-based grammar drills are separate from plans, placement and vocabulary review clocks.
-- No raw learner input, exercise text or private answer rules are stored in these rows.
CREATE TABLE assessment_local_grammar_state (
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    revision BIGINT NOT NULL DEFAULT 0,
    phase VARCHAR(16) NOT NULL DEFAULT 'IDLE',
    topic_code VARCHAR(40) NULL,
    content_version_id BIGINT NULL,
    material_digest CHAR(64) NULL,
    variant_no INT NULL,
    review_mode BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (tenant_id, principal_id),
    CONSTRAINT chk_grammar_phase CHECK (
        (phase='IDLE' AND topic_code IS NULL AND content_version_id IS NULL AND material_digest IS NULL
          AND variant_no IS NULL AND review_mode=FALSE) OR
        (phase IN ('QUESTION','FEEDBACK') AND topic_code IS NOT NULL AND content_version_id IS NOT NULL
          AND material_digest IS NOT NULL AND variant_no IS NOT NULL AND variant_no BETWEEN 0 AND 2))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE assessment_local_grammar_topic (
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    topic_code VARCHAR(40) NOT NULL,
    content_version_id BIGINT NOT NULL,
    material_digest CHAR(64) NOT NULL,
    answered BIGINT NOT NULL,
    correct BIGINT NOT NULL,
    last_variant INT NOT NULL,
    last_correct BOOLEAN NOT NULL,
    completed_ms BIGINT NOT NULL,
    review_stage VARCHAR(16) NOT NULL,
    next_due_ms BIGINT NULL,
    PRIMARY KEY (tenant_id, principal_id, topic_code, content_version_id, material_digest),
    CONSTRAINT chk_grammar_totals CHECK (answered>0 AND correct>=0 AND correct<=answered AND last_variant BETWEEN 0 AND 2),
    CONSTRAINT chk_grammar_review CHECK (
        (review_stage IN ('NONE','COMPLETED') AND next_due_ms IS NULL) OR
        (review_stage IN ('IMMEDIATE','NEXT_DAY','WEEK') AND next_due_ms IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE assessment_local_grammar_operation (
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    idempotency_key VARCHAR(192) NOT NULL,
    request_digest CHAR(64) NOT NULL,
    revision BIGINT NOT NULL,
    action_code VARCHAR(16) NOT NULL,
    topic_code VARCHAR(40) NOT NULL,
    content_version_id BIGINT NOT NULL,
    material_digest CHAR(64) NOT NULL,
    variant_no INT NOT NULL,
    review_mode BOOLEAN NOT NULL,
    correct BOOLEAN NULL,
    error_category VARCHAR(32) NULL,
    committed_ms BIGINT NOT NULL,
    PRIMARY KEY (tenant_id, principal_id, idempotency_key),
    UNIQUE KEY uk_grammar_revision (tenant_id, principal_id, revision),
    CONSTRAINT chk_grammar_event CHECK (
        (action_code='ANSWER' AND correct IS NOT NULL) OR
        (action_code IN ('OPEN','REVIEW','NEXT','CLOSE') AND correct IS NULL AND error_category IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
