package main

import (
	"context"
	"crypto/sha256"
	"fmt"
	"sort"
	"strings"

	"gorm.io/gorm"
	"schach.local/workspace/backend/migrations"
)

const ledgerTable = "schach_schema_migrations"

// TablePrint is one table's fingerprint: row count, key set and content.
// Rows maps md5(primary key) to md5(row over Columns); it stays in memory
// and is not written to the report.
type TablePrint struct {
	Columns     []string          `json:"columns"`
	Key         []string          `json:"key"`
	Rows        int64             `json:"rows"`
	ContentHash string            `json:"contentHash"`
	rows        map[string]string `json:"-"`
}

// Snapshot fingerprints every base table of the current schema (the
// migration ledger is kept apart: applied_at legitimately differs).
type Snapshot struct {
	Version int                   `json:"version"`
	Ledger  map[int]string        `json:"-"`
	Tables  map[string]TablePrint `json:"-"`
	Total   int64                 `json:"totalRows"`
	Count   int                   `json:"tables"`
}

func listTables(db *gorm.DB) ([]string, error) {
	var tables []string
	e := db.Raw("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_type='BASE TABLE' AND table_name <> ? ORDER BY table_name", ledgerTable).Scan(&tables).Error
	return tables, e
}

func listColumns(db *gorm.DB, table string) ([]string, error) {
	var columns []string
	e := db.Raw("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=? ORDER BY column_name", table).Scan(&columns).Error
	return columns, e
}

func primaryKey(db *gorm.DB, table string) ([]string, error) {
	var columns []string
	e := db.Raw(`SELECT a.attname FROM pg_index i
JOIN pg_class c ON c.oid = i.indrelid
JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
WHERE c.relnamespace = current_schema()::regnamespace AND c.relname = ? AND i.indisprimary
ORDER BY a.attname`, table).Scan(&columns).Error
	return columns, e
}

func rowExpression(columns []string) string {
	quoted := make([]string, len(columns))
	for i, c := range columns {
		quoted[i] = quoteIdent(c)
	}
	return "md5(ROW(" + strings.Join(quoted, ",") + ")::text)"
}

// printTable fingerprints one table over the given columns (all when nil).
func printTable(ctx context.Context, db *gorm.DB, table string, columns []string) (TablePrint, error) {
	print := TablePrint{rows: map[string]string{}}
	all, e := listColumns(db, table)
	if e != nil {
		return print, e
	}
	if columns == nil {
		columns = all
	}
	present := map[string]bool{}
	for _, c := range all {
		present[c] = true
	}
	for _, c := range columns {
		if !present[c] {
			return print, fmt.Errorf("table %s lost column %s", table, c)
		}
	}
	key, e := primaryKey(db, table)
	if e != nil {
		return print, e
	}
	if len(key) == 0 {
		key = columns
	}
	print.Columns, print.Key = columns, key
	rows, e := db.WithContext(ctx).Raw("SELECT " + rowExpression(key) + " AS k, " + rowExpression(columns) + " AS c FROM " + quoteIdent(table)).Rows()
	if e != nil {
		return print, e
	}
	defer rows.Close()
	hashes := []string{}
	for rows.Next() {
		var k, c string
		if e := rows.Scan(&k, &c); e != nil {
			return print, e
		}
		if _, dup := print.rows[k]; dup {
			// Key-less tables may repeat rows: keep them distinct.
			k = fmt.Sprintf("%s#%d", k, print.Rows)
		}
		print.rows[k] = c
		hashes = append(hashes, k+c)
		print.Rows++
	}
	if e := rows.Err(); e != nil {
		return print, e
	}
	sort.Strings(hashes)
	sum := sha256.New()
	for _, h := range hashes {
		sum.Write([]byte(h))
	}
	print.ContentHash = fmt.Sprintf("%x", sum.Sum(nil))
	return print, nil
}

// snapshot fingerprints the schema. With base given, each table of base is
// fingerprinted over base's columns (so an additive upgrade compares equal).
func snapshot(ctx context.Context, db *gorm.DB, base *Snapshot) (Snapshot, error) {
	s := Snapshot{Ledger: map[int]string{}, Tables: map[string]TablePrint{}}
	var ledger []struct {
		Version int
		SHA256  string
	}
	if e := db.WithContext(ctx).Raw("SELECT version, sha256 FROM " + ledgerTable + " ORDER BY version").Scan(&ledger).Error; e != nil {
		return s, e
	}
	for _, row := range ledger {
		s.Ledger[row.Version] = row.SHA256
		if row.Version > s.Version {
			s.Version = row.Version
		}
	}
	tables, e := listTables(db.WithContext(ctx))
	if e != nil {
		return s, e
	}
	for _, table := range tables {
		var columns []string
		if base != nil {
			if prior, ok := base.Tables[table]; ok {
				columns = prior.Columns
			}
		}
		print, e := printTable(ctx, db, table, columns)
		if e != nil {
			return s, e
		}
		s.Tables[table] = print
		s.Total += print.Rows
	}
	s.Count = len(s.Tables)
	return s, nil
}

// Comparison is base (the backup-time snapshot) against a later state.
type Comparison struct {
	Mode           string           `json:"mode"`
	TablesCompared int              `json:"tablesCompared"`
	RowsCompared   int64            `json:"rowsCompared"`
	MissingTables  []string         `json:"missingTables,omitempty"`
	ExtraTables    []string         `json:"extraTables,omitempty"`
	LostRows       map[string]int64 `json:"lostRows,omitempty"`
	ChangedRows    map[string]int64 `json:"changedRows,omitempty"`
	AddedRows      map[string]int64 `json:"addedRows,omitempty"`
	LedgerEqual    bool             `json:"ledgerEqual"`
	Pass           bool             `json:"pass"`
}

// compare checks that every row of base survives unchanged in later. exact
// also requires the same tables, no added rows and the same ledger (a
// restore); otherwise later may add tables and rows (an upgrade). Use
// allowChanged for tables an upgrade may legitimately rewrite.
func compare(base, later Snapshot, exact bool, allowChanged map[string]bool) Comparison {
	c := Comparison{Mode: "superset", LostRows: map[string]int64{}, ChangedRows: map[string]int64{}, AddedRows: map[string]int64{}}
	if exact {
		c.Mode = "exact"
	}
	c.LedgerEqual = len(base.Ledger) == len(later.Ledger)
	for v, sum := range base.Ledger {
		if later.Ledger[v] != sum {
			c.LedgerEqual = false
		}
	}
	names := make([]string, 0, len(base.Tables))
	for name := range base.Tables {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		b := base.Tables[name]
		l, ok := later.Tables[name]
		if !ok {
			c.MissingTables = append(c.MissingTables, name)
			continue
		}
		c.TablesCompared++
		c.RowsCompared += b.Rows
		for k, content := range b.rows {
			got, ok := l.rows[k]
			switch {
			case !ok:
				c.LostRows[name]++
			case got != content && !allowChanged[name]:
				c.ChangedRows[name]++
			}
		}
		if added := l.Rows - (b.Rows - c.LostRows[name]); added > 0 {
			c.AddedRows[name] = added
		}
	}
	for name := range later.Tables {
		if _, ok := base.Tables[name]; !ok {
			c.ExtraTables = append(c.ExtraTables, name)
		}
	}
	sort.Strings(c.ExtraTables)
	c.Pass = len(c.MissingTables) == 0 && len(c.LostRows) == 0 && len(c.ChangedRows) == 0
	if exact {
		c.Pass = c.Pass && len(c.ExtraTables) == 0 && len(c.AddedRows) == 0 && c.LedgerEqual
	}
	return c
}

// Violation counts rows breaking one constraint or isolation rule.
type Violation struct {
	Table string `json:"table"`
	Rule  string `json:"rule"`
	Rows  int64  `json:"rows"`
	Error string `json:"error,omitempty"`
}

// Invariants is the integrity check of one database state.
type Invariants struct {
	Version              int         `json:"version"`
	ForeignKeys          int         `json:"foreignKeysChecked"`
	Checks               int         `json:"checkConstraintsChecked"`
	TenantRules          int         `json:"tenantRulesChecked"`
	Violations           []Violation `json:"violations,omitempty"`
	NotValidated         []string    `json:"notValidatedConstraints,omitempty"`
	InvalidIndexes       []string    `json:"invalidIndexes,omitempty"`
	OnlineIndexesMissing []string    `json:"onlineIndexesMissing,omitempty"`
	Pass                 bool        `json:"pass"`
}

type constraintRow struct {
	Name, Child, Parent, ChildCols, ParentCols, Definition string
	Validated                                              bool
	Kind                                                   string
}

func constraints(db *gorm.DB) ([]constraintRow, error) {
	var rows []constraintRow
	e := db.Raw(`SELECT c.conname AS name, t.relname AS child, COALESCE(p.relname,'') AS parent, c.contype AS kind, c.convalidated AS validated,
 pg_get_constraintdef(c.oid) AS definition,
 COALESCE((SELECT string_agg(a.attname, ',' ORDER BY k.o) FROM unnest(c.conkey) WITH ORDINALITY k(n,o) JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.n),'') AS child_cols,
 COALESCE((SELECT string_agg(a.attname, ',' ORDER BY k.o) FROM unnest(c.confkey) WITH ORDINALITY k(n,o) JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.n),'') AS parent_cols
FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid LEFT JOIN pg_class p ON p.oid=c.confrelid
WHERE t.relnamespace = current_schema()::regnamespace AND c.contype IN ('f','c')
ORDER BY t.relname, c.conname`).Scan(&rows).Error
	return rows, e
}

// checkExpression turns "CHECK ((x > 0)) NOT VALID" into "(x > 0)".
func checkExpression(definition string) string {
	expr := strings.TrimSpace(definition)
	for _, suffix := range []string{" NOT VALID", " NO INHERIT"} {
		expr = strings.TrimSuffix(expr, suffix)
	}
	return strings.TrimSpace(strings.TrimPrefix(expr, "CHECK"))
}

func fkViolationQuery(child, parent string, childCols, parentCols []string) string {
	notNull, match := []string{}, []string{}
	for i := range childCols {
		notNull = append(notNull, "c."+quoteIdent(childCols[i])+" IS NOT NULL")
		match = append(match, "p."+quoteIdent(parentCols[i])+" = c."+quoteIdent(childCols[i]))
	}
	return "SELECT count(*) FROM " + quoteIdent(child) + " c WHERE " + strings.Join(notNull, " AND ") +
		" AND NOT EXISTS (SELECT 1 FROM " + quoteIdent(parent) + " p WHERE " + strings.Join(match, " AND ") + ")"
}

func crossTenantQuery(child, parent string, childCols, parentCols []string) string {
	match := []string{}
	for i := range childCols {
		match = append(match, "p."+quoteIdent(parentCols[i])+" = c."+quoteIdent(childCols[i]))
	}
	return "SELECT count(*) FROM " + quoteIdent(child) + " c JOIN " + quoteIdent(parent) + " p ON " + strings.Join(match, " AND ") +
		" WHERE c.company_id::text IS DISTINCT FROM p.company_id::text AND c.company_id::text <> '' AND p.company_id::text <> ''"
}

func contains(list []string, item string) bool {
	for _, x := range list {
		if x == item {
			return true
		}
	}
	return false
}

// verify re-checks every foreign key and CHECK constraint against the rows
// (validated or not), lists constraints still NOT VALID and invalid
// indexes, and checks tenant isolation: rows referencing another tenant's
// row, and tenant rows whose company does not exist. With head set it also
// requires every registered online index.
func verify(ctx context.Context, db *gorm.DB, head bool) (Invariants, error) {
	inv := Invariants{}
	db = db.WithContext(ctx)
	if e := db.Raw("SELECT COALESCE(max(version),0) FROM " + ledgerTable).Scan(&inv.Version).Error; e != nil {
		return inv, e
	}
	rows, e := constraints(db)
	if e != nil {
		return inv, e
	}
	companyColumn := map[string]bool{}
	tables, e := listTables(db)
	if e != nil {
		return inv, e
	}
	for _, table := range tables {
		companyColumn[table] = columnExists(db, table, "company_id")
	}
	count := func(table, rule, query string) {
		var n int64
		if e := db.Raw(query).Scan(&n).Error; e != nil {
			inv.Violations = append(inv.Violations, Violation{Table: table, Rule: rule, Rows: -1, Error: e.Error()})
			return
		}
		if n > 0 {
			inv.Violations = append(inv.Violations, Violation{Table: table, Rule: rule, Rows: n})
		}
	}
	for _, c := range rows {
		if !c.Validated {
			inv.NotValidated = append(inv.NotValidated, c.Child+"."+c.Name)
		}
		switch c.Kind {
		case "f":
			childCols, parentCols := strings.Split(c.ChildCols, ","), strings.Split(c.ParentCols, ",")
			inv.ForeignKeys++
			count(c.Child, "foreign key "+c.Name, fkViolationQuery(c.Child, c.Parent, childCols, parentCols))
			if companyColumn[c.Child] && companyColumn[c.Parent] && !contains(childCols, "company_id") {
				inv.TenantRules++
				count(c.Child, "same tenant as "+c.Parent+" via "+c.Name, crossTenantQuery(c.Child, c.Parent, childCols, parentCols))
			}
		case "c":
			inv.Checks++
			count(c.Child, "check "+c.Name, "SELECT count(*) FROM "+quoteIdent(c.Child)+" WHERE NOT "+checkExpression(c.Definition))
		}
	}
	// T052 (migration 101): the foreign keys from messages.sender_id and
	// communication_media.user_id to memberships became the triggers
	// messages_author_exists and communication_media_author_exists, which the
	// constraint loop above does not see and a restore does not re-check.
	// These are the orphan queries of docs/connect-2.0/runbooks/EXTERNAL_CHANNELS.md.
	if tableExists(db, "connect_external_guests") {
		inv.TenantRules += 2
		count("messages", "author exists (trigger messages_author_exists)", externalOrphanMessages)
		count("communication_media", "author exists (trigger communication_media_author_exists)", externalOrphanMedia)
	}
	if companyColumn["companies"] || tableExists(db, "companies") {
		for _, table := range tables {
			if table == "companies" || !companyColumn[table] {
				continue
			}
			inv.TenantRules++
			count(table, "company exists", "SELECT count(*) FROM "+quoteIdent(table)+" t WHERE t.company_id IS NOT NULL AND t.company_id::text <> '' AND NOT EXISTS (SELECT 1 FROM companies c WHERE c.id::text = t.company_id::text)")
		}
	}
	if e := db.Raw(`SELECT c.relname FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
WHERE c.relnamespace = current_schema()::regnamespace AND NOT (i.indisvalid AND i.indisready) ORDER BY 1`).Scan(&inv.InvalidIndexes).Error; e != nil {
		return inv, e
	}
	if head {
		state, e := migrations.OnlineIndexState(ctx, db)
		if e != nil {
			return inv, e
		}
		for _, index := range migrations.OnlineIndexes {
			if index.Version <= inv.Version && !state[index.Name] {
				inv.OnlineIndexesMissing = append(inv.OnlineIndexesMissing, index.Name)
			}
		}
	}
	inv.Pass = len(inv.Violations) == 0 && len(inv.InvalidIndexes) == 0 && len(inv.OnlineIndexesMissing) == 0 && (!head || len(inv.NotValidated) == 0)
	return inv, nil
}

// The orphan queries of the external channels runbook (T052), verbatim; a
// test keeps them equal to the runbook's.
const (
	externalOrphanMessages = `SELECT count(*) FROM messages x
WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.company_id = x.company_id AND m.user_id = x.sender_id)
  AND NOT EXISTS (SELECT 1 FROM connect_external_guests g WHERE g.id = x.sender_id AND g.company_id = x.company_id AND g.conversation_id = x.conversation_id);`
	externalOrphanMedia = `SELECT count(*) FROM communication_media x
WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.company_id = x.company_id AND m.user_id = x.user_id)
  AND NOT EXISTS (SELECT 1 FROM connect_external_guests g WHERE g.id = x.user_id AND g.company_id = x.company_id AND g.conversation_id = x.conversation_id);`
)
