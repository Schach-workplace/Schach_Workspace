-- Durable outgoing email. Bodies may hold single-use links: they are sealed
-- when an encryption key is configured, scrubbed after delivery and dropped
-- unsent at expiry.
CREATE TABLE email_outbox (
 id varchar(80) PRIMARY KEY,
 to_address text NOT NULL CHECK(length(to_address) BETWEEN 3 AND 254),
 subject text NOT NULL CHECK(length(subject) BETWEEN 1 AND 200),
 body bytea NOT NULL,
 sealed boolean NOT NULL,
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts >= 0),
 next_attempt_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 sent_at timestamptz,
 last_error text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL
);
CREATE INDEX idx_email_outbox_next_attempt_at ON email_outbox(next_attempt_at);
-- Single-use password reset links; only the SHA-256 hash is stored.
CREATE TABLE password_reset_tokens (
 token_hash varchar(64) PRIMARY KEY,
 user_id varchar(80) NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 used_at timestamptz
);
CREATE INDEX idx_password_reset_tokens_user_id ON password_reset_tokens(user_id);
