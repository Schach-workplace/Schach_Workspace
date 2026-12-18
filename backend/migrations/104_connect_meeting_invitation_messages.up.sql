-- Reserve the scheduler's invitation format in stored messages. Client
-- message validation still accepts only plain text and rich text.
ALTER TABLE messages
  DROP CONSTRAINT messages_format_check,
  ADD CONSTRAINT messages_format_check CHECK (format IN ('', 'connect.rich.v1', 'meeting-invitation')) NOT VALID;
ALTER TABLE message_revisions
  DROP CONSTRAINT message_revisions_format_check,
  ADD CONSTRAINT message_revisions_format_check CHECK (format IN ('', 'connect.rich.v1', 'meeting-invitation')) NOT VALID;
