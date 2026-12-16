-- T021: versioned message formats. format names the grammar of body: ''
-- is legacy plain text, 'connect.rich.v1' is the shared safe rich-text
-- subset. body keeps the readable source, so a client that does not know a
-- format still shows the message as plain text. Revisions keep the format
-- of each revision. Additive: existing rows are plain text.
ALTER TABLE messages ADD COLUMN format text NOT NULL DEFAULT '' CHECK (format IN ('', 'connect.rich.v1'));
ALTER TABLE message_revisions ADD COLUMN format text NOT NULL DEFAULT '' CHECK (format IN ('', 'connect.rich.v1'));
