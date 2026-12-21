CREATE TABLE account_email_changes (
 user_id varchar(80) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 email text NOT NULL,
 previous_email text NOT NULL,
 session_hash varchar(64) NOT NULL,
 session_epoch bigint NOT NULL,
 code_hash varchar(64) NOT NULL,
 expires_at timestamptz NOT NULL
);
