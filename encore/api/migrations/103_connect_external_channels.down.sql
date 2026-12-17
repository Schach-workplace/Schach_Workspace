-- Guest messages and files are company records, so going back keeps them. The
-- foreign keys return NOT VALID: every new row and changed key is checked from
-- now on, and no existing row is read under the locks below. Validate them
-- afterwards, outside this transaction, when no guest ever posted (guest rows
-- do not satisfy the old keys; see
-- docs/connect-2.0/runbooks/EXTERNAL_CHANNELS.md).
--
-- The locks follow the same order and the same 5 second limit as the upgrade.
SELECT set_config('schach.lock_timeout_before', current_setting('lock_timeout'), true);
SET LOCAL lock_timeout = '5s';
LOCK TABLE companies IN ACCESS EXCLUSIVE MODE;
LOCK TABLE memberships IN ACCESS EXCLUSIVE MODE;
LOCK TABLE conversations IN ACCESS EXCLUSIVE MODE;
LOCK TABLE connect_scheduled_messages, messages, communication_media IN ACCESS EXCLUSIVE MODE;
ALTER TABLE connect_scheduled_messages DROP COLUMN external_seen;
ALTER TABLE messages ADD CONSTRAINT messages_company_id_sender_id_fkey FOREIGN KEY (company_id,sender_id) REFERENCES memberships(company_id,user_id) NOT VALID;
ALTER TABLE communication_media ADD CONSTRAINT communication_media_company_id_user_id_fkey FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id) NOT VALID;
DROP TRIGGER memberships_author_changed ON memberships;
DROP TRIGGER memberships_author_deleted ON memberships;
DROP TRIGGER communication_media_author_changed ON communication_media;
DROP TRIGGER communication_media_author_exists ON communication_media;
DROP TRIGGER messages_author_changed ON messages;
DROP TRIGGER messages_author_exists ON messages;
DROP TABLE connect_external_guests;
DROP FUNCTION connect_author_keep();
DROP FUNCTION connect_author_exists();
DELETE FROM connect_tenant_features WHERE feature = 'external_channels';
ALTER TABLE connect_tenant_features DROP CONSTRAINT connect_tenant_features_feature_check;
DO $$
BEGIN
 -- T050 (migration 95) owns the flag table; without it, this migration
 -- created the table.
 IF to_regclass('connect_service_accounts') IS NULL THEN
  DROP TABLE connect_tenant_features;
 ELSE
  ALTER TABLE connect_tenant_features ADD CONSTRAINT connect_tenant_features_feature_check CHECK (feature IN ('workflow_automation','calendar_connector'));
 END IF;
END;
$$;
SELECT set_config('lock_timeout', current_setting('schach.lock_timeout_before'), true);
