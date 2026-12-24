-- The start date of a project and the project of a work request. Both are
-- optional: empty means not known. The defaults are constants, so existing rows
-- are not rewritten and the server from before can still add rows.
ALTER TABLE projects ADD COLUMN start_date text NOT NULL DEFAULT '';
ALTER TABLE work_requests ADD COLUMN project_id text NOT NULL DEFAULT '';
