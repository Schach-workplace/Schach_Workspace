-- T044: call recording with per-participant consent and private artifacts.
-- Additive only: new tables, no change to an existing table.
--
-- connect_call_recordings is one recording request of one call. Its room
-- (company_id, conversation_id) is the access authority; requested_by is the
-- host who asked (meetingCanRecord). state is the recording lifecycle:
-- consent_pending (asked, nothing captured), requested (everyone consented,
-- the egress start job is queued), recording (the provider egress runs),
-- stopping (the stop job is queued), processing (the egress output is being
-- verified, scanned and stored), ready (playable), and the terminal states
-- failed, expired (retention ended, bytes deleted) and deleted (removed by
-- the host). At most one recording per call is active (partial unique index).
-- history_sequence is the sequence of the room notice posted with the
-- request: a reader whose history window starts after it never sees the
-- recording. artifact_key names the protected media object (written before
-- the bytes, so reconciliation always knows it); size and sha256 are the
-- verified stored bytes. withdrawn_at is the first time somebody took their
-- consent back; only the part that provably ends before it may be stored, and
-- kept_until says where that is (egress_requested_at, egress_active_at,
-- egress_started_at and egress_ended_at are the observations behind it). A
-- withdrawn recording without kept_until can never be ready. expires_at is ready_at plus the retention (90 days).
CREATE TABLE connect_call_recordings (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 call_id varchar(80) NOT NULL,
 requested_by varchar(80) NOT NULL,
 retry_key varchar(100) NOT NULL,
 state varchar(20) NOT NULL CHECK (state IN ('requested','consent_pending','recording','stopping','processing','ready','failed','expired','deleted')),
 reason varchar(40) NOT NULL DEFAULT '',
 version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
 audio_only boolean NOT NULL DEFAULT false,
 history_sequence bigint NOT NULL DEFAULT 0 CHECK (history_sequence >= 0),
 notice_message_id varchar(80) NOT NULL DEFAULT '',
 egress_id varchar(120) NOT NULL DEFAULT '',
 egress_output varchar(200) NOT NULL DEFAULT '',
 egress_size bigint NOT NULL DEFAULT 0 CHECK (egress_size >= 0),
 egress_checked_at timestamptz,
 egress_requested_at timestamptz,
 egress_active_at timestamptz,
 egress_started_at timestamptz,
 egress_ended_at timestamptz,
 withdrawn_at timestamptz,
 kept_until timestamptz,
 artifact_duration_ms bigint NOT NULL DEFAULT 0 CHECK (artifact_duration_ms >= 0),
 artifact_key varchar(80) NOT NULL DEFAULT '',
 artifact_size bigint NOT NULL DEFAULT 0 CHECK (artifact_size >= 0),
 artifact_sha256 varchar(64) NOT NULL DEFAULT '',
 artifact_mime varchar(40) NOT NULL DEFAULT '',
 consent_deadline_at timestamptz NOT NULL,
 requested_at timestamptz NOT NULL,
 started_at timestamptz,
 stopped_at timestamptz,
 ready_at timestamptz,
 expires_at timestamptz,
 ended_at timestamptz,
 updated_at timestamptz NOT NULL,
 UNIQUE (company_id,id),
 UNIQUE (company_id,requested_by,retry_key),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY (company_id,requested_by) REFERENCES memberships(company_id,user_id),
 FOREIGN KEY (company_id,call_id) REFERENCES communication_calls(company_id,id),
 CHECK (kept_until IS NULL OR withdrawn_at IS NOT NULL AND kept_until < withdrawn_at),
 CHECK (state <> 'ready' OR withdrawn_at IS NULL OR kept_until IS NOT NULL)
);
CREATE UNIQUE INDEX connect_call_recordings_active ON connect_call_recordings(call_id) WHERE state IN ('requested','consent_pending','recording','stopping');
CREATE INDEX connect_call_recordings_room ON connect_call_recordings(company_id,conversation_id,requested_at);
CREATE INDEX connect_call_recordings_open ON connect_call_recordings(state,updated_at) WHERE state IN ('requested','consent_pending','recording','stopping','processing');
CREATE INDEX connect_call_recordings_expiry ON connect_call_recordings(expires_at) WHERE state = 'ready';
-- Provider webhooks find a recording by its egress id.
CREATE INDEX connect_call_recordings_egress ON connect_call_recordings(egress_id) WHERE egress_id <> '';
-- One decision per person and recording; a change (a withdrawal) replaces it
-- and is audited; granted_at keeps when the person first agreed. source: requester (the host's own request) or participant.
-- captured_at: when the person was first a subject while the recorder could
-- capture, with consent; participant playback requires it.
CREATE TABLE connect_call_recording_consents (
 recording_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 company_id varchar(80) NOT NULL,
 decision varchar(16) NOT NULL CHECK (decision IN ('granted','declined')),
 source varchar(16) NOT NULL CHECK (source IN ('requester','participant')),
 version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
 decided_at timestamptz NOT NULL,
 granted_at timestamptz,
 captured_at timestamptz,
 PRIMARY KEY (recording_id,user_id),
 CHECK (decision <> 'granted' OR granted_at IS NOT NULL),
 CHECK (captured_at IS NULL OR granted_at IS NOT NULL),
 FOREIGN KEY (company_id,recording_id) REFERENCES connect_call_recordings(company_id,id),
 FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id)
);
-- The append-only transition audit: one row per state change, with a fixed
-- reason class and the actor (a user id, worker or provider).
CREATE TABLE connect_call_recording_transitions (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 recording_id varchar(80) NOT NULL,
 from_state varchar(20) NOT NULL DEFAULT '',
 to_state varchar(20) NOT NULL,
 reason varchar(40) NOT NULL DEFAULT '',
 actor varchar(80) NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL,
 FOREIGN KEY (company_id,recording_id) REFERENCES connect_call_recordings(company_id,id)
);
CREATE INDEX connect_call_recording_transitions_recording ON connect_call_recording_transitions(recording_id,created_at);
-- Durable recording jobs, leased like the call provider jobs: start and stop
-- drive the egress, ingest verifies, scans and stores its output, discard
-- removes staged and deleted bytes. (recording_id, operation) is the idempotency key: a job is
-- queued at most once per recording and operation.
CREATE TABLE connect_call_recording_jobs (
 recording_id varchar(80) NOT NULL,
 operation varchar(16) NOT NULL CHECK (operation IN ('start','stop','ingest','discard')),
 company_id varchar(80) NOT NULL,
 attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
 lease_until timestamptz,
 lease_token varchar(80) NOT NULL DEFAULT '',
 done boolean NOT NULL DEFAULT false,
 dead_lettered_at timestamptz,
 last_error varchar(40) NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL,
 PRIMARY KEY (recording_id,operation),
 FOREIGN KEY (company_id,recording_id) REFERENCES connect_call_recordings(company_id,id)
);
CREATE INDEX connect_call_recording_jobs_due ON connect_call_recording_jobs(lease_until) WHERE NOT done AND dead_lettered_at IS NULL;
-- Egresses in our rooms that no recording supervises: each is stopped until
-- the provider confirms its end, and nobody joins the call meanwhile.
CREATE TABLE connect_call_stray_egresses (
 egress_id varchar(120) PRIMARY KEY CHECK (egress_id <> ''),
 company_id varchar(80) NOT NULL,
 call_id varchar(80) NOT NULL,
 not_before timestamptz NOT NULL,
 attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
 lease_until timestamptz,
 lease_token varchar(80) NOT NULL DEFAULT '',
 done boolean NOT NULL DEFAULT false,
 last_error varchar(40) NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL,
 FOREIGN KEY (company_id,call_id) REFERENCES communication_calls(company_id,id)
);
CREATE INDEX connect_call_stray_egresses_call ON connect_call_stray_egresses(call_id);
