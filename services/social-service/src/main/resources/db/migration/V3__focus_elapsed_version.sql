-- L44. Existing sessions start on version 1. Their recorded seconds and timestamps stay intact.
ALTER TABLE soc_focus_state
  ADD COLUMN focus_version BIGINT NOT NULL DEFAULT 1,
  ADD COLUMN focus_kind VARCHAR(16) NOT NULL DEFAULT 'FOCUS',
  ADD COLUMN paused_at DATETIME(3) NULL,
  ADD COLUMN paused_millis BIGINT NOT NULL DEFAULT 0;

CREATE INDEX idx_soc_interaction_room_sender
  ON soc_interaction (tenant_id, room_id, sender_subject_id, created_at);
CREATE INDEX idx_soc_interaction_room_target
  ON soc_interaction (tenant_id, room_id, target_subject_id, created_at);
