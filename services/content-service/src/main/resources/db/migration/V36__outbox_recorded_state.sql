-- ADR-0035: events no other service is sent are this service's own record, not a backlog.
UPDATE content_outbox_event SET status = 'RECORDED'
 WHERE status = 'PENDING' AND (event_name LIKE 'content.item.%' OR event_name LIKE 'content.lexeme.%');
