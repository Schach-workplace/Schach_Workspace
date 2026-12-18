-- T056: Connect 2.0 release cohort. Additive only (new tables).
--
-- connect_release_cohorts holds the cohort configuration: the percentage of
-- tenants (by stable hash; one of 0, 5, 25, 100), the global kill switch, the
-- expansion freeze set by the SLO guard or an operator, a version for
-- optimistic concurrency and the time of the last expansion (soak clock). No
-- row means nobody is in the cohort (fail closed).
--
-- connect_release_tenants is the allow list (internal test tenant first) and
-- the deny list (a tenant held back even inside the percentage).
--
-- connect_release_audits is append-only: every operator change and every
-- automatic halt or freeze, with before/after detail as JSON. updated_by and
-- actor are a platform administrator's user id or "system:slo-guard", so
-- they carry no foreign key. kill_reasons and freeze_reasons list every open
-- reason as JSON, so a second incident is added to the first.
--
-- connect_release_samples is the guard's evidence: counts per replica,
-- five-minute bucket, company, request class and track (v1 or v2). Each
-- replica writes only its own rows. connect_release_failures records that a
-- person (a hash) had a failure in a bucket, so an automatic action can
-- require several people. Both are deleted after the expansion window and
-- carry no foreign key, so they never hold up a company change.
--
-- Renumbered from 97 to 102 at integration (97 is T042 breakouts, 101 is
-- T052). The link from connect_release_tenants to the existing companies
-- table is added NOT VALID (brief lock only) and validated online
-- (backend/migrations/online.go), like migrations 98 and 99.
CREATE TABLE connect_release_cohorts (
 cohort varchar(40) PRIMARY KEY CHECK (cohort IN ('connect_2_0')),
 percentage integer NOT NULL DEFAULT 0 CHECK (percentage IN (0,5,25,100)),
 killed boolean NOT NULL DEFAULT false,
 kill_reasons text NOT NULL DEFAULT '[]',
 expansion_frozen boolean NOT NULL DEFAULT false,
 freeze_reasons text NOT NULL DEFAULT '[]',
 min_client_capability integer NOT NULL DEFAULT 0 CHECK (min_client_capability >= 0),
 version bigint NOT NULL DEFAULT 0 CHECK (version >= 0),
 last_expanded_at timestamptz,
 updated_by varchar(80) NOT NULL,
 updated_at timestamptz NOT NULL
);
CREATE TABLE connect_release_tenants (
 cohort varchar(40) NOT NULL REFERENCES connect_release_cohorts(cohort),
 company_id varchar(80) NOT NULL,
 mode varchar(10) NOT NULL CHECK (mode IN ('allow','deny')),
 review_ref varchar(200) NOT NULL,
 updated_by varchar(80) NOT NULL,
 updated_at timestamptz NOT NULL,
 PRIMARY KEY (cohort,company_id)
);
CREATE TABLE connect_release_audits (
 id varchar(80) PRIMARY KEY,
 cohort varchar(40) NOT NULL,
 actor varchar(80) NOT NULL,
 action varchar(60) NOT NULL CHECK (action LIKE 'connect:release_%'),
 detail text NOT NULL,
 created_at timestamptz NOT NULL
);
CREATE INDEX connect_release_audits_cohort ON connect_release_audits(cohort,created_at);
CREATE TABLE connect_release_samples (
 replica_id varchar(80) NOT NULL,
 bucket_at timestamptz NOT NULL,
 company_id varchar(80) NOT NULL,
 class varchar(20) NOT NULL,
 track varchar(2) NOT NULL CHECK (track IN ('v1','v2')),
 success bigint NOT NULL DEFAULT 0,
 server_err bigint NOT NULL DEFAULT 0,
 slow1 bigint NOT NULL DEFAULT 0,
 slow2 bigint NOT NULL DEFAULT 0,
 PRIMARY KEY (replica_id,bucket_at,company_id,class,track)
);
CREATE INDEX connect_release_samples_bucket ON connect_release_samples(bucket_at);
CREATE TABLE connect_release_failures (
 bucket_at timestamptz NOT NULL,
 company_id varchar(80) NOT NULL,
 class varchar(20) NOT NULL,
 track varchar(2) NOT NULL CHECK (track IN ('v1','v2')),
 user_key varchar(32) NOT NULL,
 PRIMARY KEY (bucket_at,company_id,class,track,user_key)
);
ALTER TABLE connect_release_tenants ADD CONSTRAINT connect_release_tenants_company_fkey FOREIGN KEY (company_id) REFERENCES companies(id) NOT VALID;
