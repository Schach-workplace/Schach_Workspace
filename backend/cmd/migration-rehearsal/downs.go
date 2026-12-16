package main

import (
	"bytes"
	"context"
	"fmt"
	"io/fs"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
	"schach.local/workspace/backend/migrations"
)

// MigrationSet is the numbered SQL tree: version -> file name.
type MigrationSet struct {
	FS       fs.FS
	Head     int
	Up, Down map[int]string
}

func migrationVersion(name string) (int, bool) {
	n, e := strconv.Atoi(strings.SplitN(name, "_", 2)[0])
	return n, e == nil && n > 0
}

// loadMigrationSet requires versions 1..N, each with an up and a down file.
func loadMigrationSet(fsys fs.FS) (MigrationSet, error) {
	set := MigrationSet{FS: fsys, Up: map[int]string{}, Down: map[int]string{}}
	entries, e := fs.ReadDir(fsys, ".")
	if e != nil {
		return set, e
	}
	for _, entry := range entries {
		name := entry.Name()
		v, ok := migrationVersion(name)
		switch {
		case !ok:
			continue
		case strings.HasSuffix(name, ".up.sql"):
			set.Up[v] = name
		case strings.HasSuffix(name, ".down.sql"):
			set.Down[v] = name
		}
	}
	for v := 1; v <= len(set.Up); v++ {
		if set.Up[v] == "" {
			return set, fmt.Errorf("migration versions are not contiguous: %d is missing", v)
		}
		if set.Down[v] == "" {
			return set, fmt.Errorf("migration %s has no down file", set.Up[v])
		}
	}
	set.Head = len(set.Up)
	return set, nil
}

// MirrorReport compares the embedded tree with the Encore mirror.
type MirrorReport struct {
	Dir       string   `json:"dir,omitempty"`
	Files     int      `json:"files"`
	Identical bool     `json:"identical"`
	Different []string `json:"different,omitempty"`
	Missing   []string `json:"missingFromMirror,omitempty"`
	Extra     []string `json:"extraInMirror,omitempty"`
}

func compareMirror(embedded, mirror fs.FS) (MirrorReport, error) {
	report := MirrorReport{}
	list := func(fsys fs.FS) (map[string]bool, error) {
		names := map[string]bool{}
		entries, e := fs.ReadDir(fsys, ".")
		for _, entry := range entries {
			if _, ok := migrationVersion(entry.Name()); ok && strings.HasSuffix(entry.Name(), ".sql") {
				names[entry.Name()] = true
			}
		}
		return names, e
	}
	ours, e := list(embedded)
	if e != nil {
		return report, e
	}
	theirs, e := list(mirror)
	if e != nil {
		return report, e
	}
	report.Files = len(ours)
	for name := range ours {
		if !theirs[name] {
			report.Missing = append(report.Missing, name)
			continue
		}
		a, e1 := fs.ReadFile(embedded, name)
		b, e2 := fs.ReadFile(mirror, name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			report.Different = append(report.Different, name)
		}
	}
	for name := range theirs {
		if !ours[name] {
			report.Extra = append(report.Extra, name)
		}
	}
	sort.Strings(report.Different)
	sort.Strings(report.Missing)
	sort.Strings(report.Extra)
	report.Identical = len(report.Different)+len(report.Missing)+len(report.Extra) == 0
	return report, nil
}

// Rewrite is an UPDATE, DELETE or TRUNCATE in a down file.
type Rewrite struct {
	Verb  string `json:"verb"`
	Table string `json:"table"`
	Where string `json:"where,omitempty"`
}

// DownClass is the static reading of one down file: what it destroys.
type DownClass struct {
	Version      int       `json:"version"`
	Name         string    `json:"name"`
	Lossy        bool      `json:"lossy"`
	DropsTables  []string  `json:"dropsTables,omitempty"`
	DropsColumns []string  `json:"dropsColumns,omitempty"`
	Rewrites     []Rewrite `json:"rewrites,omitempty"`
	TypeChanges  []string  `json:"typeChanges,omitempty"`
}

var (
	lineComment    = regexp.MustCompile(`--[^\n]*`)
	spaces         = regexp.MustCompile(`\s+`)
	dropTableRe    = regexp.MustCompile(`(?i)^DROP TABLE (?:IF EXISTS )?(.+?)(?: CASCADE| RESTRICT)?$`)
	alterTableRe   = regexp.MustCompile(`(?i)^ALTER TABLE (?:IF EXISTS )?(?:ONLY )?("?[\w.]+"?) (.*)$`)
	dropColumnRe   = regexp.MustCompile(`(?i)DROP (?:COLUMN )?(?:IF EXISTS )?("?\w+"?)`)
	alterTypeRe    = regexp.MustCompile(`(?i)ALTER (?:COLUMN )?("?\w+"?) (?:SET DATA )?TYPE `)
	updateRe       = regexp.MustCompile(`(?i)^UPDATE (?:ONLY )?("?[\w.]+"?) SET .*?(?: WHERE (.*))?$`)
	deleteRe       = regexp.MustCompile(`(?i)^DELETE FROM (?:ONLY )?("?[\w.]+"?)(?: WHERE (.*))?$`)
	truncateRe     = regexp.MustCompile(`(?i)^TRUNCATE (?:TABLE )?(?:ONLY )?(.+?)(?: CASCADE| RESTRICT| RESTART IDENTITY| CONTINUE IDENTITY)*$`)
	dollarTag      = regexp.MustCompile(`^\w*$`)
	nonColumnDrops = map[string]bool{"constraint": true, "default": true, "not": true, "index": true, "trigger": true, "expression": true, "identity": true}
)

func unquote(name string) string { return strings.Trim(strings.TrimSpace(name), `"`) }

// splitStatements splits on semicolons outside quotes and dollar quotes.
func splitStatements(sql string) []string {
	sql = lineComment.ReplaceAllString(sql, "")
	out, current := []string{}, strings.Builder{}
	inQuote, dollar := false, ""
	for i := 0; i < len(sql); i++ {
		c := sql[i]
		switch {
		case dollar != "":
			if strings.HasPrefix(sql[i:], dollar) {
				current.WriteString(dollar)
				i += len(dollar) - 1
				dollar = ""
				continue
			}
		case inQuote:
			if c == '\'' {
				inQuote = false
			}
		case c == '\'':
			inQuote = true
		case c == '$':
			if end := strings.IndexByte(sql[i+1:], '$'); end >= 0 && dollarTag.MatchString(sql[i+1:i+1+end]) {
				dollar = sql[i : i+end+2]
				current.WriteString(dollar)
				i += end + 1
				continue
			}
		case c == ';':
			out = append(out, strings.TrimSpace(spaces.ReplaceAllString(current.String(), " ")))
			current.Reset()
			continue
		}
		current.WriteByte(c)
	}
	if rest := strings.TrimSpace(spaces.ReplaceAllString(current.String(), " ")); rest != "" {
		out = append(out, rest)
	}
	kept := out[:0]
	for _, s := range out {
		if s != "" {
			kept = append(kept, s)
		}
	}
	return kept
}

// splitTopLevel splits on commas outside parentheses and quotes.
func splitTopLevel(s string) []string {
	parts, depth, inQuote, start := []string{}, 0, false, 0
	for i := 0; i < len(s); i++ {
		switch c := s[i]; {
		case inQuote:
			inQuote = c != '\''
		case c == '\'':
			inQuote = true
		case c == '(':
			depth++
		case c == ')':
			depth--
		case c == ',' && depth == 0:
			parts = append(parts, strings.TrimSpace(s[start:i]))
			start = i + 1
		}
	}
	return append(parts, strings.TrimSpace(s[start:]))
}

func classifyDown(version int, name, sql string) DownClass {
	class := DownClass{Version: version, Name: strings.TrimSuffix(name, ".down.sql")}
	for _, stmt := range splitStatements(sql) {
		if m := dropTableRe.FindStringSubmatch(stmt); m != nil {
			for _, table := range strings.Split(m[1], ",") {
				class.DropsTables = append(class.DropsTables, unquote(table))
			}
			continue
		}
		if m := alterTableRe.FindStringSubmatch(stmt); m != nil {
			table := unquote(m[1])
			for _, action := range splitTopLevel(m[2]) {
				if d := dropColumnRe.FindStringSubmatch(action); d != nil && strings.HasPrefix(strings.ToUpper(action), "DROP") {
					column := unquote(d[1])
					if !nonColumnDrops[strings.ToLower(column)] {
						class.DropsColumns = append(class.DropsColumns, table+"."+column)
					}
				}
				if a := alterTypeRe.FindStringSubmatch(action); a != nil {
					class.TypeChanges = append(class.TypeChanges, table+"."+unquote(a[1]))
				}
			}
			continue
		}
		if m := updateRe.FindStringSubmatch(stmt); m != nil {
			class.Rewrites = append(class.Rewrites, Rewrite{Verb: "UPDATE", Table: unquote(m[1]), Where: strings.TrimSpace(m[2])})
			continue
		}
		if m := deleteRe.FindStringSubmatch(stmt); m != nil {
			class.Rewrites = append(class.Rewrites, Rewrite{Verb: "DELETE", Table: unquote(m[1]), Where: strings.TrimSpace(m[2])})
			continue
		}
		if m := truncateRe.FindStringSubmatch(stmt); m != nil {
			for _, table := range strings.Split(m[1], ",") {
				class.Rewrites = append(class.Rewrites, Rewrite{Verb: "TRUNCATE", Table: unquote(table)})
			}
		}
	}
	class.Lossy = len(class.DropsTables)+len(class.DropsColumns)+len(class.Rewrites)+len(class.TypeChanges) > 0
	return class
}

func classifyAll(set MigrationSet) ([]DownClass, error) {
	out := make([]DownClass, 0, set.Head)
	for v := 1; v <= set.Head; v++ {
		data, e := fs.ReadFile(set.FS, set.Down[v])
		if e != nil {
			return nil, e
		}
		out = append(out, classifyDown(v, set.Down[v], string(data)))
	}
	return out, nil
}

// classificationMarkdown renders the point-of-no-return table from version from on.
func classificationMarkdown(rows []DownClass, from int) string {
	var b strings.Builder
	b.WriteString("| Version | Migration | Down effect | What the down destroys |\n|---|---|---|---|\n")
	for _, row := range rows {
		if row.Version < from {
			continue
		}
		effect, what := "schema only (indexes, constraints, functions)", "nothing stored"
		if row.Lossy {
			effect = "**loses data**"
			parts := []string{}
			if len(row.DropsTables) > 0 {
				parts = append(parts, "tables "+codeList(row.DropsTables))
			}
			if len(row.DropsColumns) > 0 {
				parts = append(parts, "columns "+codeList(row.DropsColumns))
			}
			for _, r := range row.Rewrites {
				text := r.Verb + " `" + r.Table + "`"
				if r.Where != "" {
					text += " where `" + r.Where + "`"
				}
				parts = append(parts, text)
			}
			if len(row.TypeChanges) > 0 {
				parts = append(parts, "type changes "+codeList(row.TypeChanges))
			}
			what = strings.Join(parts, "; ")
		}
		fmt.Fprintf(&b, "| %d | `%s` | %s | %s |\n", row.Version, row.Name, effect, strings.ReplaceAll(what, "|", "\\|"))
	}
	return b.String()
}

func codeList(items []string) string {
	quoted := make([]string, len(items))
	for i, item := range items {
		quoted[i] = "`" + item + "`"
	}
	return strings.Join(quoted, ", ")
}

// DownRun is one down file executed by the rehearsal, with what it removed.
type DownRun struct {
	Version     int              `json:"version"`
	Name        string           `json:"name"`
	DurationMS  int64            `json:"durationMs"`
	TableRows   map[string]int64 `json:"tableRowsDropped,omitempty"`
	ColumnRows  map[string]int64 `json:"columnValuesDropped,omitempty"`
	RewriteRows map[string]int64 `json:"rowsRewritten,omitempty"`
	Unmeasured  []string         `json:"unmeasured,omitempty"`
	LostRows    int64            `json:"lostRows"`
	LostValues  int64            `json:"lostColumnValues"`
}

// columnValues counts the values a dropped column held: not null and not
// its default (a re-applied up restores the default, so only other values
// are lost). A sequence default is not evaluated; every value counts.
func columnValues(db *gorm.DB, table, column string) (int64, error) {
	var def *string
	if e := db.Raw("SELECT column_default FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=? AND column_name=?", table, column).Scan(&def).Error; e != nil {
		return 0, e
	}
	where := quoteIdent(column) + " IS NOT NULL"
	if def != nil && *def != "" && !strings.Contains(strings.ToLower(*def), "nextval(") {
		where += " AND " + quoteIdent(column) + " IS DISTINCT FROM (" + *def + ")"
	}
	var n int64
	e := db.Raw("SELECT count(*) FROM " + quoteIdent(table) + " WHERE " + where).Scan(&n).Error
	return n, e
}

func quoteIdent(name string) string { return `"` + strings.ReplaceAll(name, `"`, `""`) + `"` }

// tableExists and columnExists read the current schema.
func tableExists(db *gorm.DB, table string) bool {
	var n int64
	db.Raw("SELECT count(*) FROM information_schema.tables WHERE table_schema=current_schema() AND table_name=?", table).Scan(&n)
	return n > 0
}

func columnExists(db *gorm.DB, table, column string) bool {
	var n int64
	db.Raw("SELECT count(*) FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=? AND column_name=?", table, column).Scan(&n)
	return n > 0
}

// measureLoss counts, before a down runs, what it is about to destroy.
func measureLoss(db *gorm.DB, class DownClass) DownRun {
	run := DownRun{Version: class.Version, Name: class.Name, TableRows: map[string]int64{}, ColumnRows: map[string]int64{}, RewriteRows: map[string]int64{}}
	for _, table := range class.DropsTables {
		if !tableExists(db, table) {
			continue
		}
		var n int64
		if e := db.Raw("SELECT count(*) FROM " + quoteIdent(table)).Scan(&n).Error; e != nil {
			run.Unmeasured = append(run.Unmeasured, table)
			continue
		}
		run.TableRows[table] = n
		run.LostRows += n
	}
	for _, qualified := range class.DropsColumns {
		table, column, _ := strings.Cut(qualified, ".")
		if !columnExists(db, table, column) {
			continue
		}
		n, e := columnValues(db, table, column)
		if e != nil {
			run.Unmeasured = append(run.Unmeasured, qualified)
			continue
		}
		run.ColumnRows[qualified] = n
		run.LostValues += n
	}
	for _, r := range class.Rewrites {
		if !tableExists(db, r.Table) {
			continue
		}
		query := "SELECT count(*) FROM " + quoteIdent(r.Table)
		if r.Where != "" {
			query += " WHERE " + r.Where
		}
		var n int64
		key := r.Verb + " " + r.Table
		if r.Where != "" {
			key += " WHERE " + r.Where
		}
		if e := db.Raw(query).Scan(&n).Error; e != nil {
			run.Unmeasured = append(run.Unmeasured, key)
			continue
		}
		run.RewriteRows[key] = n
		run.LostRows += n
	}
	return run
}

// rollbackTo runs the down files from the ledger's newest version down to
// target+1, newest first. Each down and its ledger row commit together, so
// an interruption leaves a consistent version. It measures, before each
// down, the stored values that down destroys.
func rollbackTo(ctx context.Context, db *gorm.DB, set MigrationSet, target int) ([]DownRun, error) {
	var newest int
	if e := db.WithContext(ctx).Raw("SELECT COALESCE(max(version),0) FROM schach_schema_migrations").Scan(&newest).Error; e != nil {
		return nil, e
	}
	if target < 1 || target > newest {
		return nil, fmt.Errorf("rollback target %d must be between 1 and the applied version %d", target, newest)
	}
	runs := []DownRun{}
	for v := newest; v > target; v-- {
		data, e := fs.ReadFile(set.FS, set.Down[v])
		if e != nil {
			return runs, e
		}
		run := measureLoss(db.WithContext(ctx), classifyDown(v, set.Down[v], string(data)))
		started := time.Now()
		e = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			if e := tx.Exec("SELECT pg_advisory_xact_lock(hashtext(current_schema()), 19487211)").Error; e != nil {
				return e
			}
			if e := tx.Exec(string(data)).Error; e != nil {
				return fmt.Errorf("down %s: %w", set.Down[v], e)
			}
			return tx.Exec("DELETE FROM schach_schema_migrations WHERE version=?", v).Error
		})
		run.DurationMS = time.Since(started).Milliseconds()
		runs = append(runs, run)
		if e != nil {
			return runs, e
		}
	}
	return runs, nil
}

var notValidRe = regexp.MustCompile(`(?i)^ALTER TABLE (?:IF EXISTS )?(?:ONLY )?("?\w+"?) .*ADD CONSTRAINT ("?\w+"?) .* NOT VALID$`)

// unregisteredNotValid lists constraints an up file adds NOT VALID that the
// online registry does not validate (version, table and name must match).
func unregisteredNotValid(set MigrationSet, registry []migrations.OnlineConstraint) ([]string, error) {
	known := map[string]migrations.OnlineConstraint{}
	for _, c := range registry {
		known[c.Name] = c
	}
	missing := []string{}
	for v := 1; v <= set.Head; v++ {
		data, e := fs.ReadFile(set.FS, set.Up[v])
		if e != nil {
			return nil, e
		}
		for _, stmt := range splitStatements(string(data)) {
			m := notValidRe.FindStringSubmatch(stmt)
			if m == nil {
				continue
			}
			table, name := unquote(m[1]), unquote(m[2])
			if c, ok := known[name]; !ok || c.Table != table || c.Version != v {
				missing = append(missing, fmt.Sprintf("%d %s.%s", v, table, name))
			}
		}
	}
	return missing, nil
}
