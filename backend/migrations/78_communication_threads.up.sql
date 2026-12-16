-- T022: threads, forum and follow. Additive only: messages is not rewritten
-- (no column, default or index is added to it).
--
-- conversations.layout is 'chat' (every existing room) or 'forum' (a channel
-- whose top-level messages are topics). conversations.forum_tags is the tag
-- set a forum channel offers its topics (at most 20, managed with the channel
-- details).
--
-- communication_threads summarizes one thread root: the number of direct
-- replies that are not removed, the newest reply, the activity order used by
-- the thread list (the newest message of the thread), and for forum topics
-- the resolved state. A reply is always newer than its root, so a reader who
-- can see the root can see every reply: counts never cross a history floor.
-- communication_thread_tags holds a forum topic's tags.
--
-- communication_thread_follows is one person's relationship with one thread:
-- participated (authored the root or replied), mentioned (in the root or a
-- reply), the explicit choice (state 'following' or 'unfollowed', '' for
-- none) and the thread read position. The follow predicate (isThreadFollower
-- in backend/platform/communication_threads.go) is: explicit 'following', or
-- no explicit choice and participated or mentioned; an explicit 'unfollowed'
-- wins until the person replies again.
--
-- The backfill below reads messages once (no lock that blocks writers) and
-- derives the summaries and participation of threads that already exist.
ALTER TABLE conversations ADD COLUMN layout varchar(20) NOT NULL DEFAULT 'chat';
ALTER TABLE conversations ADD CONSTRAINT conversation_layout CHECK (layout IN ('chat','forum') AND (layout = 'chat' OR kind = 'channel'));
ALTER TABLE conversations ADD COLUMN forum_tags jsonb NOT NULL DEFAULT '[]';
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
 PRIMARY KEY (company_id,root_id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
CREATE INDEX communication_threads_activity ON communication_threads(company_id,conversation_id,activity_sequence);
CREATE TABLE communication_thread_tags (
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 root_id varchar(80) NOT NULL,
 tag varchar(24) NOT NULL CHECK (length(trim(tag)) BETWEEN 1 AND 24),
 PRIMARY KEY (company_id,root_id,tag),
 FOREIGN KEY (company_id,root_id) REFERENCES communication_threads(company_id,root_id) ON DELETE CASCADE
);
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
 PRIMARY KEY (company_id,root_id,user_id),
 FOREIGN KEY (company_id,root_id) REFERENCES communication_threads(company_id,root_id) ON DELETE CASCADE
);
CREATE INDEX communication_thread_follows_user ON communication_thread_follows(company_id,user_id,conversation_id);
INSERT INTO communication_threads (company_id,conversation_id,root_id,root_sequence,reply_count,last_reply_sequence,last_reply_at,activity_sequence,updated_at)
SELECT p.company_id,p.conversation_id,p.id,p.sequence,
 COUNT(*) FILTER (WHERE NOT r.removed),MAX(r.sequence),MAX(r.created_at),MAX(r.sequence),MAX(r.created_at)
FROM messages r
JOIN messages p ON p.id = r.reply_to_id AND p.company_id = r.company_id AND p.conversation_id = r.conversation_id
WHERE r.reply_to_id <> ''
GROUP BY p.company_id,p.conversation_id,p.id,p.sequence;
INSERT INTO communication_thread_follows (company_id,conversation_id,root_id,user_id,participated,mentioned,read_sequence,updated_at)
SELECT u.company_id,u.conversation_id,u.root_id,u.user_id,bool_or(u.participated),bool_or(u.mentioned),MAX(u.seq),MAX(t.updated_at)
FROM (
 SELECT p.company_id,p.conversation_id,p.id AS root_id,p.sender_id AS user_id,true AS participated,false AS mentioned,p.sequence AS seq
 FROM messages p JOIN communication_threads t ON t.company_id = p.company_id AND t.root_id = p.id
 UNION ALL
 SELECT r.company_id,r.conversation_id,r.reply_to_id,r.sender_id,true,false,r.sequence
 FROM messages r WHERE r.reply_to_id <> ''
 UNION ALL
 SELECT m.company_id,m.conversation_id,CASE WHEN m.reply_to_id = '' THEN m.id ELSE m.reply_to_id END,x.uid,false,true,0
 FROM messages m CROSS JOIN LATERAL jsonb_array_elements_text(m.mention_ids) AS x(uid)
 WHERE NOT m.removed AND jsonb_typeof(m.mention_ids) = 'array'
) u
JOIN communication_threads t ON t.company_id = u.company_id AND t.root_id = u.root_id
WHERE u.user_id <> ''
GROUP BY u.company_id,u.conversation_id,u.root_id,u.user_id;
