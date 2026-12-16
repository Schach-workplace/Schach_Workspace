DROP INDEX connect_room_invitations_invitee;
DROP INDEX connect_room_invitation_pending;
DROP TABLE connect_room_invitations;
DROP INDEX connect_room_bans_user;
DROP TABLE connect_room_bans;
ALTER TABLE conversation_members DROP COLUMN left_at;
ALTER TABLE conversations DROP CONSTRAINT conversation_history_visibility;
ALTER TABLE conversations DROP COLUMN history_visibility;
