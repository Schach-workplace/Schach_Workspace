// migrate uses a schema-owner credential; the application need not have DDL rights.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"os"
	"schach.local/workspace/backend/migrations"
	"schach.local/workspace/backend/platform"
	"time"
)

func main() {
	adopt := flag.Int("adopt-through", 0, "Explicitly adopt verified legacy schema 1 or 2, then upgrade; take a backup first")
	indexWait := flag.Duration("online-index-wait", 30*time.Minute, "How long to wait while another runner holds the online index lock")
	backfill := flag.Bool("search-backfill", false, "After the upgrade, fill message search words for rows written before migration 76 (T023); safe while the application runs")
	threads := flag.Bool("thread-backfill", false, "After the upgrade, build thread summaries and follow rows for threads written before migration 78 (T022); safe while the application runs")
	flag.Parse()
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		fmt.Fprintln(os.Stderr, "DATABASE_URL is required")
		os.Exit(1)
	}
	db, e := gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if e == nil {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
		defer cancel()
		e = migrations.Apply(ctx, db, *adopt)
	}
	if e != nil {
		fmt.Fprintln(os.Stderr, "Migration failed:", e)
		os.Exit(1)
	}
	fmt.Println("Versioned SQL upgrade completed; checksums verified.")
	// Online indexes are built concurrently, outside the migration
	// transaction: writes continue during the build. They have no deadline of
	// their own; interrupting is safe, a re-run resumes (migrations/online.go).
	built, e := migrations.ApplyOnlineWait(context.Background(), db, *indexWait, 5*time.Second)
	if errors.Is(e, migrations.ErrOnlineIndexBusy) {
		fmt.Fprintf(os.Stderr, "Online indexes not confirmed: another runner (cmd/migrate or a worker starting) still held the build lock after %s. Re-run cmd/migrate to confirm them.\n", *indexWait)
		os.Exit(1)
	}
	if e != nil {
		fmt.Fprintln(os.Stderr, "Online index build failed (re-run to resume):", e)
		os.Exit(1)
	}
	for _, name := range built {
		fmt.Println("Built index concurrently:", name)
	}
	state, e := migrations.OnlineIndexState(context.Background(), db)
	if e != nil {
		fmt.Fprintln(os.Stderr, "Online index check failed:", e)
		os.Exit(1)
	}
	for _, index := range migrations.OnlineIndexes {
		if !state[index.Name] {
			fmt.Fprintln(os.Stderr, "Online index missing or invalid (re-run to resume):", index.Name)
			os.Exit(1)
		}
	}
	present, validated, e := migrations.OnlineConstraintState(context.Background(), db)
	if e != nil {
		fmt.Fprintln(os.Stderr, "Online constraint check failed:", e)
		os.Exit(1)
	}
	for _, c := range migrations.OnlineConstraints {
		if present[c.Name] && !validated[c.Name] {
			fmt.Fprintln(os.Stderr, "Constraint not validated yet (re-run to resume):", c.Name)
			os.Exit(1)
		}
	}
	fmt.Println("Online indexes valid; constraints validated.")
	if *backfill {
		next := 100000
		written, e := platform.BackfillSearchText(context.Background(), db, func(n int) {
			if n >= next {
				fmt.Println("Search backfill: rows written so far:", n)
				next += 100000
			}
		})
		if e != nil {
			fmt.Fprintln(os.Stderr, "Search backfill failed after", written, "rows (re-run to resume):", e)
			os.Exit(1)
		}
		fmt.Println("Search backfill complete; rows written:", written)
	}
	if *threads {
		started := time.Now()
		next := 10000
		written, e := platform.BackfillThreads(context.Background(), db, func(n int) {
			if n >= next {
				fmt.Println("Thread backfill: threads written so far:", n)
				next += 10000
			}
		})
		if e != nil {
			fmt.Fprintln(os.Stderr, "Thread backfill failed after", written, "threads (re-run to resume):", e)
			os.Exit(1)
		}
		fmt.Println("Thread backfill complete; threads written:", written, "in", time.Since(started).Round(time.Millisecond))
	}
}
