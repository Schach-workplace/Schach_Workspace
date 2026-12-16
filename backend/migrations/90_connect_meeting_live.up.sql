-- T040: meeting chat, hand raise and polls for one meeting occurrence.
-- Additive only. Reactions are ephemeral (realtime and a short in-memory
-- buffer) and are never stored.
--
-- connect_meeting_chat_messages is the occurrence-scoped meeting chat.
-- author_kind is member (author_id is a user) or guest (author_id is a T037
-- connect_meeting_guests row; author_name is its display name when it
-- posted). seq orders one occurrence's chat. room_sequence is the room's last
-- message sequence when the line was posted: after the meeting a room member
-- reads a line only inside their room history window (the room's history
-- policy). Retention follows the room's message retention (purged lines keep
-- no body: content_purged).
--
-- connect_meeting_hands is the raised-hand queue: one row per participant
-- (participant_key "m:<user>" or "g:<guest>") and occurrence; raised_at is
-- the server time of the current raise and orders the queue.
--
-- connect_meeting_polls are meeting polls with a fixed audience, frozen when
-- the poll is created (connect_meeting_poll_voters: the occurrence's
-- admitted attendees at that moment, each with its choice or -1).
--
-- Constraint and index names are spelled out so the GORM models (SQLite
-- tests, -migrate) declare exactly the same CHECKs, uniques and indexes.
CREATE TABLE connect_meeting_chat_messages (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 meeting_id varchar(80) NOT NULL,
 occurrence_id varchar(80) NOT NULL REFERENCES connect_meeting_occurrences(id),
 conversation_id varchar(80) NOT NULL,
 seq bigint NOT NULL,
 author_kind varchar(8) NOT NULL CONSTRAINT connect_meeting_chat_messages_author_kind_check CHECK (author_kind IN ('member','guest')),
 author_id varchar(80) NOT NULL,
 author_name varchar(60) NOT NULL DEFAULT '',
 client_message_id varchar(100) NOT NULL,
 request_hash varchar(64) NOT NULL,
 body text NOT NULL DEFAULT '',
 room_sequence bigint NOT NULL,
 content_purged boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL,
 CONSTRAINT connect_meeting_chat_messages_order UNIQUE (company_id,occurrence_id,seq),
 CONSTRAINT connect_meeting_chat_messages_retry UNIQUE (company_id,occurrence_id,author_kind,author_id,client_message_id),
 FOREIGN KEY (company_id,meeting_id) REFERENCES connect_meetings(company_id,id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
CREATE INDEX connect_meeting_chat_messages_retention ON connect_meeting_chat_messages(company_id,conversation_id,created_at) WHERE NOT content_purged;
CREATE TABLE connect_meeting_hands (
 occurrence_id varchar(80) NOT NULL REFERENCES connect_meeting_occurrences(id),
 participant_key varchar(90) NOT NULL,
 company_id varchar(80) NOT NULL,
 meeting_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 participant_kind varchar(8) NOT NULL CONSTRAINT connect_meeting_hands_participant_kind_check CHECK (participant_kind IN ('member','guest')),
 participant_id varchar(80) NOT NULL,
 raised boolean NOT NULL,
 raised_at timestamptz,
 lowered_at timestamptz,
 lowered_by varchar(90) NOT NULL DEFAULT '',
 version bigint NOT NULL,
 PRIMARY KEY (occurrence_id,participant_key),
 FOREIGN KEY (company_id,meeting_id) REFERENCES connect_meetings(company_id,id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
CREATE INDEX connect_meeting_hands_queue ON connect_meeting_hands(company_id,occurrence_id,raised_at) WHERE raised;
CREATE INDEX connect_meeting_hands_retention ON connect_meeting_hands(company_id,conversation_id,raised_at);
CREATE TABLE connect_meeting_polls (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 meeting_id varchar(80) NOT NULL,
 occurrence_id varchar(80) NOT NULL REFERENCES connect_meeting_occurrences(id),
 conversation_id varchar(80) NOT NULL,
 created_by varchar(80) NOT NULL,
 retry_key varchar(100) NOT NULL,
 request_hash varchar(64) NOT NULL,
 question varchar(240) NOT NULL,
 options jsonb NOT NULL DEFAULT '[]',
 state varchar(16) NOT NULL CONSTRAINT connect_meeting_polls_state_check CHECK (state IN ('open','closed')),
 content_purged boolean NOT NULL DEFAULT false,
 version bigint NOT NULL,
 created_at timestamptz NOT NULL,
 closed_at timestamptz,
 CONSTRAINT connect_meeting_polls_retry UNIQUE (company_id,created_by,retry_key),
 FOREIGN KEY (company_id,meeting_id) REFERENCES connect_meetings(company_id,id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
CREATE INDEX connect_meeting_polls_occurrence ON connect_meeting_polls(company_id,occurrence_id);
CREATE TABLE connect_meeting_poll_voters (
 poll_id varchar(80) NOT NULL REFERENCES connect_meeting_polls(id),
 participant_key varchar(90) NOT NULL,
 company_id varchar(80) NOT NULL,
 participant_kind varchar(8) NOT NULL CONSTRAINT connect_meeting_poll_voters_participant_kind_check CHECK (participant_kind IN ('member','guest')),
 participant_id varchar(80) NOT NULL,
 choice integer NOT NULL DEFAULT -1 CONSTRAINT connect_meeting_poll_voters_choice_check CHECK (choice >= -1 AND choice < 10),
 voted_at timestamptz,
 PRIMARY KEY (poll_id,participant_key)
);
CREATE INDEX connect_meeting_poll_voters_participant ON connect_meeting_poll_voters(company_id,participant_key);
