-- T019: spaces, categories and channel metadata. A space groups channels of
-- one project, department or selected team inside one company; a category
-- orders channels inside a space. Neither grants room access: visibility stays
-- with conversations.public and conversation_members (T002.01). Space members
-- may create channels in their space; space managers and company leadership
-- manage it. A room without a space (space_id NULL) keeps working as before.
-- connect_room_preferences and connect_nav_sections hold one user's favorites
-- and collapsed navigation sections; they never widen access.
CREATE TABLE connect_spaces (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
 kind varchar(20) NOT NULL CHECK (kind IN ('project','department','team')),
 project_id varchar(80),
 department_id varchar(80),
 icon varchar(32) NOT NULL DEFAULT '',
 description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
 position bigint NOT NULL DEFAULT 0 CHECK (position BETWEEN -2147483648 AND 2147483647),
 version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
 archived boolean NOT NULL DEFAULT false,
 created_by varchar(80) NOT NULL,
 created_at text NOT NULL,
 UNIQUE (company_id,id),
 FOREIGN KEY (company_id,created_by) REFERENCES memberships(company_id,user_id),
 FOREIGN KEY (company_id,project_id) REFERENCES projects(company_id,id),
 FOREIGN KEY (company_id,department_id) REFERENCES departments(company_id,id),
 CHECK ((kind = 'project' AND project_id IS NOT NULL AND department_id IS NULL)
  OR (kind = 'department' AND department_id IS NOT NULL AND project_id IS NULL)
  OR (kind = 'team' AND project_id IS NULL AND department_id IS NULL))
);
CREATE UNIQUE INDEX connect_space_project ON connect_spaces(company_id,project_id) WHERE project_id IS NOT NULL AND NOT archived;
CREATE UNIQUE INDEX connect_space_department ON connect_spaces(company_id,department_id) WHERE department_id IS NOT NULL AND NOT archived;
CREATE TABLE connect_space_members (
 company_id varchar(80) NOT NULL,
 space_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 role varchar(20) NOT NULL CHECK (role IN ('manager','member')),
 created_at text NOT NULL,
 PRIMARY KEY (company_id,space_id,user_id),
 FOREIGN KEY (company_id,space_id) REFERENCES connect_spaces(company_id,id),
 FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id)
);
CREATE INDEX connect_space_members_user ON connect_space_members(company_id,user_id);
CREATE TABLE connect_categories (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL,
 space_id varchar(80) NOT NULL,
 name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
 position bigint NOT NULL DEFAULT 0 CHECK (position BETWEEN -2147483648 AND 2147483647),
 version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
 created_by varchar(80) NOT NULL,
 created_at text NOT NULL,
 UNIQUE (company_id,id),
 UNIQUE (company_id,space_id,id),
 FOREIGN KEY (company_id,space_id) REFERENCES connect_spaces(company_id,id),
 FOREIGN KEY (company_id,created_by) REFERENCES memberships(company_id,user_id)
);
ALTER TABLE conversations ADD COLUMN space_id varchar(80);
ALTER TABLE conversations ADD COLUMN category_id varchar(80);
ALTER TABLE conversations ADD COLUMN topic text NOT NULL DEFAULT '' CHECK (length(topic) <= 250);
ALTER TABLE conversations ADD COLUMN description text NOT NULL DEFAULT '' CHECK (length(description) <= 1000);
ALTER TABLE conversations ADD COLUMN icon varchar(32) NOT NULL DEFAULT '';
ALTER TABLE conversations ADD COLUMN position bigint NOT NULL DEFAULT 0 CHECK (position BETWEEN -2147483648 AND 2147483647);
ALTER TABLE conversations ADD COLUMN posting_policy varchar(20) NOT NULL DEFAULT 'open' CHECK (posting_policy IN ('open','announcement'));
ALTER TABLE conversations ADD CONSTRAINT conversation_space FOREIGN KEY (company_id,space_id) REFERENCES connect_spaces(company_id,id);
ALTER TABLE conversations ADD CONSTRAINT conversation_category FOREIGN KEY (company_id,space_id,category_id) REFERENCES connect_categories(company_id,space_id,id);
ALTER TABLE conversations ADD CONSTRAINT conversation_placement_kind CHECK ((space_id IS NULL AND category_id IS NULL) OR kind = 'channel');
ALTER TABLE conversations ADD CONSTRAINT conversation_category_needs_space CHECK (category_id IS NULL OR space_id IS NOT NULL);
ALTER TABLE conversations ADD CONSTRAINT conversation_posting_policy_kind CHECK (posting_policy = 'open' OR kind = 'channel');
CREATE INDEX conversation_space_order ON conversations(company_id,space_id,category_id,position) WHERE space_id IS NOT NULL;
CREATE TABLE connect_room_preferences (
 company_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 conversation_id varchar(80) NOT NULL,
 favorite boolean NOT NULL DEFAULT false,
 favorite_position bigint NOT NULL DEFAULT 0 CHECK (favorite_position BETWEEN 0 AND 2147483647),
 updated_at text NOT NULL,
 PRIMARY KEY (company_id,user_id,conversation_id),
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id)
);
CREATE INDEX connect_room_preferences_conversation ON connect_room_preferences(company_id,conversation_id);
CREATE TABLE connect_nav_sections (
 company_id varchar(80) NOT NULL,
 user_id varchar(80) NOT NULL,
 section_key varchar(100) NOT NULL CHECK (section_key <> ''),
 collapsed boolean NOT NULL DEFAULT false,
 updated_at text NOT NULL,
 PRIMARY KEY (company_id,user_id,section_key),
 FOREIGN KEY (company_id,user_id) REFERENCES memberships(company_id,user_id)
);
