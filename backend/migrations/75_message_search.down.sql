CREATE INDEX IF NOT EXISTS communication_message_search ON messages USING gin(to_tsvector('simple',body)) WHERE NOT removed;
DROP INDEX IF EXISTS communication_message_search_sender;
DROP INDEX IF EXISTS communication_message_search_recent;
DROP INDEX IF EXISTS communication_message_search_vector;
ALTER TABLE messages DROP COLUMN IF EXISTS search_vector;
ALTER TABLE messages DROP COLUMN IF EXISTS search_text;
