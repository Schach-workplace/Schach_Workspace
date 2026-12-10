-- Cross-department work requests. The receiving department commits a
-- timeline (assignee, start, delivery) that creates an ordinary task.
CREATE TABLE work_requests (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 requested_by varchar(80) NOT NULL,
 retry_key text NOT NULL,
 request_hash text NOT NULL,
 from_department_id text NOT NULL DEFAULT '',
 department_id text NOT NULL,
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 160),
 details text NOT NULL DEFAULT '' CHECK(length(details) <= 4000),
 needed_by text NOT NULL DEFAULT '',
 state text NOT NULL CHECK(state IN ('open','scheduled','declined','cancelled')),
 version bigint NOT NULL DEFAULT 1 CHECK(version > 0),
 assignee_id text NOT NULL DEFAULT '',
 task_id text NOT NULL DEFAULT '',
 committed_start text NOT NULL DEFAULT '',
 committed_due text NOT NULL DEFAULT '',
 commit_note text NOT NULL DEFAULT '' CHECK(length(commit_note) <= 1000),
 decided_by text NOT NULL DEFAULT '',
 decline_reason text NOT NULL DEFAULT '' CHECK(length(decline_reason) <= 1000),
 created_at text NOT NULL,
 updated_at text NOT NULL,
 UNIQUE(company_id,requested_by,retry_key),
 FOREIGN KEY(company_id,requested_by) REFERENCES memberships(company_id,user_id),
 FOREIGN KEY(company_id,department_id) REFERENCES departments(company_id,id),
 CHECK(state <> 'scheduled' OR (task_id <> '' AND assignee_id <> '' AND committed_start <> '' AND committed_due >= committed_start))
);
CREATE INDEX idx_work_requests_company_id ON work_requests(company_id);
CREATE INDEX idx_work_requests_department_id ON work_requests(company_id,department_id);
