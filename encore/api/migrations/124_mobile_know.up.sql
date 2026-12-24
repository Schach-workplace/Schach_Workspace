-- Ticks for the steps of a development plan, updates that open a guide or a
-- plan, and a version for the details of a company. All defaults are constants,
-- so existing rows are not rewritten and the server from before still works.
ALTER TABLE development_plans ADD COLUMN learning_done jsonb NOT NULL DEFAULT '[]';
ALTER TABLE notifications
 ADD COLUMN knowledge_id text NOT NULL DEFAULT '',
 ADD COLUMN development_plan_id text NOT NULL DEFAULT '';
ALTER TABLE companies ADD COLUMN version bigint NOT NULL DEFAULT 1 CHECK (version > 0);
