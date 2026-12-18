-- Preserve the invitation body as a plain message on older releases.
UPDATE messages SET format = '' WHERE format = 'meeting-invitation';
UPDATE message_revisions SET format = '' WHERE format = 'meeting-invitation';
ALTER TABLE messages
  DROP CONSTRAINT messages_format_check,
  ADD CONSTRAINT messages_format_check CHECK (format IN ('', 'connect.rich.v1')) NOT VALID;
ALTER TABLE message_revisions
  DROP CONSTRAINT message_revisions_format_check,
  ADD CONSTRAINT message_revisions_format_check CHECK (format IN ('', 'connect.rich.v1')) NOT VALID;
