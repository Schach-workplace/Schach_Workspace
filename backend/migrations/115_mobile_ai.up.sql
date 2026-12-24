-- Questions to Ask AI and their answers, private to one person in one company.
-- The server deletes a row after 30 days (expires_at) and when the person's
-- access to the company changes or ends. body holds the question and the
-- answer, encrypted when the deployment has an encryption key (sealed).
CREATE TABLE ai_question_history (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 project_id varchar(80) NOT NULL DEFAULT '',
 state varchar(20) NOT NULL,
 body bytea NOT NULL,
 sealed boolean NOT NULL,
 created_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id) ON DELETE CASCADE
);
CREATE INDEX ai_question_history_owner ON ai_question_history(company_id,user_id,created_at,id);
CREATE INDEX ai_question_history_expiry ON ai_question_history(expires_at);
