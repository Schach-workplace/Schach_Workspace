-- T048: shared boards and notes (channel knowledge tabs) and protected board
-- exports. Additive only: four new tables, no change to an existing table.
--
-- connect_boards is one board or notes page of a room. revision is the
-- server-ordered revision: every accepted op batch increments it by one.
-- element_count (live elements), row_count (elements including deletion
-- tombstones) and payload_bytes (live element data) are the size bounds the
-- server enforces before it accepts a batch. client_board_id makes create
-- idempotent per creator.
--
-- connect_board_elements holds the current state of each element. version
-- is the element's own optimistic version (an op names the version it was
-- based on); updated_revision is the board revision that last changed it, so
-- "changes since N" is a range read. A delete keeps a tombstone (deleted,
-- data '{}') so every client converges on it.
--
-- connect_board_revisions is the ledger of accepted batches: who, when,
-- which elements, and the client op key that makes a retried batch
-- idempotent. It never holds element content.
--
-- connect_board_exports links a board revision to a protected artifact: a
-- communication_media row stored and scanned through the T047 object store,
-- readable only through the board's room authorization.
CREATE TABLE connect_boards (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 conversation_id varchar(80) NOT NULL,
 kind varchar(20) NOT NULL CHECK (kind IN ('board','notes')),
 title varchar(120) NOT NULL,
 revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
 element_count integer NOT NULL DEFAULT 0 CHECK (element_count BETWEEN 0 AND 2000),
 row_count integer NOT NULL DEFAULT 0 CHECK (row_count BETWEEN 0 AND 10000),
 payload_bytes integer NOT NULL DEFAULT 0 CHECK (payload_bytes BETWEEN 0 AND 1048576),
 created_by varchar(80) NOT NULL,
 updated_by varchar(80) NOT NULL,
 client_board_id varchar(100) NOT NULL,
 request_hash varchar(64) NOT NULL,
 created_at text NOT NULL,
 updated_at text NOT NULL,
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id),
 FOREIGN KEY (company_id,created_by) REFERENCES memberships(company_id,user_id)
);
CREATE INDEX connect_boards_room ON connect_boards(company_id,conversation_id);
CREATE UNIQUE INDEX connect_boards_client ON connect_boards(company_id,created_by,client_board_id);
CREATE TABLE connect_board_elements (
 board_id varchar(80) NOT NULL REFERENCES connect_boards(id),
 element_id varchar(80) NOT NULL,
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 kind varchar(20) NOT NULL CHECK (kind IN ('sticky','text','rect','ellipse','line','block')),
 data text NOT NULL,
 version bigint NOT NULL CHECK (version >= 1),
 deleted boolean NOT NULL DEFAULT false,
 updated_by varchar(80) NOT NULL,
 updated_revision bigint NOT NULL CHECK (updated_revision >= 1),
 updated_at text NOT NULL,
 PRIMARY KEY (board_id,element_id)
);
CREATE INDEX connect_board_elements_company ON connect_board_elements(company_id);
CREATE INDEX connect_board_elements_changes ON connect_board_elements(board_id,updated_revision);
CREATE TABLE connect_board_revisions (
 board_id varchar(80) NOT NULL REFERENCES connect_boards(id),
 revision bigint NOT NULL CHECK (revision >= 1),
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 user_id varchar(80) NOT NULL,
 client_op_id varchar(100) NOT NULL,
 request_hash varchar(64) NOT NULL,
 element_ids text NOT NULL,
 created_at text NOT NULL,
 PRIMARY KEY (board_id,revision)
);
CREATE INDEX connect_board_revisions_company ON connect_board_revisions(company_id);
CREATE UNIQUE INDEX connect_board_revisions_client ON connect_board_revisions(board_id,user_id,client_op_id);
CREATE TABLE connect_board_exports (
 id varchar(80) PRIMARY KEY,
 company_id varchar(80) NOT NULL REFERENCES companies(id),
 conversation_id varchar(80) NOT NULL,
 board_id varchar(80) NOT NULL REFERENCES connect_boards(id),
 media_id varchar(80) NOT NULL REFERENCES communication_media(id),
 format varchar(20) NOT NULL CHECK (format IN ('json','markdown')),
 revision bigint NOT NULL CHECK (revision >= 0),
 created_by varchar(80) NOT NULL,
 created_at text NOT NULL,
 FOREIGN KEY (company_id,conversation_id) REFERENCES conversations(company_id,id)
);
CREATE INDEX connect_board_exports_board ON connect_board_exports(company_id,board_id);
CREATE UNIQUE INDEX connect_board_exports_media ON connect_board_exports(media_id);
