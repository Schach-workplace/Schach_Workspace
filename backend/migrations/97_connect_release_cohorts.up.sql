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
-- they carry no foreign key.
CREATE TABLE connect_release_cohorts (
 cohort varchar(40) PRIMARY KEY CHECK (cohort IN ('connect_2_0')),
 percentage integer NOT NULL DEFAULT 0 CHECK (percentage IN (0,5,25,100)),
 killed boolean NOT NULL DEFAULT false,
 kill_reason varchar(300) NOT NULL DEFAULT '',
 expansion_frozen boolean NOT NULL DEFAULT false,
 freeze_reason varchar(300) NOT NULL DEFAULT '',
 version bigint NOT NULL DEFAULT 0 CHECK (version >= 0),
 last_expanded_at timestamptz,
 updated_by varchar(80) NOT NULL,
 updated_at timestamptz NOT NULL
);
CREATE TABLE connect_release_tenants (
 cohort varchar(40) NOT NULL REFERENCES connect_release_cohorts(cohort),
 company_id varchar(80) NOT NULL REFERENCES companies(id),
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
