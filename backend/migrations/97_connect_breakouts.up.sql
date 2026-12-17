-- T042: breakout rooms. Additive only: new tables, and one defaulted column on
-- each of the two main-call grant tables.
--
-- connect_breakout_sets: one row per meeting occurrence (a reopening reuses
-- it). generation counts openings: every opening gives each room a new provider
-- room (media_room), so nothing of an earlier opening can enter a later one.
-- closes_at is the server's deadline (timed opening or close countdown).
--
-- connect_breakout_assignments: one row per principal and occurrence (the
-- primary key), so a person has exactly one place: in_room in room_id, or in
-- the main room. generation grows with every change of place and is never
-- reset; a grant or request naming an older one is refused. room_id is kept
-- after a close or a return, as the plan for a reopening. member_epoch is the
-- room membership a member was placed under; a later one is placed anew.
-- returned_at is when the person last came back from a room: the call's seat
-- cap (T041) keeps their seat for the way back to the main room.
--
-- connect_breakout_grants: media grants for a breakout's provider room. It is
-- separate from the main-call grant tables on purpose: no main-call path can
-- accept a breakout grant and no breakout path a main-call grant. The partial
-- unique index allows one active breakout grant per principal and occurrence.
-- room_id has no foreign key: a later plan may delete a room, its grants stay.
--
-- breakouts on the main-call grants records that the client that asked for the
-- grant can follow its person into a breakout room. Older clients never say
-- so (default false) and are never moved out of the main room.
--
-- The CHECKs are on new, empty tables, so none needs NOT VALID or an online
-- validation. Constraint and index names are spelled out so the GORM models
-- (SQLite tests, -migrate) declare the same ones.
ALTER TABLE communication_call_grants ADD COLUMN breakouts boolean NOT NULL DEFAULT false;
ALTER TABLE connect_meeting_guest_grants ADD COLUMN breakouts boolean NOT NULL DEFAULT false;
CREATE TABLE connect_breakout_sets (
 id varchar(80) PRIMARY KEY,
 occurrence_id varchar(80) NOT NULL REFERENCES connect_meeting_occurrences(id),
 company_id varchar(80) NOT NULL,
 meeting_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 call_id varchar(80) NOT NULL DEFAULT '',
 state varchar(16) NOT NULL CONSTRAINT connect_breakout_sets_state_check CHECK (state IN ('planned','open','closed') AND (state <> 'open' OR call_id <> '')),
 generation bigint NOT NULL DEFAULT 0 CONSTRAINT connect_breakout_sets_generation_check CHECK (generation >= 0),
 version bigint NOT NULL,
 closes_at timestamptz,
 opened_at timestamptz,
 opened_by varchar(80) NOT NULL DEFAULT '',
 closed_at timestamptz,
 closed_by varchar(80) NOT NULL DEFAULT '',
 close_reason varchar(32) NOT NULL DEFAULT '',
 presence_checked_at timestamptz,
 created_by varchar(80) NOT NULL,
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL,
 FOREIGN KEY (company_id,meeting_id) REFERENCES connect_meetings(company_id,id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
CREATE UNIQUE INDEX connect_breakout_sets_occurrence_key ON connect_breakout_sets(occurrence_id);
CREATE INDEX connect_breakout_sets_call ON connect_breakout_sets(call_id);
CREATE INDEX connect_breakout_sets_open ON connect_breakout_sets(presence_checked_at) WHERE state = 'open';
CREATE TABLE connect_breakout_rooms (
 id varchar(80) PRIMARY KEY,
 set_id varchar(80) NOT NULL REFERENCES connect_breakout_sets(id),
 company_id varchar(80) NOT NULL,
 name varchar(240) NOT NULL,
 position integer NOT NULL,
 media_room varchar(80) NOT NULL DEFAULT ''
);
CREATE INDEX connect_breakout_rooms_set ON connect_breakout_rooms(set_id,position);
CREATE UNIQUE INDEX connect_breakout_rooms_media_key ON connect_breakout_rooms(media_room) WHERE media_room <> '';
CREATE TABLE connect_breakout_assignments (
 occurrence_id varchar(80) NOT NULL REFERENCES connect_meeting_occurrences(id),
 principal_id varchar(80) NOT NULL,
 principal_kind varchar(8) NOT NULL CONSTRAINT connect_breakout_assignments_kind_check CHECK (principal_kind IN ('member','guest')),
 company_id varchar(80) NOT NULL,
 set_id varchar(80) NOT NULL REFERENCES connect_breakout_sets(id),
 room_id varchar(80) NOT NULL DEFAULT '',
 member_epoch bigint NOT NULL DEFAULT 0,
 in_room boolean NOT NULL DEFAULT false CONSTRAINT connect_breakout_assignments_place_check CHECK (NOT in_room OR room_id <> ''),
 generation bigint NOT NULL CONSTRAINT connect_breakout_assignments_generation_check CHECK (generation >= 1),
 assigned_by varchar(80) NOT NULL,
 updated_at timestamptz NOT NULL,
 returned_at timestamptz,
 PRIMARY KEY (occurrence_id,principal_id)
);
CREATE INDEX connect_breakout_assignments_room ON connect_breakout_assignments(set_id,room_id);
CREATE TABLE connect_breakout_grants (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 occurrence_id varchar(80) NOT NULL REFERENCES connect_meeting_occurrences(id),
 conversation_id varchar(80) NOT NULL,
 set_id varchar(80) NOT NULL REFERENCES connect_breakout_sets(id),
 room_id varchar(80) NOT NULL,
 media_room varchar(80) NOT NULL,
 call_id varchar(80) NOT NULL,
 principal_kind varchar(8) NOT NULL CONSTRAINT connect_breakout_grants_kind_check CHECK (principal_kind IN ('member','guest')),
 principal_id varchar(80) NOT NULL,
 device_id varchar(80) NOT NULL DEFAULT '',
 session_hash varchar(64) NOT NULL DEFAULT '',
 member_epoch bigint NOT NULL DEFAULT 0,
 identity varchar(200) NOT NULL,
 set_generation bigint NOT NULL,
 generation bigint NOT NULL,
 active boolean NOT NULL,
 expires_at timestamptz NOT NULL,
 joined_at timestamptz,
 checked_at timestamptz NOT NULL,
 alone_since timestamptz,
 created_at timestamptz NOT NULL,
 FOREIGN KEY (company_id,call_id) REFERENCES communication_calls(company_id,id)
);
CREATE UNIQUE INDEX connect_breakout_grants_identity_key ON connect_breakout_grants(identity);
CREATE UNIQUE INDEX connect_breakout_grants_one_active ON connect_breakout_grants(occurrence_id,principal_id) WHERE active;
CREATE INDEX connect_breakout_grants_call ON connect_breakout_grants(call_id,principal_id);
CREATE INDEX connect_breakout_grants_checked ON connect_breakout_grants(checked_at) WHERE active;
CREATE TABLE connect_breakout_announcements (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 set_id varchar(80) NOT NULL REFERENCES connect_breakout_sets(id),
 generation bigint NOT NULL,
 author_id varchar(80) NOT NULL,
 retry_key varchar(100) NOT NULL,
 text varchar(2000) NOT NULL,
 created_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX connect_breakout_announcements_retry_key ON connect_breakout_announcements(set_id,author_id,retry_key);
CREATE INDEX connect_breakout_announcements_recent ON connect_breakout_announcements(set_id,generation,created_at);
