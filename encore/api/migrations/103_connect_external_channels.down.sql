-- Guest messages and files are company records, so going back keeps them:
-- the foreign keys return NOT VALID (every new row is checked) and are
-- validated here only when no guest ever posted.
ALTER TABLE messages ADD CONSTRAINT messages_company_id_sender_id_fkey FOREIGN KEY (company_id,sender_id) REFERENCES memberships(company_id,user_id) NOT VALID;
ALTER TABLE communication_media ADD CONSTRAINT communication_media_company_id_user_id_fkey FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id) NOT VALID;
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM messages WHERE sender_id LIKE 'xguest!_%' ESCAPE '!') THEN
  ALTER TABLE messages VALIDATE CONSTRAINT messages_company_id_sender_id_fkey;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM communication_media WHERE user_id LIKE 'xguest!_%' ESCAPE '!') THEN
  ALTER TABLE communication_media VALIDATE CONSTRAINT communication_media_company_id_user_id_fkey;
 END IF;
END;
$$;
DROP TRIGGER memberships_keep_authors ON memberships;
DROP TRIGGER communication_media_author_exists ON communication_media;
DROP TRIGGER messages_author_exists ON messages;
DROP FUNCTION connect_author_keep_membership();
DROP FUNCTION connect_author_exists();
DROP TABLE connect_external_guests;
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
