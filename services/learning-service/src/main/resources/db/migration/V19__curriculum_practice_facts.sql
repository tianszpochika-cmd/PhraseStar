-- The assessment session still owns the question and grade. These nullable
-- fields describe the authorized assignment and the outcome checked by Learning.
ALTER TABLE learning_verified_practice
    ADD COLUMN curriculum_dimension VARCHAR(24) NULL,
    ADD COLUMN curriculum_item_code VARCHAR(256) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    ADD COLUMN curriculum_outcome VARCHAR(8) NULL,
    ADD CONSTRAINT chk_learning_curriculum_dimension
        CHECK (curriculum_dimension IN ('VOCABULARY', 'BASIC_GRAMMAR', 'READING')),
    ADD CONSTRAINT chk_learning_curriculum_outcome
        CHECK (curriculum_outcome IN ('FULL', 'ZERO'));
