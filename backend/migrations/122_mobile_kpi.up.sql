-- The short name of what a goal measures. The default is a constant, so existing
-- rows are not rewritten and the server from before can still add goals.
-- Empty means: no short name.
ALTER TABLE goals ADD COLUMN measure_name text NOT NULL DEFAULT '';
