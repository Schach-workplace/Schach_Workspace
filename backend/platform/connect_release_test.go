package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T056: release cohort gate, operator surface, SLO thresholds and auto-halt.

type releaseFix struct {
	s                      *Server
	opC, adminC, memberC   *http.Cookie
	eveC                   *http.Cookie
	cid, otherCID, adminID string
}

const releaseRoot = "/api/platform/connect-release"

func newReleaseFix(t *testing.T) *releaseFix {
	t.Helper()
	s, _ := testServer(t)
	s.opts.Release = ReleaseOptions{Enforce: true, MinSoak: time.Nanosecond}
	f := &releaseFix{s: s}
	f.opC = login(t, s, "founder@example.com")
	f.cid = firstCompany(t, s, f.opC)
	f.adminID = addPerson(t, s, f.opC, f.cid, "admin@example.com", "admin")
	addPerson(t, s, f.opC, f.cid, "member@example.com", "member")
	f.adminC, f.memberC = login(t, s, "admin@example.com"), login(t, s, "member@example.com")
	st, other, w := req(t, s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.opC)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	f.otherCID = other["id"].(string)
	addPerson(t, s, f.opC, f.otherCID, "eve@example.com", "member")
	f.eveC = login(t, s, "eve@example.com")
	return f
}

func (f *releaseFix) state(t *testing.T) map[string]any {
	t.Helper()
	st, b, w := req(t, f.s, "GET", releaseRoot, nil, f.opC)
	if st != 200 {
		t.Fatalf("release state %d %s", st, w.Body.String())
	}
	return b
}

func (f *releaseFix) version(t *testing.T) int64 {
	return int64(f.state(t)["version"].(float64))
}

func (f *releaseFix) capability(t *testing.T, cid string, c *http.Cookie) map[string]any {
	t.Helper()
	st, b, w := req(t, f.s, "GET", "/api/companies/"+cid+"/connect/v2/capabilities", nil, c)
	if st != 200 {
		t.Fatalf("capabilities %d %s", st, w.Body.String())
	}
	release, ok := b["release"].(map[string]any)
	if !ok {
		t.Fatalf("capabilities lack release: %v", b)
	}
	return release
}

func (f *releaseFix) allow(t *testing.T, cid, mode string) (int, map[string]any) {
	t.Helper()
	st, b, _ := req(t, f.s, "PUT", releaseRoot+"/tenants/"+cid, map[string]any{"expectedVersion": f.version(t), "mode": mode, "reviewRef": "REL-1 test tenant"}, f.opC)
	return st, b
}

func (f *releaseFix) setPercentage(t *testing.T, p int) (int, map[string]any) {
	t.Helper()
	st, b, _ := req(t, f.s, "PUT", releaseRoot, map[string]any{"expectedVersion": f.version(t), "percentage": p, "reviewRef": "REL-2 release review"}, f.opC)
	return st, b
}

func releaseAudits(t *testing.T, s *Server) []ConnectReleaseAudit {
	t.Helper()
	var rows []ConnectReleaseAudit
	if e := s.db.Order("created_at, id").Find(&rows).Error; e != nil {
		t.Fatal(e)
	}
	return rows
}

// feedHealthy records synthetic traffic that meets every threshold, enough
// samples for the expansion window.
func feedHealthy(s *Server, at time.Time) {
	for i := 0; i < 1200; i++ {
		s.release.observeAt(at, RequestMetric{Endpoint: "GET /api/companies/{cid}/workspace", Status: 200, Duration: 20 * time.Millisecond})
	}
	for i := 0; i < 250; i++ {
		s.release.observeAt(at, RequestMetric{Endpoint: "POST /api/companies/{cid}/conversations/{id}/messages", Status: 200, Duration: 40 * time.Millisecond})
		s.release.observeAt(at, RequestMetric{Endpoint: "POST /api/companies/{cid}/calls/{call}/token", Status: 200, Duration: 90 * time.Millisecond})
		s.release.observeAt(at, RequestMetric{Endpoint: "GET /api/companies/{cid}/connect/v2/search/messages", Status: 200, Duration: 120 * time.Millisecond})
	}
}

func TestReleaseBucketIsStableAndMonotonic(t *testing.T) {
	if releaseBucket(releaseCohortConnect2, "cmp_a") != releaseBucket(releaseCohortConnect2, "cmp_a") {
		t.Fatal("bucket is not deterministic")
	}
	in := map[int]int{}
	for i := 0; i < 4000; i++ {
		b := releaseBucket(releaseCohortConnect2, fmt.Sprintf("cmp_%04d", i))
		if b < 0 || b >= 10000 {
			t.Fatalf("bucket out of range: %d", b)
		}
		for _, p := range releaseLadder {
			if releaseInPercentage(b, p) {
				in[p]++
				// Monotonic: in at p means in at every larger step.
				for _, q := range releaseLadder {
					if q > p && !releaseInPercentage(b, q) {
						t.Fatalf("tenant in at %d%% but not at %d%%", p, q)
					}
				}
			}
		}
	}
	if in[0] != 0 || in[100] != 4000 {
		t.Fatalf("0%%/100%% wrong: %v", in)
	}
	if in[5] < 120 || in[5] > 290 || in[25] < 850 || in[25] > 1150 {
		t.Fatalf("percentages not near their share: %v", in)
	}
}

func TestReleaseGateFailsClosed(t *testing.T) {
	f := newReleaseFix(t)
	// Unconfigured: nobody is in the cohort.
	if r := f.capability(t, f.cid, f.memberC); r["enabled"] != false || r["enforced"] != true || r["cohort"] != releaseCohortConnect2 {
		t.Fatalf("unconfigured cohort not closed: %v", r)
	}
	if st, _ := f.allow(t, f.cid, "allow"); st != 200 {
		t.Fatalf("allow test tenant %d", st)
	}
	if r := f.capability(t, f.cid, f.memberC); r["enabled"] != true {
		t.Fatalf("allow-listed tenant not enabled: %v", r)
	}
	if r := f.capability(t, f.otherCID, f.eveC); r["enabled"] != false {
		t.Fatalf("other tenant enabled: %v", r)
	}
	// An evaluation error keeps the old behaviour.
	if e := f.s.db.Exec("ALTER TABLE connect_release_cohorts RENAME TO connect_release_cohorts_gone").Error; e != nil {
		t.Fatal(e)
	}
	if r := f.capability(t, f.cid, f.memberC); r["enabled"] != false {
		t.Fatalf("evaluation error did not fail closed: %v", r)
	}
	if e := f.s.db.Exec("ALTER TABLE connect_release_cohorts_gone RENAME TO connect_release_cohorts").Error; e != nil {
		t.Fatal(e)
	}
	// The kill switch wins over the allow list.
	st, _, w := req(t, f.s, "POST", releaseRoot+"/kill-switch", map[string]any{"engaged": true, "reason": "INC-1 data loss suspected"}, f.opC)
	if st != 200 {
		t.Fatalf("kill %d %s", st, w.Body.String())
	}
	if r := f.capability(t, f.cid, f.memberC); r["enabled"] != false {
		t.Fatalf("kill switch ignored: %v", r)
	}
}

func TestReleaseCapabilityIsAdditiveWhenNotEnforced(t *testing.T) {
	s, c, cid, _, _, mc := conversationFixture(t)
	_ = c
	st, b, _ := req(t, s, "GET", "/api/companies/"+cid+"/connect/v2/capabilities", nil, mc)
	if st != 200 {
		t.Fatal(st)
	}
	// Existing fields are unchanged.
	if b["scheduledSend"] != true || b["forwarding"] != true || b["offlineStorage"] != "device" {
		t.Fatalf("existing capabilities changed: %v", b)
	}
	r := b["release"].(map[string]any)
	if r["enabled"] != true || r["enforced"] != false {
		t.Fatalf("unenforced gate must keep current behaviour: %v", r)
	}
}

func TestReleaseGatesRealtimeV2PerTenant(t *testing.T) {
	f := newReleaseFix(t)
	server := httptest.NewServer(f.s)
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = f.s.DrainRealtime(ctx)
		server.Close()
	}()
	ctx := t.Context()
	if _, resp, e := dialV2(t, ctx, server, f.cid, f.memberC); e == nil || resp == nil || resp.StatusCode != 404 {
		t.Fatalf("tenant outside the cohort reached v2: %v %v", e, resp)
	}
	// The clients' probe (a plain GET) sees the same 404, which is what makes
	// them fall back to the v1 stream.
	if st, _, _ := req(t, f.s, "GET", "/api/companies/"+f.cid+"/connect/v2/stream", nil, f.memberC); st != 404 {
		t.Fatalf("probe outside the cohort: %d", st)
	}
	// Outsiders keep the uniform 404 (membership is checked first).
	if _, resp, e := dialV2(t, ctx, server, f.cid, f.eveC); e == nil || resp == nil || resp.StatusCode != 404 {
		t.Fatalf("outsider: %v %v", e, resp)
	}
	if st, _ := f.allow(t, f.cid, "allow"); st != 200 {
		t.Fatal(st)
	}
	c := mustDialV2(t, ctx, server, f.cid, f.memberC)
	// Engaging the kill switch drains the tenant's open sockets.
	st, _, w := req(t, f.s, "POST", releaseRoot+"/kill-switch", map[string]any{"engaged": true, "reason": "INC-2 RTC incident"}, f.opC)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	c.waitClosed(5 * time.Second)
	if _, resp, e := dialV2(t, ctx, server, f.cid, f.memberC); e == nil || resp == nil || resp.StatusCode != 404 {
		t.Fatalf("killed cohort reached v2: %v %v", e, resp)
	}
}

func TestReleaseAdminIsOperatorOnlyAndAudited(t *testing.T) {
	f := newReleaseFix(t)
	probes := []struct {
		method, path string
		body         any
	}{
		{"GET", releaseRoot, nil},
		{"PUT", releaseRoot, map[string]any{"expectedVersion": 0, "percentage": 5, "reviewRef": "x"}},
		{"PUT", releaseRoot + "/tenants/" + f.cid, map[string]any{"expectedVersion": 0, "mode": "allow", "reviewRef": "x"}},
		{"PUT", releaseRoot + "/tenants/" + f.otherCID, map[string]any{"expectedVersion": 0, "mode": "allow", "reviewRef": "x"}},
		{"POST", releaseRoot + "/kill-switch", map[string]any{"engaged": true, "reason": "x"}},
		{"POST", releaseRoot + "/expansion-freeze", map[string]any{"frozen": true, "reason": "x"}},
		{"POST", releaseRoot + "/evaluate", map[string]any{}},
	}
	// Company leadership (admin) of the tenant, a member, a member of another
	// tenant and an anonymous caller are all refused.
	for _, who := range []*http.Cookie{f.adminC, f.memberC, f.eveC, nil} {
		for _, p := range probes {
			if st, _, _ := req(t, f.s, p.method, p.path, p.body, who); st == 200 || st < 400 {
				t.Fatalf("%s %s allowed (%d) for a non-operator", p.method, p.path, st)
			}
		}
	}
	if n := len(releaseAudits(t, f.s)); n != 0 {
		t.Fatalf("denied calls wrote %d audit rows", n)
	}
	// Validation and optimistic concurrency.
	if st, _, _ := req(t, f.s, "PUT", releaseRoot+"/tenants/"+f.cid, map[string]any{"expectedVersion": 0, "mode": "allow", "reviewRef": " "}, f.opC); st != 422 {
		t.Fatalf("missing review reference: %d", st)
	}
	if st, _, _ := req(t, f.s, "PUT", releaseRoot+"/tenants/cmp_missing", map[string]any{"expectedVersion": 0, "mode": "allow", "reviewRef": "x"}, f.opC); st != 404 {
		t.Fatalf("unknown tenant: %d", st)
	}
	if st, _, _ := req(t, f.s, "PUT", releaseRoot+"/tenants/"+f.cid, map[string]any{"expectedVersion": 7, "mode": "allow", "reviewRef": "x"}, f.opC); st != 409 {
		t.Fatalf("stale version: %d", st)
	}
	if st, _ := f.allow(t, f.cid, "allow"); st != 200 {
		t.Fatal(st)
	}
	audits := releaseAudits(t, f.s)
	if len(audits) != 1 || audits[0].Action != "connect:release_tenant_changed" || audits[0].Actor != me(t, f.s, f.opC) || !strings.Contains(audits[0].Detail, "REL-1 test tenant") || !strings.Contains(audits[0].Detail, f.cid) {
		t.Fatalf("audit: %+v", audits)
	}
	state := f.state(t)
	if state["configured"] != true || state["enforced"] != true || len(state["tenants"].([]any)) != 1 || len(state["audit"].([]any)) != 1 {
		t.Fatalf("state: %v", state)
	}
}

func TestReleaseExpansionLadderAndGuards(t *testing.T) {
	f := newReleaseFix(t)
	now := time.Now()
	// Percentages start only after a test tenant.
	if st, b := f.setPercentage(t, 5); st != 409 || !strings.Contains(fmt.Sprint(b), "test tenant") {
		t.Fatalf("percentage before a test tenant: %d %v", st, b)
	}
	// The first test tenant needs no SLO history.
	if st, b := f.allow(t, f.cid, "allow"); st != 200 {
		t.Fatalf("first test tenant: %d %v", st, b)
	}
	// Without SLO evidence expansion is blocked (no data is not a pass).
	if st, b := f.setPercentage(t, 5); st != 409 || !strings.Contains(fmt.Sprint(b), "insufficient") {
		t.Fatalf("expansion without evidence: %d %v", st, b)
	}
	feedHealthy(f.s, now)
	// Skipping a ladder step is refused.
	if st, _ := f.setPercentage(t, 25); st != 422 {
		t.Fatalf("skipped a step: %d", st)
	}
	if st, _ := f.setPercentage(t, 7); st != 422 {
		t.Fatalf("off-ladder value: %d", st)
	}
	if st, b := f.setPercentage(t, 5); st != 200 {
		t.Fatalf("5%%: %d %v", st, b)
	}
	// The soak period is enforced between expansions.
	f.s.opts.Release.MinSoak = time.Hour
	if st, b := f.setPercentage(t, 25); st != 409 || !strings.Contains(fmt.Sprint(b), "soak") {
		t.Fatalf("soak ignored: %d %v", st, b)
	}
	f.s.opts.Release.MinSoak = time.Nanosecond
	// A freeze blocks expansion; contraction is always possible.
	if st, _, _ := req(t, f.s, "POST", releaseRoot+"/expansion-freeze", map[string]any{"frozen": true, "reason": "REL-3 review open"}, f.opC); st != 200 {
		t.Fatal(st)
	}
	if st, _ := f.setPercentage(t, 25); st != 409 {
		t.Fatalf("frozen expansion: %d", st)
	}
	if st, _ := f.allow(t, f.otherCID, "allow"); st != 409 {
		t.Fatalf("frozen allow-list addition: %d", st)
	}
	if st, _, _ := req(t, f.s, "POST", releaseRoot+"/expansion-freeze", map[string]any{"frozen": false, "reason": "REL-3 closed"}, f.opC); st != 200 {
		t.Fatal(st)
	}
	if st, b := f.setPercentage(t, 25); st != 200 {
		t.Fatalf("25%%: %d %v", st, b)
	}
	// Kill switch: expansion refused, contraction allowed, release needs reconcile.
	if st, _, _ := req(t, f.s, "POST", releaseRoot+"/kill-switch", map[string]any{"engaged": true, "reason": "INC-3 auth incident"}, f.opC); st != 200 {
		t.Fatal(st)
	}
	if st, _ := f.setPercentage(t, 100); st != 409 {
		t.Fatalf("expansion while killed: %d", st)
	}
	if st, b := f.setPercentage(t, 5); st != 200 {
		t.Fatalf("contraction while killed: %d %v", st, b)
	}
	if st, _, _ := req(t, f.s, "POST", releaseRoot+"/kill-switch", map[string]any{"engaged": false, "reason": "INC-3 resolved"}, f.opC); st != 409 {
		t.Fatalf("release without reconcile: %d", st)
	}
	if st, _, w := req(t, f.s, "POST", releaseRoot+"/kill-switch", map[string]any{"engaged": false, "reason": "INC-3 resolved", "reconciled": true}, f.opC); st != 200 {
		t.Fatalf("release: %d %s", st, w.Body.String())
	}
	// A deny entry removes a tenant even inside the percentage.
	if st, _ := f.allow(t, f.cid, "deny"); st != 200 {
		t.Fatal(st)
	}
	if r := f.capability(t, f.cid, f.memberC); r["enabled"] != false {
		t.Fatalf("denied tenant enabled: %v", r)
	}
	actions := []string{}
	for _, a := range releaseAudits(t, f.s) {
		actions = append(actions, a.Action)
	}
	want := "connect:release_tenant_changed,connect:release_percentage_changed,connect:release_expansion_freeze,connect:release_expansion_freeze,connect:release_percentage_changed,connect:release_kill_switch,connect:release_percentage_changed,connect:release_kill_switch,connect:release_tenant_changed"
	if strings.Join(actions, ",") != want {
		t.Fatalf("audit trail:\n%s\nwant\n%s", strings.Join(actions, ","), want)
	}
}

// The very first writes have no row to lock: a kill switch racing the first
// allow-list entry must not be overwritten by it.
func TestReleaseFirstWritesDoNotLoseTheKillSwitch(t *testing.T) {
	f := newReleaseFix(t)
	for round := 0; round < 10; round++ {
		for _, table := range []string{"connect_release_tenants", "connect_release_audits", "connect_release_cohorts"} {
			if e := f.s.db.Exec("DELETE FROM " + table).Error; e != nil {
				t.Fatal(e)
			}
		}
		var wg sync.WaitGroup
		var killed, allowed int
		wg.Add(2)
		go func() {
			defer wg.Done()
			killed, _, _ = req(t, f.s, "POST", releaseRoot+"/kill-switch", map[string]any{"engaged": true, "reason": "INC race"}, f.opC)
		}()
		go func() {
			defer wg.Done()
			allowed, _, _ = req(t, f.s, "PUT", releaseRoot+"/tenants/"+f.cid, map[string]any{"expectedVersion": 0, "mode": "allow", "reviewRef": "REL race"}, f.opC)
		}()
		wg.Wait()
		if killed != 200 || (allowed != 200 && allowed != 409) {
			t.Fatalf("round %d: kill %d allow %d", round, killed, allowed)
		}
		if f.state(t)["killed"] != true {
			t.Fatalf("round %d: the kill switch was lost (allow %d)", round, allowed)
		}
	}
}

func TestReleasePercentageSelectsTenantsByStableHash(t *testing.T) {
	f := newReleaseFix(t)
	if st, _ := f.allow(t, f.cid, "allow"); st != 200 {
		t.Fatal(st)
	}
	feedHealthy(f.s, time.Now())
	for _, p := range []int{5, 25, 100} {
		if st, b := f.setPercentage(t, p); st != 200 {
			t.Fatalf("%d%%: %d %v", p, st, b)
		}
		want := releaseInPercentage(releaseBucket(releaseCohortConnect2, f.otherCID), p)
		if r := f.capability(t, f.otherCID, f.eveC); r["enabled"] != want {
			t.Fatalf("%d%%: tenant B enabled=%v want %v", p, r["enabled"], want)
		}
	}
}

func TestReleaseSLOEvaluationSynthetic(t *testing.T) {
	th := releaseThresholdConfig()
	healthy := func() releaseSnapshot {
		m := newReleaseMonitor(th)
		now := time.Now()
		for i := 0; i < 2000; i++ {
			m.observeAt(now, RequestMetric{Endpoint: "GET /api/x", Status: 200, Duration: 10 * time.Millisecond})
		}
		for i := 0; i < 300; i++ {
			m.observeAt(now, RequestMetric{Endpoint: "POST /api/companies/{cid}/conversations/{id}/messages", Status: 201, Duration: 50 * time.Millisecond})
			m.observeAt(now, RequestMetric{Endpoint: "POST /api/companies/{cid}/conversations/{id}/calls", Status: 200, Duration: 50 * time.Millisecond})
		}
		snap := m.snapshot(now, time.Hour)
		snap.Gauges["outbox_oldest_pending_seconds"] = 2
		return snap
	}
	if ev := evaluateReleaseSLO(th, healthy(), false); ev.Status != releaseHealthy {
		t.Fatalf("healthy: %+v", ev)
	}
	cases := []struct {
		name   string
		mutate func(*releaseSnapshot)
		status string
		rule   string
	}{
		{"error rate warning", func(s *releaseSnapshot) {
			c := s.Classes["api"]
			c.ServerErr += 30
			c.Total += 30
			s.Classes["api"] = c
		}, releaseWarning, "api_error_rate"},
		{"error rate critical", func(s *releaseSnapshot) {
			c := s.Classes["api"]
			c.ServerErr += 300
			c.Total += 300
			s.Classes["api"] = c
		}, releaseCritical, "api_error_rate"},
		{"send p95", func(s *releaseSnapshot) {
			c := s.Classes["send"]
			c.Hist = [releaseHistBins]int64{}
			c.Hist[releaseBin(400)] = c.Total
			s.Classes["send"] = c
		}, releaseWarning, "send_commit_p95_ms"},
		{"send p99", func(s *releaseSnapshot) {
			c := s.Classes["send"]
			c.Hist[releaseBin(2000)] += 10
			c.Hist[releaseBin(50)] -= 10
			s.Classes["send"] = c
		}, releaseWarning, "send_commit_p99_ms"},
		{"call setup critical", func(s *releaseSnapshot) {
			c := s.Classes["call_setup"]
			c.Success -= 30
			c.ServerErr += 30
			s.Classes["call_setup"] = c
		}, releaseCritical, "call_setup_success"},
		{"call setup warning", func(s *releaseSnapshot) {
			c := s.Classes["call_setup"]
			c.Success -= 6
			c.ServerErr += 6
			s.Classes["call_setup"] = c
		}, releaseWarning, "call_setup_success"},
		{"delivery critical", func(s *releaseSnapshot) {
			c := s.Classes["send"]
			c.Success -= 9
			c.ServerErr += 9
			s.Classes["send"] = c
		}, releaseCritical, "message_delivery_success"},
		{"outbox lag", func(s *releaseSnapshot) { s.Gauges["outbox_oldest_pending_seconds"] = 45 }, releaseWarning, "outbox_oldest_pending_s"},
		{"outbox stuck", func(s *releaseSnapshot) { s.Gauges["outbox_oldest_pending_seconds"] = 900 }, releaseCritical, "outbox_oldest_pending_s"},
		{"no call samples", func(s *releaseSnapshot) { delete(s.Classes, "call_setup") }, releaseInsufficient, "call_setup_success"},
		{"no gauge", func(s *releaseSnapshot) { delete(s.Gauges, "outbox_oldest_pending_seconds") }, releaseInsufficient, "outbox_oldest_pending_s"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			snap := healthy()
			c.mutate(&snap)
			ev := evaluateReleaseSLO(th, snap, false)
			if ev.Status != c.status {
				t.Fatalf("status %s want %s: %+v", ev.Status, c.status, ev.Findings)
			}
			found := false
			for _, finding := range ev.Findings {
				found = found || finding.Rule == c.rule
			}
			if !found {
				t.Fatalf("rule %s not reported: %+v", c.rule, ev.Findings)
			}
		})
	}
	// The halt window uses the smaller halt sample minimums: few samples
	// never trigger an automatic action.
	m := newReleaseMonitor(th)
	for i := 0; i < 5; i++ {
		m.observeAt(time.Now(), RequestMetric{Endpoint: "GET /api/x", Status: 500, Duration: time.Millisecond})
	}
	snap := m.snapshot(time.Now(), time.Hour)
	snap.Gauges["outbox_oldest_pending_seconds"] = 0
	if ev := evaluateReleaseSLO(th, snap, true); ev.Status == releaseCritical || ev.Status == releaseWarning {
		t.Fatalf("5 samples halted: %+v", ev)
	}
}

func TestReleaseMonitorWindowAndPercentiles(t *testing.T) {
	th := releaseThresholdConfig()
	m := newReleaseMonitor(th)
	now := time.Now()
	old := now.Add(-2 * time.Hour)
	m.observeAt(old, RequestMetric{Endpoint: "GET /api/x", Status: 500})
	for i := 0; i < 95; i++ {
		m.observeAt(now, RequestMetric{Endpoint: "POST /api/companies/{cid}/conversations/{id}/messages", Status: 200, Duration: 80 * time.Millisecond})
	}
	for i := 0; i < 5; i++ {
		m.observeAt(now, RequestMetric{Endpoint: "POST /api/companies/{cid}/conversations/{id}/messages", Status: 503, Duration: 900 * time.Millisecond})
	}
	// WebSocket upgrades are not request latency.
	m.observeAt(now, RequestMetric{Endpoint: "GET /api/companies/{cid}/connect/v2/stream", Status: 101, Duration: time.Hour})
	snap := m.snapshot(now, time.Hour)
	api, send := snap.Classes["api"], snap.Classes["send"]
	if api.Total != 100 || api.ServerErr != 5 || send.Total != 100 || send.Success != 95 {
		t.Fatalf("window counts: api %+v send %+v", api, send)
	}
	if p := send.percentileMs(0.95); p < 80 || p > 100 {
		t.Fatalf("p95 upper bound %v", p)
	}
	if p := send.percentileMs(0.99); p < 900 || p > 1000 {
		t.Fatalf("p99 upper bound %v", p)
	}
	// Old buckets are pruned beyond the expansion window.
	m.observeAt(now.Add(48*time.Hour), RequestMetric{Endpoint: "GET /api/x", Status: 200})
	m.mu.Lock()
	n := len(m.buckets)
	m.mu.Unlock()
	if n != 1 {
		t.Fatalf("%d buckets kept", n)
	}
}

func TestReleaseGuardAutoHaltsAndFreezes(t *testing.T) {
	f := newReleaseFix(t)
	if st, _ := f.allow(t, f.cid, "allow"); st != 200 {
		t.Fatal(st)
	}
	now := time.Now()
	// Warning: the send p95 is above 300 ms in the halt window.
	for i := 0; i < 120; i++ {
		f.s.release.observeAt(now, RequestMetric{Endpoint: "POST /api/companies/{cid}/conversations/{id}/messages", Status: 200, Duration: 600 * time.Millisecond})
	}
	ev, e := f.s.releaseGuardTick(t.Context(), now)
	if e != nil || ev.Status != releaseWarning {
		t.Fatalf("warning tick: %v %+v", e, ev)
	}
	state := f.state(t)
	if state["expansionFrozen"] != true || state["killed"] != false || !strings.Contains(state["freezeReason"].(string), "send_commit_p95_ms") {
		t.Fatalf("not frozen: %v", state)
	}
	// Clearing the freeze is refused while the breach persists.
	if st, _, _ := req(t, f.s, "POST", releaseRoot+"/expansion-freeze", map[string]any{"frozen": false, "reason": "try"}, f.opC); st != 409 {
		t.Fatalf("freeze cleared during a breach: %d", st)
	}
	// Critical: call setup success collapses.
	for i := 0; i < 40; i++ {
		f.s.release.observeAt(now, RequestMetric{Endpoint: "POST /api/companies/{cid}/calls/{call}/token", Status: 503, Duration: 10 * time.Millisecond})
	}
	ev, e = f.s.releaseGuardTick(t.Context(), now)
	if e != nil || ev.Status != releaseCritical {
		t.Fatalf("critical tick: %v %+v", e, ev)
	}
	state = f.state(t)
	if state["killed"] != true || !strings.Contains(state["killReason"].(string), "call_setup_success") {
		t.Fatalf("not halted: %v", state)
	}
	if r := f.capability(t, f.cid, f.memberC); r["enabled"] != false {
		t.Fatalf("auto-halt did not disable the cohort: %v", r)
	}
	// A second tick does not write another audit row.
	if _, e := f.s.releaseGuardTick(t.Context(), now); e != nil {
		t.Fatal(e)
	}
	system := 0
	for _, a := range releaseAudits(t, f.s) {
		if a.Actor == releaseSystemActor {
			system++
			if !strings.HasPrefix(a.Action, "connect:release_auto_") {
				t.Fatalf("system action %s", a.Action)
			}
		}
	}
	if system != 2 {
		t.Fatalf("%d system audit rows", system)
	}
	// Releasing the kill switch is refused while the critical breach persists.
	if st, _, _ := req(t, f.s, "POST", releaseRoot+"/kill-switch", map[string]any{"engaged": false, "reason": "x", "reconciled": true}, f.opC); st != 409 {
		t.Fatalf("kill released during a critical breach: %d", st)
	}
	// The operator endpoint runs the same evaluation.
	st, b, _ := req(t, f.s, "POST", releaseRoot+"/evaluate", map[string]any{}, f.opC)
	if st != 200 || b["halt"].(map[string]any)["status"] != releaseCritical {
		t.Fatalf("evaluate: %d %v", st, b)
	}
}

func TestReleaseGuardWithoutCohortDoesNothing(t *testing.T) {
	f := newReleaseFix(t)
	for i := 0; i < 400; i++ {
		f.s.release.observeAt(time.Now(), RequestMetric{Endpoint: "GET /api/x", Status: 500})
	}
	if _, e := f.s.releaseGuardTick(t.Context(), time.Now()); e != nil {
		t.Fatal(e)
	}
	var n int64
	f.s.db.Model(&ConnectReleaseCohort{}).Count(&n)
	if n != 0 || len(releaseAudits(t, f.s)) != 0 {
		t.Fatalf("guard created state for an unconfigured cohort: %d", n)
	}
}

// The alert rules are code: the plan targets reused from T053 must match.
func TestReleaseThresholdsMatchT053Targets(t *testing.T) {
	th := releaseThresholdConfig()
	byID := map[string]releaseRule{}
	for _, r := range th.Rules {
		if r.Source == "" || r.ID == "" {
			t.Fatalf("rule without id or source: %+v", r)
		}
		byID[r.ID] = r
	}
	check := func(id string, warn float64, minSamples int64) {
		r, ok := byID[id]
		if !ok || r.Warn != warn || r.MinSamples < minSamples {
			t.Fatalf("%s: %+v", id, r)
		}
	}
	check("send_commit_p95_ms", 300, 1)
	check("send_commit_p99_ms", 1000, 1)
	check("search_p95_ms", 750, 1)
	check("call_setup_success", 0.99, 200)
	check("outbox_oldest_pending_s", 30, 0)
	if th.Cohort != releaseCohortConnect2 || th.HaltWindowSeconds <= 0 || th.ExpansionWindowSeconds < 86400 {
		t.Fatalf("windows: %+v", th)
	}
	// Every classified endpoint is a registered route.
	s, _ := testServer(t)
	for class, endpoints := range th.Classes {
		for _, endpoint := range endpoints {
			if !s.routePatterns[endpoint] {
				t.Fatalf("class %s names unregistered route %q", class, endpoint)
			}
		}
	}
}

func TestConfigureReleaseFromEnvironment(t *testing.T) {
	for _, c := range []struct {
		env        string
		production bool
		enforce    bool
		fail       bool
	}{
		{"", false, false, false},
		{"", true, true, false},
		{"off", true, false, false},
		{"enforce", false, true, false},
		{"maybe", false, false, true},
	} {
		t.Setenv("CONNECT_RELEASE_GATE", c.env)
		options := Options{Production: c.production}
		e := configureRelease(&options)
		if (e != nil) != c.fail || (e == nil && options.Release.Enforce != c.enforce) {
			t.Fatalf("%+v: %v %+v", c, e, options.Release)
		}
	}
	t.Setenv("CONNECT_RELEASE_GATE", "")
	t.Setenv("CONNECT_RELEASE_MIN_SOAK", "nope")
	if e := configureRelease(&Options{}); e == nil {
		t.Fatal("bad soak accepted")
	}
	t.Setenv("CONNECT_RELEASE_MIN_SOAK", "36h")
	options := Options{}
	if e := configureRelease(&options); e != nil || options.Release.MinSoak != 36*time.Hour {
		t.Fatal(e, options.Release)
	}
}

// Migration 97 is mirrored byte for byte for Encore and declares every
// column the GORM models write.
func TestMigration97MirrorsAndCoversModels(t *testing.T) {
	up, e := os.ReadFile("../migrations/97_connect_release_cohorts.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"97_connect_release_cohorts.up.sql", "97_connect_release_cohorts.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	s, _ := testServer(t)
	for _, model := range []any{&ConnectReleaseCohort{}, &ConnectReleaseTenant{}, &ConnectReleaseAudit{}} {
		statement := &gorm.Statement{DB: s.db}
		if e := statement.Parse(model); e != nil {
			t.Fatal(e)
		}
		if !bytes.Contains(up, []byte("CREATE TABLE "+statement.Schema.Table+" (")) {
			t.Fatalf("table %s missing", statement.Schema.Table)
		}
		for _, field := range statement.Schema.Fields {
			if field.DBName != "" && !bytes.Contains(up, []byte("\n "+field.DBName+" ")) {
				t.Errorf("%s.%s is not created by migration 97", statement.Schema.Table, field.DBName)
			}
		}
	}
}

// The guard's evaluation is JSON-safe (no Inf/NaN reaches the operator API).
func TestReleaseEvaluationEncodes(t *testing.T) {
	th := releaseThresholdConfig()
	m := newReleaseMonitor(th)
	m.observeAt(time.Now(), RequestMetric{Endpoint: "POST /api/companies/{cid}/conversations/{id}/messages", Status: 200, Duration: time.Hour})
	ev := evaluateReleaseSLO(th, m.snapshot(time.Now(), time.Hour), false)
	if _, e := json.Marshal(ev); e != nil {
		t.Fatal(e)
	}
}
