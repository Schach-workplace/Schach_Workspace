-- The person who deleted a chat file from their storage. Constant default, so
-- the server from before still works on this schema.
ALTER TABLE communication_media ADD COLUMN deleted_by varchar(80) NOT NULL DEFAULT '';
CREATE INDEX communication_media_storage ON communication_media(company_id,user_id,created_at DESC,id) WHERE state<>'purged';
CREATE INDEX connect_call_recordings_owner ON connect_call_recordings(company_id,requested_by,state);
