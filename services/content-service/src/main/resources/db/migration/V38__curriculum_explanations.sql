-- R1-043/051. A synthetic explanation is an optional addition to exactly one
-- content-owned question version. It grants no rights and stores no answer key.
CREATE TABLE content_curriculum_explanation (
    tenant_id VARCHAR(64) NOT NULL,
    content_version_id BIGINT NOT NULL,
    item_id BIGINT NOT NULL,
    question_digest CHAR(64) NOT NULL,
    explanation_zh VARCHAR(1000) NOT NULL,
    explanation_en VARCHAR(1000) NOT NULL,
    editor_id VARCHAR(128) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (tenant_id, content_version_id, item_id),
    CONSTRAINT chk_curriculum_explanation_tenant CHECK (tenant_id = 'platform'),
    CONSTRAINT chk_curriculum_explanation_item CHECK (content_version_id > 0 AND item_id > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
