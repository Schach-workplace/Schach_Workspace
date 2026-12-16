-- T023: message search projection. search_text holds the words of the
-- message's plain text (T021 messagePlainText semantics, never markup),
-- lowercased and space separated; the application writes it in the same
-- statement as every send, edit and removal (Message.BeforeSave) and clears
-- it on retention purge, so an edit re-indexes and a tombstone is never
-- found. Rows written before this migration hold NULL; search_vector falls
-- back to their body, which for legacy plain text has the same words.
--
-- search_vector is a stored generated column: the database derives it in
-- the same statement that writes search_text (no trigger), and a search
-- never re-parses message text per row (GIN rechecks read the stored
-- vector). The GIN index replaces communication_message_search (migration
-- 7), which indexed the raw body including rich-text markers, so sends
-- still maintain exactly one full-text index. The B-trees serve the
-- newest-first keyset order of search pages, company wide and per sender.
-- Queries use these exact expressions (backend/platform/communication_search.go).
--
-- Lock footprint: adding a stored generated column rewrites messages under
-- an ACCESS EXCLUSIVE lock (reads and writes wait), and each CREATE INDEX
-- holds a SHARE lock for its build, because the runner applies a migration
-- in one transaction. Measured duration on PostgreSQL 18 at 1,000,000
-- messages is recorded in docs/connect-2.0/evidence/T023_SEARCH.md; plan a
-- maintenance window from it. Once the column exists an operator may build
-- the indexes beforehand with CREATE INDEX CONCURRENTLY under the same
-- names; IF NOT EXISTS then skips them here.
ALTER TABLE messages ADD COLUMN search_text text;
ALTER TABLE messages ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, coalesce(search_text, body))) STORED;
CREATE INDEX IF NOT EXISTS communication_message_search_vector ON messages USING gin (search_vector) WHERE NOT removed;
CREATE INDEX IF NOT EXISTS communication_message_search_recent ON messages (company_id, created_at DESC, id DESC) WHERE NOT removed;
CREATE INDEX IF NOT EXISTS communication_message_search_sender ON messages (company_id, sender_id, created_at DESC, id DESC) WHERE NOT removed;
DROP INDEX IF EXISTS communication_message_search;
