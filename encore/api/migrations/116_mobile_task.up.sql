-- The note for the reviewer and the time when a task was sent for review.
-- Both defaults are constants, so existing rows are not rewritten and the
-- server from before can still add tasks. Empty means: not known.
ALTER TABLE tasks
 ADD COLUMN submission_note text NOT NULL DEFAULT '',
 ADD COLUMN submitted_at text NOT NULL DEFAULT '';
