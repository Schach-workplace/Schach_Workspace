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
	"flag"
	"fmt"
	"os"
	"time"

	"schach.local/workspace/backend/cmd/internal/mediatool"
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
	store, err := mediatool.Store(ctx, *root)
	if err != nil {
		return false, err
	}
	db, closeDB, err := mediatool.OpenDatabase(*file)
	if err != nil {
		return false, err
	}
	defer closeDB()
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
