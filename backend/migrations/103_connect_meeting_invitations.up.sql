ALTER TABLE connect_meeting_invitees ADD COLUMN invitation_event_id varchar(80) NOT NULL DEFAULT '';
CREATE INDEX connect_meeting_invitees_invitation ON connect_meeting_invitees (invitation_event_id);
