-- T039: host roles and moderation. Additive only. (Written as migration 92 on
-- its branch; renumbered 94 at the integration after T040 took 92 and T038
-- took 93.)
--
-- connect_meeting_controls holds the per-occurrence meeting state a host
-- controls: the current host (host_id; '' means the meeting's organizer),
-- the audio lock (mute-all without "allow unmute": participants cannot unmute
-- themselves) and "ended for all". The meeting lock is T038's
-- connect_meeting_lobbies.locked (one lock state).
--
-- connect_meeting_participants is one principal's moderation state in one
-- occurrence: a member (principal_id is the user id) or a meeting guest
-- (principal_id is the connect_meeting_guests id). role is cohost or
-- participant (the host lives in connect_meeting_controls); a guest can never
-- be promoted (CHECK). A co-host role is bound to the room membership epoch
-- it was granted under (role_epoch), so it ends with that membership. The
-- media flags are restrictions set by a moderator; only the person can lift
-- audio_muted and video_stopped (consent before unmute), only a moderator
-- share_stopped. removed: no new call grant for this occurrence until a
-- moderator re-admits (the same removal as the T038 lobby entry). call_id is
-- the call the principal last got a grant for; the call checks read the row
-- of the occurrence the call is bound to (connect_meeting_lobbies.call_id).
-- in_call_at is when the gateways last saw the principal connected.
--
-- connect_meeting_moderation_notices are the realtime "moderation" frames
-- to the affected member, numbered per user (connect_meeting_notice_counters,
-- incremented under its row lock so revisions follow commit order).
--
-- connect_meeting_provider_ops is the durable, leased queue of provider
-- permission changes and removals (latest wins per call and identity).
--
-- connect_meeting_lobbies.bound_at is when the lobby's call was bound: a
-- running call the meeting adopted is older than the meeting, and its host
-- does not count as away before the bind. Nullable, no default: adding it
-- rewrites nothing.
--
-- Constraint and index names are spelled out so the GORM models (SQLite
-- tests, -migrate) declare exactly the same CHECKs, uniques and indexes.
CREATE TABLE connect_meeting_controls (
 occurrence_id varchar(80) PRIMARY KEY REFERENCES connect_meeting_occurrences(id),
 company_id varchar(80) NOT NULL,
 meeting_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 host_id varchar(80) NOT NULL DEFAULT '',
 audio_locked boolean NOT NULL DEFAULT false,
 ended_at timestamptz,
 ended_by varchar(80) NOT NULL DEFAULT '',
 version bigint NOT NULL,
 updated_at timestamptz NOT NULL,
 FOREIGN KEY (company_id,meeting_id) REFERENCES connect_meetings(company_id,id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
CREATE INDEX connect_meeting_controls_meeting ON connect_meeting_controls(company_id,meeting_id);
CREATE TABLE connect_meeting_participants (
 occurrence_id varchar(80) NOT NULL REFERENCES connect_meeting_occurrences(id),
 principal_id varchar(80) NOT NULL,
 company_id varchar(80) NOT NULL,
 meeting_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 principal_kind varchar(8) NOT NULL CONSTRAINT connect_meeting_participants_kind_check CHECK (principal_kind IN ('member','guest')),
 role varchar(16) NOT NULL CONSTRAINT connect_meeting_participants_role_check CHECK (role IN ('cohost','participant') AND (principal_kind = 'member' OR role = 'participant')),
 role_epoch bigint NOT NULL DEFAULT 0,
 call_id varchar(80) NOT NULL DEFAULT '',
 audio_muted boolean NOT NULL DEFAULT false,
 unmute_allowed boolean NOT NULL DEFAULT false,
 video_stopped boolean NOT NULL DEFAULT false,
 share_stopped boolean NOT NULL DEFAULT false,
 removed boolean NOT NULL DEFAULT false,
 removed_by varchar(80) NOT NULL DEFAULT '',
 removed_at timestamptz,
 unmute_requested_at timestamptz,
 joined_at timestamptz,
 in_call_at timestamptz,
 version bigint NOT NULL,
 updated_at timestamptz NOT NULL,
 PRIMARY KEY (occurrence_id,principal_id),
 FOREIGN KEY (company_id,meeting_id) REFERENCES connect_meetings(company_id,id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
CREATE TABLE connect_meeting_moderation_notices (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 revision bigint NOT NULL,
 conversation_id varchar(80) NOT NULL,
 meeting_id varchar(80) NOT NULL,
 occurrence_id varchar(80) NOT NULL,
 call_id varchar(80) NOT NULL DEFAULT '',
 action varchar(32) NOT NULL,
 created_at timestamptz NOT NULL,
 CONSTRAINT connect_meeting_moderation_notices_revision UNIQUE (company_id,user_id,revision)
);
CREATE INDEX connect_meeting_moderation_notices_recent ON connect_meeting_moderation_notices(company_id,created_at);
CREATE TABLE connect_meeting_notice_counters (
 company_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 revision bigint NOT NULL DEFAULT 0,
 PRIMARY KEY (company_id,user_id)
);
CREATE TABLE connect_meeting_provider_ops (
 call_id varchar(80) NOT NULL,
 identity varchar(200) NOT NULL,
 company_id varchar(80) NOT NULL,
 operation varchar(24) NOT NULL CONSTRAINT connect_meeting_provider_ops_operation_check CHECK (operation IN ('update_permissions','remove_participant')),
 sources varchar(200) NOT NULL DEFAULT '',
 revision bigint NOT NULL DEFAULT 1,
 attempts integer NOT NULL DEFAULT 0,
 lease_token varchar(80) NOT NULL DEFAULT '',
 lease_until timestamptz,
 done boolean NOT NULL DEFAULT false,
 last_error varchar(40) NOT NULL DEFAULT '',
 updated_at timestamptz NOT NULL,
 PRIMARY KEY (call_id,identity)
);
CREATE INDEX connect_meeting_provider_ops_pending ON connect_meeting_provider_ops(lease_until) WHERE NOT done;
ALTER TABLE connect_meeting_lobbies ADD COLUMN bound_at timestamptz;
