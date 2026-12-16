-- T026: unified notification policy and delivery states.
-- communication_notification_rules holds one user's notification level for one
-- room (all, mentions or mute); no row means the default for the room.
-- communication_notification_settings holds the user's do-not-disturb choice in
-- a company. Neither widens access: every notification, badge and deep link is
-- still authorized through the room's membership, epochs and history window.
CREATE TABLE communication_notification_rules (
 company_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 level varchar(20) NOT NULL CHECK (level IN ('all','mentions','mute')),
 updated_at text NOT NULL,
 PRIMARY KEY (company_id,user_id,conversation_id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id)
);
CREATE TABLE communication_notification_settings (
 company_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 dnd boolean NOT NULL DEFAULT false,
 dnd_until text NOT NULL DEFAULT '',
 updated_at text NOT NULL,
 PRIMARY KEY (company_id,user_id),
 FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id)
);
-- T026.04: provider acceptance and device display/open are separate states.
-- outcome is a fixed class (accepted, suppressed_dnd, suppressed_policy, ...).
ALTER TABLE communication_pushes ADD COLUMN outcome varchar(24) NOT NULL DEFAULT '';
ALTER TABLE communication_pushes ADD COLUMN accepted_at timestamptz;
ALTER TABLE communication_pushes ADD COLUMN displayed_at timestamptz;
ALTER TABLE communication_pushes ADD COLUMN opened_at timestamptz;
-- T026.02: browser Web Push subscriptions. The wider check is added NOT VALID,
-- as in migration 72: it is enforced for every new and updated row, but it is
-- deliberately not validated here, because both runners apply a migration in
-- one transaction and a VALIDATE CONSTRAINT in this file would scan the table
-- under the ACCESS EXCLUSIVE lock of the ALTER. Every existing row already
-- satisfied the narrower check ('', fcm, apns), so it satisfies this one. An
-- operator may run, outside a migration (SHARE UPDATE EXCLUSIVE only):
--   ALTER TABLE communication_devices VALIDATE CONSTRAINT communication_devices_push_provider_check;
ALTER TABLE communication_devices DROP CONSTRAINT communication_devices_push_provider_check;
ALTER TABLE communication_devices ADD CONSTRAINT communication_devices_push_provider_check CHECK (push_provider IN ('','fcm','apns','webpush')) NOT VALID;
