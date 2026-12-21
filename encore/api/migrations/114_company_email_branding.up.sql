-- Preserve the initiating workspace and template across asynchronous delivery.
-- Existing queued rows are rendered using the legacy message format.
ALTER TABLE email_outbox ADD COLUMN company_name text NOT NULL DEFAULT '';
ALTER TABLE email_outbox ADD COLUMN kind text NOT NULL DEFAULT '';
