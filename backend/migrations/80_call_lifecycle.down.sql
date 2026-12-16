DROP TABLE communication_call_participant_events;
DROP TABLE communication_call_participants;
ALTER TABLE communication_calls DROP CONSTRAINT IF EXISTS communication_calls_lifecycle_version_check;
ALTER TABLE communication_calls DROP CONSTRAINT IF EXISTS communication_calls_phase_check;
ALTER TABLE communication_calls DROP COLUMN connected_at;
ALTER TABLE communication_calls DROP COLUMN answered_at;
ALTER TABLE communication_calls DROP COLUMN lifecycle_version;
ALTER TABLE communication_calls DROP COLUMN end_reason;
ALTER TABLE communication_calls DROP COLUMN phase;
