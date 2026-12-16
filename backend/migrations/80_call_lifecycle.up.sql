-- T028: canonical call invitation and participant lifecycle.
-- communication_calls.phase is the canonical call state (ringing, connecting,
-- active, reconnecting, ended, missed, cancelled, declined, failed); the legacy
-- state column (active/ended/missed) stays the projection older clients read.
-- An empty phase marks a call written before this migration: readers derive it
-- from state, so no existing row is rewritten. lifecycle_version moves on every
-- phase change; version keeps its meaning (the End precondition).
-- The new columns have constant defaults (no table rewrite on PostgreSQL 11+).
-- Their CHECK constraints are added NOT VALID so this migration never scans
-- communication_calls under ACCESS EXCLUSIVE; new and updated rows are checked
-- at once, and the online constraint runner validates existing rows later
-- (SHARE UPDATE EXCLUSIVE, concurrent with reads and writes).
ALTER TABLE communication_calls ADD COLUMN phase varchar(20) NOT NULL DEFAULT '';
ALTER TABLE communication_calls ADD COLUMN end_reason varchar(40) NOT NULL DEFAULT '';
ALTER TABLE communication_calls ADD COLUMN lifecycle_version bigint NOT NULL DEFAULT 0;
ALTER TABLE communication_calls ADD COLUMN answered_at timestamptz;
ALTER TABLE communication_calls ADD COLUMN connected_at timestamptz;
ALTER TABLE communication_calls ADD CONSTRAINT communication_calls_phase_check CHECK (phase IN ('','ringing','connecting','active','reconnecting','ended','missed','cancelled','declined','failed')) NOT VALID;
ALTER TABLE communication_calls ADD CONSTRAINT communication_calls_lifecycle_version_check CHECK (lifecycle_version >= 0) NOT VALID;
-- One row per call and person. device_id/reservation_id hold the per-user
-- answer reservation: exactly one device of a person owns the call at a time.
-- signaling_at, media_active_at and first_audio_at/first_video_at are separate
-- observations of the current reservation (T028.03). report_seq fences
-- duplicate and out-of-order client reports; provider_event_at (provider event
-- time, unix seconds) fences late provider participant events.
CREATE TABLE communication_call_participants (
 call_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 state varchar(20) NOT NULL CHECK (state IN ('invited','ringing','accepted','admitted','connecting','media_active','reconnecting','left','declined','missed','kicked')),
 reason varchar(40) NOT NULL DEFAULT '',
 device_id varchar(80) NOT NULL DEFAULT '',
 reservation_id varchar(80) NOT NULL DEFAULT '',
 reservation_epoch bigint NOT NULL DEFAULT 0 CHECK (reservation_epoch >= 0),
 report_seq bigint NOT NULL DEFAULT 0 CHECK (report_seq >= 0),
 provider_event_at bigint NOT NULL DEFAULT 0 CHECK (provider_event_at >= 0),
 version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
 reserved_at timestamptz,
 signaling_at timestamptz,
 media_active_at timestamptz,
 first_audio_at timestamptz,
 first_video_at timestamptz,
 left_at timestamptz,
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL,
 PRIMARY KEY (call_id, user_id),
 FOREIGN KEY (company_id, call_id) REFERENCES communication_calls(company_id, id) ON DELETE CASCADE,
 FOREIGN KEY (company_id, conversation_id) REFERENCES conversations(company_id, id),
 FOREIGN KEY (company_id, user_id) REFERENCES memberships(company_id, user_id)
);
CREATE INDEX communication_call_participants_user ON communication_call_participants(company_id, user_id, call_id);
-- Append-only participant history (T028.02): every applied state change and
-- every first signaling/media/frame observation, with a fixed reason class and
-- its source. No media content, no provider payload.
CREATE TABLE communication_call_participant_events (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 call_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 device_id varchar(80) NOT NULL DEFAULT '',
 event varchar(30) NOT NULL,
 from_state varchar(20) NOT NULL DEFAULT '',
 to_state varchar(20) NOT NULL DEFAULT '',
 reason varchar(40) NOT NULL DEFAULT '',
 source varchar(20) NOT NULL CHECK (source IN ('client','gateway','provider','server','worker')),
 created_at timestamptz NOT NULL,
 FOREIGN KEY (company_id, call_id) REFERENCES communication_calls(company_id, id) ON DELETE CASCADE
);
CREATE INDEX communication_call_participant_events_call ON communication_call_participant_events(call_id, created_at, id);
