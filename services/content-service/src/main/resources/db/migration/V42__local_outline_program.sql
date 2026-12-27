-- Local authoring only. Never backfill or reinterpret a historical outline.
CREATE TABLE content_local_outline_program (
    version_no INT NOT NULL PRIMARY KEY,
    program_json MEDIUMTEXT NOT NULL,
    program_hash CHAR(64) NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT fk_program_outline_version FOREIGN KEY (version_no) REFERENCES content_local_outline_version(version_no),
    CONSTRAINT chk_program_hash CHECK (CHAR_LENGTH(program_hash)=64)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- A null pin is the unextended, original book layout. It is not permission
-- to ignore a missing or damaged extension for an edition that has a pin.
ALTER TABLE content_local_outline_version ADD COLUMN program_hash CHAR(64) NULL;
