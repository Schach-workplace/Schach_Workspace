-- T034: huddles and persistent voice rooms.
--
-- A huddle or a voice room session is a T028 call (communication_calls) with
-- a mode: '' is a ringing call (every call before this migration), 'huddle'
-- an ad-hoc session in a text channel or DM, 'voice_room' one on-demand RTC
-- generation of a persistent voice room definition. A session rings nobody:
-- it has no call_started event (so no invitation, push or missed call), and
-- it uses the T028 grant, reservation, report and expiry path unchanged.
-- voice_room_id names the definition (empty for other modes),
-- session_generation is the definition's generation the session allocated
-- (1, 2, ... per definition; 0 otherwise), thread_root_id is the optional
-- message a huddle started its thread with.
--
-- Lock footprint: the four columns have constant defaults (catalog-only ADD
-- COLUMN, no rewrite) and the CHECK on the existing calls table is added NOT
-- VALID (no scan under ACCESS EXCLUSIVE; new and updated rows are checked at
-- once). The online runner validates it later (backend/migrations/online.go).
-- The partial index serving "the active session of this room" is built
-- CONCURRENTLY by migrations.ApplyOnline; until it exists the lookup runs
-- under the room row lock on the existing calls indexes.
ALTER TABLE communication_calls ADD COLUMN mode varchar(20) NOT NULL DEFAULT '';
ALTER TABLE communication_calls ADD COLUMN voice_room_id varchar(80) NOT NULL DEFAULT '';
ALTER TABLE communication_calls ADD COLUMN session_generation bigint NOT NULL DEFAULT 0;
ALTER TABLE communication_calls ADD COLUMN thread_root_id varchar(80) NOT NULL DEFAULT '';
ALTER TABLE communication_calls ADD CONSTRAINT communication_calls_mode_check CHECK (mode IN ('','huddle','voice_room') AND session_generation >= 0 AND (mode = 'voice_room') = (voice_room_id <> '')) NOT VALID;
-- One persistent voice room definition per channel (deleted definitions are
-- kept for audit and the thread they own, and free the channel). state is
-- open (joinable), archived (kept, not joinable) or deleted. generation counts
-- the sessions the definition allocated; thread_root_id is the channel
-- message whose thread holds the room's notes. version is the edit
-- precondition. Nothing here grants access: every read and join is
-- authorized against the channel (conversationAccess).
CREATE TABLE communication_voice_rooms (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 name varchar(80) NOT NULL,
 kind varchar(20) NOT NULL DEFAULT 'audio' CHECK (kind IN ('audio','video')),
 state varchar(20) NOT NULL DEFAULT 'open' CHECK (state IN ('open','archived','deleted')),
 thread_root_id varchar(80) NOT NULL DEFAULT '',
 generation bigint NOT NULL DEFAULT 0 CHECK (generation >= 0),
 version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
 created_by varchar(80) NOT NULL,
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL,
 FOREIGN KEY (company_id, conversation_id) REFERENCES conversations(company_id, id)
);
CREATE UNIQUE INDEX communication_voice_rooms_channel ON communication_voice_rooms(company_id, conversation_id) WHERE state <> 'deleted';
