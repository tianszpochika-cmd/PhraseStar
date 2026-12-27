-- Existing follow-up grants do not authorize regular vocabulary reminders.
ALTER TABLE notification_local_review_consent
    ADD COLUMN include_srs BOOLEAN NOT NULL DEFAULT FALSE,
    ADD CONSTRAINT chk_local_srs_choice CHECK (include_srs=FALSE OR granted=TRUE);
