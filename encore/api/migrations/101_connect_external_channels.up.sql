-- T052: controlled external shared channels (pilot, off by default).
--
-- connect_external_guests holds one outside person's grant to one channel:
-- the invitation, the consent, the session and the ending. A guest is never a
-- user or a member, so nothing here touches memberships.
--
-- A guest's messages and uploads are stored under the guest's id ("xguest_").
-- The foreign keys from messages.sender_id and communication_media.user_id to
-- memberships would refuse that id, so triggers replace them with the same
-- rule plus one case: the author is a member of the company (share-locked, as
-- a foreign key does) or an external guest of exactly this channel. Like a
-- foreign key they run only for a new row or a changed key, never for an
-- update that leaves the author alone (GORM's Save sets every column), and
-- they keep an author with messages or files from being deleted or renamed.
--
-- The tenant flag lives in T050's connect_tenant_features (migration 90); the
-- widened feature check is added NOT VALID and validated online
-- (backend/migrations/online.go).
--
-- Locks: every lock on an existing table is taken first, in the order the
-- application takes them (company, memberships, conversation, schedules,
-- messages and files), so the upgrade cannot deadlock with a running request. Dropping a
-- foreign key needs ACCESS EXCLUSIVE on both its tables, but no row is read or
-- rewritten under it. After 5 seconds without a lock the upgrade fails and
-- changes nothing: run it again at a quieter moment.
SELECT set_config('schach.lock_timeout_before', current_setting('lock_timeout'), true);
SET LOCAL lock_timeout = '5s';
LOCK TABLE companies IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE memberships IN ACCESS EXCLUSIVE MODE;
LOCK TABLE conversations IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE connect_scheduled_messages, messages, communication_media IN ACCESS EXCLUSIVE MODE;
-- Whether the author of a scheduled message saw the channel as shared outside
-- the company. One that did not is not posted to outsiders.
ALTER TABLE connect_scheduled_messages ADD COLUMN external_seen boolean NOT NULL DEFAULT false;

CREATE TABLE connect_external_guests (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 conversation_id varchar(80) NOT NULL,
 display_name varchar(60) NOT NULL,
 organization varchar(80) NOT NULL,
 state varchar(16) NOT NULL CONSTRAINT connect_external_guests_state_check CHECK (state IN ('invited','active','ended')),
 history varchar(20) NOT NULL CONSTRAINT connect_external_guests_history_check CHECK (history IN ('from_acceptance','full')),
 history_from_sequence bigint NOT NULL DEFAULT 0,
 accept_sequence bigint NOT NULL DEFAULT 0,
 token_hash varchar(64) NOT NULL,
 session_hash varchar(64),
 invited_by varchar(80) NOT NULL,
 feature_version bigint NOT NULL,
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
CREATE TRIGGER messages_author_exists AFTER INSERT ON messages
 FOR EACH ROW EXECUTE FUNCTION connect_author_exists();
CREATE TRIGGER messages_author_changed AFTER UPDATE ON messages
 FOR EACH ROW WHEN (OLD.company_id IS DISTINCT FROM NEW.company_id OR OLD.conversation_id IS DISTINCT FROM NEW.conversation_id OR OLD.sender_id IS DISTINCT FROM NEW.sender_id)
 EXECUTE FUNCTION connect_author_exists();
CREATE TRIGGER communication_media_author_exists AFTER INSERT ON communication_media
 FOR EACH ROW EXECUTE FUNCTION connect_author_exists();
CREATE TRIGGER communication_media_author_changed AFTER UPDATE ON communication_media
 FOR EACH ROW WHEN (OLD.company_id IS DISTINCT FROM NEW.company_id OR OLD.conversation_id IS DISTINCT FROM NEW.conversation_id OR OLD.user_id IS DISTINCT FROM NEW.user_id)
 EXECUTE FUNCTION connect_author_exists();

-- The other side of the key. A writer of a message holds a key-share lock on
-- its author, so a delete waits for it and then looks again. Only READ
-- COMMITTED sees what was committed meanwhile; a foreign key's own check has a
-- special snapshot for this that a trigger cannot use, so the stricter levels
-- are refused instead of trusted. The application deletes neither row.
CREATE FUNCTION connect_author_keep() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE author text;
BEGIN
 IF current_setting('transaction_isolation') IN ('repeatable read','serializable') THEN
  RAISE EXCEPTION 'delete or rename an author of % in READ COMMITTED: a % transaction cannot see messages committed after it began', TG_TABLE_NAME, current_setting('transaction_isolation') USING ERRCODE = 'feature_not_supported';
 END IF;
 IF TG_TABLE_NAME = 'memberships' THEN author := OLD.user_id; ELSE author := OLD.id; END IF;
 IF EXISTS (SELECT 1 FROM messages WHERE company_id = OLD.company_id AND sender_id = author)
 OR EXISTS (SELECT 1 FROM communication_media WHERE company_id = OLD.company_id AND user_id = author) THEN
  RAISE EXCEPTION '% row still owns messages or files', TG_TABLE_NAME USING ERRCODE = 'foreign_key_violation';
 END IF;
 RETURN NULL;
END;
$$;
CREATE TRIGGER memberships_author_deleted AFTER DELETE ON memberships
 FOR EACH ROW EXECUTE FUNCTION connect_author_keep();
CREATE TRIGGER memberships_author_changed AFTER UPDATE ON memberships
 FOR EACH ROW WHEN (OLD.company_id IS DISTINCT FROM NEW.company_id OR OLD.user_id IS DISTINCT FROM NEW.user_id)
 EXECUTE FUNCTION connect_author_keep();
CREATE TRIGGER connect_external_guests_author_deleted AFTER DELETE ON connect_external_guests
 FOR EACH ROW EXECUTE FUNCTION connect_author_keep();
CREATE TRIGGER connect_external_guests_author_changed AFTER UPDATE ON connect_external_guests
 FOR EACH ROW WHEN (OLD.id IS DISTINCT FROM NEW.id OR OLD.company_id IS DISTINCT FROM NEW.company_id OR OLD.conversation_id IS DISTINCT FROM NEW.conversation_id)
 EXECUTE FUNCTION connect_author_keep();
ALTER TABLE messages DROP CONSTRAINT messages_company_id_sender_id_fkey;
ALTER TABLE communication_media DROP CONSTRAINT communication_media_company_id_user_id_fkey;

ALTER TABLE connect_tenant_features DROP CONSTRAINT IF EXISTS connect_tenant_features_feature_check;
ALTER TABLE connect_tenant_features ADD CONSTRAINT connect_tenant_features_feature_check
 CHECK (feature IN ('workflow_automation','calendar_connector','external_channels')) NOT VALID;

-- Server notices posted as ordinary messages (T034 huddle and voice room
-- threads, T044 recording notices and outcomes, T045 caption notices) are
-- hidden from external guests. The server marks each one in the commit that
-- posts it; a message's client id never decides it. Existing notices are
-- marked from the rows that already name them.
CREATE TABLE connect_message_notices (
 message_id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 kind varchar(24) NOT NULL CONSTRAINT connect_message_notices_kind_check CHECK (kind IN ('huddle','voice_room','recording','recording_outcome','captions')),
 created_at timestamptz NOT NULL
);
INSERT INTO connect_message_notices (message_id,company_id,kind,created_at)
 SELECT thread_root_id, company_id, 'huddle', now() FROM communication_calls WHERE thread_root_id <> '' AND voice_room_id = ''
 UNION SELECT thread_root_id, company_id, 'voice_room', now() FROM communication_voice_rooms WHERE thread_root_id <> ''
 UNION SELECT notice_message_id, company_id, 'recording', now() FROM connect_call_recordings WHERE notice_message_id <> ''
 UNION SELECT notice_message_id, company_id, 'captions', now() FROM connect_caption_sessions WHERE notice_message_id <> ''
 ON CONFLICT (message_id) DO NOTHING;
SELECT set_config('lock_timeout', current_setting('schach.lock_timeout_before'), true);
