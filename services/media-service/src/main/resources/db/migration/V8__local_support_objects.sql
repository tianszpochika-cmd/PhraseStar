-- L17-03. Private, immutable synthetic text only. A revoked ID can never be recreated.
CREATE TABLE media_local_support_object (
    object_id CHAR(36) NOT NULL PRIMARY KEY,
    tenant_id VARCHAR(128) NOT NULL,
    ticket_id CHAR(36) NOT NULL,
    requester_subject VARCHAR(128) NOT NULL,
    body_bytes VARBINARY(1024) NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    revoked_at DATETIME(6) NULL,
    KEY idx_media_local_support_owner (requester_subject),
    CONSTRAINT chk_media_local_support CHECK (
        (revoked_at IS NULL AND body_bytes IS NOT NULL AND OCTET_LENGTH(body_bytes) BETWEEN 1 AND 1024)
        OR (revoked_at IS NOT NULL AND body_bytes IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
