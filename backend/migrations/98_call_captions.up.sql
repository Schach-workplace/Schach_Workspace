-- T045: live captions and transcripts. Additive only: new tables, no change
-- to an existing table.
--
-- connect_caption_sessions is one captions run of one call and, once ended,
-- its transcript. Its room (company_id, conversation_id) is the access
-- authority; occurrence_id links the meeting occurrence the call belongs to
-- ('' for an ordinary room call). state: active (captions run), ended (the
-- transcript is readable until expires_at), expired (retention ended, text
-- deleted) and deleted (removed by the host). At most one session per call is
-- active (partial unique index). history_sequence is the sequence of the room
-- notice posted with the start: a reader whose history window starts after it
-- never sees the transcript. revision counts transcript content changes
-- (segments, corrections, withdrawals). gaps counts utterances that were
-- dropped (overload or an engine failure). lease_* names the server process
-- that captures. retention_days is the recording retention (90 days by
-- default) when the session started; expires_at is ended_at plus it.
CREATE TABLE connect_caption_sessions (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 call_id varchar(80) NOT NULL,
 occurrence_id varchar(80) NOT NULL DEFAULT '',
 requested_by varchar(80) NOT NULL,
 retry_key varchar(100) NOT NULL,
 state varchar(20) NOT NULL,
 reason varchar(40) NOT NULL DEFAULT '',
 version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
 revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
 language varchar(16) NOT NULL DEFAULT '',
 engine varchar(200) NOT NULL DEFAULT '',
 history_sequence bigint NOT NULL DEFAULT 0 CHECK (history_sequence >= 0),
 notice_message_id varchar(80) NOT NULL DEFAULT '',
 last_sequence bigint NOT NULL DEFAULT 0 CHECK (last_sequence >= 0),
 gaps bigint NOT NULL DEFAULT 0 CHECK (gaps >= 0),
 retention_days integer NOT NULL CHECK (retention_days BETWEEN 1 AND 90),
 lease_token varchar(80) NOT NULL DEFAULT '',
 lease_until timestamptz,
 started_at timestamptz NOT NULL,
 ended_at timestamptz,
 expires_at timestamptz,
 updated_at timestamptz NOT NULL,
 UNIQUE (company_id,id),
 UNIQUE (company_id,requested_by,retry_key)
);
CREATE UNIQUE INDEX connect_caption_sessions_active ON connect_caption_sessions(call_id) WHERE state = 'active';
CREATE INDEX connect_caption_sessions_call ON connect_caption_sessions(call_id,started_at);
CREATE INDEX connect_caption_sessions_room ON connect_caption_sessions(company_id,conversation_id,started_at);
CREATE INDEX connect_caption_sessions_occurrence ON connect_caption_sessions(company_id,occurrence_id) WHERE occurrence_id <> '';
CREATE INDEX connect_caption_sessions_expiry ON connect_caption_sessions(expires_at) WHERE state = 'ended';
-- One decision per person and session, the same vocabulary as the recording
-- consent of T044. Consent to be recorded is not consent to be transcribed.
-- version counts decisions. withdrawn_at is when the person last declined:
-- speech captured up to then under their earlier agreement is kept, nothing
-- after it is. captured_at is when the person first became a capture
-- target (consented, connected, on a stage a speaker): only then may they read
-- the transcript (T044's captured_at).
CREATE TABLE connect_caption_consents (
 session_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 company_id varchar(80) NOT NULL,
 decision varchar(16) NOT NULL CHECK (decision IN ('granted','declined')),
 source varchar(16) NOT NULL CHECK (source IN ('requester','participant')),
 version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
 decided_at timestamptz NOT NULL,
 withdrawn_at timestamptz,
 captured_at timestamptz,
 PRIMARY KEY (session_id,user_id),
 FOREIGN KEY (company_id,session_id) REFERENCES connect_caption_sessions(company_id,id)
);
-- One caption: what one consenting speaker said in one utterance. speaker_id
-- comes from the server-minted call grant, never from the audio. start_ms and
-- end_ms count from the session start. text is the current revision and
-- text_hash the SHA-256 of exactly that text. consent_state is withdrawn,
-- and the text gone, for a segment that reached past the speaker's
-- withdrawal.
CREATE TABLE connect_caption_segments (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 session_id varchar(80) NOT NULL,
 sequence bigint NOT NULL CHECK (sequence > 0),
 speaker_id varchar(80) NOT NULL,
 consent_version bigint NOT NULL CHECK (consent_version > 0),
 consent_state varchar(16) NOT NULL CHECK (consent_state IN ('granted','withdrawn')),
 start_ms bigint NOT NULL CHECK (start_ms >= 0),
 end_ms bigint NOT NULL,
 language varchar(16) NOT NULL DEFAULT '',
 revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
 text text NOT NULL,
 text_hash varchar(64) NOT NULL,
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL,
 CHECK (end_ms >= start_ms),
 UNIQUE (company_id,id),
 UNIQUE (session_id,sequence),
 FOREIGN KEY (company_id,session_id) REFERENCES connect_caption_sessions(company_id,id)
);
-- Every text a segment has had: revision 1 is the engine's, later ones are
-- corrections with their editor.
CREATE TABLE connect_caption_revisions (
 segment_id varchar(80) NOT NULL,
 revision bigint NOT NULL CHECK (revision > 0),
 company_id varchar(80) NOT NULL,
 source varchar(16) NOT NULL CHECK (source IN ('engine','correction')),
 editor_id varchar(80) NOT NULL DEFAULT '',
 text text NOT NULL,
 text_hash varchar(64) NOT NULL,
 created_at timestamptz NOT NULL,
 PRIMARY KEY (segment_id,revision),
 FOREIGN KEY (company_id,segment_id) REFERENCES connect_caption_segments(company_id,id)
);
-- The company administrator's captions switch; no row means on (the
-- deployment still has to approve the company, CAPTIONS_COMPANY_IDS).
CREATE TABLE connect_caption_settings (
 company_id varchar(80) PRIMARY KEY,
 enabled boolean NOT NULL,
 version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
 updated_by varchar(80) NOT NULL,
 updated_at timestamptz NOT NULL
);
-- Checks and links to existing tables are added NOT VALID (a brief lock) and
-- validated online afterwards (migrations/online.go).
ALTER TABLE connect_caption_sessions ADD CONSTRAINT connect_caption_sessions_state_check CHECK (state IN ('active','ended','expired','deleted')) NOT VALID;
ALTER TABLE connect_caption_sessions ADD CONSTRAINT connect_caption_sessions_room_fkey FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id) NOT VALID;
ALTER TABLE connect_caption_sessions ADD CONSTRAINT connect_caption_sessions_call_fkey FOREIGN KEY (call_id) REFERENCES communication_calls(id) NOT VALID;
ALTER TABLE connect_caption_sessions ADD CONSTRAINT connect_caption_sessions_host_fkey FOREIGN KEY (company_id,requested_by) REFERENCES memberships(company_id,user_id) NOT VALID;
ALTER TABLE connect_caption_consents ADD CONSTRAINT connect_caption_consents_member_fkey FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id) NOT VALID;
ALTER TABLE connect_caption_segments ADD CONSTRAINT connect_caption_segments_speaker_fkey FOREIGN KEY (company_id,speaker_id) REFERENCES memberships(company_id,user_id) NOT VALID;
ALTER TABLE connect_caption_settings ADD CONSTRAINT connect_caption_settings_company_fkey FOREIGN KEY (company_id) REFERENCES companies(id) NOT VALID;
