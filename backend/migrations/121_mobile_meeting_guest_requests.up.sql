-- Guests of a meeting. Additive only: the server from before keeps working on
-- this schema.
--
-- connect_meeting_guest_requests is one guest's request to enter: the company
-- the guest typed, how often this guest asked, when it asked last and how
-- often it reminded the host since then. A guest from before has no row and
-- counts as asked once.
CREATE TABLE connect_meeting_guest_requests (
 guest_id varchar(80) PRIMARY KEY REFERENCES connect_meeting_guests(id) ON DELETE CASCADE,
 company_id varchar(80) NOT NULL,
 company_name varchar(80) NOT NULL DEFAULT '',
 requests integer NOT NULL DEFAULT 1,
 requested_at timestamptz NOT NULL,
 reminders integer NOT NULL DEFAULT 0,
 reminded_at timestamptz
);
