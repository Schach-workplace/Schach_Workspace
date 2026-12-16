DROP INDEX IF EXISTS communication_message_search_pending;
DROP INDEX IF EXISTS communication_message_search_sender;
DROP INDEX IF EXISTS communication_message_search_recent;
DROP INDEX IF EXISTS communication_message_search_vector;
DROP TRIGGER IF EXISTS communication_message_search_vector ON messages;
DROP FUNCTION IF EXISTS communication_message_search_vector();
ALTER TABLE messages DROP COLUMN IF EXISTS search_vector;
ALTER TABLE messages DROP COLUMN IF EXISTS search_text;
