ALTER TABLE companies ADD COLUMN logo_id varchar(80) NOT NULL DEFAULT '';

CREATE TABLE company_logos (
 company_id varchar(80) PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
 content_type text NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg')),
 data bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 2097152)
);
