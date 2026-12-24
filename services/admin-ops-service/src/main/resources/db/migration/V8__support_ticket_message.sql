-- ADR-0034: the text a learner sends to support and the replies. The only place a ticket body is stored.
ALTER TABLE support_ticket
    ADD COLUMN text_content BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE support_ticket_message (
    sequence_id BIGINT NOT NULL AUTO_INCREMENT,
    message_id CHAR(36) NOT NULL,
    tenant_id VARCHAR(128) NOT NULL,
    ticket_id CHAR(36) NOT NULL,
    requester_subject VARCHAR(128) NOT NULL,
    author_type VARCHAR(16) NOT NULL,
    body VARCHAR(2000) NOT NULL,
    created_at DATETIME(6) NOT NULL,
    PRIMARY KEY (sequence_id),
    UNIQUE KEY uk_support_message_id (message_id),
    KEY idx_support_message_ticket (tenant_id, ticket_id, sequence_id),
    KEY idx_support_message_requester (requester_subject)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
