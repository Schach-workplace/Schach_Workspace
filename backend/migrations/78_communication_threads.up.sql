-- T022: threads, forum and follow. Additive and short-locking: messages is
-- not touched, and nothing here reads existing rows.
--
-- conversations.layout is 'chat' (every existing room) or 'forum' (a channel
-- whose top-level messages are topics). conversations.forum_tags is the tag
-- set a forum channel offers its topics (at most 20, managed with the channel
-- details).
--
-- communication_threads summarizes one thread root: the number of direct
-- replies that are not removed, the newest live reply, the activity order
-- used by the thread list (the newest live message of the thread), and for
-- forum topics the resolved state. A reply is always newer than its root, so
-- a reader who can see the root can see every reply: counts never cross a
-- history floor. communication_thread_tags holds a forum topic's tags.
--
-- communication_thread_follows is one person's relationship with one thread:
-- participated (authored the live root or a live reply), mentioned (in the
-- live root or a live reply), the explicit choice (state 'following' or
-- 'unfollowed', '' for none) and the thread read position. The follow rule
-- (isThreadFollower in backend/platform/communication_threads.go) is:
-- explicit 'following', or no explicit choice and participated or
-- mentioned; an explicit 'unfollowed' wins until the person replies again.
--
-- Lock footprint:
--   * both conversations columns have constant defaults, so ADD COLUMN
--     changes only the catalog (no table rewrite);
--   * the layout CHECK and every foreign key are added NOT VALID: adding
--     them takes a brief lock and checks no existing row (new rows are
--     checked at once). migrations.ApplyOnline (cmd/migrate, or a worker
--     start) validates them afterwards with VALIDATE CONSTRAINT, which lets
--     reads and writes continue (backend/migrations/online.go);
--   * the new tables are empty, so their indexes are built here.
-- The index on messages that the thread backfill needs
-- (communication_message_thread_replies) is built CONCURRENTLY by
-- migrations.ApplyOnline, and the summaries and follow rows of threads that
-- existed before this migration are written by the batched, resumable
-- thread backfill (backend/platform/communication_threads_backfill.go). It
-- writes the marker row communication_thread_backfill(1) when done. Until
-- then the application derives an unfilled thread from its messages.
ALTER TABLE conversations ADD COLUMN layout varchar(20) NOT NULL DEFAULT 'chat';
ALTER TABLE conversations ADD COLUMN forum_tags jsonb NOT NULL DEFAULT '[]';
ALTER TABLE conversations ADD CONSTRAINT conversation_layout CHECK (layout IN ('chat','forum') AND (layout = 'chat' OR kind = 'channel')) NOT VALID;
CREATE TABLE communication_threads (
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 root_id varchar(80) NOT NULL,
 root_sequence bigint NOT NULL,
 reply_count bigint NOT NULL DEFAULT 0 CHECK (reply_count >= 0),
 last_reply_sequence bigint NOT NULL DEFAULT 0,
 last_reply_at text NOT NULL DEFAULT '',
 activity_sequence bigint NOT NULL,
 resolved boolean NOT NULL DEFAULT false,
 resolved_by varchar(80) NOT NULL DEFAULT '',
 resolved_at text NOT NULL DEFAULT '',
 revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
 updated_at text NOT NULL,
 PRIMARY KEY (company_id,root_id)
);
ALTER TABLE communication_threads ADD CONSTRAINT communication_threads_room FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id) NOT VALID;
CREATE INDEX communication_threads_activity ON communication_threads(company_id,conversation_id,activity_sequence,root_id);
CREATE TABLE communication_thread_tags (
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 root_id varchar(80) NOT NULL,
 tag varchar(24) NOT NULL CHECK (length(trim(tag)) BETWEEN 1 AND 24),
 PRIMARY KEY (company_id,root_id,tag)
);
ALTER TABLE communication_thread_tags ADD CONSTRAINT communication_thread_tags_thread FOREIGN KEY (company_id,root_id) REFERENCES communication_threads(company_id,root_id) ON DELETE CASCADE NOT VALID;
CREATE INDEX communication_thread_tags_room ON communication_thread_tags(company_id,conversation_id,tag);
CREATE TABLE communication_thread_follows (
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 root_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 state varchar(20) NOT NULL DEFAULT '' CHECK (state IN ('','following','unfollowed')),
 participated boolean NOT NULL DEFAULT false,
 mentioned boolean NOT NULL DEFAULT false,
 read_sequence bigint NOT NULL DEFAULT 0,
 updated_at text NOT NULL,
 PRIMARY KEY (company_id,root_id,user_id)
);
ALTER TABLE communication_thread_follows ADD CONSTRAINT communication_thread_follows_thread FOREIGN KEY (company_id,root_id) REFERENCES communication_threads(company_id,root_id) ON DELETE CASCADE NOT VALID;
CREATE INDEX communication_thread_follows_user ON communication_thread_follows(company_id,user_id,conversation_id);
CREATE TABLE communication_thread_backfill (
 id integer PRIMARY KEY CHECK (id = 1),
 completed_at text NOT NULL
);
