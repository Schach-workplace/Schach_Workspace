-- T036: meeting scheduler and calendar. Additive only.
--
-- connect_meetings is a series (or a single or instant meeting) in one
-- conversation, which is its access authority: every read, write and reminder
-- re-checks the room. It stores the organizer's IANA zone and chosen wall time
-- (local_start, YYYY-MM-DDTHH:MM), the recurrence (JSON) and its canonical
-- RFC 5545 RRULE, a version for optimistic concurrency and the ICS SEQUENCE.
-- (company_id, organizer_id, retry_key) makes create idempotent. A "this and
-- following" edit of a running series ends it (next_series_id) and continues
-- it as a new series (previous_series_id); past occurrences never change.
--
-- connect_meeting_occurrences stores each occurrence's original wall time
-- (recurrence_local, the ICS RECURRENCE-ID), its current wall time and zone,
-- and the resolved UTC instants (start_at, end_at). resolution records how a
-- DST gap or fold was resolved. reminder_at and the lease columns drive the
-- leased reminder worker; call_id links the call started for it.
--
-- connect_meeting_invitees holds each invitee's series answer;
-- connect_meeting_responses holds per-occurrence answers;
-- connect_meeting_reminders records each delivered reminder, once per
-- occurrence version.
CREATE TABLE connect_meetings (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 organizer_id varchar(80) NOT NULL,
 retry_key varchar(100) NOT NULL,
 request_hash varchar(64) NOT NULL,
 previous_series_id varchar(80) NOT NULL DEFAULT '',
 next_series_id varchar(80) NOT NULL DEFAULT '',
 title varchar(200) NOT NULL,
 description text NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
 kind varchar(16) NOT NULL CHECK (kind IN ('instant','one_time','recurring')),
 time_zone varchar(64) NOT NULL,
 local_start varchar(16) NOT NULL,
 duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 5 AND 1440),
 recurrence varchar(400) NOT NULL DEFAULT '',
 rrule varchar(200) NOT NULL DEFAULT '',
 reminder_minutes integer NOT NULL DEFAULT 10 CHECK (reminder_minutes BETWEEN -1 AND 1440),
 state varchar(16) NOT NULL CHECK (state IN ('scheduled','cancelled')),
 version bigint NOT NULL,
 sequence bigint NOT NULL,
 created_at text NOT NULL,
 updated_at text NOT NULL,
 UNIQUE (company_id,id),
 UNIQUE (company_id,organizer_id,retry_key),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY (company_id,organizer_id) REFERENCES memberships(company_id,user_id)
);
CREATE INDEX connect_meetings_conversation ON connect_meetings(company_id,conversation_id);
CREATE TABLE connect_meeting_occurrences (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 meeting_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 recurrence_local varchar(16) NOT NULL,
 time_zone varchar(64) NOT NULL,
 local_start varchar(16) NOT NULL,
 start_at timestamptz NOT NULL,
 end_at timestamptz NOT NULL,
 resolution varchar(16) NOT NULL CHECK (resolution IN ('exact','gap_shifted','fold_first')),
 state varchar(16) NOT NULL CHECK (state IN ('scheduled','cancelled','removed')),
 overridden boolean NOT NULL DEFAULT false,
 version bigint NOT NULL,
 sequence bigint NOT NULL,
 reminder_at timestamptz,
 reminder_lease_token varchar(80) NOT NULL DEFAULT '',
 reminder_lease_until timestamptz,
 reminder_attempts integer NOT NULL DEFAULT 0,
 reminded_version bigint NOT NULL DEFAULT 0,
 call_id varchar(80) NOT NULL DEFAULT '',
 CHECK (end_at > start_at),
 UNIQUE (meeting_id,recurrence_local),
 FOREIGN KEY (company_id,meeting_id) REFERENCES connect_meetings(company_id,id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
CREATE INDEX connect_meeting_occurrences_start ON connect_meeting_occurrences(company_id,start_at);
CREATE INDEX connect_meeting_occurrences_reminder ON connect_meeting_occurrences(reminder_at) WHERE reminder_at IS NOT NULL;
CREATE TABLE connect_meeting_invitees (
 meeting_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 company_id varchar(80) NOT NULL,
 role varchar(16) NOT NULL CHECK (role IN ('organizer','attendee')),
 response varchar(16) NOT NULL CHECK (response IN ('needs_action','accepted','declined','tentative')),
 version bigint NOT NULL,
 updated_at text NOT NULL,
 PRIMARY KEY (meeting_id,user_id),
 FOREIGN KEY (company_id,meeting_id) REFERENCES connect_meetings(company_id,id),
 FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id)
);
CREATE INDEX connect_meeting_invitees_user ON connect_meeting_invitees(company_id,user_id);
CREATE TABLE connect_meeting_responses (
 occurrence_id varchar(80) NOT NULL REFERENCES connect_meeting_occurrences(id),
 user_id varchar(80) NOT NULL,
 company_id varchar(80) NOT NULL,
 meeting_id varchar(80) NOT NULL,
 response varchar(16) NOT NULL CHECK (response IN ('accepted','declined','tentative')),
 updated_at text NOT NULL,
 PRIMARY KEY (occurrence_id,user_id),
 FOREIGN KEY (company_id,meeting_id) REFERENCES connect_meetings(company_id,id),
 FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id)
);
CREATE INDEX idx_connect_meeting_responses_meeting_id ON connect_meeting_responses(meeting_id);
CREATE TABLE connect_meeting_reminders (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 meeting_id varchar(80) NOT NULL,
 occurrence_id varchar(80) NOT NULL REFERENCES connect_meeting_occurrences(id),
 occurrence_version bigint NOT NULL,
 conversation_id varchar(80) NOT NULL,
 event_id varchar(80) NOT NULL DEFAULT '',
 recipients integer NOT NULL DEFAULT 0,
 created_at text NOT NULL,
 UNIQUE (occurrence_id,occurrence_version),
 FOREIGN KEY (company_id,meeting_id) REFERENCES connect_meetings(company_id,id)
);
CREATE INDEX idx_connect_meeting_reminders_event_id ON connect_meeting_reminders(event_id);
