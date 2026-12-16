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
	"gorm.io/driver/postgres"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"os"
	"schach.local/workspace/backend/platform"
	"time"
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
	s3 := *root == "" && os.Getenv("MEDIA_STORAGE") == "s3"
	if *root == "" && !s3 {
		return false, errors.New("MEDIA_ROOT or --media-root is required (or MEDIA_STORAGE=s3)")
	}
	if !s3 {
		if info, err := os.Stat(*root); err != nil || !info.IsDir() {
			return false, errors.New("media root must be an existing directory")
		}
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
	ctx, cancel := context.WithTimeout(context.Background(), *timeout)
	defer cancel()
	var store platform.MediaStore
	if s3 {
		store, err = platform.MediaStoreFromEnvironment(ctx)
	} else {
		store, err = platform.NewFileMediaStore(*root)
	}
	if err != nil {
		return false, err
	}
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
