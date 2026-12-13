-- Retain the broker coordinates for a reviewed retry without copying answers or identities.
CREATE TABLE IF NOT EXISTS learning_assessment_delivery_failure (
    source_partition INT NOT NULL,
    source_offset BIGINT NOT NULL,
    reason_code VARCHAR(40) NOT NULL,
    recorded_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (source_partition, source_offset)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
