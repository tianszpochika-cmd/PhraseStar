-- Legacy rows have no trustworthy transition evidence. Only future verified
-- settlements populate these columns; a replay leaves the original fact alone.
ALTER TABLE b25_learning_srs_state
    ADD COLUMN verified_algorithm_version VARCHAR(32) NULL;

ALTER TABLE b25_learning_review
    ADD COLUMN verified_algorithm_version VARCHAR(32) NULL,
    ADD COLUMN verified_transition_json JSON NULL;
