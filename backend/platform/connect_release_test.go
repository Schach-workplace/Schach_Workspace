package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"

	"schach.local/workspace/backend/migrations"
)

// T056: release cohort gate, operator surface, SLO thresholds and auto-halt.

type releaseFix struct {
	s                    *Server
	opC, adminC, memberC *http.Cookie
	eveC                 *http.Cookie
	// otherCs are three people of tenant B (Eve first): a company counts
	// toward a kill only with failing people of its own.
	otherCs                []*http.Cookie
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
	f.otherCs = []*http.Cookie{f.eveC}
	for _, email := range []string{"fay@example.com", "gus@example.com"} {
		addPerson(t, s, f.opC, f.otherCID, email, "member")
		f.otherCs = append(f.otherCs, login(t, s, email))
	}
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

// feed records n synthetic events spread over a number of people.
func (f *releaseFix) feed(at time.Time, company, endpoint, class string, status int, took time.Duration, n, users int) {
	for i := 0; i < n; i++ {
		f.s.release.observeAt(at, releaseObservation{Endpoint: endpoint, Class: class, Status: status, Duration: took, Company: company, User: fmt.Sprintf("u%d", i%users)})
	}
}

// feedHealthy records traffic that meets every threshold, with enough samples
// for the expansion window.
func (f *releaseFix) feedHealthy(at time.Time) {
	f.feed(at, f.cid, "GET /api/companies/{cid}/workspace", "", 200, 20*time.Millisecond, 1200, 5)
	f.feed(at, f.cid, "POST /api/companies/{cid}/conversations/{id}/messages", "", 200, 40*time.Millisecond, 250, 5)
	f.feed(at, f.cid, "POST /api/companies/{cid}/calls/{call}/token", "", 200, 90*time.Millisecond, 250, 5)
	f.feed(at, f.cid, "GET /api/companies/{cid}/connect/v2/search/messages", "", 200, 120*time.Millisecond, 250, 5)
	f.feed(at, f.cid, "", releaseClassConnect, 200, 0, 250, 5)
}

// releaseBody releases the kill switch after reconciliation.
func (f *releaseFix) releaseBody(version int64) map[string]any {
	return map[string]any{"engaged": false, "reason": "INC resolved", "reconciled": true, "expectedVersion": version}
}

func (f *releaseFix) serve(t *testing.T) *httptest.Server {
	t.Helper()
	server := httptest.NewServer(f.s)
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = f.s.DrainRealtime(ctx)
		server.Close()
	})
	return server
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
	if r := f.capability(t, f.cid, f.memberC); r["enabled"] != false || r["realtimeV2"] != false || r["enforced"] != true || r["cohort"] != releaseCohortConnect2 {
		t.Fatalf("unconfigured cohort not closed: %v", r)
	}
	if st, _ := f.allow(t, f.cid, "allow"); st != 200 {
		t.Fatalf("allow test tenant %d", st)
	}
	if r := f.capability(t, f.cid, f.memberC); r["enabled"] != true || r["realtimeV2"] != true {
		t.Fatalf("allow-listed tenant not enabled: %v", r)
	}
	f.s.realtime.cfg.Disabled = true
	if r := f.capability(t, f.cid, f.memberC); r["enabled"] != true || r["realtimeV2"] != false {
		t.Fatalf("disabled stream must not disable other cohort features: %v", r)
	}
	f.s.realtime.cfg.Disabled = false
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
		{"PUT", releaseRoot + "/min-client", map[string]any{"expectedVersion": 0, "capability": 1, "reviewRef": "x"}},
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
	f.feedHealthy(now)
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
	if st, _, _ := req(t, f.s, "POST", releaseRoot+"/expansion-freeze", map[string]any{"frozen": false, "reason": "REL-3 closed", "expectedVersion": f.version(t)}, f.opC); st != 200 {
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
	if st, _, _ := req(t, f.s, "POST", releaseRoot+"/kill-switch", map[string]any{"engaged": false, "reason": "INC-3 resolved", "expectedVersion": f.version(t)}, f.opC); st != 409 {
		t.Fatalf("release without reconcile: %d", st)
	}
	if st, _, w := req(t, f.s, "POST", releaseRoot+"/kill-switch", f.releaseBody(f.version(t)), f.opC); st != 200 {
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
	f.feedHealthy(time.Now())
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
	healthy := releaseHealthySnapshot
	for _, halt := range []bool{true, false} {
		if ev := evaluateReleaseSLO(th, healthy(), halt); ev.Status != releaseHealthy {
			t.Fatalf("healthy (halt %v): %+v", halt, ev)
		}
	}
	fail, slow := releaseFail, releaseSlow
	stuck := func(age float64, companies ...string) func(*releaseSnapshot) {
		return func(s *releaseSnapshot) {
			for _, c := range companies {
				s.Stuck = append(s.Stuck, releaseStuckRoom{c, age})
			}
		}
	}
	onlyCompany := func(next func(*releaseSnapshot), class string) func(*releaseSnapshot) {
		return func(s *releaseSnapshot) {
			next(s)
			c := s.Tracks["v2"][class]
			c.Companies = 1
			s.Tracks["v2"][class] = c
		}
	}
	for _, c := range []struct {
		name, rule, status string
		mutate             func(*releaseSnapshot)
	}{
		{"error rate warning", "api_error_rate", releaseWarning, fail("api", 20, 5, 2)},
		{"error rate critical", "api_error_rate", releaseCritical, fail("api", 60, 6, 2)},
		{"one person", "api_error_rate", releaseNotice, fail("api", 900, 1, 1)},
		{"two people", "api_error_rate", releaseNotice, fail("api", 900, 2, 2)},
		{"one company of several", "api_error_rate", releaseWarning, fail("api", 900, 9, 1)},
		{"the only company with traffic", "api_error_rate", releaseWarning, onlyCompany(fail("api", 900, 9, 1), "api")},
		{"send p95 at the limit", "", releaseHealthy, slow("send", 50, 0, 9)},
		{"send p95", "send_commit_p95_ms", releaseWarning, slow("send", 51, 0, 9)},
		{"send p99", "send_commit_p99_ms", releaseWarning, slow("send", 20, 11, 9)},
		{"one slow person", "send_commit_p95_ms", releaseNotice, slow("send", 900, 0, 1)},
		{"delivery", "message_delivery_success", releaseCritical, fail("send", 11, 6, 2)},
		{"call setup warning", "call_setup_success", releaseWarning, fail("call_setup", 20, 4, 2)},
		{"call setup critical", "call_setup_success", releaseCritical, fail("call_setup", 60, 6, 2)},
		{"call setup critical seen in one company", "call_setup_success", releaseWarning, fail("call_setup", 60, 4, 2)},
		{"v2 sockets fail", "v2_connect_success", releaseCritical, fail("v2_connect", 110, 6, 2)},
		{"search", "search_p95_ms", releaseWarning, func(s *releaseSnapshot) {
			s.Tracks["v2"]["search"] = releaseClassStats{Success: 200, Slow1: 20, SlowUsers: 5, Companies: 2}
		}},
		{"one undeliverable event", "", releaseHealthy, stuck(90000, "a")},
		{"delivery late", "outbox_delayed_rooms", releaseWarning, stuck(45, "a", "a", "b")},
		{"delivery stuck in one company", "outbox_stuck_rooms", releaseWarning, stuck(400, "a", "a", "a", "a", "a")},
		{"delivery stuck", "outbox_stuck_rooms", releaseCritical, stuck(400, "a", "a", "a", "a", "b")},
		{"delivery stuck, one company in the cohort", "outbox_stuck_rooms", releaseWarning, func(s *releaseSnapshot) {
			s.Cohort = 1
			stuck(400, "a", "a", "a", "a", "a")(s)
		}},
		{"outbox unreadable", "outbox_stuck_rooms", releaseInsufficient, func(s *releaseSnapshot) { s.StuckKnown = false }},
		{"no calls", "call_setup_success", releaseInsufficient, func(s *releaseSnapshot) { delete(s.Tracks["v2"], "call_setup") }},
	} {
		t.Run(c.name, func(t *testing.T) {
			snap := healthy()
			c.mutate(&snap)
			ev := evaluateReleaseSLO(th, snap, true)
			if ev.Status != c.status || (c.rule != "" && !strings.Contains(ev.summary(), c.rule+" "+c.status)) {
				t.Fatalf("%s: %s", ev.Status, ev.summary())
			}
		})
	}
	// v1 trouble is reported, never acted on.
	snap := healthy()
	snap.Tracks["v1"]["api"] = releaseClassStats{ServerErr: 5000, FailingUsers: 50, FailingCompanies: 9, Companies: 9}
	if ev := evaluateReleaseSLO(th, snap, true); ev.Status != releaseHealthy || ev.Tracks["v1"]["api"].ServerErr != 5000 {
		t.Fatalf("v1: %+v", ev)
	}
}

// releaseHealthySnapshot: three cohort companies (a, b, c) with 1000 healthy
// samples per class in total, split 334/333/333.
func releaseHealthySnapshot() releaseSnapshot {
	classes := map[string]releaseClassStats{}
	per := map[string]map[string]releaseCompanyStats{}
	for _, class := range []string{"api", "send", "call_setup", "v2_connect"} {
		classes[class] = releaseClassStats{Success: 1000, Companies: 3}
		per[class] = map[string]releaseCompanyStats{"a": {Success: 334}, "b": {Success: 333}, "c": {Success: 333}}
	}
	return releaseSnapshot{Tracks: map[string]map[string]releaseClassStats{"v2": classes, "v1": {}}, PerCompany: map[string]map[string]map[string]releaseCompanyStats{"v2": per}, StuckKnown: true, Members: 500, Cohort: 3}
}

// releaseFail spreads failures and failing people evenly over the first
// companies (a, then b, then c); the totals carry the same numbers.
func releaseFail(class string, failures int64, users, companies int) func(*releaseSnapshot) {
	return func(s *releaseSnapshot) {
		c := s.Tracks["v2"][class]
		c.Success, c.ServerErr, c.FailingUsers, c.FailingCompanies = c.Success-failures, failures, users, companies
		s.Tracks["v2"][class] = c
		for i, id := range []string{"a", "b", "c"}[:companies] {
			pc := s.PerCompany["v2"][class][id]
			errs := failures / int64(companies)
			if i == 0 {
				errs += failures % int64(companies)
			}
			pc.Success, pc.ServerErr, pc.FailingUsers = max(0, pc.Success-errs), errs, users/companies
			s.PerCompany["v2"][class][id] = pc
		}
	}
}

// releaseSlow spreads slow requests and slow people evenly over a, b and c.
func releaseSlow(class string, slow1, slow2 int64, users int) func(*releaseSnapshot) {
	return func(s *releaseSnapshot) {
		c := s.Tracks["v2"][class]
		c.Slow1, c.Slow2, c.SlowUsers = slow1, slow2, users
		s.Tracks["v2"][class] = c
		for _, id := range []string{"a", "b", "c"} {
			pc := s.PerCompany["v2"][class][id]
			pc.Slow1, pc.Slow2, pc.SlowUsers = slow1/3, slow2/3, users/3
			s.PerCompany["v2"][class][id] = pc
		}
	}
}

// Review fix (integration): a company counts toward the two companies a kill
// needs only when it breaches the rule on its own; a single company that
// breaches under healthy ones freezes.
func TestReleaseCompaniesCountOnlyWhenTheyBreach(t *testing.T) {
	th := releaseThresholdConfig()
	eval := func(t *testing.T, mutate func(*releaseSnapshot)) releaseEvaluation {
		t.Helper()
		snap := releaseHealthySnapshot()
		mutate(&snap)
		return evaluateReleaseSLO(th, snap, true)
	}
	setCompany := func(class, id string, c releaseCompanyStats) func(*releaseSnapshot) {
		return func(s *releaseSnapshot) { s.PerCompany["v2"][class][id] = c }
	}
	total := func(class string, c releaseClassStats) func(*releaseSnapshot) {
		return func(s *releaseSnapshot) { s.Tracks["v2"][class] = c }
	}
	both := func(fs ...func(*releaseSnapshot)) func(*releaseSnapshot) {
		return func(s *releaseSnapshot) {
			for _, f := range fs {
				f(s)
			}
		}
	}
	t.Run("one company fails, one stray error elsewhere", func(t *testing.T) {
		// A: every call setup fails (334, 5 people); B: one 5xx among 333.
		ev := eval(t, both(
			setCompany("call_setup", "a", releaseCompanyStats{ServerErr: 334, FailingUsers: 5}),
			setCompany("call_setup", "b", releaseCompanyStats{Success: 332, ServerErr: 1, FailingUsers: 1}),
			total("call_setup", releaseClassStats{Success: 665, ServerErr: 335, Companies: 3, FailingCompanies: 2, FailingUsers: 6}),
		))
		if ev.Status != releaseWarning || !strings.Contains(ev.summary(), "call_setup_success warning") {
			t.Fatalf("a stray error made it a kill: %s (%s)", ev.Status, ev.summary())
		}
	})
	t.Run("two companies breach", func(t *testing.T) {
		ev := eval(t, both(
			setCompany("call_setup", "a", releaseCompanyStats{ServerErr: 334, FailingUsers: 5}),
			setCompany("call_setup", "b", releaseCompanyStats{Success: 300, ServerErr: 33, FailingUsers: 3}),
			total("call_setup", releaseClassStats{Success: 633, ServerErr: 367, Companies: 3, FailingCompanies: 2, FailingUsers: 8}),
		))
		if ev.Status != releaseCritical || !strings.Contains(ev.summary(), "call_setup_success critical") {
			t.Fatalf("two breaching companies: %s (%s)", ev.Status, ev.summary())
		}
	})
	t.Run("slow companies, no server errors", func(t *testing.T) {
		// The plan's latency rules have no critical level; give one a
		// critical level to show that slow companies, not 5xx companies,
		// carry its breadth.
		slowTh := th
		slowTh.Rules = append([]releaseRule(nil), th.Rules...)
		for i := range slowTh.Rules {
			if slowTh.Rules[i].ID == "send_commit_p95_ms" {
				slowTh.Rules[i].Critical = 0.2
			}
		}
		snap := releaseHealthySnapshot()
		releaseSlow("send", 900, 0, 9)(&snap)
		ev := evaluateReleaseSLO(slowTh, snap, true)
		if ev.Status != releaseCritical || !strings.Contains(ev.summary(), "send_commit_p95_ms critical") {
			t.Fatalf("slow companies: %s (%s)", ev.Status, ev.summary())
		}
		// The same with the real thresholds is a warning (no critical level).
		snap = releaseHealthySnapshot()
		releaseSlow("send", 900, 0, 9)(&snap)
		if ev := evaluateReleaseSLO(th, snap, true); ev.Status != releaseWarning {
			t.Fatalf("real latency rule: %s (%s)", ev.Status, ev.summary())
		}
	})
	t.Run("small failing company under a big healthy one", func(t *testing.T) {
		ev := eval(t, both(
			setCompany("call_setup", "a", releaseCompanyStats{Success: 10000}),
			setCompany("call_setup", "b", releaseCompanyStats{Success: 30, ServerErr: 30, FailingUsers: 3}),
			setCompany("call_setup", "c", releaseCompanyStats{}),
			total("call_setup", releaseClassStats{Success: 10030, ServerErr: 30, Companies: 2, FailingCompanies: 1, FailingUsers: 3}),
		))
		if ev.Status != releaseWarning || !strings.Contains(ev.summary(), "call_setup_success warning") {
			t.Fatalf("a failing company hidden in the total: %s (%s)", ev.Status, ev.summary())
		}
		// Too few people of its own: nothing.
		ev = eval(t, both(
			setCompany("call_setup", "a", releaseCompanyStats{Success: 10000}),
			setCompany("call_setup", "b", releaseCompanyStats{Success: 30, ServerErr: 30, FailingUsers: 2}),
			total("call_setup", releaseClassStats{Success: 10363, ServerErr: 30, Companies: 3, FailingCompanies: 1, FailingUsers: 2}),
		))
		if ev.Status != releaseHealthy {
			t.Fatalf("two people froze it: %s (%s)", ev.Status, ev.summary())
		}
	})
}

// The expansion minimum follows the cohort's headcount; the halt minimum does
// not, so a handful of failures never acts by itself.
func TestReleaseSampleMinimumsScale(t *testing.T) {
	th := releaseThresholdConfig()
	calls := func(n, members int64) releaseSnapshot {
		classes := map[string]releaseClassStats{"call_setup": {Success: n, Companies: 1}}
		for _, class := range []string{"api", "send", "v2_connect"} {
			classes[class] = releaseClassStats{Success: 5000, Companies: 1}
		}
		return releaseSnapshot{Tracks: map[string]map[string]releaseClassStats{"v2": classes}, StuckKnown: true, Members: members, Cohort: 1}
	}
	for _, c := range []struct {
		samples, members int64
		status           string
	}{{10, 8, releaseHealthy}, {9, 8, releaseInsufficient}, {39, 100, releaseInsufficient}, {40, 100, releaseHealthy}, {199, 500, releaseInsufficient}, {200, 500, releaseHealthy}, {200, 9000, releaseHealthy}} {
		if ev := evaluateReleaseSLO(th, calls(c.samples, c.members), false); ev.Status != c.status {
			t.Fatalf("%+v: %s (%s)", c, ev.Status, ev.summary())
		}
	}
	if ev := evaluateReleaseSLO(th, calls(40, 8), true); ev.Status != releaseInsufficient {
		t.Fatalf("halt minimum scaled: %s", ev.Status)
	}
}

func TestReleaseEvidenceCountsAndWindows(t *testing.T) {
	f := newReleaseFix(t)
	f.mustAllow(t)
	now := time.Now()
	send := "POST /api/companies/{cid}/conversations/{id}/messages"
	f.feed(now.Add(-2*time.Hour), f.cid, send, "", 500, 0, 7, 7)
	f.feed(now, f.cid, send, "", 200, 80*time.Millisecond, 95, 5)
	f.feed(now, f.cid, send, "", 200, 400*time.Millisecond, 3, 2)
	f.feed(now, f.cid, send, "", 200, 2*time.Second, 2, 1)
	f.feed(now, f.cid, send, "", 503, 0, 5, 4)
	f.feed(now, f.otherCID, send, "", 500, 0, 11, 3)
	// Not counted: client errors, upgrades, nobody signed in, no company.
	f.feed(now, f.cid, send, "", 404, 0, 50, 5)
	f.feed(now, f.cid, send, "", 101, 0, 50, 5)
	f.s.release.observeAt(now, releaseObservation{Endpoint: send, Status: 500, Company: f.cid})
	f.s.release.observeAt(now, releaseObservation{Endpoint: send, Status: 500, User: "u"})
	f.feed(now, "cmp_made_up", send, "", 500, 0, 50, 5)
	halt, expansion, e := f.s.releaseEvaluations(t.Context(), now)
	if e != nil {
		t.Fatal(e)
	}
	want := releaseClassStats{Success: 100, ServerErr: 5, Slow1: 5, Slow2: 2, Companies: 1, FailingCompanies: 1, FailingUsers: 4, SlowUsers: 2}
	if got := halt.Tracks["v2"]["send"]; got != want {
		t.Fatalf("v2 send\n got %+v\nwant %+v", got, want)
	}
	if got := halt.Tracks["v1"]["send"]; got.ServerErr != 11 || got.Companies != 1 {
		t.Fatalf("v1 send %+v", got)
	}
	if got := expansion.Tracks["v2"]["send"]; got.ServerErr != 12 {
		t.Fatalf("24 h window %+v", got)
	}
	// Writing again changes nothing; a later count in the same bucket adds up.
	f.feed(now, f.cid, send, "", 503, 0, 1, 1)
	for i := 0; i < 2; i++ {
		if halt, _, e = f.s.releaseEvaluations(t.Context(), now); e != nil || halt.Tracks["v2"]["send"].ServerErr != 6 {
			t.Fatalf("rewrite %v %+v", e, halt.Tracks["v2"]["send"])
		}
	}
	// No identifier leaves the two evidence tables.
	b, _ := json.Marshal(f.state(t)["halt"])
	if strings.Contains(string(b), f.cid) || strings.Contains(string(b), releaseUserKey("u0")) {
		t.Fatalf("identifier in the answer: %s", b)
	}
	var stored []ConnectReleaseFailure
	if e := f.s.db.Find(&stored).Error; e != nil || len(stored) == 0 {
		t.Fatal(e, len(stored))
	}
	for _, row := range stored {
		if strings.HasPrefix(row.UserKey, "u") || len(row.UserKey) != 32 {
			t.Fatalf("raw user stored: %q", row.UserKey)
		}
	}
	// Old evidence is deleted.
	if e := f.s.pruneRelease(t.Context(), now.Add(26*time.Hour)); e != nil {
		t.Fatal(e)
	}
	var left, people int64
	f.s.db.Model(&ConnectReleaseSample{}).Count(&left)
	f.s.db.Model(&ConnectReleaseFailure{}).Count(&people)
	if left != 0 || people != 0 {
		t.Fatalf("%d samples and %d failures kept", left, people)
	}
}

func TestReleaseGuardAutoHaltsAndFreezes(t *testing.T) {
	f := newReleaseFix(t)
	f.mustAllowBoth(t)
	now := time.Now()
	tick := func(want string) {
		t.Helper()
		if ev, _, e := f.s.releaseGuardTick(t.Context(), now); e != nil || ev.Status != want {
			t.Fatalf("tick: %v %s (%s), want %s", e, ev.Status, ev.summary(), want)
		}
	}
	// Warning: more than 5% of the sends take longer than 300 ms.
	f.feed(now, f.cid, "POST /api/companies/{cid}/conversations/{id}/messages", "", 200, 600*time.Millisecond, 120, 4)
	tick(releaseWarning)
	state := f.state(t)
	if state["expansionFrozen"] != true || state["killed"] != false || !strings.Contains(fmt.Sprint(state["freezeReasons"]), "send_commit_p95_ms") {
		t.Fatalf("not frozen: %v", state)
	}
	if st, _, _ := req(t, f.s, "POST", releaseRoot+"/expansion-freeze", map[string]any{"frozen": false, "reason": "try", "expectedVersion": f.version(t)}, f.opC); st != 409 {
		t.Fatalf("freeze cleared during a breach: %d", st)
	}
	// A person engages the switch; then call setup collapses as well. The
	// guard's own reason is added to the open ones.
	if st, _, _ := req(t, f.s, "POST", releaseRoot+"/kill-switch", map[string]any{"engaged": true, "reason": "INC-9 by hand"}, f.opC); st != 200 {
		t.Fatal(st)
	}
	// Traffic another replica served before the switch (each tick refreshes
	// the labels, and the engaged switch empties the cohort).
	served := func() {
		f.s.release.mu.Lock()
		f.s.release.cohort[f.cid], f.s.release.cohort[f.otherCID] = true, true
		f.s.release.mu.Unlock()
	}
	// One company alone only keeps the freeze; the second makes it critical.
	served()
	f.feed(now, f.cid, "POST /api/companies/{cid}/calls/{call}/token", "", 503, 0, 40, 3)
	tick(releaseWarning)
	served()
	f.feed(now, f.otherCID, "POST /api/companies/{cid}/calls/{call}/token", "", 503, 0, 20, 3)
	tick(releaseCritical)
	state = f.state(t)
	if reasons := fmt.Sprint(state["killReasons"]); state["killed"] != true || !strings.Contains(reasons, "call_setup_success") || !strings.Contains(reasons, "INC-9") {
		t.Fatalf("reasons: %v", state["killReasons"])
	}
	if r := f.capability(t, f.cid, f.memberC); r["enabled"] != false {
		t.Fatalf("auto-halt did not disable the cohort: %v", r)
	}
	// The same episode is recorded once.
	tick(releaseCritical)
	system := []string{}
	for _, a := range releaseAudits(t, f.s) {
		if a.Actor == releaseSystemActor {
			system = append(system, a.Action)
		}
	}
	if strings.Join(system, ",") != "connect:release_auto_freeze,connect:release_auto_halt" {
		t.Fatalf("system audit rows: %v", system)
	}
	// Neither this nor any other replica releases the switch meanwhile.
	if st, b, _ := req(t, f.s, "POST", releaseRoot+"/kill-switch", f.releaseBody(f.version(t)), f.opC); st != 409 || !strings.Contains(fmt.Sprint(b), "slo_breached") {
		t.Fatalf("kill released during a critical breach: %d %v", st, b)
	}
	// Once the window is clean the operator can release; the guard stays quiet.
	for _, table := range []string{"connect_release_samples", "connect_release_failures"} {
		if e := f.s.db.Exec("DELETE FROM " + table).Error; e != nil {
			t.Fatal(e)
		}
	}
	if st, b, _ := req(t, f.s, "POST", releaseRoot+"/kill-switch", f.releaseBody(f.version(t)), f.opC); st != 200 {
		t.Fatalf("release: %d %v", st, b)
	}
	tick(releaseInsufficient)
	if f.state(t)["killed"] != false {
		t.Fatal("the guard halted again without new evidence")
	}
}

// Stuck delivery stays visible while the switch is engaged: the companies
// that would come back are still the ones it is judged for.
func TestReleaseStuckDeliveryBlocksTheRelease(t *testing.T) {
	f := newReleaseFix(t)
	f.mustAllowBoth(t)
	var members []Membership
	if e := f.s.db.Where("active=?", true).Find(&members).Error; e != nil {
		t.Fatal(e)
	}
	people := map[string][]string{}
	for _, m := range members {
		people[m.CompanyID] = append(people[m.CompanyID], m.UserID)
	}
	wait := func(cid string, from, to int, who *http.Cookie) {
		t.Helper()
		for i := from; i < to; i++ {
			room := newConversation(t, f.s, f.opC, cid, people[cid], "group")
			if st, _, w := req(t, f.s, "POST", "/api/companies/"+cid+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": fmt.Sprintf("stuck-%s-%d", cid, i), "body": "Waiting"}, who); st != 200 {
				t.Fatal(st, w.Body.String())
			}
		}
	}
	strand := func(atLeast int64) {
		t.Helper()
		old := time.Now().UTC().Add(-10 * time.Minute).Format(time.RFC3339Nano)
		if e := f.s.db.Exec("UPDATE communication_events SET created_at=?", old).Error; e != nil {
			t.Fatal(e)
		}
		stuck := f.s.db.Exec("UPDATE communication_outboxes SET delivered=?", false)
		if stuck.Error != nil || stuck.RowsAffected < atLeast {
			t.Fatal(stuck.Error, stuck.RowsAffected)
		}
	}
	// Stuck rooms of one company alone only freeze the rollout.
	wait(f.cid, 0, 5, f.memberC)
	strand(5)
	f.evaluate(t)
	if s := f.state(t); s["killed"] != false || s["expansionFrozen"] != true || !strings.Contains(fmt.Sprint(s["freezeReasons"]), "outbox_stuck_rooms") {
		t.Fatalf("one company with stuck delivery: killed=%v frozen=%v halt=%v", s["killed"], s["expansionFrozen"], s["halt"])
	}
	// A second cohort company with stuck rooms makes it critical.
	wait(f.otherCID, 0, 1, f.eveC)
	strand(6)
	f.evaluate(t)
	if s := f.state(t); s["killed"] != true || !strings.Contains(fmt.Sprint(s["killReasons"]), "outbox_stuck_rooms") {
		t.Fatalf("stuck delivery ignored: %v", s["halt"])
	}
	if st, _, _ := req(t, f.s, "POST", releaseRoot+"/kill-switch", f.releaseBody(f.version(t)), f.opC); st != 409 {
		t.Fatalf("released while delivery is stuck: %d", st)
	}
}

func TestReleaseGuardWithoutCohortDoesNothing(t *testing.T) {
	f := newReleaseFix(t)
	f.feed(time.Now(), f.cid, "GET /api/companies/{cid}/workspace", "", 500, 0, 400, 5)
	if _, _, e := f.s.releaseGuardTick(t.Context(), time.Now()); e != nil {
		t.Fatal(e)
	}
	var n int64
	f.s.db.Model(&ConnectReleaseCohort{}).Count(&n)
	if n != 0 || len(releaseAudits(t, f.s)) != 0 {
		t.Fatalf("guard created state for an unconfigured cohort: %d", n)
	}
}

// I6: a minimum client keeps builds that cannot fall back off v2.
func TestReleaseMinimumClient(t *testing.T) {
	for raw, want := range map[string]int{"": 0, "web/1.1.0 cap=1": 1, "ios/1.0.0 cap=12": 12, "web/1.1.0": 0, "web/1.1.0 cap=1; device=x": 0, "desktop/1 cap=9": 0, "web/1.1.0 cap=1000": 0} {
		r := httptest.NewRequest("GET", "/", nil)
		r.Header.Set("X-Schach-Client", raw)
		if got := requestClientCapability(r); got != want {
			t.Fatalf("%q: %d want %d", raw, got, want)
		}
	}
	f := newReleaseFix(t)
	f.mustAllow(t)
	server := f.serve(t)
	query := "?client=" + url.QueryEscape("web/1.1.0 cap=1")
	dial := func(suffix string) (*v2Client, int) {
		c, resp, _ := dialTestSocket(t, t.Context(), server, v2URL(server, f.cid)+suffix, f.memberC)
		if resp == nil {
			t.Fatal("no answer")
		}
		return c, resp.StatusCode
	}
	old, st := dial("")
	if st != 101 {
		t.Fatalf("no minimum yet: %d", st)
	}
	current, st := dial(query)
	if st != 101 {
		t.Fatal(st)
	}
	set := func(capability int) int {
		st, _, _ := req(t, f.s, "PUT", releaseRoot+"/min-client", map[string]any{"expectedVersion": f.version(t), "capability": capability, "reviewRef": "REL-7"}, f.opC)
		return st
	}
	if st := set(releaseClientCapability + 1); st != 422 {
		t.Fatalf("a minimum nobody can meet: %d", st)
	}
	if st := set(1); st != 200 {
		t.Fatal(st)
	}
	old.waitClosed(5 * time.Second)
	if _, st := dial(""); st != 404 {
		t.Fatalf("an old client got v2: %d", st)
	}
	if _, st := dial(query); st != 101 {
		t.Fatalf("a current client lost v2: %d", st)
	}
	select {
	case <-current.closed:
		t.Fatal("the current client was disconnected")
	default:
	}
	r := httptest.NewRequest("GET", "/api/companies/"+f.cid+"/connect/v2/capabilities", nil)
	r.AddCookie(f.memberC)
	r.Header.Set("X-Schach-Client", "android/1.0.0 cap=1")
	w := httptest.NewRecorder()
	f.s.ServeHTTP(w, r)
	if !strings.Contains(w.Body.String(), `"enabled":true`) || f.capability(t, f.cid, f.memberC)["enabled"] != false {
		t.Fatalf("capability answer ignores the client: %s", w.Body.String())
	}
	last := releaseAudits(t, f.s)
	if last[len(last)-1].Action != "connect:release_min_client" {
		t.Fatalf("not audited: %+v", last)
	}
}

// A socket that passed the gate just before the switch is closed at once, not
// at the next guard tick.
func TestReleaseKillDuringRegistrationClosesTheSocket(t *testing.T) {
	f := newReleaseFix(t)
	f.mustAllow(t)
	server := f.serve(t)
	var once sync.Once
	hook := func() {
		once.Do(func() {
			if st, _, _ := req(t, f.s, "POST", releaseRoot+"/kill-switch", map[string]any{"engaged": true, "reason": "INC race"}, f.opC); st != 200 {
				t.Errorf("kill %d", st)
			}
		})
	}
	f.s.realtime.beforeRegister.Store(&hook)
	c, _, e := dialV2(t, t.Context(), server, f.cid, f.memberC)
	if e != nil {
		t.Fatal(e)
	}
	if code := c.waitClosed(3 * time.Second); code != 1012 {
		t.Fatalf("close code %d", code)
	}
	for _, frame := range c.snapshot() {
		t.Fatalf("a frame was sent after the switch: %s", frame.raw)
	}
}

// Failed and abnormal v2 sockets are part of the evidence.
func TestReleaseEarlyHeartbeatTimeoutIsInterrupted(t *testing.T) {
	f := newReleaseFix(t)
	f.mustAllow(t)
	f.s.useRealtime(RealtimeOptions{Heartbeat: 100 * time.Millisecond})
	server := f.serve(t)
	idle := mustDialV2(t, t.Context(), server, f.cid, f.memberC)
	idle.waitClosed(5 * time.Second)
	for range 100 {
		halt, _, err := f.s.releaseEvaluations(t.Context(), time.Now())
		if err != nil {
			t.Fatal(err)
		}
		count := halt.Tracks["v2"][releaseClassConnect]
		if count.Success != 0 {
			t.Fatal("early heartbeat timeout recorded as success")
		}
		if count.ServerErr == 1 {
			return
		}
		time.Sleep(30 * time.Millisecond)
	}
	t.Fatal("missing interruption")
}

func TestReleaseCountsSocketOutcomes(t *testing.T) {
	f := newReleaseFix(t)
	f.mustAllow(t)
	server := f.serve(t)
	count := func() releaseClassStats {
		t.Helper()
		halt, _, e := f.s.releaseEvaluations(t.Context(), time.Now())
		if e != nil {
			t.Fatal(e)
		}
		return halt.Tracks["v2"][releaseClassConnect]
	}
	await := func(success, failed int64) {
		t.Helper()
		var c releaseClassStats
		for i := 0; i < 100; i++ {
			if c = count(); c.Success == success && c.ServerErr == failed {
				return
			}
			time.Sleep(30 * time.Millisecond)
		}
		t.Fatalf("sockets %+v, want %d ok and %d failed", c, success, failed)
	}
	polite := mustDialV2(t, t.Context(), server, f.cid, f.memberC)
	_ = polite.ws.Close(1000, "bye")
	await(1, 0)
	mustDialV2(t, t.Context(), server, f.cid, f.memberC).ws.CloseNow()
	await(1, 1)
	faulted := mustDialV2(t, t.Context(), server, f.cid, f.memberC)
	f.s.realtime.mu.Lock()
	conns := []*gatewayConn{}
	for _, c := range f.s.realtime.conns {
		conns = append(conns, c)
	}
	f.s.realtime.mu.Unlock()
	for _, c := range conns {
		f.s.realtime.unavailableConn(c)
	}
	faulted.waitClosed(5 * time.Second)
	await(1, 2)
	// Leaving the cohort is not a failure.
	moved := mustDialV2(t, t.Context(), server, f.cid, f.memberC)
	if st, _, _ := req(t, f.s, "POST", releaseRoot+"/kill-switch", map[string]any{"engaged": true, "reason": "drill"}, f.opC); st != 200 {
		t.Fatal(st)
	}
	moved.waitClosed(5 * time.Second)
	await(2, 2)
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
	check := func(id string, limitMs, warn float64, minSamples int64) {
		r, ok := byID[id]
		if !ok || r.LimitMs != limitMs || r.Warn != warn || r.MinSamples < minSamples {
			t.Fatalf("%s: %+v", id, r)
		}
	}
	// "p95 at most 300 ms" is "at most 5% above 300 ms".
	check("send_commit_p95_ms", 300, 0.05, 200)
	check("send_commit_p99_ms", 1000, 0.01, 200)
	check("search_p95_ms", 750, 0.05, 1)
	check("call_setup_success", 0, 0.99, 200)
	if byID["outbox_delayed_rooms"].OlderThanSeconds != 30 || th.MinUsers < 3 || th.MinCompanies < 2 {
		t.Fatalf("breadth or outbox age: %+v", th)
	}
	for _, r := range th.Rules {
		if r.Signal != "stuck_rooms" && r.HaltMinSamples < 50 {
			t.Fatalf("%s acts on %d samples", r.ID, r.HaltMinSamples)
		}
	}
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

// Migration 102 is mirrored byte for byte for Encore and declares every
// column the GORM models write.
func TestMigration102MirrorsAndCoversModels(t *testing.T) {
	up, e := os.ReadFile("../migrations/102_connect_release_cohorts.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"102_connect_release_cohorts.up.sql", "102_connect_release_cohorts.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	s, _ := testServer(t)
	for _, model := range []any{&ConnectReleaseCohort{}, &ConnectReleaseTenant{}, &ConnectReleaseAudit{}, &ConnectReleaseSample{}, &ConnectReleaseFailure{}} {
		statement := &gorm.Statement{DB: s.db}
		if e := statement.Parse(model); e != nil {
			t.Fatal(e)
		}
		if !bytes.Contains(up, []byte("CREATE TABLE "+statement.Schema.Table+" (")) {
			t.Fatalf("table %s missing", statement.Schema.Table)
		}
		for _, field := range statement.Schema.Fields {
			if field.DBName != "" && !bytes.Contains(up, []byte("\n "+field.DBName+" ")) {
				t.Errorf("%s.%s is not created by migration 102", statement.Schema.Table, field.DBName)
			}
		}
	}
}

// On PostgreSQL migration 102 goes down, up, down and up again, the link to
// companies is added NOT VALID and validates, and the release gate works on
// that schema (integration: renumbered from 97).
func TestMigration102DownUpOnPostgres(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("needs TEST_DATABASE_URL")
	}
	up, e1 := os.ReadFile("../migrations/102_connect_release_cohorts.up.sql")
	down, e2 := os.ReadFile("../migrations/102_connect_release_cohorts.down.sql")
	if e1 != nil || e2 != nil {
		t.Fatal(e1, e2)
	}
	f := newReleaseFix(t)
	if st, b := f.allow(t, f.cid, "allow"); st != 200 {
		t.Fatal(st, b)
	}
	for _, sql := range [][]byte{down, up, down, up} {
		if e := f.s.db.Exec(string(sql)).Error; e != nil {
			t.Fatal(e)
		}
	}
	found := 0
	for _, c := range migrations.OnlineConstraints {
		if c.Version != 102 {
			continue
		}
		found++
		var validated bool
		if e := f.s.db.Raw("SELECT convalidated FROM pg_constraint WHERE conname=? AND connamespace=current_schema()::regnamespace", c.Name).Scan(&validated).Error; e != nil || validated {
			t.Errorf("%s was not added NOT VALID: %v", c.Name, e)
		}
	}
	if found == 0 {
		t.Fatal("no online constraint registered for migration 102")
	}
	if got := f.capability(t, f.cid, f.memberC); got["enabled"] != false {
		t.Fatalf("an empty cohort after down/up admits a tenant: %v", got)
	}
	if st, b := f.allow(t, f.cid, "allow"); st != 200 {
		t.Fatal(st, b)
	}
	if got := f.capability(t, f.cid, f.memberC); got["enabled"] != true {
		t.Fatalf("the allow list after down/up does not admit the tenant: %v", got)
	}
	if e := f.s.db.Exec("INSERT INTO connect_release_tenants (cohort,company_id,mode,review_ref,updated_by,updated_at) VALUES ('connect_2_0','no-such-company','allow','x','x',now())").Error; e == nil {
		t.Fatal("a tenant outside companies accepted")
	}
	for _, c := range migrations.OnlineConstraints {
		if c.Version == 102 {
			if e := f.s.db.Exec("ALTER TABLE " + c.Table + " VALIDATE CONSTRAINT " + c.Name).Error; e != nil {
				t.Errorf("validate %s: %v", c.Name, e)
			}
		}
	}
}

// Integration (T056 merge note): huddle, meeting lobby, breakout and meeting
// guest joins are call setups, and a guest's request counts for the guest's
// company although its path names none.
func TestReleaseCallSetupCoversHuddlesAndMeetings(t *testing.T) {
	m := newReleaseMonitor(releaseThresholdConfig())
	for _, endpoint := range []string{
		"POST /api/companies/{cid}/calls/{call}/token",
		"POST /api/companies/{cid}/conversations/{id}/huddle",
		"POST /api/companies/{cid}/meetings/{mid}/start",
		"POST /api/companies/{cid}/meetings/{mid}/lobby/join",
		"POST /api/companies/{cid}/meetings/{mid}/occurrences/{oid}/breakouts/token",
		"POST /api/meeting-guest/call/token",
		"POST /api/meeting-guest/breakouts/token",
	} {
		if !strings.Contains(strings.Join(m.classes[endpoint], ","), "call_setup") {
			t.Errorf("%s is not a call setup: %v", endpoint, m.classes[endpoint])
		}
	}
	caller := &requestCaller{}
	ctx := context.WithValue(context.Background(), requestCallerKey{}, caller)
	if caller.companyOr("") != "" || caller.companyOr("c1") != "c1" {
		t.Fatal("company before a guest is noted")
	}
	noteRequestGuest(ctx, "c2", "g1")
	if caller.companyOr("") != "c2" || caller.companyOr("c1") != "c1" || caller.user() != "guest:g1" {
		t.Fatalf("guest caller: %q %q", caller.companyOr(""), caller.user())
	}
	at := time.Now()
	m.observeAt(at, releaseObservation{Endpoint: "POST /api/meeting-guest/call/token", Status: 500, Company: caller.companyOr(""), User: caller.user()})
	found := false
	for cell, c := range m.cells {
		if cell.class == "call_setup" && cell.company == "c2" && c.ServerErr == 1 {
			found = true
		}
	}
	if !found {
		t.Fatalf("a failed guest join is not counted: %+v", m.cells)
	}
}
