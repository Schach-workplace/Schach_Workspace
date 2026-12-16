-- T025: opt-in last seen. communication_presence_settings holds a user's
-- choice to share when they were last online in a company (no row: not
-- shared) and, only while they share it, the time a device of theirs was last
-- connected. Presence and typing themselves are ephemeral and stored nowhere.
CREATE TABLE communication_presence_settings (
 company_id text NOT NULL,
 user_id text NOT NULL,
 share_last_seen boolean NOT NULL DEFAULT false,
 last_seen_at text,
 updated_at text NOT NULL,
 PRIMARY KEY (company_id, user_id)
);
