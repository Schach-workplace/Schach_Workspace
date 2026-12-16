-- T021: versioned message formats. format names the grammar of body: ''
-- is legacy plain text, 'connect.rich.v1' is the shared safe rich-text
-- subset. body keeps the readable source, so a client that does not know a
-- format still shows the message as plain text. Revisions keep the format
-- of each revision. Additive: existing rows are plain text.
--
-- Lock footprint: ADD COLUMN with a constant default is a catalog change
-- (no table rewrite). The CHECK is added NOT VALID, so adding it does not
-- scan the table while ACCESS EXCLUSIVE is held; it is enforced for every
-- new and updated row. It is deliberately not validated here: both runners
-- apply a migration inside one transaction (backend/migrations/runner.go
-- applies all pending versions in a single transaction), so a VALIDATE
-- CONSTRAINT in this file would still scan under the ADD COLUMN's ACCESS
-- EXCLUSIVE lock. Every existing row holds the default '' by construction.
-- An operator may run VALIDATE CONSTRAINT later, outside a migration; it
-- takes only SHARE UPDATE EXCLUSIVE.
ALTER TABLE messages ADD COLUMN format text NOT NULL DEFAULT '';
ALTER TABLE messages ADD CONSTRAINT messages_format_check CHECK (format IN ('', 'connect.rich.v1')) NOT VALID;
ALTER TABLE message_revisions ADD COLUMN format text NOT NULL DEFAULT '';
ALTER TABLE message_revisions ADD CONSTRAINT message_revisions_format_check CHECK (format IN ('', 'connect.rich.v1')) NOT VALID;
