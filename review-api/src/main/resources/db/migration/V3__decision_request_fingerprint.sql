-- What a decision request asked for, so a reused idempotency key can be told from a true repeat.
-- sha-256 of proposal, action, written answer and the answer version the request was made on.
ALTER TABLE decisions ADD COLUMN request_fingerprint CHAR(64) NULL AFTER idempotency_key;
