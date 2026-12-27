-- L17-03. One command receipt per request. Attachment rows link to media IDs,
-- ACK rows store only the confirmed reply sequence. No payload, URL or client filename.
CREATE TABLE support_local_command (
    tenant_id VARCHAR(128) NOT NULL,
    ticket_id CHAR(36) NOT NULL,
    requester_subject VARCHAR(128) NOT NULL,
    key_hash CHAR(64) NOT NULL,
    operation VARCHAR(12) NOT NULL,
    reference_id CHAR(36) NOT NULL,
    request_hash CHAR(64) NOT NULL,
    byte_count INT NULL,
    reply_sequence BIGINT NULL,
    state VARCHAR(16) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    PRIMARY KEY (tenant_id,ticket_id,key_hash),
    KEY idx_support_local_pending (operation,state,updated_at),
    KEY idx_support_local_owner (requester_subject),
    KEY idx_support_local_object (tenant_id,ticket_id,reference_id),
    CONSTRAINT chk_support_local_state CHECK (state IN ('PENDING','READY','REVOKING','REVOKED','READ')),
    CONSTRAINT chk_support_local_operation CHECK (operation IN ('ADD','REVOKE','ACK'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
