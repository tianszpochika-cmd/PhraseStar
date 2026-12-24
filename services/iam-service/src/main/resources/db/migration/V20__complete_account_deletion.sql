-- ADR-0033: a deletion now runs to the end. Each owning service answers with a receipt, twice, and only then
-- does IAM remove the account's own identifiers.
ALTER TABLE iam_account_deletion DROP CHECK chk_iam_deletion_status;
ALTER TABLE iam_account_deletion MODIFY COLUMN status VARCHAR(24) NOT NULL DEFAULT 'REQUESTED';
ALTER TABLE iam_account_deletion ADD CONSTRAINT chk_iam_deletion_status
  CHECK (status IN ('REQUESTED', 'CANCELLED', 'EXECUTING', 'RECOVERY_REQUIRED', 'EXECUTED'));
ALTER TABLE iam_account_deletion ADD KEY idx_iam_deletion_due (status, execute_at);

CREATE TABLE iam_account_deletion_owner (
  deletion_request_id VARCHAR(128) NOT NULL,
  owner_service VARCHAR(64) NOT NULL,
  pass_no TINYINT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  attempts INT NOT NULL DEFAULT 0,
  next_attempt_at DATETIME(6) NOT NULL,
  receipt_id VARCHAR(128) NULL,
  outcome VARCHAR(32) NULL,
  artifact_digest VARCHAR(80) NULL,
  failure_code VARCHAR(64) NULL,
  completed_at DATETIME(6) NULL,
  PRIMARY KEY (deletion_request_id, owner_service, pass_no),
  KEY idx_iam_deletion_owner_due (status, next_attempt_at),
  CONSTRAINT chk_iam_deletion_owner_status CHECK (status IN ('PENDING', 'DONE'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- While an active hold exists for a person, no service is asked to delete anything.
CREATE TABLE iam_account_legal_hold (
  hold_id VARCHAR(64) NOT NULL,
  principal_id CHAR(36) NOT NULL,
  reason VARCHAR(256) NOT NULL,
  placed_at DATETIME(6) NOT NULL,
  released_at DATETIME(6) NULL,
  PRIMARY KEY (hold_id),
  KEY idx_iam_legal_hold_principal (principal_id, released_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Proof that the password was entered again a moment ago. Only a digest of the reference is stored.
CREATE TABLE iam_reauthentication (
  reference_digest CHAR(64) NOT NULL,
  principal_id CHAR(36) NOT NULL,
  purpose VARCHAR(32) NOT NULL,
  created_at DATETIME(6) NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  consumed_at DATETIME(6) NULL,
  PRIMARY KEY (reference_digest),
  KEY idx_iam_reauthentication_principal (principal_id),
  KEY idx_iam_reauthentication_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
