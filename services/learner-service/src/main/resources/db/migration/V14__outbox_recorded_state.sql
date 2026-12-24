-- ADR-0035: events no other service is sent are this service's own record, not a backlog.
UPDATE learner_outbox_event SET status = 'RECORDED' WHERE status = 'PENDING' AND published_at IS NULL;
