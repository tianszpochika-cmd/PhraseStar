-- R1-018 / R1-021. Local synthetic authoring never changes the old ten rows,
-- confirms copyright, or writes to the public catalog. Content IDs are reserved
-- through content_version_id_sequence. Publication only moves the workspace head.
CREATE TABLE content_placement_workspace (
    tenant_id VARCHAR(64) NOT NULL PRIMARY KEY,
    revision BIGINT NOT NULL DEFAULT 0,
    latest_version BIGINT NOT NULL DEFAULT 0,
    active_version BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT chk_placement_workspace_tenant CHECK (tenant_id = 'platform')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO content_placement_workspace(tenant_id) VALUES ('platform');

CREATE TABLE content_placement_edition (
    tenant_id VARCHAR(64) NOT NULL,
    version_no BIGINT NOT NULL,
    parent_version BIGINT NOT NULL,
    content_version_id BIGINT NOT NULL,
    title VARCHAR(160) NOT NULL,
    source_code VARCHAR(32) NOT NULL,
    status VARCHAR(16) NOT NULL,
    item_count INT NOT NULL,
    items_payload MEDIUMTEXT NOT NULL,
    payload_hash CHAR(64) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (tenant_id, version_no),
    UNIQUE KEY uk_placement_edition_content (content_version_id),
    CONSTRAINT chk_placement_edition_source CHECK (source_code = 'LOCAL_SYNTHETIC'),
    CONSTRAINT chk_placement_edition_count CHECK (item_count BETWEEN 1 AND 100),
    CONSTRAINT chk_placement_edition_status CHECK (status IN
        ('DRAFT','SUBMITTED','REJECTED','APPROVED','PUBLISHED','ARCHIVED','WITHDRAWN'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The shared content idempotency adapter owns replay. Audit only the action,
-- revision and hashed request identifiers, never the raw key or answers.
CREATE TABLE content_placement_action (
    tenant_id VARCHAR(64) NOT NULL,
    revision BIGINT NOT NULL,
    actor_id VARCHAR(128) NOT NULL,
    request_key_hash CHAR(64) NOT NULL,
    request_hash CHAR(64) NOT NULL,
    operation VARCHAR(16) NOT NULL,
    version_no BIGINT NOT NULL,
    active_version BIGINT NOT NULL,
    result_status VARCHAR(16) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (tenant_id, revision),
    UNIQUE KEY uk_placement_action_actor_key (tenant_id, actor_id, request_key_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
