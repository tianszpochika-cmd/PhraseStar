-- ADR-0033: an export that ends in a file. Older rows in b25_learner_privacy_export never had a worker and stay as they are.
CREATE TABLE learner_privacy_export (
  export_id VARCHAR(64) NOT NULL,
  principal_id VARCHAR(128) NOT NULL,
  tenant_id VARCHAR(128) NOT NULL,
  status VARCHAR(24) NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  requested_at DATETIME(6) NOT NULL,
  ready_at DATETIME(6) NULL,
  expires_at DATETIME(6) NOT NULL,
  file_digest VARCHAR(80) NULL,
  file_body LONGBLOB NULL,
  PRIMARY KEY (export_id),
  UNIQUE KEY uk_learner_privacy_export_key (tenant_id, principal_id, idempotency_key),
  KEY idx_learner_privacy_export_principal (tenant_id, principal_id, requested_at),
  KEY idx_learner_privacy_export_status (status, expires_at),
  CONSTRAINT chk_learner_privacy_export_status CHECK (status IN
    ('REQUESTED', 'COLLECTING', 'ASSEMBLING', 'READY', 'DOWNLOAD_ISSUED', 'EXPIRED', 'FAILED', 'RECOVERY_REQUIRED'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE learner_privacy_export_owner (
  export_id VARCHAR(64) NOT NULL,
  principal_id VARCHAR(128) NOT NULL,
  owner_service VARCHAR(64) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  attempts INT NOT NULL DEFAULT 0,
  next_attempt_at DATETIME(6) NOT NULL,
  receipt_id VARCHAR(128) NULL,
  outcome VARCHAR(32) NULL,
  artifact_digest VARCHAR(80) NULL,
  fragment_json LONGTEXT NULL,
  completed_at DATETIME(6) NULL,
  PRIMARY KEY (export_id, owner_service),
  KEY idx_learner_privacy_export_owner_due (status, next_attempt_at),
  CONSTRAINT chk_learner_privacy_export_owner_status CHECK (status IN ('PENDING', 'DONE'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE learner_privacy_export_grant (
  grant_id VARCHAR(64) NOT NULL,
  export_id VARCHAR(64) NOT NULL,
  principal_id VARCHAR(128) NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  used_at DATETIME(6) NULL,
  PRIMARY KEY (grant_id),
  UNIQUE KEY uk_learner_privacy_export_grant_key (export_id, idempotency_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
