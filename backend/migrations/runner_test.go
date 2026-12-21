package migrations

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io/fs"
	"net/url"
	"os"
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

func TestEmailVerificationOTPMigrationExpiresLegacyChallenges(t *testing.T) {
	db := ownedSchema(t)
	if e := ApplyFS(t.Context(), db, Scripts(), 0, 112); e != nil {
		t.Fatal(e)
	}
	if e := db.Exec(`INSERT INTO users (id,name,email,password_hash) VALUES ('otp-user','OTP fixture','old@example.invalid','fixture')`).Error; e != nil {
		t.Fatal(e)
	}
	if e := db.Exec(`INSERT INTO account_email_changes (user_id,email,previous_email,session_hash,session_epoch,code_hash,expires_at)
		VALUES ('otp-user','new@example.invalid','old@example.invalid',repeat('a',64),1,repeat('b',64),NOW()+INTERVAL '15 minutes')`).Error; e != nil {
		t.Fatal(e)
	}
	if e := db.Exec(`INSERT INTO email_outbox (id,to_address,subject,body,sealed,next_attempt_at,expires_at,created_at) VALUES
		('legacy-code','new@example.invalid','Verify your new Schach Workspace email',decode('00','hex'),false,NOW(),NOW()+INTERVAL '15 minutes',NOW()),
		('other-mail','new@example.invalid','Reset your Schach Workspace password',decode('00','hex'),false,NOW(),NOW()+INTERVAL '15 minutes',NOW())`).Error; e != nil {
		t.Fatal(e)
	}
	if e := Apply(t.Context(), db, 0); e != nil {
		t.Fatal(e)
	}
	var valid bool
	if e := db.Raw(`SELECT (expires_at<=NOW() AND failed_attempts=0) FROM account_email_changes WHERE user_id='otp-user'`).Scan(&valid).Error; e != nil || !valid {
		t.Fatal("legacy verification challenge remains usable", e)
	}
	if e := db.Raw(`SELECT (expires_at<=NOW()) FROM email_outbox WHERE id='legacy-code'`).Scan(&valid).Error; e != nil || !valid {
		t.Fatal("legacy verification email is still queued for delivery", e)
	}
	if e := db.Raw(`SELECT (expires_at>NOW()) FROM email_outbox WHERE id='other-mail'`).Scan(&valid).Error; e != nil || !valid {
		t.Fatal("OTP upgrade expired unrelated mail", e)
	}
}

func TestCompanyEmailBrandingMigrationPreservesPendingMessages(t *testing.T) {
	db := ownedSchema(t)
	if e := ApplyFS(t.Context(), db, Scripts(), 0, 113); e != nil {
		t.Fatal(e)
	}
	if e := db.Exec(`INSERT INTO email_outbox (id,to_address,subject,body,sealed,next_attempt_at,expires_at,created_at)
		VALUES ('pending','recipient@example.invalid','Reset your Schach Workspace password',decode('010203','hex'),true,NOW(),NOW()+INTERVAL '30 minutes',NOW())`).Error; e != nil {
		t.Fatal(e)
	}
	if e := Apply(t.Context(), db, 0); e != nil {
		t.Fatal(e)
	}
	var preserved bool
	if e := db.Raw(`SELECT (company_name='' AND kind='' AND subject='Reset your Schach Workspace password'
		AND body=decode('010203','hex') AND sealed AND sent_at IS NULL AND expires_at>NOW())
		FROM email_outbox WHERE id='pending'`).Scan(&preserved).Error; e != nil || !preserved {
		t.Fatal("migration changed a pending legacy email", e)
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
	missing, e := UnregisteredNotValid(Scripts(), OnlineConstraints)
	if e != nil {
		t.Fatal(e)
	}
	for _, c := range missing {
		t.Errorf("migration %d adds %s.%s NOT VALID; register {%d, %q, %q} in OnlineConstraints", c.Version, c.Table, c.Name, c.Version, c.Table, c.Name)
	}
	declared, _ := NotValidConstraints(Scripts())
	if len(declared) < 7 {
		t.Fatal("the scanner no longer finds the known NOT VALID constraints", declared)
	}
}

func TestNotValidScannerReadsEverySpelling(t *testing.T) {
	files := fstest.MapFS{
		"1_a.up.sql": {Data: []byte(`-- ALTER TABLE x ADD CONSTRAINT in_comment CHECK (a) NOT VALID;
CREATE FUNCTION f() RETURNS trigger AS $$ BEGIN PERFORM 1; RETURN NULL; END $$ LANGUAGE plpgsql;
ALTER TABLE IF EXISTS ONLY public."Messages"
  ADD CONSTRAINT "messages_ok" CHECK (format IN ('a','b,c')) NOT VALID,
  ADD CONSTRAINT messages_fk FOREIGN KEY (a, b) REFERENCES rooms(a, b) NOT VALID;
ALTER TABLE rooms ADD CONSTRAINT rooms_valid CHECK (x > 0);
`)},
		"10_b.up.sql": {Data: []byte("ALTER TABLE schach.devices ADD CONSTRAINT devices_provider CHECK (p <> ';') NOT VALID;")},
	}
	got, e := NotValidConstraints(files)
	if e != nil {
		t.Fatal(e)
	}
	want := []OnlineConstraint{{1, "Messages", "messages_ok"}, {1, "Messages", "messages_fk"}, {10, "devices", "devices_provider"}}
	if len(got) != len(want) {
		t.Fatalf("got %+v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("got %+v, want %+v", got, want)
		}
	}
	missing, _ := UnregisteredNotValid(files, []OnlineConstraint{{1, "Messages", "messages_ok"}, {9, "devices", "devices_provider"}})
	if len(missing) != 2 || missing[0].Name != "messages_fk" || missing[1].Version != 10 {
		t.Fatal("a missing or mis-versioned registration was not reported", missing)
	}
}

// One constraint with violating rows must not stop the others, and it must
// say that re-running cannot fix it.
func TestApplyOnlineReportsViolationsAndValidatesTheRest(t *testing.T) {
	db := ownedSchema(t)
	if e := Apply(t.Context(), db, 0); e != nil {
		t.Fatal(e)
	}
	for _, sql := range []string{
		"CREATE TABLE t055_bad(x int)", "INSERT INTO t055_bad VALUES (-1),(2)",
		"ALTER TABLE t055_bad ADD CONSTRAINT t055_bad_positive CHECK (x > 0) NOT VALID",
		"CREATE TABLE t055_good(x int)", "INSERT INTO t055_good VALUES (1)",
		"ALTER TABLE t055_good ADD CONSTRAINT t055_good_positive CHECK (x > 0) NOT VALID",
	} {
		if e := db.Exec(sql).Error; e != nil {
			t.Fatal(sql, e)
		}
	}
	saved := OnlineConstraints
	OnlineConstraints = append(append([]OnlineConstraint{}, saved...), OnlineConstraint{1, "t055_bad", "t055_bad_positive"}, OnlineConstraint{1, "t055_good", "t055_good_positive"})
	t.Cleanup(func() { OnlineConstraints = saved })
	_, e := ApplyOnline(t.Context(), db)
	var v *ConstraintViolation
	if !errors.As(e, &v) || v.Name != "t055_bad_positive" || v.Table != "t055_bad" {
		t.Fatal("violation not reported as such", e)
	}
	if msg := e.Error(); !strings.Contains(msg, "constraint t055_bad_positive on t055_bad has violating rows") || !strings.Contains(msg, "not resumable by re-running") || strings.Contains(msg, "re-run to resume") {
		t.Fatal("misleading message:", msg)
	}
	present, validated, _ := OnlineConstraintState(t.Context(), db)
	if !present["t055_good_positive"] || !validated["t055_good_positive"] || validated["t055_bad_positive"] {
		t.Fatal("the independent constraint after the failure was not validated", validated)
	}
	for _, c := range saved {
		if present[c.Name] && !validated[c.Name] {
			t.Fatal("registered constraint left NOT VALID", c.Name)
		}
	}
}

// The 75 down fails open (bans, departures, invitations, restricted
// history), so it refuses while any of that state exists unless the
// transaction opts in.
func TestMigration75DownRefusesSecurityState(t *testing.T) {
	db := ownedSchema(t)
	if e := ApplyFS(t.Context(), db, Scripts(), 0, 75); e != nil {
		t.Fatal(e)
	}
	names, _ := fs.Glob(Scripts(), "75_*.down.sql")
	down, e := fs.ReadFile(Scripts(), names[0])
	if e != nil {
		t.Fatal(e)
	}
	runDown := func(optIn bool) error {
		return db.Transaction(func(tx *gorm.DB) error {
			if optIn {
				if e := tx.Exec("SET LOCAL schach.allow_lossy_down = 'on'").Error; e != nil {
					return e
				}
			}
			return tx.Exec(string(down)).Error
		})
	}
	// A ban row, written without its parents (foreign key triggers off).
	if e := db.Connection(func(c *gorm.DB) error {
		if e := c.Exec("SET session_replication_role = replica").Error; e != nil {
			return e
		}
		defer c.Exec("SET session_replication_role = DEFAULT")
		return c.Exec("INSERT INTO connect_room_bans(company_id,conversation_id,user_id,banned_by,created_at) VALUES ('c','r','u','o','now')").Error
	}); e != nil {
		t.Fatal(e)
	}
	if e := runDown(false); e == nil || !strings.Contains(e.Error(), "migration 75 down refused") {
		t.Fatal("down ran over a room ban", e)
	}
	var n int64
	db.Raw("SELECT count(*) FROM connect_room_bans").Scan(&n)
	if n != 1 {
		t.Fatal("refused down changed data", n)
	}
	if e := runDown(true); e != nil {
		t.Fatal("explicit opt-in refused", e)
	}
	if columnPresent(db, "conversations", "history_visibility") {
		t.Fatal("down did not run")
	}
}

func TestMigration75DownRunsWithoutSecurityState(t *testing.T) {
	db := ownedSchema(t)
	if e := ApplyFS(t.Context(), db, Scripts(), 0, 75); e != nil {
		t.Fatal(e)
	}
	names, _ := fs.Glob(Scripts(), "75_*.down.sql")
	down, _ := fs.ReadFile(Scripts(), names[0])
	if e := db.Exec(string(down)).Error; e != nil {
		t.Fatal("down refused with no bans, invitations, departures or restricted history", e)
	}
}

func columnPresent(db *gorm.DB, table, column string) bool {
	var n int64
	db.Raw("SELECT count(*) FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=? AND column_name=?", table, column).Scan(&n)
	return n > 0
}
