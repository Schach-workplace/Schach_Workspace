package main

import (
	"strings"
	"testing"
	"time"
)

func TestSummaryLabelsEvidenceAndListsLossesAndPendingLab(t *testing.T) {
	r := &Result{
		Evidence: "LOCAL rehearsal", StartedAt: time.Now(), Baseline: 1, Head: 2, RollbackTo: 1, Pending: pendingLab,
		Steps: []Step{
			{Name: "upgrade: 1 -> 2", Status: "pass", DurationMS: 12},
			{Name: "rollback: 2 -> 1 with the down files", Status: "fail", DurationMS: 3, Details: map[string]any{"downs": []DownRun{{Version: 2, Name: "2_threads", LostRows: 4, LostValues: 7}, {Version: 1, Name: "1_quiet"}}}},
		},
		Classification: []DownClass{classifyDown(2, "2_threads.down.sql", "DROP TABLE threads;")},
		Recovery:       Recovery{RTOMS: 61000, RPOWindowMS: 1500, RowsLostTotal: 3, RowsLost: map[string]int64{"messages": 3}},
	}
	md := summaryMarkdown(r)
	for _, want := range []string{"FAILED", "> LOCAL rehearsal", "| 2 | rollback: 2 -> 1 with the down files | fail | 3ms |", "**1m1s**", "`messages` 3", "| `2_threads` | 4 | 7 |", "| 2 | `2_threads` | **loses data** | tables `threads` |", "sign-off pending"} {
		if !strings.Contains(md, want) {
			t.Fatalf("summary lacks %q:\n%s", want, md)
		}
	}
	if strings.Contains(md, "1_quiet") {
		t.Fatal("a down that destroyed nothing is listed as a loss")
	}
}
