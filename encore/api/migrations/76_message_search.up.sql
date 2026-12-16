-- T023: message search projection, added without rewriting messages.
--
-- search_text holds the words of the message's plain text (T021
-- messagePlainText semantics, never markup), lowercased and space separated.
-- The application writes it in the same statement as every send, edit and
-- removal (Message.BeforeSave) and clears it on retention purge. Rows written
-- before this migration hold NULL until the search backfill job
-- (backend/platform/communication_search_backfill.go) fills them in bounded,
-- resumable batches.
--
-- search_vector is derived by the trigger below in the statement that
-- writes the row: from search_text, or from the body while search_text is
-- NULL. An update that changes the body without writing search_text (a
-- binary from before this release during a rolling deploy) resets
-- search_text to NULL, so its words are never stale: the row is matched on
-- its new body and the backfill job recomputes its words. A row-level
-- trigger cannot tell "search_text written with the same words" from "not
-- written", so an edit by this release that changes only markup (same
-- words) takes the same path: it is briefly matched on its body, then the
-- backfill writes the same words back (self-healing, never stale). Rows untouched
-- since before this migration keep a NULL search_vector; until the backfill
-- has reached every row, search also matches those on their body through
-- the existing index communication_message_search (migration 7), which is
-- therefore kept.
--
-- Lock footprint: both columns are nullable without a default, so ADD COLUMN
-- changes only the catalog (no table rewrite); CREATE TRIGGER takes a brief
-- SHARE ROW EXCLUSIVE lock. The search indexes are not built here: the
-- migration owner builds them afterwards with CREATE INDEX CONCURRENTLY
-- outside any transaction (migrations.ApplyOnline, run by cmd/migrate; see
-- backend/migrations/online.go), so writes never wait for an index build.
-- Search is correct, only slower, before they exist.
ALTER TABLE messages ADD COLUMN search_text text;
ALTER TABLE messages ADD COLUMN search_vector tsvector;
CREATE FUNCTION communication_message_search_vector() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.body IS DISTINCT FROM OLD.body AND NEW.search_text IS NOT DISTINCT FROM OLD.search_text THEN
    NEW.search_text := NULL;
  END IF;
  NEW.search_vector := to_tsvector('simple'::regconfig, coalesce(NEW.search_text, NEW.body));
  RETURN NEW;
END
$$;
CREATE TRIGGER communication_message_search_vector BEFORE INSERT OR UPDATE OF body, search_text ON messages FOR EACH ROW EXECUTE FUNCTION communication_message_search_vector();
