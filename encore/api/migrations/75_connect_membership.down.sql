-- T055: fail closed. Dropping these structures fails open: banned members
-- regain access, departed members are members again, invitations vanish and
-- 'from_join' channels show their full history. This down therefore refuses
-- while any such state exists. Production rollback is a restore (see
-- docs/connect-2.0/runbooks/MIGRATION_RESTORE_ROLLBACK.md); a reviewed,
-- disposable teardown may opt in for its own transaction with
--   SET LOCAL schach.allow_lossy_down = 'on';
DO $$
BEGIN
  IF current_setting('schach.allow_lossy_down', true) IS DISTINCT FROM 'on' AND (
       EXISTS (SELECT 1 FROM connect_room_bans)
    OR EXISTS (SELECT 1 FROM connect_room_invitations)
    OR EXISTS (SELECT 1 FROM conversation_members WHERE left_at <> '')
    OR EXISTS (SELECT 1 FROM conversations WHERE history_visibility <> 'full')) THEN
    RAISE EXCEPTION 'migration 75 down refused: room bans, invitations, departures or restricted history exist and dropping them fails open; restore a backup instead, or SET LOCAL schach.allow_lossy_down = on for a reviewed disposable teardown';
  END IF;
END $$;
DROP INDEX connect_room_invitations_invitee;
DROP INDEX connect_room_invitation_pending;
DROP TABLE connect_room_invitations;
DROP INDEX connect_room_bans_user;
DROP TABLE connect_room_bans;
ALTER TABLE conversation_members DROP COLUMN left_at;
ALTER TABLE conversations DROP CONSTRAINT conversation_history_visibility;
ALTER TABLE conversations DROP COLUMN history_visibility;
