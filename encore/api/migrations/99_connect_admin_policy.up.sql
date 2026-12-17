-- T051: admin policy, retention holds and approved audit exports.
--
-- connect_company_policies holds one company's Connect policy. A NULL
-- retention means the deployment default, so a company without a row (every
-- company when this migration is applied) keeps exactly the behaviour it had.
-- connect_room_policies holds the optional per-channel override; NULL means
-- "use the company's value". Recordings are never kept longer than 90 days
-- (T002.03). files_managed is set the first time a file retention is chosen:
-- until then files expire only by the expires_at stamped when they were sent.
--
-- The *_editor columns name the lowest company role that may change each
-- policy (role governance).
--
-- connect_retention_holds pause automatic deletion: conversation_id '' is
-- the whole company, kind '' every content type, item_id '' every item.
--
-- connect_retention_ledger counts what the retention job deleted, per room,
-- content type and day (never what it was). connect_retention_cursors is the
-- resumable position and lease of the one retention job.
--
-- connect_audit_exports are requests to export the Connect audit log. The
-- person who decides a request is never the person who made it: the rule is
-- also a constraint here.
--
-- Lock footprint: the tables are new and empty; foreign keys to existing
-- tables, and the replaced job check of communication_job_failures, are added
-- NOT VALID and validated by migrations.ApplyOnline (online.go), which also
-- builds the retention indexes on messages and connect_workflow_runs
-- CONCURRENTLY.
CREATE TABLE connect_company_policies (
 company_id varchar(80) PRIMARY KEY,
 message_retention_days integer CHECK (message_retention_days BETWEEN 1 AND 3650),
 file_retention_days integer CHECK (file_retention_days BETWEEN 1 AND 3650),
 recording_retention_days integer CHECK (recording_retention_days BETWEEN 1 AND 90),
 files_managed boolean NOT NULL DEFAULT false,
 guests_allowed boolean NOT NULL DEFAULT true,
 guest_link_max_minutes integer CHECK (guest_link_max_minutes BETWEEN 5 AND 43200),
 guest_link_max_uses integer CHECK (guest_link_max_uses BETWEEN 1 AND 50),
 retention_editor varchar(16) NOT NULL DEFAULT 'admin' CHECK (retention_editor IN ('admin','ceo','founder')),
 guest_editor varchar(16) NOT NULL DEFAULT 'admin' CHECK (guest_editor IN ('admin','ceo','founder')),
 hold_editor varchar(16) NOT NULL DEFAULT 'admin' CHECK (hold_editor IN ('admin','ceo','founder')),
 export_editor varchar(16) NOT NULL DEFAULT 'admin' CHECK (export_editor IN ('admin','ceo','founder')),
 version bigint NOT NULL DEFAULT 0,
 updated_by varchar(80) NOT NULL DEFAULT '',
 updated_at timestamptz NOT NULL
);
ALTER TABLE connect_company_policies ADD CONSTRAINT connect_company_policies_company FOREIGN KEY (company_id) REFERENCES companies(id) NOT VALID;
CREATE TABLE connect_room_policies (
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 message_retention_days integer CHECK (message_retention_days BETWEEN 1 AND 3650),
 file_retention_days integer CHECK (file_retention_days BETWEEN 1 AND 3650),
 recording_retention_days integer CHECK (recording_retention_days BETWEEN 1 AND 90),
 files_managed boolean NOT NULL DEFAULT false,
 version bigint NOT NULL DEFAULT 0,
 updated_by varchar(80) NOT NULL DEFAULT '',
 updated_at timestamptz NOT NULL,
 PRIMARY KEY (company_id,conversation_id)
);
ALTER TABLE connect_room_policies ADD CONSTRAINT connect_room_policies_room FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id) NOT VALID;
CREATE INDEX connect_room_policies_conversation ON connect_room_policies(conversation_id);
CREATE TABLE connect_retention_holds (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL DEFAULT '',
 kind varchar(40) NOT NULL DEFAULT '',
 item_id varchar(80) NOT NULL DEFAULT '',
 reason varchar(500) NOT NULL,
 placed_by varchar(80) NOT NULL,
 placed_at timestamptz NOT NULL,
 released_by varchar(80) NOT NULL DEFAULT '',
 released_at timestamptz,
 CHECK (item_id = '' OR (kind <> '' AND conversation_id <> ''))
);
ALTER TABLE connect_retention_holds ADD CONSTRAINT connect_retention_holds_company FOREIGN KEY (company_id) REFERENCES companies(id) NOT VALID;
CREATE INDEX connect_retention_holds_active ON connect_retention_holds(company_id,conversation_id) WHERE released_at IS NULL;
CREATE TABLE connect_retention_ledger (
 company_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 kind varchar(40) NOT NULL,
 day varchar(10) NOT NULL,
 purged bigint NOT NULL DEFAULT 0 CHECK (purged >= 0),
 updated_at timestamptz NOT NULL,
 PRIMARY KEY (company_id,conversation_id,kind,day)
);
CREATE INDEX connect_retention_ledger_day ON connect_retention_ledger(company_id,day);
CREATE TABLE connect_retention_cursors (
 id varchar(40) PRIMARY KEY,
 position varchar(80) NOT NULL DEFAULT '',
 lease_token varchar(80) NOT NULL DEFAULT '',
 lease_until timestamptz,
 swept_at timestamptz,
 updated_at timestamptz NOT NULL
);
CREATE TABLE connect_audit_exports (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 requested_by varchar(80) NOT NULL,
 retry_key varchar(100) NOT NULL,
 request_hash varchar(64) NOT NULL,
 purpose varchar(500) NOT NULL,
 range_from timestamptz NOT NULL,
 range_to timestamptz NOT NULL,
 action_prefix varchar(60) NOT NULL DEFAULT '',
 state varchar(16) NOT NULL CHECK (state IN ('pending','approved','rejected','cancelled')),
 requested_at timestamptz NOT NULL,
 decide_by timestamptz NOT NULL,
 decided_by varchar(80) NOT NULL DEFAULT '',
 decided_at timestamptz,
 expires_at timestamptz,
 downloads integer NOT NULL DEFAULT 0 CHECK (downloads >= 0),
 CHECK (range_to > range_from),
 CONSTRAINT connect_audit_exports_second_person CHECK (decided_by <> requested_by),
 CONSTRAINT connect_audit_exports_decided CHECK ((state IN ('approved','rejected')) = (decided_by <> '')),
 UNIQUE (company_id,requested_by,retry_key)
);
ALTER TABLE connect_audit_exports ADD CONSTRAINT connect_audit_exports_company FOREIGN KEY (company_id) REFERENCES companies(id) NOT VALID;
CREATE INDEX connect_audit_exports_company_time ON connect_audit_exports(company_id,requested_at);
-- Every registered retention source records its failing items under its own
-- job key ("retention_<kind>"). The list of job names becomes a format check,
-- so a later content type needs no new migration.
ALTER TABLE communication_job_failures DROP CONSTRAINT IF EXISTS communication_job_failures_job_check;
ALTER TABLE communication_job_failures ADD CONSTRAINT communication_job_failures_job_check CHECK (job ~ '^[a-z][a-z_]{2,39}$') NOT VALID;
