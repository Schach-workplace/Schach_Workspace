-- Calls of the new mobile app. Additive only: the server from before keeps
-- working on this schema.
--
-- communication_call_people is one person of one call: who was invited when an
-- ordinary call started, when a device of theirs first showed it, and when
-- they were last asked to turn their microphone on. A person who was only
-- asked and never invited has invited = false.
CREATE TABLE communication_call_people (
 call_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 company_id varchar(80) NOT NULL,
 invited boolean NOT NULL DEFAULT false,
 rung_at timestamptz,
 unmute_asked_by varchar(80) NOT NULL DEFAULT '',
 unmute_asked_at timestamptz,
 created_at timestamptz NOT NULL,
 PRIMARY KEY (call_id, user_id),
 FOREIGN KEY (company_id, call_id) REFERENCES communication_calls(company_id, id) ON DELETE CASCADE
);
-- The person who presents, with the reservation they present under: a person
-- who left and came back does not present any more. kind_changed_at is when a
-- voice call became a video call. Constant defaults and no CHECK, so adding
-- the columns rewrites and validates nothing.
ALTER TABLE communication_calls
 ADD COLUMN presenter_id varchar(80) NOT NULL DEFAULT '',
 ADD COLUMN presenter_reservation varchar(80) NOT NULL DEFAULT '',
 ADD COLUMN kind_changed_at timestamptz;
