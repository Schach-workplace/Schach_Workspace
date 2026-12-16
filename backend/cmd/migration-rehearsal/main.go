// migration-rehearsal is the Connect 2.0 T055 migration, restore and
// rollback rehearsal. Against a disposable PostgreSQL server it:
//
//  1. builds the schema to head, seeds the fictional demo data, the
//     multi-company Connect fixtures and media objects, then lowers the
//     schema to the exact baseline release with the down files (what a
//     down destroys is measured);
//  2. takes a logical backup (pg_dump) and an object backup;
//  3. upgrades to head the way cmd/migrate does (one transaction), then the
//     online steps (concurrent indexes, VALIDATE of NOT VALID constraints)
//     and the resumable backfills, interrupted once and resumed;
//  4. verifies invariants: every baseline row and ID survives unchanged,
//     foreign keys, CHECK constraints (re-checked against the rows), no
//     NOT VALID constraint left, tenant isolation (SQL rules and HTTP
//     probes through the real routes);
//  5. proves a failing and a rewritten migration are refused and roll back;
//  6. rolls back to a chosen version with the down files, verifies, and
//     re-applies migration by migration with per-version timings;
//  7. restores the backup into a fresh database and an isolated object
//     root, verifies it is exactly the backup, rolls it forward, and
//     reconciles the object store against it (T047.04);
//  8. writes result.json and summary.md with timings, RPO and RTO.
//
// It creates and drops only <prefix>_source_lab and <prefix>_restore_lab,
// requires ENVIRONMENT=test or development, and never prints passwords.
// scripts/connect2/migration-rehearsal.sh runs it in Docker.
//
//	ENVIRONMENT=test REHEARSAL_ADMIN_URL=postgres://…/postgres migration-rehearsal --out ./out
//	migration-rehearsal --classify --from 66   # point-of-no-return table only
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"gorm.io/gorm"
	"schach.local/workspace/backend/migrations"
	"schach.local/workspace/backend/platform"
)

// Config is the command line.
type Config struct {
	AdminURL   string
	Out        string
	Work       string
	EncoreDir  string
	Prefix     string
	Baseline   int
	RollbackTo int
	Scale      Scale
	PgDump     string
	PgRestore  string
	Recreate   bool
	// AllowLossyDown opts the rehearsal's downs into running over state
	// whose loss fails open (migration 75); SharedServer permits a server
	// that holds other databases.
	AllowLossyDown bool
	SharedServer   bool
	Keep           bool
	Timeout        time.Duration
	Label          string
}

// Step is one timed rehearsal step.
type Step struct {
	Name       string `json:"name"`
	Status     string `json:"status"`
	DurationMS int64  `json:"durationMs"`
	Details    any    `json:"details,omitempty"`
	Error      string `json:"error,omitempty"`
}

// Recovery holds the measured recovery figures.
type Recovery struct {
	BackupMS        int64            `json:"backupMs"`
	BackupBytes     int64            `json:"backupBytes"`
	ObjectCopyMS    int64            `json:"objectCopyMs"`
	ObjectFiles     int              `json:"objectFiles"`
	ObjectBytes     int64            `json:"objectBytes"`
	RestoreMS       int64            `json:"restoreMs"`
	RestoreVerifyMS int64            `json:"restoreVerifyMs"`
	ObjectRestoreMS int64            `json:"objectRestoreMs"`
	ForwardMS       int64            `json:"rollForwardMs"`
	ReconcileMS     int64            `json:"reconcileMs"`
	RTOMS           int64            `json:"rtoMs"`
	RPOWindowMS     int64            `json:"rpoWindowMs"`
	RowsLost        map[string]int64 `json:"rowsLostSinceBackup"`
	RowsLostTotal   int64            `json:"rowsLostSinceBackupTotal"`
}

// Result is result.json.
type Result struct {
	Tool           string      `json:"tool"`
	Evidence       string      `json:"evidence"`
	StartedAt      time.Time   `json:"startedAt"`
	FinishedAt     time.Time   `json:"finishedAt"`
	DurationMS     int64       `json:"durationMs"`
	Postgres       string      `json:"postgres"`
	PgDump         string      `json:"pgDump"`
	PgRestore      string      `json:"pgRestore"`
	Head           int         `json:"head"`
	Baseline       int         `json:"baseline"`
	RollbackTo     int         `json:"rollbackTo"`
	Scale          Scale       `json:"scale"`
	Steps          []Step      `json:"steps"`
	Recovery       Recovery    `json:"recovery"`
	Classification []DownClass `json:"downClassification"`
	Pending        []string    `json:"pendingLab"`
	Pass           bool        `json:"pass"`
	Error          string      `json:"error,omitempty"`
}

var pendingLab = []string{
	"Production-like scale (row counts, table sizes, concurrent traffic during the online steps and backfills) in the isolated lab",
	"Production backup tooling (PITR/WAL archive, managed snapshots) and real S3 object versioning/replication instead of pg_dump and a file-store copy",
	"Mixed signed client builds (old and new web, iOS, Android) across the upgrade, rollback and restore (E028), and feature flag rollback for one tenant",
	"Encore-managed migration ledger rehearsal (this tool proves the mirror is byte-identical; it does not run Encore)",
	"RPO/RTO targets agreed and signed off by the release owner, SRE and product owner (sign-off pending)",
}

func main() {
	classify := flag.Bool("classify", false, "Print the down-file point-of-no-return table (markdown) and exit; needs no database")
	from := flag.Int("from", 1, "With --classify: first version to list")
	c := Config{}
	flag.StringVar(&c.Out, "out", ".rehearsal-out", "Directory for result.json, summary.md, the dump and the object copies")
	flag.StringVar(&c.Work, "work", "", "Directory for the dump and the object roots (default: --out); keep it on local disk so timings are not a network share's")
	flag.StringVar(&c.EncoreDir, "encore-dir", "", "The Encore mirror (encore/api/migrations) to compare byte for byte; empty skips")
	flag.StringVar(&c.Prefix, "prefix", "t055_rehearsal", "Database name prefix: <prefix>_source_lab and <prefix>_restore_lab")
	flag.IntVar(&c.Baseline, "baseline", 65, "Exact baseline version: the schema of the release in production (main)")
	flag.IntVar(&c.RollbackTo, "rollback-to", 0, "Version to roll back to with the down files (default: the baseline)")
	flag.IntVar(&c.Scale.Companies, "companies", 3, "Synthetic companies (2–49)")
	flag.IntVar(&c.Scale.UsersPerCompany, "users", 8, "Synthetic users per company (5–200)")
	flag.IntVar(&c.Scale.Messages, "messages", 12, "Messages per conversation (2–500)")
	flag.IntVar(&c.Scale.MediaPerCompany, "media", 4, "Media objects per company (1–100)")
	flag.StringVar(&c.PgDump, "pg-dump", "pg_dump", "pg_dump binary (same major version as the server)")
	flag.StringVar(&c.PgRestore, "pg-restore", "pg_restore", "pg_restore binary")
	flag.BoolVar(&c.Recreate, "recreate", false, "Drop the rehearsal databases first if they exist")
	flag.BoolVar(&c.AllowLossyDown, "allow-lossy-down", false, "Let the rehearsal's downs run over bans, departures and invitations (SET LOCAL schach.allow_lossy_down); disposable databases only")
	flag.BoolVar(&c.SharedServer, "allow-shared-server", false, "Run although the server holds other (non-template) databases; by default the rehearsal wants a server of its own")
	flag.BoolVar(&c.Keep, "keep", false, "Keep the rehearsal databases afterwards")
	flag.DurationVar(&c.Timeout, "timeout", time.Hour, "Maximum run time")
	flag.StringVar(&c.Label, "label", "local", "Evidence label written into the result: local or lab")
	flag.Parse()
	if *classify {
		set, e := loadMigrationSet(migrations.Scripts())
		if e == nil {
			var rows []DownClass
			if rows, e = classifyAll(set); e == nil {
				fmt.Print(classificationMarkdown(rows, *from))
				return
			}
		}
		fmt.Fprintln(os.Stderr, e)
		os.Exit(1)
	}
	c.AdminURL = os.Getenv("REHEARSAL_ADMIN_URL")
	result, e := rehearse(c)
	if result != nil {
		if werr := writeResult(c.Out, result); werr != nil {
			fmt.Fprintln(os.Stderr, "write result:", werr)
		}
		fmt.Printf("Rehearsal %s in %s; see %s\n", map[bool]string{true: "passed", false: "FAILED"}[result.Pass], time.Duration(result.DurationMS)*time.Millisecond, filepath.Join(c.Out, "summary.md"))
	}
	if e != nil {
		fmt.Fprintln(os.Stderr, "Rehearsal could not complete:", e)
		os.Exit(1)
	}
	if !result.Pass {
		os.Exit(2)
	}
}

func validate(c *Config, head int) error {
	env := strings.ToLower(strings.TrimSpace(os.Getenv("ENVIRONMENT")))
	if env != "test" && env != "development" {
		return fmt.Errorf("refusing: set ENVIRONMENT=test or development (got %q)", os.Getenv("ENVIRONMENT"))
	}
	if c.AdminURL == "" {
		return errors.New("REHEARSAL_ADMIN_URL (a superuser or CREATEDB URL to the maintenance database) is required")
	}
	if c.Label != "local" && c.Label != "lab" {
		return errors.New("--label must be local or lab")
	}
	if c.RollbackTo == 0 {
		c.RollbackTo = c.Baseline
	}
	switch {
	case c.Baseline < 1 || c.Baseline > head:
		return fmt.Errorf("--baseline must be 1–%d", head)
	case c.RollbackTo < 1 || c.RollbackTo >= head:
		return fmt.Errorf("--rollback-to must be 1–%d", head-1)
	case c.Scale.Companies < 2 || c.Scale.Companies > 49:
		return errors.New("--companies must be 2–49 (isolation needs two tenants; one more is added after the backup)")
	case c.Scale.MediaPerCompany < 1 || c.Scale.MediaPerCompany > 100:
		return errors.New("--media must be 1–100")
	}
	return nil
}

func fixturePassword() string {
	if p := os.Getenv("REHEARSAL_FIXTURE_PASSWORD"); p != "" {
		return p
	}
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	return "Rehearsal-" + hex.EncodeToString(b) + "!"
}

type rehearsal struct {
	cfg    Config
	ctx    context.Context
	result *Result
	failed bool
}

// step runs fn and records it. fn returns its details and whether its
// checks passed; an error aborts the rehearsal (later steps depend on it).
func (r *rehearsal) step(name string, fn func() (any, bool, error)) error {
	started := time.Now()
	details, pass, e := fn()
	s := Step{Name: name, Status: "pass", DurationMS: time.Since(started).Milliseconds(), Details: details}
	switch {
	case e != nil:
		s.Status, s.Error = "error", e.Error()
	case !pass:
		s.Status = "fail"
	}
	if s.Status != "pass" {
		r.failed = true
	}
	r.result.Steps = append(r.result.Steps, s)
	fmt.Printf("%-6s %-58s %8dms\n", s.Status, name, s.DurationMS)
	if e != nil {
		return fmt.Errorf("%s: %w", name, e)
	}
	return nil
}

func rehearse(c Config) (*Result, error) {
	set, e := loadMigrationSet(migrations.Scripts())
	if e != nil {
		return nil, e
	}
	if e := validate(&c, set.Head); e != nil {
		return nil, e
	}
	ctx, cancel := context.WithTimeout(context.Background(), c.Timeout)
	defer cancel()
	result := &Result{Tool: "backend/cmd/migration-rehearsal", StartedAt: time.Now().UTC(), Head: set.Head, Baseline: c.Baseline, RollbackTo: c.RollbackTo, Scale: c.Scale, Pending: pendingLab,
		Evidence: map[string]string{"local": "LOCAL rehearsal on a developer machine (Docker postgres:18, file object store, synthetic data): real execution, not production-like scale; sign-off pending", "lab": "Isolated lab rehearsal; sign-off pending"}[c.Label]}
	r := &rehearsal{cfg: c, ctx: ctx, result: result}
	e = r.run(set)
	result.FinishedAt = time.Now().UTC()
	result.DurationMS = result.FinishedAt.Sub(result.StartedAt).Milliseconds()
	result.Pass = e == nil && !r.failed
	if e != nil {
		result.Error = e.Error()
	}
	return result, e
}

func (r *rehearsal) run(set MigrationSet) error {
	c, ctx, res := r.cfg, r.ctx, r.result
	res.PgDump, res.PgRestore = toolVersion(c.PgDump), toolVersion(c.PgRestore)
	if c.Work == "" {
		c.Work = c.Out
	}
	for _, dir := range []string{c.Out, c.Work} {
		if e := os.MkdirAll(dir, 0o700); e != nil {
			return e
		}
	}
	for _, dir := range []string{"media-live", "media-backup", "media-restore", "backup"} {
		if e := os.RemoveAll(filepath.Join(c.Work, dir)); e != nil {
			return e
		}
	}
	password := fixturePassword()

	// 0. Pre-checks: both migration trees, the online registry, the downs.
	if e := r.step("pre-check: migration trees, online registry, downs", func() (any, bool, error) {
		classes, e := classifyAll(set)
		if e != nil {
			return nil, false, e
		}
		res.Classification = classes
		details := map[string]any{"head": set.Head, "lossyDowns": countLossy(classes, 1), "lossyDownsAfterBaseline": countLossy(classes, c.Baseline+1)}
		pass := true
		if c.EncoreDir != "" {
			mirror, e := compareMirror(migrations.Scripts(), os.DirFS(c.EncoreDir))
			if e != nil {
				return nil, false, e
			}
			mirror.Dir = c.EncoreDir
			details["encoreMirror"] = mirror
			pass = mirror.Identical
		} else {
			details["encoreMirror"] = "skipped (no --encore-dir)"
		}
		bad := []string{}
		for _, index := range migrations.OnlineIndexes {
			if index.Version < 1 || index.Version > set.Head {
				bad = append(bad, index.Name)
			}
		}
		for _, constraint := range migrations.OnlineConstraints {
			if constraint.Version < 1 || constraint.Version > set.Head {
				bad = append(bad, constraint.Name)
			}
		}
		details["onlineIndexes"], details["onlineConstraints"], details["onlineRegistryOutOfRange"] = len(migrations.OnlineIndexes), len(migrations.OnlineConstraints), bad
		unregistered, e := unregisteredNotValid(set, migrations.OnlineConstraints)
		if e != nil {
			return nil, false, e
		}
		details["notValidUnregistered"] = unregistered
		return details, pass && len(bad) == 0 && len(unregistered) == 0, nil
	}); e != nil {
		return e
	}

	admin, e := open(c.AdminURL)
	if e != nil {
		return e
	}
	defer closeDB(admin)
	if e := admin.Raw("SELECT version()").Scan(&res.Postgres).Error; e != nil {
		return e
	}
	sourceName, restoreName, e := databaseNames(c.Prefix)
	if e != nil {
		return e
	}
	if others, e := otherDatabases(admin, sourceName, restoreName); e != nil {
		return e
	} else if len(others) > 0 && !c.SharedServer {
		return fmt.Errorf("refusing: the server holds other databases (%s); run the rehearsal on a server of its own, or pass --allow-shared-server", strings.Join(others, ", "))
	}
	for _, name := range []string{sourceName, restoreName} {
		exists, e := databaseExists(admin, name)
		if e != nil {
			return e
		}
		if exists && !c.Recreate {
			return fmt.Errorf("database %s exists; pass --recreate to replace this rehearsal database", name)
		}
		if e := dropDatabase(admin, name); e != nil {
			return e
		}
	}
	if !c.Keep {
		defer func() {
			_ = dropDatabase(admin, sourceName)
			_ = dropDatabase(admin, restoreName)
		}()
	}
	if e := recreateDatabase(admin, sourceName); e != nil {
		return e
	}
	sourceURL, e := databaseURL(c.AdminURL, sourceName)
	if e != nil {
		return e
	}
	source, e := open(sourceURL)
	if e != nil {
		return e
	}
	defer closeDB(source)
	liveStore, e := platform.NewFileMediaStore(filepath.Join(c.Work, "media-live"))
	if e != nil {
		return e
	}
	var seeded SeedReport

	// 1. Seed at head, then lower to the exact baseline.
	if e := r.step(fmt.Sprintf("seed: schema to head %d, demo + %d companies + media", set.Head, c.Scale.Companies), func() (any, bool, error) {
		if e := migrations.ApplyFS(ctx, source, set.FS, 0, 0); e != nil {
			return nil, false, e
		}
		if _, e := migrations.ApplyOnline(ctx, source); e != nil {
			return nil, false, e
		}
		var e error
		seeded, e = seed(ctx, source, liveStore, c.Scale, password)
		return seeded, e == nil, e
	}); e != nil {
		return e
	}
	if e := r.step("verify: seeded head", func() (any, bool, error) {
		inv, e := verify(ctx, source, true)
		return inv, inv.Pass, e
	}); e != nil {
		return e
	}
	if c.Baseline < set.Head {
		if e := r.step(fmt.Sprintf("baseline: lower %d -> %d with the down files", set.Head, c.Baseline), func() (any, bool, error) {
			runs, e := rollbackTo(ctx, source, set, c.Baseline, c.AllowLossyDown)
			rows, values := sumLost(runs)
			return map[string]any{"downs": runs, "rowsLost": rows, "columnValuesLost": values}, e == nil, e
		}); e != nil {
			return e
		}
	}
	if e := r.step(fmt.Sprintf("verify: exact baseline %d", c.Baseline), func() (any, bool, error) {
		inv, e := verify(ctx, source, false)
		return inv, inv.Pass && inv.Version == c.Baseline, e
	}); e != nil {
		return e
	}
	var base Snapshot
	if e := r.step("snapshot: baseline fingerprints (counts, IDs, content)", func() (any, bool, error) {
		var e error
		base, e = snapshot(ctx, source, nil)
		return base, e == nil, e
	}); e != nil {
		return e
	}

	// 2. Backup: database, then objects (with an upload in between).
	dump := filepath.Join(c.Work, "backup", sourceName+".dump")
	var backupDone time.Time
	if e := r.step("backup: pg_dump (custom format)", func() (any, bool, error) {
		if e := os.MkdirAll(filepath.Dir(dump), 0o700); e != nil {
			return nil, false, e
		}
		started := time.Now()
		if e := runTool(ctx, c.PgDump, sourceURL, "--format=custom", "--no-owner", "--file="+dump); e != nil {
			return nil, false, e
		}
		backupDone = time.Now()
		res.Recovery.BackupMS = backupDone.Sub(started).Milliseconds()
		info, e := os.Stat(dump)
		if e != nil {
			return nil, false, e
		}
		res.Recovery.BackupBytes = info.Size()
		return map[string]any{"file": filepath.Base(dump), "bytes": info.Size(), "version": base.Version}, true, nil
	}); e != nil {
		return e
	}
	skewed := 0
	if e := r.step("write: media uploaded between the dump and the object copy", func() (any, bool, error) {
		id, e := putMedia(ctx, source, liveStore, 1, 900, "clean")
		if e == nil {
			skewed = 1
		}
		return map[string]any{"media": id}, e == nil, e
	}); e != nil {
		return e
	}
	if e := r.step("backup: object store copy", func() (any, bool, error) {
		started := time.Now()
		files, size, e := copyTree(filepath.Join(c.Work, "media-live"), filepath.Join(c.Work, "media-backup"))
		res.Recovery.ObjectCopyMS, res.Recovery.ObjectFiles, res.Recovery.ObjectBytes = time.Since(started).Milliseconds(), files, size
		return map[string]any{"files": files, "bytes": size}, e == nil, e
	}); e != nil {
		return e
	}

	// 3. Upgrade the way cmd/migrate does, then the online steps.
	if e := r.step(fmt.Sprintf("upgrade: %d -> %d in one transaction (cmd/migrate path)", c.Baseline, set.Head), func() (any, bool, error) {
		e := migrations.ApplyFS(ctx, source, set.FS, 0, 0)
		return map[string]any{"from": c.Baseline, "to": set.Head}, e == nil, e
	}); e != nil {
		return e
	}
	if e := r.step("online: concurrent indexes, then VALIDATE CONSTRAINT", func() (any, bool, error) {
		return online(ctx, source)
	}); e != nil {
		return e
	}
	if e := r.step("backfill: interrupted, resumed, repeated (search + threads)", func() (any, bool, error) {
		report, e := backfillRestart(ctx, source)
		return report, report.Pass, e
	}); e != nil {
		return e
	}
	if e := r.step("verify: upgraded head keeps every baseline row and ID", func() (any, bool, error) {
		return verifyAgainst(ctx, source, base, true)
	}); e != nil {
		return e
	}
	if e := r.step("isolation: HTTP probes on the upgraded source", func() (any, bool, error) {
		report, e := spotCheckTenancy(source, liveStore, password, seeded.MediaIDs)
		return report, report.Pass, e
	}); e != nil {
		return e
	}
	if e := r.step("refusal: failing and rewritten migrations halt with no change", func() (any, bool, error) {
		return refusals(ctx, source, set)
	}); e != nil {
		return e
	}
	if e := r.step("write: new durable data after the upgrade (one more company)", func() (any, bool, error) {
		summary, e := platform.GenerateConnectFixtures(source, fixtureOptions(c.Scale, c.Scale.Companies+1, password))
		return summary, e == nil && summary.CreatedCompanies == 1, e
	}); e != nil {
		return e
	}

	// 4. Roll back with the down files, then forward one version at a time.
	if e := r.step(fmt.Sprintf("rollback: %d -> %d with the down files", set.Head, c.RollbackTo), func() (any, bool, error) {
		runs, e := rollbackTo(ctx, source, set, c.RollbackTo, c.AllowLossyDown)
		rows, values := sumLost(runs)
		return map[string]any{"downs": runs, "rowsLost": rows, "columnValuesLost": values}, e == nil, e
	}); e != nil {
		return e
	}
	if e := r.step(fmt.Sprintf("verify: rolled back to %d", c.RollbackTo), func() (any, bool, error) {
		if c.RollbackTo >= c.Baseline {
			return verifyAgainst(ctx, source, base, false)
		}
		inv, e := verify(ctx, source, false)
		return map[string]any{"invariants": inv, "baselineComparison": "skipped: rolled back below the baseline"}, inv.Pass, e
	}); e != nil {
		return e
	}
	if e := r.step(fmt.Sprintf("re-apply: %d -> %d one version at a time", c.RollbackTo, set.Head), func() (any, bool, error) {
		timings := []map[string]any{}
		for v := c.RollbackTo + 1; v <= set.Head; v++ {
			started := time.Now()
			if e := migrations.ApplyFS(ctx, source, set.FS, 0, v); e != nil {
				return timings, false, e
			}
			timings = append(timings, map[string]any{"version": v, "name": strings.TrimSuffix(set.Up[v], ".up.sql"), "ms": time.Since(started).Milliseconds()})
		}
		details, pass, e := online(ctx, source)
		if e != nil {
			return nil, false, e
		}
		backfill, e := backfillRestart(ctx, source)
		return map[string]any{"perVersion": timings, "online": details, "backfill": backfill}, pass && backfill.Pass, e
	}); e != nil {
		return e
	}
	if e := r.step("verify: re-applied head", func() (any, bool, error) {
		details, pass, e := verifyAgainst(ctx, source, base, true)
		if e != nil {
			return details, pass, e
		}
		tenancy, e := spotCheckTenancy(source, liveStore, password, seeded.MediaIDs)
		return map[string]any{"verify": details, "tenancy": tenancy}, pass && tenancy.Pass, e
	}); e != nil {
		return e
	}

	// 5. Incident: restore the backup into a fresh, isolated database.
	incident := time.Now()
	res.Recovery.RPOWindowMS = incident.Sub(backupDone).Milliseconds()
	if e := recreateDatabase(admin, restoreName); e != nil {
		return e
	}
	restoreURL, e := databaseURL(c.AdminURL, restoreName)
	if e != nil {
		return e
	}
	if e := r.step("restore: pg_restore into a fresh database", func() (any, bool, error) {
		started := time.Now()
		e := runTool(ctx, c.PgRestore, restoreURL, "--no-owner", "--no-privileges", "--exit-on-error", dump)
		res.Recovery.RestoreMS = time.Since(started).Milliseconds()
		return map[string]any{"database": restoreName}, e == nil, e
	}); e != nil {
		return e
	}
	restored, e := open(restoreURL)
	if e != nil {
		return e
	}
	defer closeDB(restored)
	if e := r.step("verify: restore is exactly the backup", func() (any, bool, error) {
		started := time.Now()
		defer func() { res.Recovery.RestoreVerifyMS = time.Since(started).Milliseconds() }()
		inv, e := verify(ctx, restored, false)
		if e != nil {
			return nil, false, e
		}
		after, e := snapshot(ctx, restored, nil)
		if e != nil {
			return nil, false, e
		}
		cmp := compare(base, after, true, nil)
		return map[string]any{"invariants": inv, "comparison": cmp}, inv.Pass && cmp.Pass, nil
	}); e != nil {
		return e
	}
	restoreStore, e := platform.NewFileMediaStore(filepath.Join(c.Work, "media-restore"))
	if e != nil {
		return e
	}
	if e := r.step("restore: objects into an isolated root", func() (any, bool, error) {
		started := time.Now()
		files, size, e := copyTree(filepath.Join(c.Work, "media-backup"), filepath.Join(c.Work, "media-restore"))
		res.Recovery.ObjectRestoreMS = time.Since(started).Milliseconds()
		return map[string]any{"files": files, "bytes": size}, e == nil, e
	}); e != nil {
		return e
	}
	if e := r.step(fmt.Sprintf("roll forward: restored %d -> %d, online, backfill", c.Baseline, set.Head), func() (any, bool, error) {
		started := time.Now()
		defer func() { res.Recovery.ForwardMS = time.Since(started).Milliseconds() }()
		if e := migrations.ApplyFS(ctx, restored, set.FS, 0, 0); e != nil {
			return nil, false, e
		}
		details, pass, e := online(ctx, restored)
		if e != nil {
			return nil, false, e
		}
		backfill, e := backfillRestart(ctx, restored)
		return map[string]any{"online": details, "backfill": backfill}, pass && backfill.Pass, e
	}); e != nil {
		return e
	}
	if e := r.step("verify: restored head (invariants, baseline rows, HTTP isolation)", func() (any, bool, error) {
		details, pass, e := verifyAgainst(ctx, restored, base, true)
		if e != nil {
			return details, pass, e
		}
		tenancy, e := spotCheckTenancy(restored, restoreStore, password, seeded.MediaIDs)
		return map[string]any{"verify": details, "tenancy": tenancy}, pass && tenancy.Pass, e
	}); e != nil {
		return e
	}
	if e := r.step("reconcile: restored objects against the restored database", func() (any, bool, error) {
		report, e := reconcileRestored(ctx, restored, restoreStore, skewed)
		res.Recovery.ReconcileMS = report.DurationMS
		return report, report.Pass, e
	}); e != nil {
		return e
	}
	res.Recovery.RTOMS = time.Since(incident).Milliseconds()
	return r.step("recovery point: rows written after the backup that the restore lacks", func() (any, bool, error) {
		live, e := snapshot(ctx, source, nil)
		if e != nil {
			return nil, false, e
		}
		back, e := snapshot(ctx, restored, nil)
		if e != nil {
			return nil, false, e
		}
		every := map[string]bool{}
		for name := range live.Tables {
			every[name] = true
		}
		cmp := compare(live, back, false, every)
		res.Recovery.RowsLost = cmp.LostRows
		for _, n := range cmp.LostRows {
			res.Recovery.RowsLostTotal += n
		}
		// Pass means measured: the lost rows are exactly what was written after the dump.
		return map[string]any{"lostRows": cmp.LostRows, "missingTables": cmp.MissingTables}, len(cmp.MissingTables) == 0 && res.Recovery.RowsLostTotal > 0, nil
	})
}

func countLossy(rows []DownClass, from int) int {
	n := 0
	for _, row := range rows {
		if row.Version >= from && row.Lossy {
			n++
		}
	}
	return n
}

func sumLost(runs []DownRun) (rows, values int64) {
	for _, run := range runs {
		rows += run.LostRows
		values += run.LostValues
	}
	return rows, values
}

// online runs the online steps and checks every registered index is valid
// and every registered constraint validated.
func online(ctx context.Context, db *gorm.DB) (any, bool, error) {
	built, e := migrations.ApplyOnline(ctx, db)
	if e != nil {
		return nil, false, e
	}
	state, e := migrations.OnlineIndexState(ctx, db)
	if e != nil {
		return nil, false, e
	}
	present, validated, e := migrations.OnlineConstraintState(ctx, db)
	if e != nil {
		return nil, false, e
	}
	missing, unvalidated, checked := []string{}, []string{}, []string{}
	for _, index := range migrations.OnlineIndexes {
		if !state[index.Name] {
			missing = append(missing, index.Name)
		}
	}
	for _, constraint := range migrations.OnlineConstraints {
		switch {
		case !present[constraint.Name]:
			unvalidated = append(unvalidated, constraint.Name+" (absent)")
		case !validated[constraint.Name]:
			unvalidated = append(unvalidated, constraint.Name)
		default:
			checked = append(checked, constraint.Name)
		}
	}
	return map[string]any{"built": built, "validated": checked, "missingIndexes": missing, "notValidated": unvalidated}, len(missing) == 0 && len(unvalidated) == 0, nil
}

// verifyAgainst runs the invariants and the superset comparison with the
// baseline snapshot.
func verifyAgainst(ctx context.Context, db *gorm.DB, base Snapshot, head bool) (any, bool, error) {
	inv, e := verify(ctx, db, head)
	if e != nil {
		return nil, false, e
	}
	now, e := snapshot(ctx, db, &base)
	if e != nil {
		return map[string]any{"invariants": inv}, false, e
	}
	cmp := compare(base, now, false, nil)
	return map[string]any{"invariants": inv, "comparison": cmp}, inv.Pass && cmp.Pass, nil
}

// refusals is QA-055-02: a migration that fails part-way and an applied
// migration whose file was rewritten must both be refused, leaving the
// schema, the ledger and every row exactly as they were.
func refusals(ctx context.Context, db *gorm.DB, set MigrationSet) (any, bool, error) {
	before, e := snapshot(ctx, db, nil)
	if e != nil {
		return nil, false, e
	}
	failing, e := overlay(set.FS, map[string][]byte{
		fmt.Sprintf("%d_rehearsal_failure.up.sql", set.Head+1): []byte("CREATE TABLE rehearsal_must_not_exist(id int);\nUPDATE companies SET name = name || ' (changed)';\nSELECT 1/0;\n"),
	})
	if e != nil {
		return nil, false, e
	}
	failErr := migrations.ApplyFS(ctx, db, failing, 0, 0)
	first := set.Up[1]
	original, e := fs.ReadFile(set.FS, first)
	if e != nil {
		return nil, false, e
	}
	rewritten, e := overlay(set.FS, map[string][]byte{first: append(append([]byte{}, original...), []byte("\n-- rewritten after release\n")...)})
	if e != nil {
		return nil, false, e
	}
	checksumErr := migrations.ApplyFS(ctx, db, rewritten, 0, 0)
	after, e := snapshot(ctx, db, nil)
	if e != nil {
		return nil, false, e
	}
	cmp := compare(before, after, true, nil)
	details := map[string]any{"failingMigrationRefused": failErr != nil, "rewrittenMigrationRefused": checksumErr != nil, "unchanged": cmp}
	if failErr != nil {
		details["failingMigrationError"] = failErr.Error()
	}
	if checksumErr != nil {
		details["rewrittenMigrationError"] = checksumErr.Error()
	}
	return details, failErr != nil && checksumErr != nil && strings.Contains(checksumErr.Error(), "checksum changed") && cmp.Pass && !tableExists(db, "rehearsal_must_not_exist"), nil
}

func writeResult(dir string, result *Result) error {
	if e := os.MkdirAll(dir, 0o700); e != nil {
		return e
	}
	data, e := json.MarshalIndent(result, "", "  ")
	if e != nil {
		return e
	}
	if e := os.WriteFile(filepath.Join(dir, "result.json"), append(data, '\n'), 0o600); e != nil {
		return e
	}
	return os.WriteFile(filepath.Join(dir, "summary.md"), []byte(summaryMarkdown(result)), 0o600)
}
