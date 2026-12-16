package main

import (
	"reflect"
	"strings"
	"testing"
	"testing/fstest"

	"schach.local/workspace/backend/migrations"
)

func TestClassifyDownFindsEveryLossyStatement(t *testing.T) {
	sql := `-- comment; with a semicolon
DROP INDEX IF EXISTS a_idx;
DROP TABLE communication_media_parts;
DROP TABLE IF EXISTS one, two CASCADE;
ALTER TABLE messages
 DROP COLUMN forward_omitted_media,
 DROP COLUMN IF EXISTS forward_created_at;
ALTER TABLE conversations DROP CONSTRAINT conversation_space;
ALTER TABLE communication_media ADD CONSTRAINT communication_media_state_check CHECK(state IN ('reserved','clean'));
UPDATE communication_media SET state='clean' WHERE state='unavailable';
DELETE FROM connect_drafts WHERE kind = 'x';
TRUNCATE audit_scratch;
ALTER TABLE tasks ALTER COLUMN title TYPE varchar(20);
DROP FUNCTION IF EXISTS f();`
	got := classifyDown(80, "80_example.down.sql", sql)
	if !got.Lossy {
		t.Fatal("lossy down not flagged")
	}
	if want := []string{"communication_media_parts", "one", "two"}; !reflect.DeepEqual(got.DropsTables, want) {
		t.Fatal("tables", got.DropsTables)
	}
	if want := []string{"messages.forward_omitted_media", "messages.forward_created_at"}; !reflect.DeepEqual(got.DropsColumns, want) {
		t.Fatal("columns", got.DropsColumns)
	}
	if len(got.Rewrites) != 3 || got.Rewrites[0].Table != "communication_media" || got.Rewrites[0].Where != "state='unavailable'" || got.Rewrites[1].Table != "connect_drafts" || got.Rewrites[2].Table != "audit_scratch" || got.Rewrites[2].Where != "" {
		t.Fatalf("rewrites %+v", got.Rewrites)
	}
	if want := []string{"tasks.title"}; !reflect.DeepEqual(got.TypeChanges, want) {
		t.Fatal("type changes", got.TypeChanges)
	}
}

func TestClassifyDownSchemaOnlyIsNotLossy(t *testing.T) {
	got := classifyDown(66, "x.down.sql", "DROP INDEX communication_calls_incoming_idx;\nALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversation_layout;\nDROP TRIGGER IF EXISTS t ON messages;")
	if got.Lossy || len(got.DropsTables)+len(got.DropsColumns)+len(got.Rewrites) != 0 {
		t.Fatalf("schema-only down flagged lossy: %+v", got)
	}
}

func TestLoadMigrationSetChecksPairsAndContiguity(t *testing.T) {
	good := fstest.MapFS{
		"1_a.up.sql": {Data: []byte("CREATE TABLE a(id int);")}, "1_a.down.sql": {Data: []byte("DROP TABLE a;")},
		"2_b.up.sql": {Data: []byte("CREATE TABLE b(id int);")}, "2_b.down.sql": {Data: []byte("DROP TABLE b;")},
	}
	set, e := loadMigrationSet(good)
	if e != nil || set.Head != 2 || set.Up[2] != "2_b.up.sql" || set.Down[1] != "1_a.down.sql" {
		t.Fatal(set, e)
	}
	missing := fstest.MapFS{"1_a.up.sql": good["1_a.up.sql"]}
	if _, e := loadMigrationSet(missing); e == nil || !strings.Contains(e.Error(), "down") {
		t.Fatal("missing down accepted", e)
	}
	gap := fstest.MapFS{"1_a.up.sql": good["1_a.up.sql"], "1_a.down.sql": good["1_a.down.sql"], "3_c.up.sql": good["2_b.up.sql"], "3_c.down.sql": good["2_b.down.sql"]}
	if _, e := loadMigrationSet(gap); e == nil || !strings.Contains(e.Error(), "contiguous") {
		t.Fatal("gap accepted", e)
	}
}

func TestMirrorComparisonReportsEveryDifference(t *testing.T) {
	embedded := fstest.MapFS{"1_a.up.sql": {Data: []byte("x")}, "1_a.down.sql": {Data: []byte("y")}, "2_b.up.sql": {Data: []byte("z")}}
	mirror := fstest.MapFS{"1_a.up.sql": {Data: []byte("x")}, "1_a.down.sql": {Data: []byte("changed")}, "9_extra.up.sql": {Data: []byte("q")}, "README.md": {Data: []byte("ignored")}}
	got, e := compareMirror(embedded, mirror)
	if e != nil {
		t.Fatal(e)
	}
	if got.Identical || got.Files != 3 || !reflect.DeepEqual(got.Different, []string{"1_a.down.sql"}) || !reflect.DeepEqual(got.Missing, []string{"2_b.up.sql"}) || !reflect.DeepEqual(got.Extra, []string{"9_extra.up.sql"}) {
		t.Fatalf("%+v", got)
	}
	same, _ := compareMirror(embedded, embedded)
	if !same.Identical {
		t.Fatal("identical trees reported different")
	}
}

func TestClassificationMarkdownNamesPointOfNoReturn(t *testing.T) {
	rows := []DownClass{
		classifyDown(66, "66_incoming_calls.down.sql", "DROP INDEX x;"),
		classifyDown(67, "67_project_team.down.sql", "ALTER TABLE projects DROP COLUMN member_ids;"),
	}
	md := classificationMarkdown(rows, 66)
	for _, want := range []string{"| 66 | `66_incoming_calls` | schema only", "| 67 | `67_project_team` | **loses data**", "projects.member_ids"} {
		if !strings.Contains(md, want) {
			t.Fatalf("missing %q in\n%s", want, md)
		}
	}
}

func mapFS(files map[string]string) fstest.MapFS {
	out := fstest.MapFS{}
	for name, body := range files {
		out[name] = &fstest.MapFile{Data: []byte(body)}
	}
	return out
}

func TestUnregisteredNotValidConstraintsAreReported(t *testing.T) {
	set, e := loadMigrationSet(mapFS(map[string]string{
		"1_a.up.sql":   "CREATE TABLE a(id int, n int);\n-- ADD CONSTRAINT in a comment NOT VALID;\nALTER TABLE a ADD CONSTRAINT a_n CHECK (n > 0) NOT VALID;",
		"1_a.down.sql": "DROP TABLE a;",
		"2_b.up.sql":   "ALTER TABLE a\n ADD CONSTRAINT a_fk FOREIGN KEY (id) REFERENCES a(id) NOT VALID;\nALTER TABLE a ADD CONSTRAINT a_ok CHECK (n < 9);",
		"2_b.down.sql": "ALTER TABLE a DROP CONSTRAINT a_fk;",
	}))
	if e != nil {
		t.Fatal(e)
	}
	got, e := unregisteredNotValid(set, []migrations.OnlineConstraint{{Version: 1, Table: "a", Name: "a_n"}})
	if e != nil || !reflect.DeepEqual(got, []string{"2 a.a_fk"}) {
		t.Fatal(got, e)
	}
	if got, _ := unregisteredNotValid(set, []migrations.OnlineConstraint{{Version: 1, Table: "a", Name: "a_n"}, {Version: 2, Table: "a", Name: "a_fk"}}); len(got) != 0 {
		t.Fatal("registered constraints reported", got)
	}
	// The embedded tree must be fully registered.
	embedded, _ := loadMigrationSet(migrations.Scripts())
	if got, _ := unregisteredNotValid(embedded, migrations.OnlineConstraints); len(got) != 0 {
		t.Fatal("unregistered NOT VALID constraints in backend/migrations:", got)
	}
}

func TestClassifyDownIsFailClosedForUnknownStatements(t *testing.T) {
	got := classifyDown(9, "9_x.down.sql", "DROP INDEX a;\nSELECT purge_everything();\nALTER TABLE rooms RENAME TO old_rooms;\nALTER TABLE rooms ALTER COLUMN title SET DEFAULT '', DROP CONSTRAINT c;\nDO $$ BEGIN RAISE NOTICE 'x;y'; END $$;\nDROP SEQUENCE s;\nDROP TYPE mood CASCADE;")
	if !got.Lossy {
		t.Fatal("unknown statements counted as harmless")
	}
	want := []string{"SELECT purge_everything()", "ALTER TABLE rooms RENAME TO old_rooms", "DO $$ BEGIN RAISE NOTICE 'x;y'; END $$", "DROP SEQUENCE s", "DROP TYPE mood CASCADE"}
	if !reflect.DeepEqual(got.Unclassified, want) {
		t.Fatalf("%q", got.Unclassified)
	}
	if md := classificationMarkdown([]DownClass{got}, 1); !strings.Contains(md, "unclassified (treated as lossy)") {
		t.Fatal(md)
	}
}

func TestOtherDatabasesGuardsASharedServer(t *testing.T) {
	db := ownedSchema(t)
	others, e := otherDatabases(db, "t055_rehearsal_source_lab", "t055_rehearsal_restore_lab")
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range others {
		if name == "postgres" || name == "template0" || name == "template1" {
			t.Fatal("maintenance or template database listed", others)
		}
	}
	var current string
	db.Raw("SELECT current_database()").Scan(&current)
	for _, name := range others {
		if name == current {
			t.Fatal("the connected database is listed as another", others)
		}
	}
}
