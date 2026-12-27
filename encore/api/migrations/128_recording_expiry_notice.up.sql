-- People are told before a recording is deleted (owner, 27 December 2026), and
-- the update opens the meeting or the chat of the recording. All defaults are
-- constants, so existing rows are not rewritten and the server from before
-- still works.
ALTER TABLE connect_call_recordings ADD COLUMN expiry_warned_at timestamptz;
ALTER TABLE notifications
 ADD COLUMN conversation_id text NOT NULL DEFAULT '',
 ADD COLUMN meeting_id text NOT NULL DEFAULT '',
 ADD COLUMN occurrence_id text NOT NULL DEFAULT '';
