-- Local synthetic publications are separate from editorial drafts and from B25's retired seed.
-- These tables are empty until a verified publisher explicitly authorizes the local copy.
CREATE TABLE content_local_lexicon_release (
    revision BIGINT NOT NULL PRIMARY KEY,
    enabled BOOLEAN NOT NULL,
    source_digest CHAR(64) NOT NULL,
    actor_hash CHAR(64) NOT NULL,
    changed_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    CONSTRAINT chk_lexicon_revision CHECK (revision > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE content_local_lexicon_entry (
    source_digest CHAR(64) NOT NULL,
    vocabulary_id VARCHAR(35) NOT NULL,
    word_normalized VARCHAR(128) NOT NULL,
    cefr CHAR(2) NOT NULL,
    details_json JSON NOT NULL,
    PRIMARY KEY (source_digest,vocabulary_id),
    UNIQUE KEY uk_lexicon_headword (source_digest,word_normalized),
    KEY idx_lexicon_level (source_digest,cefr,word_normalized),
    CONSTRAINT chk_lexicon_cefr CHECK (cefr IN ('A1','A2','B1','B2','C1','C2'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
