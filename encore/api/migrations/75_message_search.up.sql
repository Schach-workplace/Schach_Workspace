-- T023: message search projection. search_text holds the words of the
-- message's plain text (T021 messagePlainText semantics, never markup),
-- lowercased and space separated; the application writes it in the same
-- statement as every send, edit and removal (Message.BeforeSave) and clears
-- it on retention purge, so an edit re-indexes and a tombstone is never
-- found. Rows written before this migration hold NULL and are matched on
-- their body, which for legacy plain text has the same words.
--
-- The GIN index replaces communication_message_search (migration 7), which
-- indexed the raw body including rich-text markers; sends still maintain
-- exactly one full-text index. The B-tree serves the newest-first keyset
-- order of search pages within a company. Queries must use these exact
-- expressions (backend/platform/communication_search.go).
--
-- Lock footprint: ADD COLUMN without a default is a catalog change. Both
-- CREATE INDEX statements take a SHARE lock on messages (writes wait, reads
-- continue) for the duration of the build, because the runner applies
-- migrations in one transaction and CONCURRENTLY is not allowed there. On a
-- large production table an operator may build both indexes beforehand with
-- CREATE INDEX CONCURRENTLY under the same names; IF NOT EXISTS then skips
-- them here.
ALTER TABLE messages ADD COLUMN search_text text;
CREATE INDEX IF NOT EXISTS communication_message_search_text ON messages USING gin (to_tsvector('simple', coalesce(search_text, body))) WHERE NOT removed;
CREATE INDEX IF NOT EXISTS communication_message_search_recent ON messages (company_id, created_at DESC, id DESC) WHERE NOT removed;
DROP INDEX IF EXISTS communication_message_search;
