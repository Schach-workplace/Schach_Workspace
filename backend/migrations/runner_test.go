package migrations

import (
	"crypto/rand"
	"encoding/hex"
	"io/fs"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// ownedSchema opens TEST_DATABASE_URL on a fresh, randomly named schema that
// the test drops afterwards.
func ownedSchema(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("owned PostgreSQL schema")
	}
	config := &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)}
	admin, e := gorm.Open(postgres.New(postgres.Config{DSN: dsn, PreferSimpleProtocol: true}), config)
	if e != nil {
		t.Fatal(e)
	}
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	schema := "t055_runner_" + hex.EncodeToString(b)
	if e := admin.Exec("CREATE SCHEMA " + schema).Error; e != nil {
		t.Fatal(e)
	}
	parsed, _ := url.Parse(dsn)
	q := parsed.Query()
	q.Set("search_path", schema)
	parsed.RawQuery = q.Encode()
	db, e := gorm.Open(postgres.New(postgres.Config{DSN: parsed.String(), PreferSimpleProtocol: true}), config)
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

func embeddedHead(t *testing.T) int {
	t.Helper()
	names, e := fs.Glob(Scripts(), "*.up.sql")
	if e != nil || len(names) == 0 {
		t.Fatal("no embedded up migrations", e)
	}
	return len(names)
}

// overlay copies the embedded files and applies changes (nil deletes).
func overlay(t *testing.T, changes map[string][]byte) fs.FS {
	t.Helper()
	out := fstest.MapFS{}
	entries, e := fs.ReadDir(Scripts(), ".")
	if e != nil {
		t.Fatal(e)
	}
	for _, entry := range entries {
		data, e := fs.ReadFile(Scripts(), entry.Name())
		if e != nil {
			t.Fatal(e)
		}
		out[entry.Name()] = &fstest.MapFile{Data: data}
	}
	for name, data := range changes {
		if data == nil {
			delete(out, name)
			continue
		}
		out[name] = &fstest.MapFile{Data: data}
	}
	return out
}

func TestScriptsEmbedUpAndDownPairs(t *testing.T) {
	ups, _ := fs.Glob(Scripts(), "*.up.sql")
	downs, _ := fs.Glob(Scripts(), "*.down.sql")
	if len(ups) == 0 || len(ups) != len(downs) {
		t.Fatalf("every up needs an embedded down: %d up, %d down", len(ups), len(downs))
	}
	for _, up := range ups {
		if _, e := fs.Stat(Scripts(), strings.TrimSuffix(up, ".up.sql")+".down.sql"); e != nil {
			t.Fatal("missing down for", up)
		}
	}
}

func TestApplyFSThroughBaselineThenHead(t *testing.T) {
	db := ownedSchema(t)
	head := embeddedHead(t)
	if e := ApplyFS(t.Context(), db, Scripts(), 0, head+1); e == nil || !strings.Contains(e.Error(), "beyond the newest") {
		t.Fatal("a target past the newest migration must be refused", e)
	}
	if e := ApplyFS(t.Context(), db, Scripts(), 0, 5); e != nil {
		t.Fatal(e)
	}
	var newest int
	db.Raw("SELECT max(version) FROM schach_schema_migrations").Scan(&newest)
	if newest != 5 {
		t.Fatal("stopped at", newest)
	}
	if e := ApplyFS(t.Context(), db, Scripts(), 0, 0); e != nil {
		t.Fatal(e)
	}
	db.Raw("SELECT max(version) FROM schach_schema_migrations").Scan(&newest)
	if newest != head {
		t.Fatal("head", newest, head)
	}
}

func TestApplyFSRefusesFailingAndRewrittenMigrations(t *testing.T) {
	db := ownedSchema(t)
	head := embeddedHead(t)
	if e := Apply(t.Context(), db, 0); e != nil {
		t.Fatal(e)
	}
	// A failing new migration: its DDL and ledger row roll back together.
	failing := overlay(t, map[string][]byte{
		strconv.Itoa(head+1) + "_rehearsal_failure.up.sql": []byte("CREATE TABLE rehearsal_must_not_exist(id int);\nSELECT 1/0;\n"),
	})
	if e := ApplyFS(t.Context(), db, failing, 0, 0); e == nil {
		t.Fatal("failing migration accepted")
	}
	var n int64
	db.Raw("SELECT count(*) FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='rehearsal_must_not_exist'").Scan(&n)
	if n != 0 {
		t.Fatal("failed migration left its table")
	}
	var newest int
	db.Raw("SELECT max(version) FROM schach_schema_migrations").Scan(&newest)
	if newest != head {
		t.Fatal("failed migration left a ledger row", newest)
	}
	// A rewritten applied migration is refused.
	original, _ := fs.Glob(Scripts(), "1_*.up.sql")
	data, _ := fs.ReadFile(Scripts(), original[0])
	rewritten := overlay(t, map[string][]byte{original[0]: append(append([]byte{}, data...), []byte("\n-- edited\n")...)})
	if e := ApplyFS(t.Context(), db, rewritten, 0, 0); e == nil || !strings.Contains(e.Error(), "checksum changed") {
		t.Fatal("rewritten migration accepted", e)
	}
}

// Every constraint a migration adds NOT VALID must be registered in
// OnlineConstraints, or nothing ever validates it (found by the T055
// rehearsal for 72 and 77).
func TestEveryNotValidConstraintIsRegisteredOnline(t *testing.T) {
	comment := regexp.MustCompile(`--[^\n]*`)
	add := regexp.MustCompile(`(?is)^ALTER TABLE (?:ONLY )?"?(\w+)"? .*ADD CONSTRAINT "?(\w+)"? .* NOT VALID$`)
	registered := map[string]OnlineConstraint{}
	for _, c := range OnlineConstraints {
		registered[c.Name] = c
	}
	names, _ := fs.Glob(Scripts(), "*.up.sql")
	for _, name := range names {
		version, _ := strconv.Atoi(strings.SplitN(name, "_", 2)[0])
		data, _ := fs.ReadFile(Scripts(), name)
		for _, stmt := range strings.Split(comment.ReplaceAllString(string(data), ""), ";") {
			m := add.FindStringSubmatch(strings.TrimSpace(stmt))
			if m == nil {
				continue
			}
			c, ok := registered[m[2]]
			if !ok || c.Table != m[1] || c.Version != version {
				t.Errorf("%s adds %s.%s NOT VALID; register {%d, %q, %q} in OnlineConstraints", name, m[1], m[2], version, m[1], m[2])
			}
		}
	}
}
