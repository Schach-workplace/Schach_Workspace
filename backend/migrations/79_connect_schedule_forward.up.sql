-- T027: scheduled send and safe forwarding. Additive only.
--
-- connect_scheduled_messages holds a sender's scheduled message until the
-- leased worker dispatches it through the normal send path. send_at is the
-- UTC instant; time_zone and local_time record the IANA zone and wall time
-- the sender chose. status moves scheduled -> sent | cancelled | failed
-- exactly once, by compare-and-set on version (cancel and edit race safely
-- against dispatch). failure_reason is a fixed token shown to the sender.
-- The text is cleared when the row is sent, cancelled or dismissed; finished
-- rows are deleted after 30 days, or sooner when the message retention
-- period is shorter (connect_scheduled_messages_finished serves the purge). lease_token/lease_until/attempts and
-- dead_lettered_at/last_error follow the T014 worker conventions.
--
-- messages.forward_* record the source of a forwarded copy. They are never
-- served raw: each reader sees the reference only if that reader can read
-- the source message. Columns with constant defaults are metadata-only, and
-- one ALTER TABLE takes the short ACCESS EXCLUSIVE lock once.
CREATE TABLE connect_scheduled_messages (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 sender_id varchar(80) NOT NULL,
 client_message_id varchar(100) NOT NULL,
 request_hash text NOT NULL DEFAULT '',
 body text NOT NULL DEFAULT '',
 format text NOT NULL DEFAULT '',
 mention_ids jsonb,
 mention_all boolean NOT NULL DEFAULT false,
 reply_to_id varchar(80) NOT NULL DEFAULT '',
 send_at timestamptz NOT NULL,
 time_zone varchar(64) NOT NULL,
 local_time varchar(16) NOT NULL,
 status varchar(20) NOT NULL CHECK (status IN ('scheduled','sent','cancelled','failed')),
 version bigint NOT NULL DEFAULT 1,
 failure_reason varchar(40) NOT NULL DEFAULT '',
 message_id varchar(80) NOT NULL DEFAULT '',
 dismissed boolean NOT NULL DEFAULT false,
 membership_epoch bigint NOT NULL DEFAULT 0,
 access_epoch bigint NOT NULL DEFAULT 0,
 lease_token varchar(80) NOT NULL DEFAULT '',
 lease_until timestamptz,
 attempts integer NOT NULL DEFAULT 0,
 dead_lettered_at timestamptz,
 last_error varchar(40) NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL,
 finished_at timestamptz,
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY (company_id,sender_id) REFERENCES memberships(company_id,user_id)
);
CREATE UNIQUE INDEX connect_scheduled_messages_client ON connect_scheduled_messages(company_id,sender_id,client_message_id);
CREATE INDEX connect_scheduled_messages_sender ON connect_scheduled_messages(company_id,sender_id,status);
CREATE INDEX connect_scheduled_messages_due ON connect_scheduled_messages(send_at) WHERE status = 'scheduled';
CREATE INDEX connect_scheduled_messages_finished ON connect_scheduled_messages(finished_at) WHERE finished_at IS NOT NULL;
ALTER TABLE messages
 ADD COLUMN forward_conversation_id varchar(80) NOT NULL DEFAULT '',
 ADD COLUMN forward_message_id varchar(80) NOT NULL DEFAULT '',
 ADD COLUMN forward_sequence bigint NOT NULL DEFAULT 0,
 ADD COLUMN forward_sender_id varchar(80) NOT NULL DEFAULT '',
 ADD COLUMN forward_created_at text NOT NULL DEFAULT '',
 ADD COLUMN forward_omitted_media integer NOT NULL DEFAULT 0;
