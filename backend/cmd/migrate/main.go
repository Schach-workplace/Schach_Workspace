// migrate uses a schema-owner credential; the application need not have DDL rights.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"time"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	"schach.local/workspace/backend/migrations"
	"schach.local/workspace/backend/platform"
)

type options struct {
	adopt     int
	indexWait time.Duration
	poll      time.Duration
	backfill  bool
	threads   bool
}

func main() {
	o := options{poll: 5 * time.Second}
	flag.IntVar(&o.adopt, "adopt-through", 0, "Explicitly adopt verified legacy schema 1 or 2, then upgrade; take a backup first")
	flag.DurationVar(&o.indexWait, "online-index-wait", 30*time.Minute, "How long to wait while another runner holds the online index lock")
	flag.BoolVar(&o.backfill, "search-backfill", false, "After the upgrade, fill message search words for rows written before migration 76 (T023); safe while the application runs")
	flag.BoolVar(&o.threads, "thread-backfill", false, "After the upgrade, build thread summaries and follow rows for threads written before migration 78 (T022); safe while the application runs")
	flag.Parse()
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		fmt.Fprintln(os.Stderr, "DATABASE_URL is required")
		os.Exit(1)
	}
	db, e := gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if e != nil {
		fmt.Fprintln(os.Stderr, "Migration failed:", e)
		os.Exit(1)
	}
	os.Exit(run(context.Background(), db, o, os.Stdout, os.Stderr))
}

// run upgrades and returns the exit status. The versioned SQL must succeed
// before anything else runs. After it, the online steps and the backfills
// are independent: a failure in one is reported and the others still run;
// the status is 1 if any failed.
func run(ctx context.Context, db *gorm.DB, o options, out, errOut io.Writer) int {
	// The whole versioned upgrade is one transaction: every lock it takes is
	// held until it commits, so it is bounded (a timeout rolls it all back).
	upgrade, cancel := context.WithTimeout(ctx, 5*time.Minute)
	e := migrations.Apply(upgrade, db, o.adopt)
	cancel()
	if e != nil {
		fmt.Fprintln(errOut, "Migration failed:", e)
		return 1
	}
	fmt.Fprintln(out, "Versioned SQL upgrade completed; checksums verified.")
	failed := 0
	fail := func(format string, args ...any) {
		failed++
		fmt.Fprintf(errOut, format+"\n", args...)
	}
	// Online indexes are built concurrently, outside the migration
	// transaction: writes continue during the build. They have no deadline of
	// their own; interrupting is safe, a re-run resumes (migrations/online.go).
	// A constraint whose existing rows break it is different: re-running
	// cannot fix it, so it is reported as such.
	built, e := migrations.ApplyOnlineWait(ctx, db, o.indexWait, o.poll)
	violated := map[string]bool{}
	switch {
	case errors.Is(e, migrations.ErrOnlineIndexBusy):
		fail("Online indexes not confirmed: another runner (cmd/migrate or a worker starting) still held the build lock after %s. Re-run cmd/migrate to confirm them.", o.indexWait)
	case e != nil:
		for _, one := range unjoin(e) {
			var v *migrations.ConstraintViolation
			if errors.As(one, &v) {
				violated[v.Name] = true
				fail("Online constraint failed: %v", one)
				continue
			}
			fail("Online step failed: %v", one)
		}
	}
	for _, name := range built {
		fmt.Fprintln(out, "Built index concurrently:", name)
	}
	if state, e := migrations.OnlineIndexState(ctx, db); e != nil {
		fail("Online index check failed: %v", e)
	} else {
		for _, index := range migrations.OnlineIndexes {
			if !state[index.Name] {
				fail("Online index missing or invalid (re-run to resume): %s", index.Name)
			}
		}
	}
	if present, validated, e := migrations.OnlineConstraintState(ctx, db); e != nil {
		fail("Online constraint check failed: %v", e)
	} else {
		for _, c := range migrations.OnlineConstraints {
			if present[c.Name] && !validated[c.Name] && !violated[c.Name] {
				fail("Constraint not validated yet (re-run to resume): %s on %s", c.Name, c.Table)
			}
		}
	}
	if failed == 0 {
		fmt.Fprintln(out, "Online indexes valid; constraints validated.")
	}
	// The search backfill needs only the migration-76 columns (its indexes
	// only make it faster); the thread backfill checks its own index.
	if o.backfill {
		next := 100000
		written, e := platform.BackfillSearchText(ctx, db, func(n int) {
			if n >= next {
				fmt.Fprintln(out, "Search backfill: rows written so far:", n)
				next += 100000
			}
		})
		if e != nil {
			fail("Search backfill failed after %d rows (re-run to resume): %v", written, e)
		} else {
			fmt.Fprintln(out, "Search backfill complete; rows written:", written)
		}
	}
	if o.threads {
		started := time.Now()
		next := 10000
		written, e := platform.BackfillThreads(ctx, db, func(n int) {
			if n >= next {
				fmt.Fprintln(out, "Thread backfill: threads written so far:", n)
				next += 10000
			}
		})
		if e != nil {
			fail("Thread backfill failed after %d threads (re-run to resume): %v", written, e)
		} else {
			fmt.Fprintln(out, "Thread backfill complete; threads written:", written, "in", time.Since(started).Round(time.Millisecond))
		}
	}
	if failed > 0 {
		fmt.Fprintf(errOut, "%d step(s) failed after the versioned upgrade; see above.\n", failed)
		return 1
	}
	return 0
}

// unjoin flattens an errors.Join tree into its leaves.
func unjoin(e error) []error {
	if many, ok := e.(interface{ Unwrap() []error }); ok {
		out := []error{}
		for _, one := range many.Unwrap() {
			out = append(out, unjoin(one)...)
		}
		return out
	}
	return []error{e}
}
