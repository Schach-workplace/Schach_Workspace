// connect-fixtures generates deterministic synthetic Connect tenants for local
// development and isolated labs (Connect 2.0 T003.02). It refuses production,
// databases not named as test/dev/lab targets and databases that already hold
// non-synthetic accounts.
//
//	ENVIRONMENT=test go run ./cmd/connect-fixtures --db /tmp/connect-lab.db --companies 2
//	ENVIRONMENT=test DATABASE_URL=postgres://…/schach_connect_lab go run ./cmd/connect-fixtures
package main

import (
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"gorm.io/driver/postgres"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"schach.local/workspace/backend/platform"
)

func main() {
	if e := run(); e != nil {
		fmt.Fprintln(os.Stderr, "Synthetic fixture generation failed:", e)
		os.Exit(1)
	}
}

func run() error {
	file := flag.String("db", "connect-fixtures.db", "SQLite file for a local lab (created and migrated if absent); DATABASE_URL selects PostgreSQL with versioned migrations already applied")
	companies := flag.Int("companies", 2, "Synthetic companies to ensure (1–50)")
	users := flag.Int("users", 8, "Synthetic users per company (5–200): owner, manager, finance, viewer, then members")
	messages := flag.Int("messages", 6, "Messages per conversation (2–500)")
	allowExisting := flag.Bool("allow-existing-data", false, "Permit a disposable dev/test database that already holds other (fictional) accounts, such as the --demo seed")
	flag.Parse()
	options := platform.ConnectFixtureOptions{Companies: *companies, UsersPerCompany: *users, MessagesPerConversation: *messages, Environment: os.Getenv("ENVIRONMENT"), AllowExistingData: *allowExisting}
	// Refuse before opening or creating anything when the environment is wrong.
	if env := strings.ToLower(strings.TrimSpace(options.Environment)); env != "development" && env != "test" {
		return fmt.Errorf("refusing: set ENVIRONMENT=development or ENVIRONMENT=test (got %q)", options.Environment)
	}
	cfg := &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)}
	var db *gorm.DB
	var e error
	dsn := os.Getenv("DATABASE_URL")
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
	fmt.Printf("Synthetic Connect fixtures ready: %d created, %d already present; %d users, %d departments, %d conversations, %d messages (%d thread replies).\n",
		summary.CreatedCompanies, summary.ExistingCompanies, summary.Users, summary.Departments, summary.Conversations, summary.Messages, summary.ThreadReplies)
	fmt.Printf("Accounts: c01-owner@%s … plus %s; lab-only password is platform.ConnectFixturePassword.\n", platform.ConnectFixtureEmailDomain, platform.ConnectFixtureSharedEmail)
	return nil
}
