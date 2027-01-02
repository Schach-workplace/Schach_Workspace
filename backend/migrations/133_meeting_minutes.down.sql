-- The index from before holds one active session per call, so minutes that
-- still run end here. Their record stays and expires like every transcript.
UPDATE connect_caption_sessions SET state = 'ended', reason = 'migration_down', version = version + 1, ended_at = COALESCE(ended_at, now()), expires_at = COALESCE(expires_at, now() + retention_days * interval '1 day'), updated_at = now() WHERE state = 'active' AND purpose = 'minutes';
DROP INDEX connect_caption_sessions_active;
CREATE UNIQUE INDEX connect_caption_sessions_active ON connect_caption_sessions(call_id) WHERE state = 'active';
DROP INDEX connect_meeting_occurrences_call;
-- The check from before does not know policy: these people count as asked.
UPDATE connect_caption_consents SET source = 'participant' WHERE source = 'policy';
ALTER TABLE connect_caption_consents DROP CONSTRAINT IF EXISTS connect_caption_consents_source_check;
ALTER TABLE connect_caption_consents ADD CONSTRAINT connect_caption_consents_source_check CHECK (source IN ('requester','participant'));
ALTER TABLE connect_meeting_recaps DROP COLUMN origin;
ALTER TABLE connect_meetings DROP COLUMN take_minutes;
ALTER TABLE connect_caption_settings DROP COLUMN minutes_mode;
ALTER TABLE connect_caption_settings DROP COLUMN minutes_enabled;
ALTER TABLE connect_caption_sessions DROP COLUMN minutes_next_at;
ALTER TABLE connect_caption_sessions DROP COLUMN minutes_error;
ALTER TABLE connect_caption_sessions DROP COLUMN minutes_attempts;
ALTER TABLE connect_caption_sessions DROP COLUMN minutes_state;
ALTER TABLE connect_caption_sessions DROP COLUMN unheard;
ALTER TABLE connect_caption_sessions DROP COLUMN pending;
ALTER TABLE connect_caption_sessions DROP COLUMN purpose;
