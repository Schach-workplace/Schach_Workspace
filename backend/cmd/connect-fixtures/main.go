// connect-fixtures generates deterministic synthetic Connect tenants for local
// development and isolated labs (Connect 2.0 T003.02). It refuses production,
// PostgreSQL databases not named as test/dev/lab targets (never bypassable) and
// databases that already hold non-synthetic accounts.
//
//	ENVIRONMENT=test go run ./cmd/connect-fixtures --db /tmp/connect-lab.db --companies 2
//	ENVIRONMENT=test DATABASE_URL=postgres://…/schach_connect_lab go run ./cmd/connect-fixtures
package main

import (
	"flag"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"gorm.io/driver/postgres"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"schach.local/workspace/backend/platform"
)

// labPassword is the default credential for synthetic lab accounts only. It is
// deliberately unexported and lives in this command, not in the server
// package. Override it with CONNECT_FIXTURE_PASSWORD.
const labPassword = "Fixture-only-2026!"

func main() {
	if e := run(); e != nil {
		fmt.Fprintln(os.Stderr, "Synthetic fixture generation failed:", e)
		os.Exit(1)
	}
}

func fixturePassword() (password, source string) {
	if p := os.Getenv("CONNECT_FIXTURE_PASSWORD"); p != "" {
		return p, "CONNECT_FIXTURE_PASSWORD"
	}
	return labPassword, "the lab default in backend/cmd/connect-fixtures/main.go"
}

// describeTarget names the database without user names or passwords.
func describeTarget(dsn, file string) string {
	if dsn == "" {
		return "SQLite file " + file
	}
	host, port, name := "", "", ""
	if parsed, e := url.Parse(dsn); e == nil && (parsed.Scheme == "postgres" || parsed.Scheme == "postgresql") {
		host, name = parsed.Host, strings.TrimPrefix(parsed.Path, "/")
	} else {
		for _, field := range strings.Fields(dsn) {
			key, value, ok := strings.Cut(field, "=")
			if !ok {
				continue
			}
			switch key {
			case "host":
				host = value
			case "port":
				port = value
			case "dbname":
				name = value
			}
		}
		if host != "" && port != "" {
			host += ":" + port
		}
	}
	if host == "" || name == "" {
		return "PostgreSQL (DATABASE_URL could not be parsed for display)"
	}
	return fmt.Sprintf("PostgreSQL host %s, database %s", host, name)
}

func run() error {
	file := flag.String("db", "connect-fixtures.db", "SQLite file for a local lab, used only when DATABASE_URL is unset (created and migrated if absent)")
	companies := flag.Int("companies", 2, "Synthetic companies to ensure (1–50)")
	users := flag.Int("users", 8, "Synthetic users per company (5–200): owner, manager, finance, viewer, then members")
	messages := flag.Int("messages", 6, "Messages per conversation (2–500)")
	allowExisting := flag.Bool("allow-existing-data", false, "Permit a disposable dev/test database that already holds other (fictional) accounts, such as the --demo seed; never relaxes the PostgreSQL database-name guard")
	flag.Usage = func() {
		fmt.Fprintln(flag.CommandLine.Output(), "Usage: ENVIRONMENT=development|test [DATABASE_URL=postgres://…/<lab db>] [CONNECT_FIXTURE_PASSWORD=…] connect-fixtures [flags]")
		fmt.Fprintln(flag.CommandLine.Output(), "DATABASE_URL selects PostgreSQL (apply ./cmd/migrate first; the database name needs a whole test/dev/lab/fixture/local token and no prod/production/live token). Without it, --db selects a SQLite file.")
		flag.PrintDefaults()
	}
	flag.Parse()
	password, passwordSource := fixturePassword()
	options := platform.ConnectFixtureOptions{Companies: *companies, UsersPerCompany: *users, MessagesPerConversation: *messages, Environment: os.Getenv("ENVIRONMENT"), AllowExistingData: *allowExisting, Password: password}
	// Refuse before opening or creating anything when the environment is wrong.
	if env := strings.ToLower(strings.TrimSpace(options.Environment)); env != "development" && env != "test" {
		return fmt.Errorf("refusing: set ENVIRONMENT=development or ENVIRONMENT=test (got %q)", options.Environment)
	}
	dsn := os.Getenv("DATABASE_URL")
	target := describeTarget(dsn, *file)
	fmt.Println("Target:", target)
	cfg := &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)}
	var db *gorm.DB
	var e error
	if dsn != "" {
		db, e = gorm.Open(postgres.Open(dsn), cfg)
	} else {
		if e = os.MkdirAll(filepath.Dir(*file), 0700); e != nil {
			return e
		}
		join := "?"
		if strings.Contains(*file, "?") {
			join = "&"
		}
		db, e = gorm.Open(sqlite.Open(*file+join+"_foreign_keys=on&_busy_timeout=5000"), cfg)
	}
	if e != nil {
		return e
	}
	sqlDB, e := db.DB()
	if e != nil {
		return e
	}
	defer sqlDB.Close()
	if dsn == "" {
		sqlDB.SetMaxOpenConns(1)
		_ = os.Chmod(*file, 0600)
		// Local SQLite labs use the development GORM schema; PostgreSQL labs
		// must be migrated with ./cmd/migrate first.
		if e = platform.Migrate(db); e != nil {
			return e
		}
	}
	summary, e := platform.GenerateConnectFixtures(db, options)
	if e != nil {
		return e
	}
	fmt.Printf("Synthetic Connect fixtures ready in %s: %d companies created, %d already present; now present: %d users, %d departments, %d conversations, %d messages (%d thread replies).\n",
		target, summary.CreatedCompanies, summary.ExistingCompanies, summary.Users, summary.Departments, summary.Conversations, summary.Messages, summary.ThreadReplies)
	fmt.Printf("Accounts: c01-owner@%s … plus %s; password from %s.\n", platform.ConnectFixtureEmailDomain, platform.ConnectFixtureSharedEmail, passwordSource)
	return nil
}
