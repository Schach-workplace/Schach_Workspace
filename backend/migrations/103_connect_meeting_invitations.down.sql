DELETE FROM communication_pushes WHERE event_id IN (SELECT id FROM communication_events WHERE kind = 'meeting_invitation');
DELETE FROM communication_inboxes WHERE event_id IN (SELECT id FROM communication_events WHERE kind = 'meeting_invitation');
-- Preserve the room sequence and the captured audience using an older private control event.
UPDATE communication_events SET kind = 'call_invitation_changed' WHERE kind = 'meeting_invitation';
DROP INDEX connect_meeting_invitees_invitation;
ALTER TABLE connect_meeting_invitees DROP COLUMN invitation_event_id;
