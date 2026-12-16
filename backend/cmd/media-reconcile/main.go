// Operator tool for T047.04 object and database restore/reconcile.
//
// It pairs communication_media rows and upload sessions with the configured
// object store (MEDIA_STORAGE=file with MEDIA_ROOT, or MEDIA_STORAGE=s3 with
// MEDIA_S3_*) and prints the plan as JSON. It is a dry run unless --apply is
// given; applying is refused above --max-changes, while the store looks empty
// and when the media root is shared. Row-less bytes are moved aside, never
// deleted. Run it after a restore, before re-enabling uploads.
//
// Exit status: 0 nothing to change (or applied), 2 changes planned or apply
// refused, 1 could not run.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"time"

	"gorm.io/driver/postgres"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"schach.local/workspace/backend/platform"
)

func main() {
	clean, err := run()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if !clean {
		os.Exit(2)
	}
}

func run() (bool, error) {
	file := flag.String("db", "", "Explicit existing SQLite evaluation file; DATABASE_URL selects PostgreSQL")
	root := flag.String("media-root", "", "Filesystem media directory (overrides MEDIA_STORAGE/MEDIA_ROOT)")
	apply := flag.Bool("apply", false, "Apply the plan (default: dry run)")
	maxChanges := flag.Int("max-changes", 100, "Refuse to apply a plan with more changes (0 = no limit)")
	timeout := flag.Duration("timeout", 30*time.Minute, "Maximum run time")
	flag.Parse()
	ctx, cancel := context.WithTimeout(context.Background(), *timeout)
	defer cancel()
	var store platform.MediaStore
	var err error
	if *root != "" {
		if info, e := os.Stat(*root); e != nil || !info.IsDir() {
			return false, errors.New("media root must be an existing directory")
		}
		store, err = platform.NewFileMediaStore(*root)
	} else {
		store, err = platform.MediaStoreFromEnvironment(ctx)
	}
	if err != nil {
		return false, err
	}
	var dialector gorm.Dialector
	if dsn := os.Getenv("DATABASE_URL"); dsn != "" {
		if *file != "" {
			return false, errors.New("select DATABASE_URL or --db, not both")
		}
		dialector = postgres.Open(dsn)
	} else {
		if *file == "" {
			return false, errors.New("DATABASE_URL or explicit --db is required")
		}
		if _, err := os.Stat(*file); err != nil {
			return false, err
		}
		dialector = sqlite.Open(*file)
	}
	db, err := gorm.Open(dialector, &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		return false, errors.New("cannot open selected database")
	}
	sqlDB, err := db.DB()
	if err != nil {
		return false, err
	}
	defer sqlDB.Close()
	s, err := platform.New(db, platform.Options{MediaStore: store})
	if err != nil {
		return false, err
	}
	plan, err := s.ReconcileMediaStore(ctx, time.Now(), *apply, *maxChanges)
	if err != nil {
		return false, err
	}
	encoder := json.NewEncoder(os.Stdout)
	encoder.SetIndent("", "  ")
	if err := encoder.Encode(plan); err != nil {
		return false, err
	}
	if plan.Refused != "" {
		return false, nil
	}
	return plan.Applied || plan.Changes() == 0, nil
}
