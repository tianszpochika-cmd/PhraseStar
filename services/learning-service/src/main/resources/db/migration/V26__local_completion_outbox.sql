-- Same delivery state machine as the owner relay, physically separate so
-- a normal consumer cannot drain the rehearsal after a profile change.
CREATE TABLE learning_local_completion_outbox LIKE learning_runtime_outbox_event;
