-- Without the stage column a stage session would read as a voice room in
-- which everybody may speak. Fail closed: end every active stage session first
-- (its grants stop authorizing at once) and archive every stage definition,
-- so nobody joins one as a speaker until a moderator restores it.
UPDATE communication_call_grants SET active = false WHERE active AND call_id IN (SELECT id FROM communication_calls WHERE stage AND state = 'active');
UPDATE communication_calls SET state = 'ended', phase = 'ended', end_reason = 'migration_down', ended_at = to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), version = version + 1, lifecycle_version = lifecycle_version + 1 WHERE stage AND state = 'active';
UPDATE communication_voice_rooms SET state = 'archived', version = version + 1, updated_at = now() WHERE stage AND state = 'open';
DROP TABLE connect_webinar_questions;
DROP TABLE connect_webinar_registrations;
DROP TABLE connect_webinars;
-- T039 SEAM: delete with the CREATE TABLE in the up file when T039 is merged.
DROP TABLE connect_call_permission_ops;
DROP TABLE connect_stage_participants;
ALTER TABLE communication_calls DROP CONSTRAINT IF EXISTS communication_calls_stage_check;
ALTER TABLE communication_calls DROP COLUMN stage;
ALTER TABLE communication_voice_rooms DROP CONSTRAINT IF EXISTS communication_voice_rooms_stage_check;
ALTER TABLE communication_voice_rooms DROP COLUMN audience_cap;
ALTER TABLE communication_voice_rooms DROP COLUMN stage;
