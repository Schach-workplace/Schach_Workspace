-- Without the mode column a session would read as a ringing call: end every
-- active session first (its grants stop authorizing at once: the transport
-- gateway requires an active call and an active grant).
UPDATE communication_call_grants SET active = false WHERE active AND call_id IN (SELECT id FROM communication_calls WHERE mode <> '' AND state = 'active');
UPDATE communication_calls SET state = 'ended', phase = 'ended', end_reason = 'migration_down', ended_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), version = version + 1, lifecycle_version = lifecycle_version + 1 WHERE mode <> '' AND state = 'active';
DROP INDEX IF EXISTS communication_calls_active_session;
DROP TABLE communication_voice_rooms;
ALTER TABLE communication_calls DROP CONSTRAINT IF EXISTS communication_calls_mode_check;
ALTER TABLE communication_calls DROP COLUMN thread_root_id;
ALTER TABLE communication_calls DROP COLUMN session_generation;
ALTER TABLE communication_calls DROP COLUMN voice_room_id;
ALTER TABLE communication_calls DROP COLUMN mode;
