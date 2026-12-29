ALTER TABLE tasks ADD COLUMN estimate_provided boolean NOT NULL DEFAULT false, ADD COLUMN collaborator_hours jsonb;
