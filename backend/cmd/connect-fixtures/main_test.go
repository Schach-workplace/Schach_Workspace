package main

import (
	"strings"
	"testing"
)

func TestDescribeTargetNeverPrintsCredentials(t *testing.T) {
	for _, c := range []struct{ dsn, file, want string }{
		{"", "/tmp/connect-lab.db", "SQLite file /tmp/connect-lab.db"},
		{"postgres://lab_user:s3cret-pass@db.internal:5433/schach_connect_lab?sslmode=disable", "", "PostgreSQL host db.internal:5433, database schach_connect_lab"},
		{"postgresql://lab_user:s3cret-pass@127.0.0.1/schach_test", "", "PostgreSQL host 127.0.0.1, database schach_test"},
		{"host=db.internal port=5432 user=lab_user password=s3cret-pass dbname=fixture_db sslmode=disable", "", "PostgreSQL host db.internal:5432, database fixture_db"},
		{"::not a dsn::", "", "PostgreSQL (DATABASE_URL could not be parsed for display)"},
	} {
		got := describeTarget(c.dsn, c.file)
		if got != c.want {
			t.Fatalf("describeTarget(%q) = %q, want %q", c.dsn, got, c.want)
		}
		if strings.Contains(got, "s3cret") || strings.Contains(got, "lab_user") {
			t.Fatalf("target description leaked credentials: %q", got)
		}
	}
}

func TestFixturePasswordFromEnvironment(t *testing.T) {
	t.Setenv("CONNECT_FIXTURE_PASSWORD", "")
	if password, source := fixturePassword(); password != labPassword || !strings.Contains(source, "default") {
		t.Fatalf("default password not used: source %q", source)
	}
	t.Setenv("CONNECT_FIXTURE_PASSWORD", "Another-lab-secret-1")
	if password, source := fixturePassword(); password != "Another-lab-secret-1" || source != "CONNECT_FIXTURE_PASSWORD" {
		t.Fatalf("environment password not used: source %q", source)
	}
}
