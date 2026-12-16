DROP INDEX communication_thread_follows_user;
DROP TABLE communication_thread_follows;
DROP INDEX communication_thread_tags_room;
DROP TABLE communication_thread_tags;
DROP INDEX communication_threads_activity;
DROP TABLE communication_threads;
ALTER TABLE conversations DROP COLUMN forum_tags;
ALTER TABLE conversations DROP CONSTRAINT conversation_layout;
ALTER TABLE conversations DROP COLUMN layout;
