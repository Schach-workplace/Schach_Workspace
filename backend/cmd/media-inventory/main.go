// Explicit read-only operator tool for paired backup/restore rehearsals:
// compares communication_media rows with stored object sizes and SHA-256.
// Exit status: 0 consistent, 2 drift found, 1 could not run.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"time"

	"schach.local/workspace/backend/cmd/internal/mediatool"
	"schach.local/workspace/backend/platform"
)

func main() {
	consistent, err := run()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if !consistent {
		os.Exit(2)
	}
}

func run() (bool, error) {
	file := flag.String("db", "", "Explicit existing SQLite evaluation file; DATABASE_URL selects PostgreSQL")
	root := flag.String("media-root", os.Getenv("MEDIA_ROOT"), "Communication media directory (defaults to MEDIA_ROOT)")
	timeout := flag.Duration("timeout", 30*time.Minute, "Maximum run time")
	flag.Parse()
	// T047: MEDIA_STORAGE=s3 inventories the S3-compatible bucket instead.
	if *root == "" && os.Getenv("MEDIA_STORAGE") != "s3" {
		return false, errors.New("MEDIA_ROOT or --media-root is required (or MEDIA_STORAGE=s3)")
	}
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
	report, err := s.VerifyMediaInventory(ctx)
	if err != nil {
		return false, err
	}
	encoder := json.NewEncoder(os.Stdout)
	encoder.SetIndent("", "  ")
	return report.Consistent(), encoder.Encode(report)
}
