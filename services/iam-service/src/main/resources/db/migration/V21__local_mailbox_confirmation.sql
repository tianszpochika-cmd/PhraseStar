-- Local opt-in, never a login, account eligibility or password-reset factor.
CREATE TABLE iam_local_mailbox_confirmation (
  principal_id CHAR(36) NOT NULL PRIMARY KEY,
  destination_binding VARCHAR(96) NOT NULL,
  code_binding VARCHAR(96) NULL,
  challenge_id CHAR(36) NOT NULL,
  issued_at DATETIME(6) NOT NULL,
  expires_at DATETIME(6) NOT NULL,
  failures INT NOT NULL DEFAULT 0,
  verified_at DATETIME(6) NULL,
  CHECK (failures BETWEEN 0 AND 5),
  CHECK (expires_at > issued_at)
);
