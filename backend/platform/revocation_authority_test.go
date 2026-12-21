package platform

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"gorm.io/gorm"
)

// T018 review I3: the gateway authority pass is O(1) in the number of
// connected companies and fails closed, and every production access-epoch
// bump commits together with the session revocation.

var errInjectedDatabase = errors.New("injected database failure")

// dbProbe counts read queries and injects failures through GORM callbacks.
type dbProbe struct {
	counting   atomic.Bool
	queries    atomic.Int64
	failReads  atomic.Value // table name whose reads fail ("" for none)
	failNext   atomic.Int64 // fail only this many more reads of failReads (0: all)
	failEpochs atomic.Bool  // fail any UPDATE that sets session_epoch
}

func installDBProbe(t *testing.T, db *gorm.DB) *dbProbe {
	t.Helper()
	p := &dbProbe{}
	p.failReads.Store("")
	name := "t018:probe:" + newID("p")
	if e := db.Callback().Query().Before("gorm:query").Register(name, func(tx *gorm.DB) {
		if p.counting.Load() {
			p.queries.Add(1)
		}
		if table := p.failReads.Load().(string); table != "" && tx.Statement.Table == table {
			if budget := p.failNext.Load(); budget > 0 {
				if p.failNext.Add(-1) == 0 {
					p.failReads.Store("")
				}
			}
			_ = tx.AddError(errInjectedDatabase)
		}
	}); e != nil {
		t.Fatal(e)
	}
	if e := db.Callback().Update().Before("gorm:update").Register(name, func(tx *gorm.DB) {
		if !p.failEpochs.Load() {
			return
		}
		if values, ok := tx.Statement.Dest.(map[string]any); ok {
			if _, sets := values["session_epoch"]; sets {
				_ = tx.AddError(errInjectedDatabase)
			}
		}
	}); e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() {
		_ = db.Callback().Query().Remove(name)
		_ = db.Callback().Update().Remove(name)
	})
	return p
}

func quietGateway(o *RealtimeOptions) {
	o.PollInterval, o.RevalidateInterval, o.AuthorityInterval = time.Hour, time.Hour, time.Hour
}

func socketOpen(c *v2Client) bool {
	select {
	case <-c.closed:
		return false
	default:
		return true
	}
}

func TestRealtimeAuthorityPassQueriesDoNotGrowWithCompanies(t *testing.T) {
	f := realtimeFixture(t, quietGateway)
	probe := installDBProbe(t, f.s.db)
	ctx, cancel := context.WithTimeout(t.Context(), 60*time.Second)
	defer cancel()
	g := f.s.realtime
	pass := func() int64 {
		probe.queries.Store(0)
		probe.counting.Store(true)
		g.pass(func() { g.checkConnectionAuthority(ctx) })
		probe.counting.Store(false)
		return probe.queries.Load()
	}
	sockets := []*v2Client{mustDialV2(t, ctx, f.server, f.cid, f.oc.c), mustDialV2(t, ctx, f.server, f.cid, f.mc.c)}
	one := pass()
	for i := 0; i < 6; i++ {
		st, b, w := req(t, f.s, "POST", "/api/companies", map[string]any{"name": fmt.Sprint("Scale ", i), "slug": fmt.Sprint("scale-", i), "timezone": "UTC", "color": "#6366F1"}, f.oc.c)
		if st != 200 {
			t.Fatal(st, w.Body.String())
		}
		sockets = append(sockets, mustDialV2(t, ctx, f.server, b["id"].(string), f.oc.c))
	}
	g.mu.Lock()
	connected := len(g.conns)
	g.mu.Unlock()
	many := pass()
	t.Logf("authority pass: %d queries for 1 company, %d queries for 7 companies (%d connections)", one, many, connected)
	if one == 0 || many != one {
		t.Fatalf("authority queries grew with companies: %d for 1 company, %d for 7", one, many)
	}
	for i, c := range sockets {
		if !socketOpen(c) {
			t.Fatalf("socket %d closed by a passing authority check", i)
		}
	}
}

// The membership read is one query per user chunk: more than one chunk of
// connected companies (authorityChunk) adds no queries.
func TestRealtimeAuthorityLoadIgnoresCompanyChunks(t *testing.T) {
	s, _, cid, _, uid, _ := conversationFixture(t)
	probe := installDBProbe(t, s.db)
	count := func(conns []*gatewayConn) (int64, connectionAuthority) {
		probe.queries.Store(0)
		probe.counting.Store(true)
		defer probe.counting.Store(false)
		a, e := loadConnectionAuthority(s.db, conns)
		if e != nil {
			t.Fatal(e)
		}
		return probe.queries.Load(), a
	}
	real := &gatewayConn{companyID: cid, userID: uid, sessionHash: "h"}
	one, a := count([]*gatewayConn{real})
	if _, ok := a.memberships[membershipKey(cid, uid)]; !ok {
		t.Fatal("membership of the connected company not loaded")
	}
	conns := []*gatewayConn{real}
	for i := 0; i <= authorityChunk; i++ {
		conns = append(conns, &gatewayConn{companyID: fmt.Sprint("absent-", i), userID: uid, sessionHash: "h"})
	}
	many, a := count(conns)
	t.Logf("authority load: %d queries for 1 company, %d for %d companies", one, many, len(conns))
	if many != one {
		t.Fatalf("authority queries grew with company chunks: %d for 1 company, %d for %d", one, many, len(conns))
	}
	if _, ok := a.memberships[membershipKey(cid, uid)]; !ok || len(a.memberships) != 1 {
		t.Fatalf("memberships %v, want only the connected company's", a.memberships)
	}
}

func TestRealtimeAuthorityFailsClosedWhenTheDatabaseFails(t *testing.T) {
	f := realtimeFixture(t, quietGateway)
	probe := installDBProbe(t, f.s.db)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	g := f.s.realtime
	check := func() { g.pass(func() { g.checkConnectionAuthority(ctx) }) }
	socket := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	probe.failReads.Store("sessions")
	check()
	time.Sleep(200 * time.Millisecond)
	if !socketOpen(socket) {
		t.Fatal("one failed check closed the socket; a single database error must be retried")
	}
	check()
	probe.failReads.Store("")
	select {
	case <-socket.closed:
	case <-time.After(3 * time.Second):
		t.Fatal("socket stayed open after authority could not be confirmed twice")
	}
	// An outage is not a revocation: 1012 sends clients down the spread
	// drain reconnect, and without a revoked frame they do not re-read every
	// room at once against a recovering database.
	if status := socket.waitClosed(time.Second); status != websocket.StatusServiceRestart {
		t.Fatalf("fail-closed close code %d, want %d (Service Restart)", status, websocket.StatusServiceRestart)
	}
	for _, frame := range socket.snapshot() {
		if frame.body["type"] == "revoked" {
			t.Fatalf("fail-closed close sent a revoked frame: %s", frame.raw)
		}
	}
	for deadline := time.Now().Add(2 * time.Second); ; time.Sleep(20 * time.Millisecond) {
		g.mu.Lock()
		remaining := len(g.conns)
		g.mu.Unlock()
		if remaining == 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("%d connections still registered after failing closed", remaining)
		}
	}
	// Recovery: a new socket survives a good check, and the failure count resets.
	again := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	check()
	time.Sleep(200 * time.Millisecond)
	if !socketOpen(again) {
		t.Fatal("socket closed by a passing check after recovery")
	}
	probe.failReads.Store("sessions")
	check()
	probe.failReads.Store("")
	time.Sleep(200 * time.Millisecond)
	if !socketOpen(again) {
		t.Fatal("failure count was not reset by the good check")
	}
}

// Guard for the "bare bump" invariant the matrix relies on: a production
// access-epoch bump cannot commit without the account's sessions being
// revoked, because both happen in one transaction.
func TestAccessEpochBumpsRevokeSessionsInTheSameTransaction(t *testing.T) {
	membership := func(t *testing.T, s *Server, cid, uid string) Membership {
		var m Membership
		if e := s.db.First(&m, "company_id=? AND user_id=?", cid, uid).Error; e != nil {
			t.Fatal(e)
		}
		return m
	}
	t.Run("role change (commitMemberPatch and finalizeMembershipConsequences)", func(t *testing.T) {
		s, owner, cid, _, uid, mc := conversationFixture(t)
		probe := installDBProbe(t, s.db)
		before := membership(t, s, cid, uid)
		probe.failEpochs.Store(true)
		if st, _, w := req(t, s, "PATCH", "/api/companies/"+cid+"/people/"+uid, map[string]any{"role": "viewer"}, owner); st == 200 {
			t.Fatalf("role change committed although session revocation failed: %s", w.Body.String())
		}
		probe.failEpochs.Store(false)
		if after := membership(t, s, cid, uid); after.AccessEpoch != before.AccessEpoch || after.Role != before.Role {
			t.Fatalf("access epoch %d->%d (role %s) committed without revoking sessions", before.AccessEpoch, after.AccessEpoch, after.Role)
		}
		if st, _, _ := req(t, s, "GET", "/api/companies/"+cid+"/conversations", nil, mc); st != 200 {
			t.Fatalf("rolled-back change still ended the session: %d", st)
		}
		financeOK(t, s, "PATCH", "/api/companies/"+cid+"/people/"+uid, map[string]any{"role": "viewer"}, owner)
		if after := membership(t, s, cid, uid); after.AccessEpoch != before.AccessEpoch+1 {
			t.Fatalf("access epoch %d, want %d", after.AccessEpoch, before.AccessEpoch+1)
		}
		if st, _, _ := req(t, s, "GET", "/api/companies/"+cid+"/conversations", nil, mc); st != 401 {
			t.Fatalf("session survived the access-epoch bump: %d", st)
		}
	})
	t.Run("global offboarding", func(t *testing.T) {
		s, owner, cid, ownerID, uid, mc := conversationFixture(t)
		if e := s.db.Model(&User{}).Where("id=?", ownerID).Update("is_platform_admin", true).Error; e != nil {
			t.Fatal(e)
		}
		probe := installDBProbe(t, s.db)
		before := membership(t, s, cid, uid)
		probe.failEpochs.Store(true)
		if st, _, w := req(t, s, "POST", "/api/admin/users/"+uid+"/offboard", nil, owner); st == 200 {
			t.Fatalf("offboarding committed although session revocation failed: %s", w.Body.String())
		}
		probe.failEpochs.Store(false)
		if after := membership(t, s, cid, uid); after.AccessEpoch != before.AccessEpoch || !after.Active {
			t.Fatalf("offboarding bumped the access epoch (%d->%d) without revoking sessions", before.AccessEpoch, after.AccessEpoch)
		}
		if st, _, _ := req(t, s, "GET", "/api/companies/"+cid+"/conversations", nil, mc); st != 200 {
			t.Fatalf("rolled-back offboarding still ended the session: %d", st)
		}
		financeOK(t, s, "POST", "/api/admin/users/"+uid+"/offboard", nil, owner)
		if after := membership(t, s, cid, uid); after.AccessEpoch != before.AccessEpoch+1 || after.Active {
			t.Fatalf("offboarding left access epoch %d active=%v", after.AccessEpoch, after.Active)
		}
		if st, _, _ := req(t, s, "GET", "/api/companies/"+cid+"/conversations", nil, mc); st != 401 {
			t.Fatalf("session survived offboarding: %d", st)
		}
	})
}

// Every production write of memberships.access_epoch must be one of the
// reviewed sites above. A new site fails here until it is covered by the
// same-transaction guard.
func TestAccessEpochWriteSitesAreReviewed(t *testing.T) {
	reviewed := map[string]int{
		"people_membership.go": 1, // commitMemberPatch: after.AccessEpoch++
		"offboarding.go":       1, // globalOffboard: "access_epoch": member.AccessEpoch + 1
	}
	write := regexp.MustCompile(`AccessEpoch\s*(\+\+|\+=|=\s*[^=])|"access_epoch"\s*[:,]|access_epoch\s*=\s*access_epoch|SET\s+access_epoch`)
	files, e := filepath.Glob("*.go")
	if e != nil {
		t.Fatal(e)
	}
	found := map[string]int{}
	for _, name := range files {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		source, e := os.ReadFile(name)
		if e != nil {
			t.Fatal(e)
		}
		for _, line := range strings.Split(string(source), "\n") {
			code := strings.TrimSpace(line)
			if strings.HasPrefix(code, "//") {
				continue
			}
			// Copies of the current value (after.AccessEpoch = before.AccessEpoch)
			// and reads are not bumps.
			if strings.Contains(code, "AccessEpoch = before.AccessEpoch") {
				continue
			}
			// Scheduled messages store the epoch they were granted in their own
			// table. Writing that snapshot does not change memberships.access_epoch.
			if strings.Contains(code, "Model(&ConnectScheduledMessage{})") {
				code = strings.Replace(code, `"access_epoch",`, "", 1)
			}
			found[name] += len(write.FindAllString(code, -1))
		}
	}
	for name, n := range found {
		if n != reviewed[name] {
			t.Errorf("%s writes the access epoch %d times, %d reviewed; cover the new site in TestAccessEpochBumpsRevokeSessionsInTheSameTransaction", name, n, reviewed[name])
		}
	}
	for name, n := range reviewed {
		if found[name] != n {
			t.Errorf("reviewed site in %s not found (%d)", name, found[name])
		}
	}
}

// Review minor: database errors during an in-flight media download are
// retried, but mediaStreamFailureLimit consecutive failures cut the stream.
func TestMediaStreamFenceCutsAfterRepeatedDatabaseFailures(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	files, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s.opts.MediaStore = slowMediaStore{MediaStore: files, chunk: 16 << 10, delay: 20 * time.Millisecond}
	s.opts.MediaScanner = cleanTestScanner{}
	s.opts.MediaStreamRecheck = 100 * time.Millisecond
	room := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	content := bytes.Repeat([]byte("0123456789abcdef"), 1<<16) // 1 MiB, about 1.3 s
	media := uploadCleanTestMedia(t, s, c, cid, room, "steady.txt", content)
	financeOK(t, s, "POST", "/api/companies/"+cid+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": "steady", "body": "File", "mediaIds": []string{media}}, c)
	probe := installDBProbe(t, s.db)
	server := httptest.NewServer(s)
	defer server.Close()
	download := func(t *testing.T, table string, failures int64) (int, error) {
		t.Helper()
		r, _ := http.NewRequest("GET", server.URL+"/api/companies/"+cid+"/conversations/"+room+"/media/"+media+"/download", nil)
		r.AddCookie(mc)
		response, e := http.DefaultClient.Do(r)
		if e != nil || response.StatusCode != 200 {
			t.Fatal(e, response)
		}
		defer response.Body.Close()
		// Failures start once the response is streaming. Both account and
		// session lookup errors indicate temporary verification unavailability.
		if failures != 0 {
			probe.failNext.Store(max(failures, 0))
			probe.failReads.Store(table)
		}
		n, e := io.Copy(io.Discard, response.Body)
		probe.failReads.Store("")
		probe.failNext.Store(0)
		return int(n), e
	}
	for _, table := range []string{"users", "sessions"} {
		t.Run(table, func(t *testing.T) {
			// Fewer failures than the limit: the transfer completes.
			if n, e := download(t, table, mediaStreamFailureLimit-1); n != len(content) || e != nil {
				t.Fatalf("download with %d transient failures: %d of %d bytes, %v", mediaStreamFailureLimit-1, n, len(content), e)
			}
			// Persistent failure: the transfer is cut and never completes.
			if n, e := download(t, table, -1); n >= len(content) || e == nil {
				t.Fatalf("download completed although access could not be confirmed: %d bytes, %v", n, e)
			}
		})
	}
}
