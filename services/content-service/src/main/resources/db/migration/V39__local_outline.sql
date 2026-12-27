-- L10-03/04. This workspace never updates the source content, rights, question bank or study pins.
CREATE TABLE content_local_outline (
    tenant_id VARCHAR(64) NOT NULL PRIMARY KEY,
    revision INT NOT NULL DEFAULT 0,
    latest_version INT NOT NULL DEFAULT 0,
    active_version INT NOT NULL DEFAULT 0,
    CONSTRAINT chk_local_outline_owner CHECK (tenant_id='platform')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

INSERT INTO content_local_outline(tenant_id) VALUES ('platform');

-- The payload is append-only. Approvals and publication state live exclusively in the action ledger.
CREATE TABLE content_local_outline_version (
    version_no INT NOT NULL PRIMARY KEY,
    parent_no INT NOT NULL,
    editor_hash CHAR(64) NOT NULL,
    title VARCHAR(160) NOT NULL,
    payload_hash CHAR(64) NOT NULL,
    book_json MEDIUMTEXT NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT chk_outline_parent CHECK (parent_no>=0 AND version_no>parent_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE content_local_outline_action (
    revision INT NOT NULL PRIMARY KEY,
    version_no INT NOT NULL,
    active_version INT NOT NULL,
    actor_hash CHAR(64) NOT NULL,
    operation VARCHAR(20) NOT NULL,
    status VARCHAR(20) NOT NULL,
    request_hash CHAR(64) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    KEY idx_local_outline_stage(version_no,revision),
    CONSTRAINT chk_local_outline_status CHECK
      (status IN ('DRAFT','SUBMITTED','FIRST_APPROVED','FINAL_APPROVED','REJECTED','PUBLISHED','WITHDRAWN'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
