DROP TABLE communication_provider_events;
DROP INDEX communication_calls_occupancy_idx;
DROP INDEX communication_calls_provider_room_sid;
ALTER TABLE communication_calls DROP COLUMN occupancy_checked_at;
ALTER TABLE communication_calls DROP COLUMN empty_since;
ALTER TABLE communication_calls DROP COLUMN provider_generation;
ALTER TABLE communication_calls DROP COLUMN provider_room_created_ms;
ALTER TABLE communication_calls DROP COLUMN provider_room_sid;
