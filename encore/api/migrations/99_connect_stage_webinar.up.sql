-- T043: stage channels and webinar mode.
--
-- A stage is a T034 voice room whose sessions have an audience: its calls
-- carry stage = true (fixed when the session starts), people join as
-- listeners who may only subscribe, and the speaker role
-- (connect_stage_participants) decides what a call grant may publish. The
-- T028 grant, reservation, report and expiry path is unchanged.
--
-- Lock footprint: the new columns have constant defaults (catalog-only ADD
-- COLUMN, no rewrite) and the CHECKs on the existing tables are added NOT
-- VALID (no scan under ACCESS EXCLUSIVE; new and updated rows are checked at
-- once). The online runner validates them later (online.go).
ALTER TABLE communication_voice_rooms ADD COLUMN stage boolean NOT NULL DEFAULT false;
ALTER TABLE communication_voice_rooms ADD COLUMN audience_cap integer NOT NULL DEFAULT 0;
ALTER TABLE communication_voice_rooms ADD CONSTRAINT communication_voice_rooms_stage_check CHECK (audience_cap BETWEEN 0 AND 1000 AND (NOT stage OR audience_cap >= 1)) NOT VALID;
ALTER TABLE communication_calls ADD COLUMN stage boolean NOT NULL DEFAULT false;
ALTER TABLE communication_calls ADD CONSTRAINT communication_calls_stage_check CHECK (NOT stage OR mode = 'voice_room') NOT VALID;
-- One row per person and stage session. role is valid only under role_epoch
-- (the room membership epoch it was granted in). request is the open
-- request-to-speak or invitation. revision grows with every change of the row.
CREATE TABLE connect_stage_participants (
 call_id varchar(80) NOT NULL REFERENCES communication_calls(id),
 user_id varchar(80) NOT NULL,
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 role varchar(16) NOT NULL CONSTRAINT connect_stage_participants_role_check CHECK (role IN ('speaker','listener')),
 request varchar(16) NOT NULL DEFAULT '' CONSTRAINT connect_stage_participants_request_check CHECK (request IN ('','requested','invited') AND (request = '' OR role = 'listener')),
 role_epoch bigint NOT NULL DEFAULT 0,
 revision bigint NOT NULL DEFAULT 1 CONSTRAINT connect_stage_participants_revision_check CHECK (revision > 0),
 requested_at timestamptz,
 changed_by varchar(80) NOT NULL DEFAULT '',
 unconfirmed_since timestamptz NOT NULL,
 updated_at timestamptz NOT NULL,
 PRIMARY KEY (call_id, user_id),
 FOREIGN KEY (company_id, conversation_id) REFERENCES conversations(company_id, id)
);
CREATE INDEX connect_stage_participants_queue ON connect_stage_participants(call_id, requested_at) WHERE request <> '';
CREATE INDEX connect_stage_participants_speakers ON connect_stage_participants(call_id) WHERE role = 'speaker';
-- T039 SEAM (begin): pending provider permission changes, same columns as
-- T039's connect_meeting_provider_ops. When T039 is merged, delete this block
-- (and its DROP in the down file) together with call_permission_seam.go.
CREATE TABLE connect_call_permission_ops (
 call_id varchar(80) NOT NULL,
 identity varchar(200) NOT NULL,
 company_id varchar(80) NOT NULL,
 operation varchar(24) NOT NULL CONSTRAINT connect_call_permission_ops_operation_check CHECK (operation IN ('update_permissions','remove_participant')),
 sources varchar(200) NOT NULL DEFAULT '',
 revision bigint NOT NULL DEFAULT 1,
 attempts bigint NOT NULL DEFAULT 0,
 lease_token varchar(80) NOT NULL DEFAULT '',
 lease_until timestamptz,
 done boolean NOT NULL DEFAULT false,
 last_error varchar(40) NOT NULL DEFAULT '',
 updated_at timestamptz NOT NULL,
 PRIMARY KEY (call_id, identity)
);
CREATE INDEX connect_call_permission_ops_pending ON connect_call_permission_ops(lease_until) WHERE NOT done;
-- T039 SEAM (end)
-- A webinar is a scheduled event on a channel's stage: registration, moderated
-- questions and the stage's audience cap. At most one is open per channel.
-- content_purged: retention removed its registrations, questions and text.
CREATE TABLE connect_webinars (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 voice_room_id varchar(80) NOT NULL REFERENCES communication_voice_rooms(id),
 title varchar(120) NOT NULL,
 description varchar(2000) NOT NULL DEFAULT '',
 starts_at timestamptz NOT NULL,
 registration_required boolean NOT NULL DEFAULT true,
 questions_open boolean NOT NULL DEFAULT true,
 state varchar(16) NOT NULL DEFAULT 'open' CONSTRAINT connect_webinars_state_check CHECK (state IN ('open','closed','cancelled') AND (state = 'open') = (closed_at IS NULL)),
 closed_at timestamptz,
 content_purged boolean NOT NULL DEFAULT false,
 version bigint NOT NULL DEFAULT 1 CONSTRAINT connect_webinars_version_check CHECK (version > 0),
 created_by varchar(80) NOT NULL,
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL,
 FOREIGN KEY (company_id, conversation_id) REFERENCES conversations(company_id, id)
);
CREATE UNIQUE INDEX connect_webinars_open ON connect_webinars(company_id, conversation_id) WHERE state = 'open';
CREATE INDEX connect_webinars_retention ON connect_webinars((COALESCE(closed_at, starts_at))) WHERE NOT content_purged;
-- Registration data is shown to the room's owners and moderators only (each
-- person sees their own). Withdrawing deletes the row.
CREATE TABLE connect_webinar_registrations (
 webinar_id varchar(80) NOT NULL REFERENCES connect_webinars(id),
 user_id varchar(80) NOT NULL,
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 note varchar(500) NOT NULL DEFAULT '',
 member_epoch bigint NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL,
 PRIMARY KEY (webinar_id, user_id)
);
CREATE TABLE connect_webinar_questions (
 id varchar(80) PRIMARY KEY,
 webinar_id varchar(80) NOT NULL REFERENCES connect_webinars(id),
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 author_id varchar(80) NOT NULL,
 client_key varchar(100) NOT NULL,
 body varchar(1000) NOT NULL,
 state varchar(16) NOT NULL DEFAULT 'pending' CONSTRAINT connect_webinar_questions_state_check CHECK (state IN ('pending','approved','answered','dismissed')),
 moderated_by varchar(80) NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX connect_webinar_questions_retry ON connect_webinar_questions(webinar_id, author_id, client_key);
CREATE INDEX connect_webinar_questions_list ON connect_webinar_questions(webinar_id, created_at, id);
