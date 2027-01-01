-- What Google Play and the App Store ask of an app with accounts and chat:
-- terms of use accepted once, an account that its person can delete, and reports
-- about a message, a person or an AI answer. Constant defaults only, so the
-- server from before still works on this schema.
ALTER TABLE users
 ADD COLUMN terms_version varchar(20) NOT NULL DEFAULT '',
 ADD COLUMN terms_accepted_at timestamptz,
 ADD COLUMN deleted_at timestamptz;
CREATE TABLE content_reports (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 reporter_id varchar(80) NOT NULL REFERENCES users(id),
 kind varchar(20) NOT NULL CHECK (kind IN ('message','person','ai_answer')),
 target_user_id varchar(80) NOT NULL DEFAULT '',
 conversation_id varchar(80) NOT NULL DEFAULT '',
 message_id varchar(80) NOT NULL DEFAULT '',
 reason varchar(20) NOT NULL CHECK (reason IN ('harassment','hate','sexual','violence','spam','false','private','other')),
 details text NOT NULL DEFAULT '',
 excerpt text NOT NULL DEFAULT '',
 state varchar(20) NOT NULL DEFAULT 'open' CHECK (state IN ('open','acted','dismissed')),
 version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
 decision_note text NOT NULL DEFAULT '',
 decided_by varchar(80) NOT NULL DEFAULT '',
 decided_at timestamptz,
 created_at timestamptz NOT NULL
);
CREATE INDEX content_reports_company ON content_reports(company_id,state,created_at DESC,id);
CREATE INDEX content_reports_reporter ON content_reports(company_id,reporter_id,created_at DESC);
