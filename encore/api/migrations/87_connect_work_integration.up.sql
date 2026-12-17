-- T049: work integration. Additive only.
--
-- connect_room_tabs pins an existing project or task to a room as a tab. The
-- tab holds only the existing ID (never a copy of the project or task); the
-- title, status and dates are read from the project or task at read time,
-- and only for a reader who can read that record then. A reader who cannot
-- (or a record that is gone) sees the uniform "unavailable" state. A tab never
-- widens access to the room or to the record. removed_at/removed_by end a tab;
-- at most one active tab per room and record.
--
-- communication_action_item_tasks is the idempotency ledger of the T046 seam
-- that turns one human-approved meeting action item into one task through the
-- existing task engine. source_hash is T046's SHA-256 of the approved source
-- segments; request_hash binds the reviewed task fields, so a retry with the
-- same hash returns the same task and a changed retry is a conflict. Meeting
-- attendance is never read here: owner and collaborators are explicit.
CREATE TABLE connect_room_tabs (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 conversation_id varchar(80) NOT NULL,
 kind varchar(20) NOT NULL CHECK (kind IN ('project','task')),
 project_id varchar(80),
 task_id varchar(80),
 position bigint NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 2147483647),
 created_by varchar(80) NOT NULL,
 created_at text NOT NULL,
 removed_by varchar(80),
 removed_at text,
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY (company_id,project_id) REFERENCES projects(company_id,id),
 FOREIGN KEY (company_id,task_id) REFERENCES tasks(company_id,id),
 FOREIGN KEY (company_id,created_by) REFERENCES memberships(company_id,user_id),
 FOREIGN KEY (company_id,removed_by) REFERENCES memberships(company_id,user_id),
 CHECK ((kind = 'project' AND project_id IS NOT NULL AND task_id IS NULL)
  OR (kind = 'task' AND task_id IS NOT NULL AND project_id IS NULL)),
 CHECK ((removed_at IS NULL) = (removed_by IS NULL))
);
CREATE INDEX connect_room_tabs_room ON connect_room_tabs(company_id,conversation_id);
CREATE UNIQUE INDEX connect_room_tabs_active_project ON connect_room_tabs(company_id,conversation_id,project_id) WHERE removed_at IS NULL AND project_id IS NOT NULL;
CREATE UNIQUE INDEX connect_room_tabs_active_task ON connect_room_tabs(company_id,conversation_id,task_id) WHERE removed_at IS NULL AND task_id IS NOT NULL;
CREATE TABLE communication_action_item_tasks (
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 source_hash varchar(64) NOT NULL CHECK (length(source_hash) = 64),
 call_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 task_id varchar(80) NOT NULL,
 request_hash varchar(64) NOT NULL CHECK (length(request_hash) = 64),
 approved_by varchar(80) NOT NULL,
 created_at text NOT NULL,
 PRIMARY KEY (company_id,source_hash),
 FOREIGN KEY (company_id,call_id) REFERENCES communication_calls(company_id,id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY (company_id,task_id) REFERENCES tasks(company_id,id),
 FOREIGN KEY (company_id,approved_by) REFERENCES memberships(company_id,user_id)
);
CREATE INDEX communication_action_item_tasks_call ON communication_action_item_tasks(company_id,call_id);
