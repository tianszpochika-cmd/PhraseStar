-- ADR-0035: events no other service is sent are this service's own record, not a backlog.
UPDATE learning_runtime_outbox_event
   SET status = 'RECORDED', last_error_code = NULL, last_error_message = NULL
 WHERE (status = 'DLQ' AND last_error_code = 'EVENT_NOT_ON_TOPIC')
    OR (status = 'PENDING' AND event_name NOT IN (
        'learning.mastery.projected.v2', 'learning.review.scheduled.v2', 'learning.task.completed.v2',
        'sync.command_receipted.v2', 'sync.conflict_detected.v2', 'sync.recovered.v2'));
