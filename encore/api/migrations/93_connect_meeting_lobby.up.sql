-- T038: prejoin and lobby. Additive only.
--
-- One admission state machine for an occurrence, for members and guests
-- alike. Guests keep their T037 rows (connect_meeting_guests); members get
-- connect_meeting_lobby_entries, one row per occurrence and person:
-- waiting -> admitted | rejected, admitted -> removed | left, and a new
-- request after rejected/removed (rate limited by requests and decided_at).
-- turned_away is sticky: set when the host rejects or removes the person,
-- kept through later requests, leaves and rejoins, and cleared only by an
-- explicit host admit. A person turned away is never admitted automatically.
--
-- connect_meeting_lobbies holds the occurrence's admission settings: locked
-- (no new entrant except the host), lobby_mode ('guests': invited members
-- enter directly; 'everyone': every non-host waits), capacity (seats,
-- one of them always held for the host) and call_id, the call the
-- occurrence runs in (so the call token path finds the occurrence of a call
-- through an index). A missing row means the defaults.
--
-- connect_meeting_lobby_notices ties a host notification (a meeting_lobby
-- event in the room, its audience narrowed to the host) to the person who
-- asked to enter, so the notification center shows it only while that
-- request is still waiting. Notices are deleted when the request is decided
-- or withdrawn.
--
-- occurrence_id references connect_meeting_occurrences(id) alone, like the
-- T036/T037 tables: occurrences have no (company_id,id) key to reference, and
-- every query filters by company_id as well.
--
-- Constraint and index names are spelled out so the GORM models (SQLite
-- tests, -migrate) declare exactly the same CHECKs, uniques and indexes.
CREATE TABLE connect_meeting_lobbies (
 occurrence_id varchar(80) PRIMARY KEY REFERENCES connect_meeting_occurrences(id),
 company_id varchar(80) NOT NULL,
 meeting_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 call_id varchar(80) NOT NULL DEFAULT '',
 locked boolean NOT NULL DEFAULT false,
 locked_by varchar(80) NOT NULL DEFAULT '',
 locked_at timestamptz,
 lobby_mode varchar(16) NOT NULL DEFAULT 'guests' CONSTRAINT connect_meeting_lobbies_lobby_mode_check CHECK (lobby_mode IN ('guests','everyone')),
 capacity integer NOT NULL DEFAULT 100 CONSTRAINT connect_meeting_lobbies_capacity_check CHECK (capacity BETWEEN 2 AND 150),
 version bigint NOT NULL,
 updated_at timestamptz NOT NULL,
 FOREIGN KEY (company_id,meeting_id) REFERENCES connect_meetings(company_id,id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
-- One call is bound to at most one occurrence.
CREATE UNIQUE INDEX connect_meeting_lobbies_call ON connect_meeting_lobbies(company_id,call_id) WHERE call_id <> '';
CREATE TABLE connect_meeting_lobby_entries (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 meeting_id varchar(80) NOT NULL,
 occurrence_id varchar(80) NOT NULL REFERENCES connect_meeting_occurrences(id),
 conversation_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 state varchar(16) NOT NULL CONSTRAINT connect_meeting_lobby_entries_state_check CHECK (state IN ('waiting','admitted','rejected','removed','left')),
 version bigint NOT NULL,
 requests integer NOT NULL DEFAULT 0 CONSTRAINT connect_meeting_lobby_entries_requests_check CHECK (requests >= 0),
 end_reason varchar(32) NOT NULL DEFAULT '',
 decided_by varchar(80) NOT NULL DEFAULT '',
 requested_at timestamptz,
 admitted_at timestamptz,
 decided_at timestamptz,
 turned_away boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL,
 FOREIGN KEY (company_id,meeting_id) REFERENCES connect_meetings(company_id,id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
CREATE UNIQUE INDEX connect_meeting_lobby_entries_member_key ON connect_meeting_lobby_entries(occurrence_id,user_id);
CREATE INDEX connect_meeting_lobby_entries_occurrence ON connect_meeting_lobby_entries(company_id,occurrence_id,state);
CREATE TABLE connect_meeting_lobby_notices (
 event_id varchar(80) PRIMARY KEY REFERENCES communication_events(id),
 company_id varchar(80) NOT NULL,
 meeting_id varchar(80) NOT NULL,
 occurrence_id varchar(80) NOT NULL REFERENCES connect_meeting_occurrences(id),
 subject_kind varchar(8) NOT NULL CONSTRAINT connect_meeting_lobby_notices_subject_kind_check CHECK (subject_kind IN ('member','guest')),
 subject_id varchar(80) NOT NULL,
 subject_version bigint NOT NULL,
 created_at timestamptz NOT NULL,
 FOREIGN KEY (company_id,meeting_id) REFERENCES connect_meetings(company_id,id)
);
CREATE INDEX connect_meeting_lobby_notices_subject ON connect_meeting_lobby_notices(company_id,subject_id);
