package main

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"regexp"
	"strings"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

var prefixPattern = regexp.MustCompile(`^[a-z][a-z0-9_]{0,40}$`)

// databaseNames derives the two disposable databases. Both carry a whole
// "lab" token, which the fixture generator also requires, and a prefix
// without a production token.
func databaseNames(prefix string) (source, restore string, e error) {
	if !prefixPattern.MatchString(prefix) {
		return "", "", fmt.Errorf("prefix %q must be lower-case letters, digits and underscores", prefix)
	}
	for _, token := range strings.Split(prefix, "_") {
		if token == "prod" || token == "production" || token == "live" {
			return "", "", fmt.Errorf("prefix %q names a production database", prefix)
		}
	}
	return prefix + "_source_lab", prefix + "_restore_lab", nil
}

// databaseURL points the admin URL at another database, in UTC.
func databaseURL(admin, name string) (string, error) {
	parsed, e := url.Parse(admin)
	if e != nil || (parsed.Scheme != "postgres" && parsed.Scheme != "postgresql") || parsed.Host == "" {
		return "", errors.New("the admin URL must be a postgres:// URL")
	}
	parsed.Path = "/" + name
	q := parsed.Query()
	q.Set("TimeZone", "UTC")
	parsed.RawQuery = q.Encode()
	return parsed.String(), nil
}

// passwordless strips the password for child processes (it goes in
// PGPASSWORD, not on a command line) and for reports.
func passwordless(raw string) (string, string) {
	parsed, e := url.Parse(raw)
	if e != nil || parsed.User == nil {
		return raw, ""
	}
	password, _ := parsed.User.Password()
	parsed.User = url.User(parsed.User.Username())
	q := parsed.Query()
	q.Del("TimeZone")
	parsed.RawQuery = q.Encode()
	return parsed.String(), password
}

func open(dsn string) (*gorm.DB, error) {
	return gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
}

func closeDB(db *gorm.DB) {
	if db == nil {
		return
	}
	if raw, e := db.DB(); e == nil {
		_ = raw.Close()
	}
}

func recreateDatabase(admin *gorm.DB, name string) error {
	if e := admin.Exec("DROP DATABASE IF EXISTS " + quoteIdent(name) + " WITH (FORCE)").Error; e != nil {
		return e
	}
	return admin.Exec("CREATE DATABASE " + quoteIdent(name)).Error
}

func dropDatabase(admin *gorm.DB, name string) error {
	return admin.Exec("DROP DATABASE IF EXISTS " + quoteIdent(name) + " WITH (FORCE)").Error
}

// otherDatabases lists the server's databases besides the maintenance
// database, the templates and the rehearsal's own two.
func otherDatabases(admin *gorm.DB, own ...string) ([]string, error) {
	var names []string
	e := admin.Raw("SELECT datname FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres' AND datname <> current_database() AND datname NOT IN ? ORDER BY 1", own).Scan(&names).Error
	return names, e
}

func databaseExists(admin *gorm.DB, name string) (bool, error) {
	var n int64
	e := admin.Raw("SELECT count(*) FROM pg_database WHERE datname=?", name).Scan(&n).Error
	return n > 0, e
}

// runTool runs pg_dump or pg_restore against dsn with the password in the
// environment, returning its combined output on failure.
func runTool(ctx context.Context, binary, dsn string, args ...string) error {
	target, password := passwordless(dsn)
	cmd := exec.CommandContext(ctx, binary, append(args, "--dbname="+target)...)
	cmd.Env = append(os.Environ(), "PGPASSWORD="+password)
	out, e := cmd.CombinedOutput()
	if e != nil {
		return fmt.Errorf("%s: %w: %s", binary, e, strings.TrimSpace(string(out)))
	}
	return nil
}

func toolVersion(binary string) string {
	out, e := exec.Command(binary, "--version").Output()
	if e != nil {
		return "unavailable: " + e.Error()
	}
	return strings.TrimSpace(string(out))
}
