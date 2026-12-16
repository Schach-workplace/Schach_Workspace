-- T047: private object storage and resumable files. Additive only.
--
-- communication_media_uploads is one resumable (multipart) upload session of
-- a reserved communication_media row. backend names the object store that
-- holds the parts ('file' or 's3'); backend_upload_id is that store's
-- multipart handle (an S3 UploadId) and never leaves the server. state:
-- 'open' while parts arrive, 'completed' once the parts were assembled and
-- the whole object matched the reservation's SHA-256, 'aborted' after a
-- cancel, revocation, expiry or reconcile.
--
-- communication_media_parts records each stored part whose bytes matched its
-- declared size and SHA-256. A part is never served; completion re-verifies
-- every part and the assembled object.
CREATE TABLE communication_media_uploads (
 media_id varchar(80) PRIMARY KEY REFERENCES communication_media(id),
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 conversation_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 backend varchar(20) NOT NULL CHECK (backend IN ('file','s3')),
 backend_upload_id varchar(1024) NOT NULL,
 part_size bigint NOT NULL CHECK (part_size BETWEEN 1 AND 26214400),
 part_count integer NOT NULL CHECK (part_count BETWEEN 1 AND 10000),
 state varchar(20) NOT NULL CHECK (state IN ('open','completed','aborted')),
 created_at text NOT NULL,
 updated_at text NOT NULL,
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id)
);
CREATE INDEX communication_media_uploads_company ON communication_media_uploads(company_id);
CREATE INDEX communication_media_uploads_state ON communication_media_uploads(state);
CREATE TABLE communication_media_parts (
 media_id varchar(80) NOT NULL REFERENCES communication_media_uploads(media_id),
 part_number integer NOT NULL CHECK (part_number BETWEEN 1 AND 10000),
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 size bigint NOT NULL CHECK (size BETWEEN 1 AND 26214400),
 sha256 varchar(64) NOT NULL CHECK (length(sha256) = 64),
 etag varchar(200) NOT NULL DEFAULT '',
 created_at text NOT NULL,
 PRIMARY KEY (media_id,part_number)
);
