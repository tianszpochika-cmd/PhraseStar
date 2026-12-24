-- R1-021 / ADR-0032: the finished report explains every question, so the option the
-- learner chose has to be kept. NULL means unanswered, several options, or an answer
-- accepted before this column existed. The report says so instead of guessing.
ALTER TABLE p1_placement_response
    ADD COLUMN selected_option_id VARCHAR(64) NULL;
