-- T052: controlled external shared channels (pilot, off by default).
--
-- connect_external_guests holds one outside person's grant to one channel:
-- the invitation, the consent, the session and the ending. A guest is never a
-- user or a member, so nothing here touches memberships.
--
-- A guest's messages and uploads are stored under the guest's id ("xguest_").
-- The foreign keys from messages.sender_id and communication_media.user_id to
-- memberships would refuse that id, so a trigger replaces them with the same
-- rule plus one case: the author is a member of the company (share-locked, as
-- a foreign key does) or an external guest of exactly this channel. A second
-- trigger keeps a membership that wrote something from being deleted.
-- Dropping and creating them takes brief locks and rewrites no row.
--
-- The tenant flag lives in connect_tenant_features (T050, migration 95). The
-- table is created here only when it does not exist yet; the widened feature
-- check is added NOT VALID and validated online (backend/migrations/online.go).
CREATE TABLE connect_external_guests (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 conversation_id varchar(80) NOT NULL,
 display_name varchar(60) NOT NULL,
 organization varchar(80) NOT NULL,
 state varchar(16) NOT NULL CONSTRAINT connect_external_guests_state_check CHECK (state IN ('invited','active','ended')),
 history varchar(20) NOT NULL CONSTRAINT connect_external_guests_history_check CHECK (history IN ('from_acceptance','full')),
 history_from_sequence bigint NOT NULL DEFAULT 0,
 token_hash varchar(64) NOT NULL,
 session_hash varchar(64),
 invited_by varchar(80) NOT NULL,
 invite_expires_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 accepted_at timestamptz,
 notice_version integer NOT NULL DEFAULT 0,
 end_reason varchar(32) NOT NULL DEFAULT '',
 ended_by varchar(80) NOT NULL DEFAULT '',
 ended_at timestamptz,
 version bigint NOT NULL,
 created_at timestamptz NOT NULL,
 checked_at timestamptz NOT NULL,
 CONSTRAINT connect_external_guests_id_check CHECK (id LIKE 'xguest!_%' ESCAPE '!'),
 -- Only an accepted grant holds a session, and an ended one never does.
 CONSTRAINT connect_external_guests_session_check CHECK ((state = 'active') = (session_hash IS NOT NULL)),
 CONSTRAINT connect_external_guests_consent_check CHECK (state <> 'active' OR (accepted_at IS NOT NULL AND notice_version > 0 AND history_from_sequence > 0)),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY (company_id,invited_by) REFERENCES memberships(company_id,user_id)
);
CREATE UNIQUE INDEX connect_external_guests_token_hash_key ON connect_external_guests(token_hash);
CREATE UNIQUE INDEX connect_external_guests_session_hash_key ON connect_external_guests(session_hash);
CREATE INDEX connect_external_guests_channel ON connect_external_guests(company_id,conversation_id);
CREATE INDEX connect_external_guests_live ON connect_external_guests(state,checked_at);

CREATE TABLE IF NOT EXISTS connect_tenant_features (
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 feature varchar(40) NOT NULL,
 enabled boolean NOT NULL DEFAULT false,
 version bigint NOT NULL DEFAULT 0,
 updated_by varchar(80) NOT NULL,
 updated_at timestamptz NOT NULL,
 PRIMARY KEY (company_id,feature),
 FOREIGN KEY (company_id,updated_by) REFERENCES memberships(company_id,user_id)
);
ALTER TABLE connect_tenant_features DROP CONSTRAINT IF EXISTS connect_tenant_features_feature_check;
ALTER TABLE connect_tenant_features ADD CONSTRAINT connect_tenant_features_feature_check
 CHECK (feature IN ('workflow_automation','calendar_connector','external_channels')) NOT VALID;

CREATE FUNCTION connect_author_exists() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE author text;
BEGIN
 IF TG_TABLE_NAME = 'messages' THEN author := NEW.sender_id; ELSE author := NEW.user_id; END IF;
 PERFORM 1 FROM memberships WHERE company_id = NEW.company_id AND user_id = author FOR KEY SHARE;
 IF FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM connect_external_guests WHERE id = author AND company_id = NEW.company_id AND conversation_id = NEW.conversation_id FOR KEY SHARE;
 IF FOUND THEN RETURN NULL; END IF;
 RAISE EXCEPTION 'author of % is not a member or an external guest of this channel', TG_TABLE_NAME USING ERRCODE = 'foreign_key_violation';
END;
$$;
CREATE FUNCTION connect_author_keep_membership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND NEW.company_id = OLD.company_id AND NEW.user_id = OLD.user_id THEN RETURN NULL; END IF;
 IF EXISTS (SELECT 1 FROM messages WHERE company_id = OLD.company_id AND sender_id = OLD.user_id)
 OR EXISTS (SELECT 1 FROM communication_media WHERE company_id = OLD.company_id AND user_id = OLD.user_id) THEN
  RAISE EXCEPTION 'membership still owns messages or media' USING ERRCODE = 'foreign_key_violation';
 END IF;
 RETURN NULL;
END;
$$;
CREATE TRIGGER messages_author_exists AFTER INSERT OR UPDATE OF company_id,conversation_id,sender_id ON messages FOR EACH ROW EXECUTE FUNCTION connect_author_exists();
CREATE TRIGGER communication_media_author_exists AFTER INSERT OR UPDATE OF company_id,conversation_id,user_id ON communication_media FOR EACH ROW EXECUTE FUNCTION connect_author_exists();
CREATE TRIGGER memberships_keep_authors AFTER DELETE OR UPDATE OF company_id,user_id ON memberships FOR EACH ROW EXECUTE FUNCTION connect_author_keep_membership();
ALTER TABLE messages DROP CONSTRAINT messages_company_id_sender_id_fkey;
ALTER TABLE communication_media DROP CONSTRAINT communication_media_company_id_user_id_fkey;
