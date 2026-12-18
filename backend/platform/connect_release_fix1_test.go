package platform

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T056 fix round 1. These tests drive the release guard only over HTTP, the
// way people and operators do, so they also run against the first version
// (where each of them failed).

func (f *releaseFix) evaluate(t *testing.T) {
	t.Helper()
	if st, _, w := req(t, f.s, "POST", releaseRoot+"/evaluate", map[string]any{}, f.opC); st != 200 {
		t.Fatalf("evaluate %d %s", st, w.Body.String())
	}
}

func (f *releaseFix) mustAllow(t *testing.T) {
	t.Helper()
	if st, b := f.allow(t, f.cid, "allow"); st != 200 {
		t.Fatalf("allow %d %v", st, b)
	}
}

// mustAllowBoth puts both companies into the cohort: a halt needs findings
// from at least two of them. The second one is admitted on healthy evidence,
// which is then cleared so the test starts from an empty window.
func (f *releaseFix) mustAllowBoth(t *testing.T) {
	t.Helper()
	f.mustAllow(t)
	f.feedHealthy(time.Now())
	if st, b := f.allow(t, f.otherCID, "allow"); st != 200 {
		t.Fatalf("allow other %d %v", st, b)
	}
	for _, table := range []string{"connect_release_samples", "connect_release_failures"} {
		if e := f.s.db.Exec("DELETE FROM " + table).Error; e != nil {
			t.Fatal(e)
		}
	}
}

// breakCalls makes every call start of a company answer a real 500.
func (f *releaseFix) breakCalls(t *testing.T) func() {
	t.Helper()
	if e := f.s.db.Exec("ALTER TABLE communication_calls RENAME TO communication_calls_gone").Error; e != nil {
		t.Fatal(e)
	}
	return func() {
		if e := f.s.db.Exec("ALTER TABLE communication_calls_gone RENAME TO communication_calls").Error; e != nil {
			t.Fatal(e)
		}
	}
}

func (f *releaseFix) startCalls(t *testing.T, cid, room string, who *http.Cookie, n, want int) {
	t.Helper()
	for i := 0; i < n; i++ {
		// One retry key: after the first, a start is an idempotent read.
		st, _, w := req(t, f.s, "POST", "/api/companies/"+cid+"/conversations/"+room+"/calls", map[string]any{"kind": "audio", "retryKey": "fix1"}, who)
		if st != want {
			t.Fatalf("call start %d want %d: %s", st, want, w.Body.String())
		}
	}
}

func (f *releaseFix) rooms(t *testing.T) (a, b string) {
	t.Helper()
	configureTestLiveKit(f.s, "http://127.0.0.1:1")
	var members []Membership
	if e := f.s.db.Where("active=?", true).Find(&members).Error; e != nil {
		t.Fatal(e)
	}
	people := map[string][]string{}
	for _, m := range members {
		people[m.CompanyID] = append(people[m.CompanyID], m.UserID)
	}
	return newConversation(t, f.s, f.opC, f.cid, people[f.cid], "group"), newConversation(t, f.s, f.opC, f.otherCID, people[f.otherCID], "group")
}

// I2: nobody outside, and no single member, can move the guard.
func TestReleaseOnePersonCannotHalt(t *testing.T) {
	halted := func(t *testing.T, f *releaseFix) {
		t.Helper()
		f.evaluate(t)
		if s := f.state(t); s["killed"] != false || s["expansionFrozen"] != false {
			t.Fatalf("one person changed the release: killed=%v frozen=%v halt=%v", s["killed"], s["expansionFrozen"], s["halt"])
		}
	}
	t.Run("calls not configured", func(t *testing.T) {
		f := newReleaseFix(t)
		f.mustAllow(t)
		for _, path := range []string{"/conversations/x/calls", "/calls/x/token", "/calls/x/answer", "/calls/x/participant"} {
			st, _, _ := req(t, f.s, "POST", "/api/companies/"+f.cid+path, map[string]any{}, nil)
			if st != 401 {
				t.Errorf("anonymous %s answered %d before signing in", path, st)
			}
		}
		for i := 0; i < 80; i++ {
			req(t, f.s, "POST", "/api/companies/"+f.cid+"/calls/x/token", map[string]any{}, nil)
			if st, b, _ := req(t, f.s, "POST", "/api/companies/"+f.cid+"/calls/x/token", map[string]any{}, f.memberC); st != 503 || !strings.Contains(fmt.Sprint(b), "calls_unconfigured") {
				t.Fatalf("member: %d %v", st, b)
			}
		}
		halted(t, f)
	})
	t.Run("requests the client cancelled", func(t *testing.T) {
		f := newReleaseFix(t)
		f.mustAllow(t)
		// The client leaves once it is signed in, while its request runs.
		leave := func() {}
		if e := f.s.db.Callback().Query().Before("gorm:query").Register("t056:leave", func(tx *gorm.DB) {
			if tx.Statement.Table == "memberships" {
				leave()
			}
		}); e != nil {
			t.Fatal(e)
		}
		for i := 0; i < 400; i++ {
			ctx, cancel := context.WithCancel(t.Context())
			leave = cancel
			r := httptest.NewRequestWithContext(ctx, "GET", "/api/companies/"+f.cid+"/workspace", nil)
			r.AddCookie([]*http.Cookie{f.opC, f.adminC, f.memberC}[i%3])
			w := httptest.NewRecorder()
			f.s.ServeHTTP(w, r)
			if w.Code != 500 {
				t.Fatalf("the cancelled request answered %d", w.Code)
			}
		}
		leave = func() {}
		halted(t, f)
	})
	t.Run("one member with real failures", func(t *testing.T) {
		f := newReleaseFix(t)
		room, _ := f.rooms(t)
		f.mustAllow(t)
		restore := f.breakCalls(t)
		f.startCalls(t, f.cid, room, f.memberC, 80, 500)
		restore()
		halted(t, f)
	})
	t.Run("one event that cannot be delivered", func(t *testing.T) {
		f := newReleaseFix(t)
		room, _ := f.rooms(t)
		f.mustAllow(t)
		if st, _, w := req(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": "poison", "body": "Poison"}, f.memberC); st != 200 {
			t.Fatal(st, w.Body.String())
		}
		old := time.Now().UTC().Add(-time.Hour).Format(time.RFC3339Nano)
		if e := f.s.db.Exec("UPDATE communication_events SET created_at=?", old).Error; e != nil {
			t.Fatal(e)
		}
		if e := f.s.db.Exec("UPDATE communication_outboxes SET delivered=?", false).Error; e != nil {
			t.Fatal(e)
		}
		halted(t, f)
	})
}

// I3: a failing cohort is judged alone, however healthy the rest is.
func TestReleaseCohortFailureIsNotDiluted(t *testing.T) {
	f := newReleaseFix(t)
	roomA, roomB := f.rooms(t)
	// A third company outside the cohort carries the healthy traffic.
	st, third, w := req(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant C", "slug": "tenant-c", "timezone": "UTC", "color": "#10B981"}, f.opC)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	cidC := third["id"].(string)
	fox := addPerson(t, f.s, f.opC, cidC, "fox@example.com", "member")
	roomC := newConversation(t, f.s, f.opC, cidC, []string{fox}, "group")
	f.mustAllowBoth(t)
	// Each person's first start creates a call; the rest are retries.
	f.startCalls(t, cidC, roomC, f.opC, 1300, 200)
	restore := f.breakCalls(t)
	for _, who := range []*http.Cookie{f.opC, f.adminC, f.memberC} {
		f.startCalls(t, f.cid, roomA, who, 20, 500)
	}
	for _, who := range f.otherCs {
		f.startCalls(t, f.otherCID, roomB, who, 20, 500)
	}
	restore()
	f.evaluate(t)
	if s := f.state(t); s["killed"] != true {
		t.Fatalf("80 of 80 cohort call starts failed and nothing happened: %v", s["halt"])
	}
}

// I5: the evidence is shared and outlives the process that saw it.
func TestReleaseEvidenceIsSharedAndSurvivesRestart(t *testing.T) {
	f := newReleaseFix(t)
	room, roomB := f.rooms(t)
	f.mustAllowBoth(t)
	restore := f.breakCalls(t)
	for _, who := range []*http.Cookie{f.opC, f.adminC, f.memberC} {
		f.startCalls(t, f.cid, room, who, 20, 500)
	}
	for _, who := range f.otherCs {
		f.startCalls(t, f.otherCID, roomB, who, 20, 500)
	}
	restore()
	f.evaluate(t)
	if s := f.state(t); s["killed"] != true {
		t.Fatalf("not halted: %v", s["halt"])
	}
	// Another replica, or this one after a restart, has served nothing yet.
	fresh, e := New(f.s.db, f.s.opts)
	if e != nil {
		t.Fatal(e)
	}
	version := f.version(t)
	st, b, _ := req(t, fresh, "POST", releaseRoot+"/kill-switch", f.releaseBody(version), f.opC)
	if st != 409 || !strings.Contains(fmt.Sprint(b), "slo_breached") {
		t.Fatalf("a fresh replica released the switch during the breach: %d %v", st, b)
	}
}

// I4: a second incident is audited, keeps its reason, and is not lifted by
// somebody who only knew about the first.
func TestReleaseSecondIncidentIsNotLost(t *testing.T) {
	f := newReleaseFix(t)
	f.mustAllow(t)
	engage := func(reason string) {
		t.Helper()
		if st, _, w := req(t, f.s, "POST", releaseRoot+"/kill-switch", map[string]any{"engaged": true, "reason": reason}, f.opC); st != 200 {
			t.Fatal(st, w.Body.String())
		}
	}
	engage("INC-1 late messages")
	seen := f.version(t)
	engage("INC-2 cross-tenant report")
	audited := 0
	for _, a := range releaseAudits(t, f.s) {
		if a.Action == "connect:release_kill_switch" {
			audited++
		}
	}
	if audited != 2 {
		t.Errorf("%d of 2 engages audited", audited)
	}
	if s := fmt.Sprint(f.state(t)); !strings.Contains(s, "INC-1") || !strings.Contains(s, "INC-2") {
		t.Errorf("a reason was lost: %s", s)
	}
	if st, _, _ := req(t, f.s, "POST", releaseRoot+"/kill-switch", f.releaseBody(seen), f.opC); st != 409 {
		t.Errorf("INC-1's release lifted INC-2: %d", st)
	}
	if s := f.state(t); s["killed"] != true {
		t.Fatal("the switch is off")
	}
	if st, _, w := req(t, f.s, "POST", releaseRoot+"/kill-switch", f.releaseBody(f.version(t)), f.opC); st != 200 {
		t.Fatalf("release with the current version: %d %s", st, w.Body.String())
	}
	last := releaseAudits(t, f.s)
	if d := last[len(last)-1].Detail; !strings.Contains(d, "INC-1") || !strings.Contains(d, "INC-2") {
		t.Fatalf("the release does not name what it lifted: %s", d)
	}
}

// One company alone, however badly it fails, only freezes the rollout: the
// kill switch needs findings from at least two companies (2026-12-17).
func TestReleaseOneCompanyOnlyFreezes(t *testing.T) {
	f := newReleaseFix(t)
	room, _ := f.rooms(t)
	f.mustAllow(t)
	restore := f.breakCalls(t)
	for _, who := range []*http.Cookie{f.opC, f.adminC, f.memberC} {
		f.startCalls(t, f.cid, room, who, 20, 500)
	}
	restore()
	f.evaluate(t)
	s := f.state(t)
	if s["killed"] != false || s["expansionFrozen"] != true || !strings.Contains(fmt.Sprint(s["freezeReasons"]), "call_setup_success") {
		t.Fatalf("one company: killed=%v frozen=%v reasons=%v halt=%v", s["killed"], s["expansionFrozen"], s["freezeReasons"], s["halt"])
	}
	if !strings.Contains(fmt.Sprint(s["halt"]), releaseWarning) {
		t.Fatalf("not a warning: %v", s["halt"])
	}
}
