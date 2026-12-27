-- L55. Worksheet state and user-confirmed private drafts have a different
-- retention policy than the historical V15 score receipts. No voice payload.
CREATE TABLE assessment_local_practice_note (
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    note_kind VARCHAR(16) NOT NULL,
    entry_key VARCHAR(192) NOT NULL,
    revision BIGINT NOT NULL,
    updated_ms BIGINT NOT NULL,
    note_json JSON NOT NULL,
    PRIMARY KEY (tenant_id,principal_id,note_kind,entry_key),
    KEY ix_practice_notes_recent (tenant_id,principal_id,revision),
    CONSTRAINT chk_practice_note_kind CHECK (note_kind IN ('LISTEN','SOUND','WRITING')),
    CONSTRAINT chk_practice_note_version CHECK (revision>0 AND updated_ms>0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Only the rule comparison and reflection are retained. Neither the submitted
-- answer nor the draft, transcript or audio is copied to this append-only history.
CREATE TABLE assessment_local_practice_result (
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    attempt_id VARCHAR(64) NOT NULL,
    revision BIGINT NOT NULL,
    completed_ms BIGINT NOT NULL,
    activity VARCHAR(24) NOT NULL,
    result_json JSON NOT NULL,
    PRIMARY KEY (tenant_id,principal_id,attempt_id),
    UNIQUE KEY uq_practice_result_revision (tenant_id,principal_id,revision),
    CONSTRAINT chk_practice_result_kind CHECK (activity IN ('SOUND_ANSWER','COURSE_DICTATION','WRITE_REVIEW')),
    CONSTRAINT chk_practice_result_version CHECK (revision>0 AND completed_ms>0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
