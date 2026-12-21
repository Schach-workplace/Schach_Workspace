ALTER TABLE account_email_changes
 ADD COLUMN failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5);

-- Previously issued 32-character challenges cannot be used by the six-digit flow.
UPDATE account_email_changes SET expires_at = LEAST(expires_at, NOW());
UPDATE email_outbox SET expires_at = LEAST(expires_at, NOW())
 WHERE sent_at IS NULL AND subject = 'Verify your new Schach Workspace email';
