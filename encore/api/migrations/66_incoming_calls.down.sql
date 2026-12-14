DROP INDEX communication_calls_incoming_idx;
DROP TABLE communication_call_declines;
DROP INDEX communication_events_call_id_idx;
ALTER TABLE communication_events DROP COLUMN call_id;
