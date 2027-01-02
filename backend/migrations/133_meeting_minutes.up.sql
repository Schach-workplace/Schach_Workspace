-- Meeting minutes. Eleven columns with constant defaults, so no table is
-- rewritten and the server from before still works on this schema.
-- purpose: captions (a person switched captions on) or minutes (the server
-- writes the meeting down). pending: sentences that still wait on disk.
-- The tables are locked first and in the order of the server (the meeting
-- before its captions), so that no running request and this upgrade wait for
-- each other. After 5 seconds without a lock the upgrade fails and changes
-- nothing: it is run again at a quieter moment.
SELECT set_config('schach.lock_timeout_before', current_setting('lock_timeout'), true);
SET LOCAL lock_timeout = '5s';
LOCK TABLE connect_meetings IN ACCESS EXCLUSIVE MODE;
LOCK TABLE connect_meeting_occurrences IN SHARE MODE;
LOCK TABLE connect_caption_settings, connect_caption_sessions, connect_caption_consents, connect_meeting_recaps IN ACCESS EXCLUSIVE MODE;
ALTER TABLE connect_caption_sessions ADD COLUMN purpose varchar(16) NOT NULL DEFAULT 'captions';
ALTER TABLE connect_caption_sessions ADD COLUMN pending bigint NOT NULL DEFAULT 0;
-- unheard: the minutes run, but no sound of anybody reaches the server.
ALTER TABLE connect_caption_sessions ADD COLUMN unheard boolean NOT NULL DEFAULT false;
-- The summary of a finished minutes session: '', writing, done or failed.
ALTER TABLE connect_caption_sessions ADD COLUMN minutes_state varchar(16) NOT NULL DEFAULT '';
ALTER TABLE connect_caption_sessions ADD COLUMN minutes_attempts bigint NOT NULL DEFAULT 0;
ALTER TABLE connect_caption_sessions ADD COLUMN minutes_error varchar(64) NOT NULL DEFAULT '';
ALTER TABLE connect_caption_sessions ADD COLUMN minutes_next_at timestamptz;
-- The company's switch for minutes: off until an administrator turns it on.
-- minutes_mode: policy (nobody is asked). The value ask is kept for later.
ALTER TABLE connect_caption_settings ADD COLUMN minutes_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE connect_caption_settings ADD COLUMN minutes_mode varchar(16) NOT NULL DEFAULT 'policy';
-- The switch of one meeting.
ALTER TABLE connect_meetings ADD COLUMN take_minutes boolean NOT NULL DEFAULT true;
-- Who wrote a recap: a person, or auto (minutes written by the computer).
ALTER TABLE connect_meeting_recaps ADD COLUMN origin varchar(16) NOT NULL DEFAULT 'person';
-- Live captions and minutes may run in one call at the same time: at most one
-- active session per call and purpose.
DROP INDEX connect_caption_sessions_active;
CREATE UNIQUE INDEX connect_caption_sessions_active ON connect_caption_sessions(call_id,purpose) WHERE state = 'active';
-- The worker looks every few seconds for the meeting of each running call.
CREATE INDEX connect_meeting_occurrences_call ON connect_meeting_occurrences(company_id,call_id) WHERE call_id <> '';
-- Minutes write the consent of every connected person of the company with
-- source policy: nobody is asked. NOT VALID is a brief lock; the check is
-- validated online afterwards (migrations/online.go).
ALTER TABLE connect_caption_consents DROP CONSTRAINT IF EXISTS connect_caption_consents_source_check;
ALTER TABLE connect_caption_consents ADD CONSTRAINT connect_caption_consents_source_check CHECK (source IN ('requester','participant','policy')) NOT VALID;
SELECT set_config('lock_timeout', current_setting('schach.lock_timeout_before'), true);
