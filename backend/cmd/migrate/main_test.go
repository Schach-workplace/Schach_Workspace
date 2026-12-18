package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"schach.local/workspace/backend/migrations"
)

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
	schema := "t055_migrate_" + hex.EncodeToString(b)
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

func TestRunUpgradesCleanly(t *testing.T) {
	db := ownedSchema(t)
	var out, errOut bytes.Buffer
	if code := run(context.Background(), db, options{indexWait: time.Minute, poll: time.Second, backfill: true, threads: true}, &out, &errOut); code != 0 {
		t.Fatalf("exit %d\n%s\n%s", code, out.String(), errOut.String())
	}
	for _, want := range []string{"checksums verified", "constraints validated", "Search backfill complete", "Thread backfill complete"} {
		if !strings.Contains(out.String(), want) {
			t.Fatalf("missing %q in\n%s", want, out.String())
		}
	}
}

// A constraint with violating rows is reported as such (not as resumable),
// and the independent steps after it still run before the non-zero exit.
func TestRunReportsAViolationAndKeepsGoing(t *testing.T) {
	db := ownedSchema(t)
	if e := migrations.Apply(t.Context(), db, 0); e != nil {
		t.Fatal(e)
	}
	for _, sql := range []string{
		"CREATE TABLE t055_bad(x int)", "INSERT INTO t055_bad VALUES (-1)",
		"ALTER TABLE t055_bad ADD CONSTRAINT t055_bad_positive CHECK (x > 0) NOT VALID",
	} {
		if e := db.Exec(sql).Error; e != nil {
			t.Fatal(sql, e)
		}
	}
	saved := migrations.OnlineConstraints
	migrations.OnlineConstraints = append([]migrations.OnlineConstraint{{Version: 1, Table: "t055_bad", Name: "t055_bad_positive"}}, saved...)
	t.Cleanup(func() { migrations.OnlineConstraints = saved })
	var out, errOut bytes.Buffer
	code := run(context.Background(), db, options{indexWait: time.Minute, poll: time.Second, backfill: true, threads: true}, &out, &errOut)
	if code != 1 {
		t.Fatalf("exit %d\n%s", code, errOut.String())
	}
	stderr := errOut.String()
	if !strings.Contains(stderr, "constraint t055_bad_positive on t055_bad has violating rows — fix the rows; this is not resumable by re-running") {
		t.Fatal("violation not named:\n" + stderr)
	}
	if strings.Contains(stderr, "re-run to resume): t055_bad_positive") || strings.Contains(stderr, "Constraint not validated yet") {
		t.Fatal("violation reported as resumable:\n" + stderr)
	}
	for _, want := range []string{"Search backfill complete", "Thread backfill complete"} {
		if !strings.Contains(out.String(), want) {
			t.Fatalf("independent step %q did not run:\n%s", want, out.String())
		}
	}
	present, validated, _ := migrations.OnlineConstraintState(t.Context(), db)
	for _, c := range saved {
		if present[c.Name] && !validated[c.Name] {
			t.Fatal("registered constraint after the failure not validated:", c.Name)
		}
	}
}
