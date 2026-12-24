ALTER TABLE tasks DROP CONSTRAINT task_deadline_tuple;
ALTER TABLE tasks ADD CONSTRAINT task_deadline_tuple CHECK (
 (deadline_mode='all_day' AND due_at IS NULL AND due_timezone='') OR
 (deadline_mode='timed' AND due_at IS NOT NULL AND due_timezone<>'' AND due_date<>'' AND recurrence='none')) NOT VALID;
