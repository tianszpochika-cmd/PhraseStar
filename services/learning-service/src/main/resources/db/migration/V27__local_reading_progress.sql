-- A location on an authorized article is a bookmark, never a scored attempt or a time signal.
CREATE TABLE learning_local_reading_position (
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    article_id BIGINT NOT NULL,
    content_version_id BIGINT NOT NULL,
    block_id VARCHAR(32) NOT NULL,
    revision BIGINT NOT NULL,
    updated_at TIMESTAMP(6) NOT NULL,
    PRIMARY KEY (tenant_id, principal_id, article_id, content_version_id),
    INDEX idx_local_reading_recent (tenant_id, principal_id, updated_at, article_id, content_version_id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE learning_local_reading_operation (
    tenant_id VARCHAR(64) NOT NULL,
    principal_id VARCHAR(128) NOT NULL,
    idempotency_key VARCHAR(192) NOT NULL,
    request_digest CHAR(64) NOT NULL,
    revision BIGINT NOT NULL,
    updated_at TIMESTAMP(6) NOT NULL,
    PRIMARY KEY (tenant_id, principal_id, idempotency_key)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
