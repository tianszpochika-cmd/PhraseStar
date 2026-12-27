-- Local actors only. The lock serializes sandbox idempotency, issue/redeem and
-- payment/entitlement transitions across local JVMs; it contains no learner data.
CREATE TABLE commerce_local_lock (
    lock_id INT NOT NULL PRIMARY KEY
) ENGINE=InnoDB;
INSERT INTO commerce_local_lock (lock_id) VALUES (1);
