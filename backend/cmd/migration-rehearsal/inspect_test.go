package main

import (
	"crypto/rand"
	"encoding/hex"
	"net/url"
	"os"
	"strings"
	"testing"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// ownedSchema opens TEST_DATABASE_URL on a fresh schema dropped afterwards.
func ownedSchema(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("owned PostgreSQL schema")
	}
	config := &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)}
	admin, e := gorm.Open(postgres.Open(dsn), config)
	if e != nil {
		t.Fatal(e)
	}
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	schema := "t055_rehearsal_" + hex.EncodeToString(b)
	if e := admin.Exec("CREATE SCHEMA " + schema).Error; e != nil {
		t.Fatal(e)
	}
	parsed, _ := url.Parse(dsn)
	q := parsed.Query()
	q.Set("search_path", schema)
	parsed.RawQuery = q.Encode()
	db, e := gorm.Open(postgres.Open(parsed.String()), config)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() {
		raw, _ := db.DB()
		_ = raw.Close()
		admin.Exec("DROP SCHEMA " + schema + " CASCADE")
		raw, _ = admin.DB()
		_ = raw.Close()
	})
	return db
}

func mustExec(t *testing.T, db *gorm.DB, sql string) {
	t.Helper()
	if e := db.Exec(sql).Error; e != nil {
		t.Fatal(sql, e)
	}
}

const tenantSchema = `
CREATE TABLE schach_schema_migrations(version integer PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());
INSERT INTO schach_schema_migrations(version, sha256) VALUES (1,'a'),(2,'b');
CREATE TABLE companies(id text PRIMARY KEY);
CREATE TABLE conversations(id text PRIMARY KEY, company_id text NOT NULL REFERENCES companies(id), UNIQUE(company_id, id));
CREATE TABLE messages(id text PRIMARY KEY, company_id text NOT NULL, conversation_id text NOT NULL, sequence int NOT NULL, body text);
INSERT INTO companies VALUES ('c1'),('c2');
INSERT INTO conversations VALUES ('r1','c1'),('r2','c2');
INSERT INTO messages VALUES ('m1','c1','r1',1,'hello'),('m2','c2','r2',1,'hi');
`

func TestVerifyPassesCleanTenantSchema(t *testing.T) {
	db := ownedSchema(t)
	mustExec(t, db, tenantSchema)
	mustExec(t, db, "ALTER TABLE messages ADD CONSTRAINT messages_room FOREIGN KEY (company_id, conversation_id) REFERENCES conversations(company_id, id)")
	mustExec(t, db, "ALTER TABLE messages ADD CONSTRAINT messages_sequence CHECK (sequence > 0)")
	inv, e := verify(t.Context(), db, false)
	if e != nil {
		t.Fatal(e)
	}
	if !inv.Pass || inv.Version != 2 || inv.ForeignKeys != 2 || inv.Checks != 1 || inv.TenantRules != 2 {
		t.Fatalf("%+v", inv)
	}
}

func TestVerifyFindsBrokenRowsBehindNotValidConstraints(t *testing.T) {
	db := ownedSchema(t)
	mustExec(t, db, tenantSchema)
	// m3 points at a missing room; m4 at another tenant's room; m5 has a bad
	// sequence; m6 names a company that does not exist.
	mustExec(t, db, "INSERT INTO messages VALUES ('m3','c1','gone',1,''),('m4','c1','r2',2,''),('m5','c1','r1',0,''),('m6','c9','r1',3,'')")
	mustExec(t, db, "ALTER TABLE messages ADD CONSTRAINT messages_room FOREIGN KEY (conversation_id) REFERENCES conversations(id) NOT VALID")
	mustExec(t, db, "ALTER TABLE messages ADD CONSTRAINT messages_sequence CHECK (sequence > 0) NOT VALID")
	inv, e := verify(t.Context(), db, true)
	if e != nil {
		t.Fatal(e)
	}
	if inv.Pass {
		t.Fatal("broken rows passed")
	}
	got := map[string]int64{}
	for _, v := range inv.Violations {
		got[v.Rule] = v.Rows
	}
	want := map[string]int64{"foreign key messages_room": 1, "check messages_sequence": 1, "same tenant as conversations via messages_room": 2, "company exists": 1}
	for rule, rows := range want {
		if got[rule] != rows {
			t.Fatalf("%s: got %d (all %v)", rule, got[rule], got)
		}
	}
	if len(inv.NotValidated) != 2 {
		t.Fatal("NOT VALID constraints not listed", inv.NotValidated)
	}
}

func TestSnapshotCompareDetectsLostChangedAndAddedRows(t *testing.T) {
	db := ownedSchema(t)
	mustExec(t, db, tenantSchema)
	base, e := snapshot(t.Context(), db, nil)
	if e != nil {
		t.Fatal(e)
	}
	if base.Version != 2 || base.Count != 3 || base.Total != 6 {
		t.Fatalf("%+v", base)
	}
	same, _ := snapshot(t.Context(), db, nil)
	if c := compare(base, same, true, nil); !c.Pass {
		t.Fatalf("identical state failed exact comparison: %+v", c)
	}
	// An additive upgrade: a new column and table, same rows.
	mustExec(t, db, "ALTER TABLE messages ADD COLUMN search_text text; CREATE TABLE threads(id text PRIMARY KEY)")
	mustExec(t, db, "UPDATE messages SET search_text = body")
	upgraded, e := snapshot(t.Context(), db, &base)
	if e != nil {
		t.Fatal(e)
	}
	if c := compare(base, upgraded, false, nil); !c.Pass || strings.Join(c.ExtraTables, ",") != "threads" {
		t.Fatalf("additive upgrade failed superset comparison: %+v", c)
	}
	if c := compare(base, upgraded, true, nil); c.Pass {
		t.Fatal("extra table passed exact comparison")
	}
	// New writes keep a superset; a lost or rewritten row does not.
	mustExec(t, db, "INSERT INTO messages VALUES ('m9','c1','r1',2,'new','new')")
	later, _ := snapshot(t.Context(), db, &base)
	if c := compare(base, later, false, nil); !c.Pass || c.AddedRows["messages"] != 1 {
		t.Fatalf("%+v", c)
	}
	mustExec(t, db, "DELETE FROM messages WHERE id='m1'; UPDATE messages SET body='edited' WHERE id='m2'")
	broken, _ := snapshot(t.Context(), db, &base)
	c := compare(base, broken, false, nil)
	if c.Pass || c.LostRows["messages"] != 1 || c.ChangedRows["messages"] != 1 {
		t.Fatalf("%+v", c)
	}
	if c := compare(base, broken, false, map[string]bool{"messages": true}); c.ChangedRows["messages"] != 0 || c.LostRows["messages"] != 1 {
		t.Fatalf("allowChanged must still count lost rows: %+v", c)
	}
	// A dropped baseline column is reported, not silently ignored.
	mustExec(t, db, "ALTER TABLE messages DROP COLUMN body")
	if _, e := snapshot(t.Context(), db, &base); e == nil || !strings.Contains(e.Error(), "lost column body") {
		t.Fatal("dropped column not reported", e)
	}
}

func TestRollbackMeasuresWhatEachDownDestroys(t *testing.T) {
	db := ownedSchema(t)
	mustExec(t, db, tenantSchema)
	mustExec(t, db, "INSERT INTO schach_schema_migrations(version, sha256) VALUES (3,'c')")
	mustExec(t, db, "ALTER TABLE messages ADD COLUMN state text; UPDATE messages SET state='unavailable' WHERE id='m1'; CREATE TABLE threads(id text PRIMARY KEY); INSERT INTO threads VALUES ('t1'),('t2')")
	// A defaulted column: only values other than the default are lost.
	mustExec(t, db, "ALTER TABLE messages ADD COLUMN kind text NOT NULL DEFAULT ''; UPDATE messages SET kind='x' WHERE id='m2'")
	set := MigrationSet{Head: 3, Up: map[int]string{}, Down: map[int]string{3: "3_threads.down.sql", 2: "2_x.down.sql"}, FS: mapFS(map[string]string{
		"3_threads.down.sql": "UPDATE messages SET state='clean' WHERE state='unavailable';\nDROP TABLE threads;\nALTER TABLE messages DROP COLUMN state, DROP COLUMN kind;",
		"2_x.down.sql":       "SELECT 1;",
	})}
	runs, e := rollbackTo(t.Context(), db, set, 2, false)
	if e != nil {
		t.Fatal(e)
	}
	if len(runs) != 1 || runs[0].TableRows["threads"] != 2 || runs[0].ColumnRows["messages.state"] != 1 || runs[0].RewriteRows["UPDATE messages WHERE state='unavailable'"] != 1 || runs[0].LostRows != 3 || runs[0].ColumnRows["messages.kind"] != 1 || runs[0].LostValues != 2 {
		t.Fatalf("%+v", runs)
	}
	var newest int
	db.Raw("SELECT max(version) FROM schach_schema_migrations").Scan(&newest)
	if newest != 2 || tableExists(db, "threads") {
		t.Fatal("down not applied with its ledger row", newest)
	}
	if _, e := rollbackTo(t.Context(), db, set, 3, false); e == nil {
		t.Fatal("rolling 'back' above the applied version accepted")
	}
}

// T052 (migration 101): the author triggers replace two foreign keys, so the
// constraint loop no longer sees them; verify runs the runbook's orphan
// queries instead, for both tables.
func TestVerifyFindsExternalAuthorOrphans(t *testing.T) {
	db := ownedSchema(t)
	mustExec(t, db, `
CREATE TABLE schach_schema_migrations(version integer PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());
INSERT INTO schach_schema_migrations(version, sha256) VALUES (101,'a');
CREATE TABLE companies(id text PRIMARY KEY);
CREATE TABLE memberships(company_id text NOT NULL, user_id text NOT NULL, PRIMARY KEY(company_id,user_id));
CREATE TABLE connect_external_guests(id text PRIMARY KEY, company_id text NOT NULL, conversation_id text NOT NULL);
CREATE TABLE messages(id text PRIMARY KEY, company_id text NOT NULL, conversation_id text NOT NULL, sender_id text NOT NULL);
CREATE TABLE communication_media(id text PRIMARY KEY, company_id text NOT NULL, conversation_id text NOT NULL, user_id text NOT NULL);
INSERT INTO companies VALUES ('c1');
INSERT INTO memberships VALUES ('c1','u1');
INSERT INTO connect_external_guests VALUES ('xguest_1','c1','r1');
INSERT INTO messages VALUES ('m1','c1','r1','u1'),('m2','c1','r1','xguest_1');
INSERT INTO communication_media VALUES ('f1','c1','r1','u1'),('f2','c1','r1','xguest_1');`)
	inv, e := verify(t.Context(), db, false)
	if e != nil {
		t.Fatal(e)
	}
	if !inv.Pass {
		t.Fatalf("healthy authors failed: %+v", inv.Violations)
	}
	// A guest's message in another channel, a deleted member's file.
	mustExec(t, db, "INSERT INTO messages VALUES ('m3','c1','r2','xguest_1')")
	mustExec(t, db, "INSERT INTO communication_media VALUES ('f3','c1','r1','u_gone')")
	inv, e = verify(t.Context(), db, false)
	if e != nil {
		t.Fatal(e)
	}
	got := map[string]int64{}
	for _, v := range inv.Violations {
		got[v.Table+": "+v.Rule] = v.Rows
	}
	if inv.Pass || got["messages: author exists (trigger messages_author_exists)"] != 1 || got["communication_media: author exists (trigger communication_media_author_exists)"] != 1 {
		t.Fatalf("orphans not found: %v", got)
	}
}

// The queries are the runbook's, verbatim.
func TestExternalOrphanQueriesMatchTheRunbook(t *testing.T) {
	doc, e := os.ReadFile("../../../docs/connect-2.0/runbooks/EXTERNAL_CHANNELS.md")
	if e != nil {
		t.Fatal(e)
	}
	for _, q := range []string{externalOrphanMessages, externalOrphanMedia} {
		if !strings.Contains(string(doc), q) {
			t.Errorf("not in the runbook: %s", q)
		}
	}
}
