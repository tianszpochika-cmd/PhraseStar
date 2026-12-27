-- Keep one immutable selection and one verified result per REPAIR assignment.
-- Historical D0 receipts lack a calendar and must never imply a D1 schedule.
ALTER TABLE learning_verified_practice
    ADD COLUMN repair_context_json JSON NULL,
    ADD COLUMN repair_outcome_json JSON NULL,
    ADD CONSTRAINT chk_repair_context_owner CHECK (
        (repair_context_json IS NULL AND repair_outcome_json IS NULL)
        OR (practice_kind = 'REPAIR' AND repair_context_json IS NOT NULL
            AND (repair_outcome_json IS NULL OR settled_at IS NOT NULL))
    );
