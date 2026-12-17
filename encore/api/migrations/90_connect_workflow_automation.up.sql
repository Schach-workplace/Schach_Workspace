-- T050: workflow automation and scoped integrations. Additive only.
--
-- Product decision (T002, 2026-12-16): built, but OFF BY DEFAULT. Every
-- surface is gated by connect_tenant_features (no row means off); only
-- company leadership changes a flag, and every change is audited.
--
-- connect_service_accounts are the principals workflows run as, scoped by an
-- admin to rooms and catalog action types. connect_service_tokens are scoped
-- bearer tokens of a service account: only the SHA-256 of the token is
-- stored (shown once), tokens expire and are revocable.
--
-- connect_webhook_endpoints are admin-approved outgoing destinations. The
-- per-endpoint signing secret is generated at runtime and stored only
-- encrypted (AES-GCM, key derived from MFA_ENCRYPTION_KEY, bound to the
-- company and endpoint).
--
-- connect_workflows is the mutable head of a room workflow;
-- connect_workflow_versions are the published, immutable definitions (an
-- update trigger refuses any change). A version records the publisher's
-- company access epoch and room epoch: a run fails closed when either moved.
--
-- connect_workflow_cursors hold each room's trigger-scan position in the
-- event log; connect_workflow_runs are the runs (also the durable jobs:
-- lease, attempts, backoff), unique per workflow and trigger occurrence;
-- connect_workflow_effects record what runs wrote, so automation-authored
-- events never trigger automations (loop prevention). A run's context holds
-- identifiers (and inbound form fields), never message text.
--
-- connect_calendar_connections and connect_oauth_states are the optional
-- calendar connector: refresh tokens and PKCE verifiers are stored only
-- encrypted, OAuth states only as hashes, bound to the session, single use
-- and expiring.
CREATE TABLE connect_tenant_features (
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 feature varchar(40) NOT NULL CHECK (feature IN ('workflow_automation','calendar_connector')),
 enabled boolean NOT NULL DEFAULT false,
 version bigint NOT NULL DEFAULT 0,
 updated_by varchar(80) NOT NULL,
 updated_at timestamptz NOT NULL,
 PRIMARY KEY (company_id,feature),
 FOREIGN KEY (company_id,updated_by) REFERENCES memberships(company_id,user_id)
);
CREATE TABLE connect_service_accounts (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 name varchar(120) NOT NULL,
 room_ids jsonb NOT NULL,
 actions jsonb NOT NULL,
 status varchar(20) NOT NULL CHECK (status IN ('active','disabled')),
 created_by varchar(80) NOT NULL,
 created_at timestamptz NOT NULL,
 disabled_by varchar(80),
 disabled_at timestamptz,
 UNIQUE (company_id,id),
 FOREIGN KEY (company_id,created_by) REFERENCES memberships(company_id,user_id),
 FOREIGN KEY (company_id,disabled_by) REFERENCES memberships(company_id,user_id),
 CHECK ((disabled_at IS NULL) = (disabled_by IS NULL))
);
CREATE INDEX connect_service_accounts_company ON connect_service_accounts(company_id);
CREATE TABLE connect_service_tokens (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 service_account_id varchar(80) NOT NULL,
 name varchar(120) NOT NULL,
 token_hash varchar(64) NOT NULL CHECK (length(token_hash) = 64),
 room_ids jsonb NOT NULL,
 actions jsonb NOT NULL,
 expires_at timestamptz NOT NULL,
 created_by varchar(80) NOT NULL,
 created_at timestamptz NOT NULL,
 last_used_at timestamptz,
 revoked_by varchar(80),
 revoked_at timestamptz,
 FOREIGN KEY (company_id,service_account_id) REFERENCES connect_service_accounts(company_id,id),
 FOREIGN KEY (company_id,created_by) REFERENCES memberships(company_id,user_id),
 FOREIGN KEY (company_id,revoked_by) REFERENCES memberships(company_id,user_id),
 CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE UNIQUE INDEX connect_service_tokens_hash ON connect_service_tokens(token_hash);
CREATE INDEX connect_service_tokens_account ON connect_service_tokens(company_id,service_account_id);
CREATE TABLE connect_webhook_endpoints (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 name varchar(120) NOT NULL,
 url varchar(2048) NOT NULL,
 secret_cipher bytea NOT NULL,
 status varchar(20) NOT NULL CHECK (status IN ('active','disabled')),
 created_by varchar(80) NOT NULL,
 created_at timestamptz NOT NULL,
 disabled_by varchar(80),
 disabled_at timestamptz,
 UNIQUE (company_id,id),
 FOREIGN KEY (company_id,created_by) REFERENCES memberships(company_id,user_id),
 FOREIGN KEY (company_id,disabled_by) REFERENCES memberships(company_id,user_id),
 CHECK ((disabled_at IS NULL) = (disabled_by IS NULL))
);
CREATE INDEX connect_webhook_endpoints_company ON connect_webhook_endpoints(company_id);
CREATE TABLE connect_workflows (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 conversation_id varchar(80) NOT NULL,
 name varchar(120) NOT NULL,
 trigger_type varchar(40) NOT NULL CHECK (trigger_type IN ('message.posted','decision.approved','task.linked','meeting.ended','form.submitted')),
 status varchar(20) NOT NULL CHECK (status IN ('active','paused')),
 paused_reason varchar(40) NOT NULL DEFAULT '',
 current_version bigint NOT NULL CHECK (current_version >= 1),
 active_from_event bigint NOT NULL DEFAULT 0,
 created_by varchar(80) NOT NULL,
 created_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL,
 UNIQUE (company_id,id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY (company_id,created_by) REFERENCES memberships(company_id,user_id)
);
CREATE INDEX connect_workflows_room ON connect_workflows(company_id,conversation_id);
CREATE TABLE connect_workflow_versions (
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 workflow_id varchar(80) NOT NULL,
 version bigint NOT NULL CHECK (version >= 1),
 catalog_version integer NOT NULL,
 name varchar(120) NOT NULL,
 service_account_id varchar(80) NOT NULL,
 trigger_type varchar(40) NOT NULL,
 trigger_config jsonb NOT NULL,
 actions jsonb NOT NULL,
 definition_hash varchar(64) NOT NULL CHECK (length(definition_hash) = 64),
 published_by varchar(80) NOT NULL,
 published_at timestamptz NOT NULL,
 publisher_access_epoch bigint NOT NULL,
 publisher_room_epoch bigint NOT NULL,
 PRIMARY KEY (workflow_id,version),
 FOREIGN KEY (company_id,workflow_id) REFERENCES connect_workflows(company_id,id),
 FOREIGN KEY (company_id,service_account_id) REFERENCES connect_service_accounts(company_id,id),
 FOREIGN KEY (company_id,published_by) REFERENCES memberships(company_id,user_id)
);
CREATE FUNCTION connect_workflow_version_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Published workflow versions are immutable'; END;
$$;
CREATE TRIGGER connect_workflow_version_immutable BEFORE UPDATE ON connect_workflow_versions FOR EACH ROW EXECUTE FUNCTION connect_workflow_version_immutable();
CREATE TABLE connect_workflow_cursors (
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 conversation_id varchar(80) NOT NULL,
 event_sequence bigint NOT NULL DEFAULT 0,
 updated_at timestamptz NOT NULL,
 PRIMARY KEY (company_id,conversation_id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
CREATE TABLE connect_workflow_runs (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 workflow_id varchar(80) NOT NULL,
 workflow_version bigint NOT NULL,
 conversation_id varchar(80) NOT NULL,
 trigger_type varchar(40) NOT NULL,
 trigger_key varchar(200) NOT NULL,
 source varchar(20) NOT NULL CHECK (source IN ('event','token')),
 token_id varchar(80) NOT NULL DEFAULT '',
 request_hash varchar(64) NOT NULL DEFAULT '',
 trigger_context jsonb NOT NULL,
 depth integer NOT NULL DEFAULT 0 CHECK (depth >= 0),
 status varchar(20) NOT NULL CHECK (status IN ('queued','succeeded','failed','suppressed','rate_limited','canceled')),
 error_class varchar(40) NOT NULL DEFAULT '',
 attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
 next_attempt_at timestamptz NOT NULL,
 lease_token varchar(80) NOT NULL DEFAULT '',
 lease_until timestamptz,
 steps jsonb NOT NULL,
 created_at timestamptz NOT NULL,
 finished_at timestamptz,
 UNIQUE (company_id,id),
 FOREIGN KEY (workflow_id,workflow_version) REFERENCES connect_workflow_versions(workflow_id,version),
 FOREIGN KEY (company_id,workflow_id) REFERENCES connect_workflows(company_id,id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
CREATE UNIQUE INDEX connect_workflow_runs_trigger ON connect_workflow_runs(company_id,workflow_id,trigger_key);
CREATE INDEX connect_workflow_runs_history ON connect_workflow_runs(company_id,workflow_id,created_at);
CREATE INDEX connect_workflow_runs_recent ON connect_workflow_runs(company_id,created_at);
CREATE INDEX connect_workflow_runs_due ON connect_workflow_runs(status,next_attempt_at);
CREATE TABLE connect_workflow_effects (
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 kind varchar(20) NOT NULL CHECK (kind IN ('message','task')),
 target_id varchar(80) NOT NULL,
 run_id varchar(80) NOT NULL,
 workflow_id varchar(80) NOT NULL,
 step integer NOT NULL,
 created_at timestamptz NOT NULL,
 PRIMARY KEY (company_id,kind,target_id),
 FOREIGN KEY (company_id,run_id) REFERENCES connect_workflow_runs(company_id,id),
 FOREIGN KEY (company_id,workflow_id) REFERENCES connect_workflows(company_id,id)
);
CREATE TABLE connect_calendar_connections (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 user_id varchar(80) NOT NULL,
 provider varchar(40) NOT NULL,
 status varchar(20) NOT NULL CHECK (status IN ('connected')),
 account_hint varchar(200) NOT NULL DEFAULT '',
 refresh_token_cipher bytea NOT NULL,
 connected_at timestamptz NOT NULL,
 updated_at timestamptz NOT NULL,
 FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id)
);
CREATE UNIQUE INDEX connect_calendar_connections_user ON connect_calendar_connections(company_id,user_id);
CREATE TABLE connect_oauth_states (
 state_hash varchar(64) PRIMARY KEY CHECK (length(state_hash) = 64),
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 user_id varchar(80) NOT NULL,
 session_hash varchar(64) NOT NULL CHECK (length(session_hash) = 64),
 provider varchar(40) NOT NULL,
 verifier_cipher bytea NOT NULL,
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL,
 FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id)
);
CREATE INDEX connect_oauth_states_user ON connect_oauth_states(company_id,user_id);
