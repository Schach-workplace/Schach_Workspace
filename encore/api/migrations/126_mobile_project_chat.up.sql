-- The main chat of a project and the project of a meeting. Additive only: the
-- server from before keeps working on this schema.
--
-- project_conversations links a project to its one chat. The link gives no
-- access: the members of the chat are the owner and the team of the project.
CREATE TABLE project_conversations (
 company_id varchar(80) NOT NULL,
 project_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 created_at text NOT NULL,
 PRIMARY KEY (company_id,project_id),
 CONSTRAINT project_conversations_room UNIQUE (company_id,conversation_id),
 FOREIGN KEY (company_id,project_id) REFERENCES projects(company_id,id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
-- Optional: empty means no project. The default is a constant, so existing rows
-- are not rewritten.
ALTER TABLE connect_meetings ADD COLUMN project_id varchar(80) NOT NULL DEFAULT '';
