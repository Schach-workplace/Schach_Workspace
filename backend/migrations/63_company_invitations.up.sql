-- Email invitations into a company. Nobody joins until the invited person
-- accepts; only the SHA-256 of the emailed link token is stored.
CREATE TABLE company_invitations (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 email text NOT NULL CHECK(length(email) BETWEEN 3 AND 254 AND email = lower(email)),
 role text NOT NULL CHECK(role IN ('founder','ceo','admin','head','manager','finance','member','viewer')),
 department_id text NOT NULL DEFAULT '',
 title text NOT NULL DEFAULT '' CHECK(length(title) <= 160),
 capacity_hours double precision NOT NULL DEFAULT 0 CHECK(capacity_hours >= 0 AND capacity_hours <= 168),
 invited_by varchar(80) NOT NULL REFERENCES users(id),
 token_hash varchar(64) NOT NULL UNIQUE,
 status text NOT NULL CHECK(status IN ('pending','accepted','declined','revoked')),
 created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 responded_at timestamptz,
 user_id varchar(80) NOT NULL DEFAULT ''
);
CREATE INDEX idx_company_invitations_company_id ON company_invitations(company_id);
CREATE INDEX idx_company_invitations_email ON company_invitations(email);
CREATE UNIQUE INDEX company_invitations_one_pending ON company_invitations(company_id, email) WHERE status = 'pending';
