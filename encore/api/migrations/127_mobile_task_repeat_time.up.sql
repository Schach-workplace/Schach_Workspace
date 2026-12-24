-- A repeating task may have a time of day (M4-T12). Step 5 allowed a time only
-- for a task that does not repeat. Nothing else of the rule changes, and every
-- existing row satisfies the wider rule, so the server from before keeps
-- working on this schema.
--
-- NOT VALID and validated by migrations.ApplyOnline (online.go).
ALTER TABLE tasks DROP CONSTRAINT task_deadline_tuple;
ALTER TABLE tasks ADD CONSTRAINT task_deadline_tuple CHECK (
 (deadline_mode='all_day' AND due_at IS NULL AND due_timezone='') OR
 (deadline_mode='timed' AND due_at IS NOT NULL AND due_timezone<>'' AND due_date<>'')) NOT VALID;
