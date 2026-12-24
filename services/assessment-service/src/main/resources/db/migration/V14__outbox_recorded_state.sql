-- ADR-0035: events no other service is sent are this service's own record, not a backlog.
UPDATE assessment_outbox_event SET status = 'RECORDED'
 WHERE status = 'PENDING' AND event_name <> 'assessment.item.assessed.v2';
