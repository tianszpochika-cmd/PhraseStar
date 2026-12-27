-- Content-owned snapshots for ordinary editorial rows. Existing rows contribute
-- their actual current state only. There is no reconstruction of earlier drafts.
CREATE TABLE content_item_revision (
    tenant_id VARCHAR(128) NOT NULL,
    pack_code VARCHAR(128) NOT NULL,
    item_id VARCHAR(128) NOT NULL,
    state_version BIGINT NOT NULL,
    kind VARCHAR(24) NOT NULL,
    availability VARCHAR(24) NOT NULL,
    stem VARCHAR(2048) NOT NULL,
    fields_json JSON NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    PRIMARY KEY (tenant_id,pack_code,item_id,state_version),
    CONSTRAINT chk_item_revision_version CHECK (state_version > 0),
    CONSTRAINT chk_item_revision_scope CHECK (tenant_id='platform')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO content_item_revision
    (tenant_id,pack_code,item_id,state_version,kind,availability,stem,fields_json,updated_at)
SELECT tenant_id,pack_code,item_id,state_version,kind,availability,stem,fields_json,updated_at
  FROM content_item
 WHERE tenant_id='platform'
   AND kind IN ('QUESTION','EXAMPLE','GRAMMAR_POINT','PASSAGE','EXERCISE','DICTATION','SHADOWING');
