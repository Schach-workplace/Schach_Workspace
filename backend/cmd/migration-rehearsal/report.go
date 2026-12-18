package main

import (
	"fmt"
	"io/fs"
	"sort"
	"strings"
	"testing/fstest"
	"time"
)

// overlay copies fsys and applies changes (nil deletes a file).
func overlay(fsys fs.FS, changes map[string][]byte) (fs.FS, error) {
	out := fstest.MapFS{}
	entries, e := fs.ReadDir(fsys, ".")
	if e != nil {
		return nil, e
	}
	for _, entry := range entries {
		data, e := fs.ReadFile(fsys, entry.Name())
		if e != nil {
			return nil, e
		}
		out[entry.Name()] = &fstest.MapFile{Data: data}
	}
	for name, data := range changes {
		if data == nil {
			delete(out, name)
			continue
		}
		out[name] = &fstest.MapFile{Data: data}
	}
	return out, nil
}

func ms(n int64) string { return (time.Duration(n) * time.Millisecond).String() }

// summaryMarkdown renders summary.md from result.json's content.
func summaryMarkdown(r *Result) string {
	var b strings.Builder
	status := "PASSED"
	if !r.Pass {
		status = "FAILED"
	}
	fmt.Fprintf(&b, "# T055 migration, restore and rollback rehearsal: %s\n\n", status)
	fmt.Fprintf(&b, "> %s\n\n", r.Evidence)
	fmt.Fprintf(&b, "- Started: %s; duration %s\n", r.StartedAt.Format(time.RFC3339), ms(r.DurationMS))
	fmt.Fprintf(&b, "- Server: %s\n- pg_dump: %s; pg_restore: %s\n", r.Postgres, r.PgDump, r.PgRestore)
	fmt.Fprintf(&b, "- Migrations: baseline %d, head %d, rolled back to %d\n", r.Baseline, r.Head, r.RollbackTo)
	fmt.Fprintf(&b, "- Synthetic scale: %d companies (+1 written after the backup), %d users each, %d messages per conversation, %d media objects each, plus the demo seed\n", r.Scale.Companies, r.Scale.UsersPerCompany, r.Scale.Messages, r.Scale.MediaPerCompany)
	if r.Error != "" {
		fmt.Fprintf(&b, "- **Stopped:** %s\n", r.Error)
	}
	b.WriteString("\n## Steps\n\n| # | Step | Result | Time |\n|---|---|---|---|\n")
	for i, s := range r.Steps {
		result := s.Status
		if s.Error != "" {
			result += ": " + strings.ReplaceAll(s.Error, "|", "\\|")
		}
		fmt.Fprintf(&b, "| %d | %s | %s | %s |\n", i+1, s.Name, result, ms(s.DurationMS))
	}
	rc := r.Recovery
	b.WriteString("\n## Recovery measurements\n\n| Measure | Value |\n|---|---|\n")
	rows := [][2]string{
		{"Logical backup (pg_dump)", fmt.Sprintf("%s, %d bytes", ms(rc.BackupMS), rc.BackupBytes)},
		{"Object copy", fmt.Sprintf("%s, %d files, %d bytes", ms(rc.ObjectCopyMS), rc.ObjectFiles, rc.ObjectBytes)},
		{"Database restore (pg_restore)", ms(rc.RestoreMS)},
		{"Restore verification (exact)", ms(rc.RestoreVerifyMS)},
		{"Object restore", ms(rc.ObjectRestoreMS)},
		{"Roll forward to head (+online, backfill)", ms(rc.ForwardMS)},
		{"Object reconcile", ms(rc.ReconcileMS)},
		{"**RTO** (incident to verified, reconciled head)", "**" + ms(rc.RTOMS) + "**"},
		{"**RPO window** (backup completed to incident)", "**" + ms(rc.RPOWindowMS) + "**"},
		{"Rows written after the backup, absent from the restore", fmt.Sprintf("%d", rc.RowsLostTotal)},
	}
	for _, row := range rows {
		fmt.Fprintf(&b, "| %s | %s |\n", row[0], row[1])
	}
	if len(rc.RowsLost) > 0 {
		names := make([]string, 0, len(rc.RowsLost))
		for name := range rc.RowsLost {
			names = append(names, name)
		}
		sort.Strings(names)
		parts := []string{}
		for _, name := range names {
			parts = append(parts, fmt.Sprintf("`%s` %d", name, rc.RowsLost[name]))
		}
		fmt.Fprintf(&b, "\nLost since the backup, per table: %s.\n", strings.Join(parts, ", "))
	}
	for _, s := range r.Steps {
		details, ok := s.Details.(map[string]any)
		runs, ok2 := details["downs"].([]DownRun)
		if !ok || !ok2 || !strings.HasPrefix(s.Name, "rollback:") {
			continue
		}
		b.WriteString("\n## Measured down losses (rollback step)\n\n| Migration | Rows in dropped tables or rewritten | Column values dropped (not null, not default) |\n|---|---|---|\n")
		for _, run := range runs {
			if run.LostRows+run.LostValues == 0 {
				continue
			}
			fmt.Fprintf(&b, "| `%s` | %d | %d |\n", run.Name, run.LostRows, run.LostValues)
		}
	}
	fmt.Fprintf(&b, "\n## Point of no return (downs after the baseline)\n\n%s", classificationMarkdown(r.Classification, r.Baseline+1))
	b.WriteString("\n## Pending lab\n\n")
	for _, p := range r.Pending {
		fmt.Fprintf(&b, "- %s\n", p)
	}
	b.WriteString("\nDetails per step (invariants, comparisons, per-version timings, down losses, reconcile plans) are in result.json.\n")
	return b.String()
}
