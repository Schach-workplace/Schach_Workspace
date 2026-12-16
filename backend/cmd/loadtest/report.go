package main

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// Report is results.json. It never contains credentials, tokens or cookies.
type Report struct {
	Started   time.Time        `json:"started"`
	Finished  time.Time        `json:"finished"`
	EnvClass  string           `json:"environmentClass"`
	Tier      string           `json:"tier"`
	BaseHost  string           `json:"targetHost"`
	RunID     string           `json:"runId"`
	Go        string           `json:"harnessGo"`
	CPUs      int              `json:"harnessCPUs"`
	Overall   string           `json:"overall"`
	Scenarios []ScenarioResult `json:"scenarios"`
}

func hostOnly(raw string) string {
	if u, e := url.Parse(raw); e == nil && u.Host != "" {
		return u.Host
	}
	return "unknown"
}

// overall is fail if any scenario failed, error if any errored, otherwise pass.
// Skipped scenarios never count as a pass: they are listed as skipped.
func (r Report) overall() string {
	out, ran := "pass", 0
	for _, s := range r.Scenarios {
		switch s.Status {
		case "fail":
			return "fail"
		case "error":
			out = "error"
		case "pass":
			ran++
		}
	}
	if ran == 0 && out == "pass" {
		return "no-data"
	}
	return out
}

func (r Report) Write(dir string) error {
	if e := os.MkdirAll(dir, 0o755); e != nil {
		return e
	}
	b, e := json.MarshalIndent(r, "", "  ")
	if e != nil {
		return e
	}
	if e := os.WriteFile(filepath.Join(dir, "results.json"), b, 0o644); e != nil {
		return e
	}
	return os.WriteFile(filepath.Join(dir, "summary.md"), []byte(r.Markdown()), 0o644)
}

func (r Report) Markdown() string {
	var b strings.Builder
	fmt.Fprintf(&b, "# Connect 2.0 scale and reliability run\n\n")
	if r.EnvClass != "lab" {
		fmt.Fprintf(&b, "> **LOCAL SMOKE RUN. NOT EVIDENCE OF THE TARGETS.** It runs a small load on a developer machine against a throwaway server. A pass here means the harness works, nothing more. Target-scale evidence is Pending lab.\n\n")
	}
	fmt.Fprintf(&b, "- Run: `%s`, tier `%s`, environment class `%s`\n- Target: `%s`\n- Harness: %s on %d CPUs\n- Started %s, finished %s\n- Overall: **%s**\n\n",
		r.RunID, r.Tier, r.EnvClass, r.BaseHost, r.Go, r.CPUs, r.Started.Format(time.RFC3339), r.Finished.Format(time.RFC3339), r.Overall)
	fmt.Fprintf(&b, "| Scenario | Status | Duration | Note |\n|---|---|---|---|\n")
	for _, s := range r.Scenarios {
		fmt.Fprintf(&b, "| %s | %s | %.0fs | %s |\n", s.Name, s.Status, s.DurationSec, strings.ReplaceAll(s.Reason, "|", "/"))
	}
	for _, s := range r.Scenarios {
		if s.Status == "skipped" {
			continue
		}
		fmt.Fprintf(&b, "\n## %s (%s)\n\n", s.Name, s.Status)
		if s.Reason != "" {
			fmt.Fprintf(&b, "%s\n\n", s.Reason)
		}
		if len(s.SLOs) > 0 {
			fmt.Fprintf(&b, "| Target | p95 limit | p99 limit | Measured p95 | Measured p99 | Error rate | Samples | Met |\n|---|---|---|---|---|---|---|---|\n")
			for _, o := range s.SLOs {
				fmt.Fprintf(&b, "| %s (%s) | %s | %s | %.1f ms | %.1f ms | %.4f | %d | %v |\n", o.Name, o.Condition, limit(o.P95MaxMs), limit(o.P99MaxMs), o.P95Ms, o.P99Ms, o.ErrRate, o.Samples, yes(o))
			}
			b.WriteString("\n")
		}
		if len(s.Metrics) > 0 {
			fmt.Fprintf(&b, "| Metric | n | errors | p50 ms | p95 ms | p99 ms | max ms |\n|---|---|---|---|---|---|---|\n")
			keys := make([]string, 0, len(s.Metrics))
			for k := range s.Metrics {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			for _, k := range keys {
				m := s.Metrics[k]
				fmt.Fprintf(&b, "| %s | %d | %d | %.1f | %.1f | %.1f | %.1f |\n", k, m.Count, m.Errors, m.P50Ms, m.P95Ms, m.P99Ms, m.MaxMs)
			}
			b.WriteString("\n")
		}
		if len(s.Counters) > 0 {
			keys := make([]string, 0, len(s.Counters))
			for k := range s.Counters {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			b.WriteString("Counters: ")
			for i, k := range keys {
				if i > 0 {
					b.WriteString(", ")
				}
				fmt.Fprintf(&b, "`%s`=%d", k, s.Counters[k])
			}
			b.WriteString("\n\n")
		}
		for _, n := range s.Notes {
			fmt.Fprintf(&b, "- %s\n", n)
		}
	}
	return b.String()
}

func limit(v float64) string {
	if v <= 0 {
		return "n/a"
	}
	return fmt.Sprintf("%.0f ms", v)
}

func yes(o SLOResult) string {
	switch {
	case o.Informational && o.Met:
		return "yes (informational: " + o.Why + ")"
	case o.Informational:
		return "n/a, informational: " + o.Why + " (" + strings.Join(o.Failures, ", ") + ")"
	case o.Met:
		return "yes"
	}
	return "NO (" + strings.Join(o.Failures, ", ") + ")"
}
