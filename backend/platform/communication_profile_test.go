package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"gorm.io/gorm"
)

// T013.01 profile harness for the Connect hot write paths. It is opt-in
// (CONNECT_PROFILE=1) because it measures rather than asserts. Statement
// counts per operation run on any database; the concurrent load section
// (latency percentiles, lock-wait sampling, pg_stat_statements) needs
// TEST_DATABASE_URL. Results are recorded in
// docs/connect-2.0/evidence/T013_PROFILE.md.

const profileMembers = 30

type profileFixture struct {
	s       *Server
	db      *gorm.DB
	cid     string
	conv    string
	cookies []*http.Cookie
	devices []string
}

func countStatements(db *gorm.DB) *atomic.Int64 {
	var n atomic.Int64
	inc := func(*gorm.DB) { n.Add(1) }
	cb := db.Callback()
	_ = cb.Query().After("gorm:query").Register("t013:count_query", inc)
	_ = cb.Create().After("gorm:create").Register("t013:count_create", inc)
	_ = cb.Update().After("gorm:update").Register("t013:count_update", inc)
	_ = cb.Delete().After("gorm:delete").Register("t013:count_delete", inc)
	_ = cb.Row().After("gorm:row").Register("t013:count_row", inc)
	_ = cb.Raw().After("gorm:raw").Register("t013:count_raw", inc)
	return &n
}

func newProfileFixture(t *testing.T, members, writers int) *profileFixture {
	t.Helper()
	s, db := testServer(t)
	s.opts.LiveKitURL = "http://127.0.0.1:9"
	s.opts.LiveKitAPIKey = "profile-key"
	s.opts.LiveKitAPISecret = "01234567890123456789012345678901"
	owner := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, owner)
	ids := []string{me(t, s, owner)}
	f := &profileFixture{s: s, db: db, cid: cid, cookies: []*http.Cookie{owner}}
	for i := 0; i < members; i++ {
		email := fmt.Sprintf("profile%02d@example.com", i)
		ids = append(ids, addPerson(t, s, owner, cid, email, "member"))
		if i < writers-1 {
			f.cookies = append(f.cookies, login(t, s, email))
		}
	}
	f.conv = newConversation(t, s, owner, cid, ids, "group")
	for i, c := range f.cookies {
		body := map[string]any{"deviceId": fmt.Sprintf("profile-device-%04d", i), "platform": "android", "name": "Profile", "pushProvider": "fcm", "pushToken": fmt.Sprintf("profile-token-%d", i)}
		f.devices = append(f.devices, financeOK(t, s, "POST", "/api/devices", body, c)["id"].(string))
	}
	return f
}

// profileCall is goroutine safe: it never calls t.Fatal.
func profileCall(s *Server, method, path string, body any, c *http.Cookie) (int, map[string]any) {
	var b bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&b).Encode(body)
	}
	r := httptest.NewRequest(method, path, &b)
	r.Header.Set("Content-Type", "application/json")
	r.AddCookie(c)
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	out := map[string]any{}
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	return w.Code, out
}

type profileWriter struct {
	f        *profileFixture
	c        *http.Cookie
	device   string
	tag      string
	n        int
	lastMsg  string
	lastRev  float64
	lastSeq  float64
	lastCall string
}

func (w *profileWriter) do(op string) int {
	w.n++
	root := "/api/companies/" + w.f.cid + "/conversations/" + w.f.conv
	if w.lastMsg == "" && op != "post" && op != "call_start" && op != "sync" && op != "list" {
		w.do("post")
	}
	if w.lastCall == "" && op == "call_join" {
		w.do("call_start")
	}
	switch op {
	case "post":
		st, b := profileCall(w.f.s, "POST", root+"/messages", map[string]any{"clientMessageId": fmt.Sprintf("%s-%d", w.tag, w.n), "body": "Profile message"}, w.c)
		if m, ok := b["message"].(map[string]any); ok {
			w.lastMsg, w.lastRev, w.lastSeq = m["id"].(string), m["revision"].(float64), m["sequence"].(float64)
		}
		return st
	case "edit":
		st, b := profileCall(w.f.s, "PATCH", root+"/messages/"+w.lastMsg, map[string]any{"expectedRevision": w.lastRev, "body": fmt.Sprintf("Edited %d", w.n)}, w.c)
		if m, ok := b["message"].(map[string]any); ok {
			w.lastRev = m["revision"].(float64)
		}
		return st
	case "react":
		st, _ := profileCall(w.f.s, "POST", root+"/messages/"+w.lastMsg+"/reactions", map[string]any{"emoji": communicationReactionEmoji[0], "active": w.n%2 == 0}, w.c)
		return st
	case "read":
		st, _ := profileCall(w.f.s, "POST", root+"/read", map[string]any{"sequence": w.lastSeq}, w.c)
		return st
	case "call_start":
		st, b := profileCall(w.f.s, "POST", root+"/calls", map[string]any{"kind": "audio", "retryKey": fmt.Sprintf("%s-call-%d", w.tag, w.n)}, w.c)
		if id, ok := b["id"].(string); ok {
			w.lastCall = id
		}
		return st
	case "call_join":
		st, _ := profileCall(w.f.s, "POST", "/api/companies/"+w.f.cid+"/calls/"+w.lastCall+"/token", map[string]any{"deviceId": w.device}, w.c)
		return st
	case "sync":
		st, _ := profileCall(w.f.s, "GET", root+"/sync", nil, w.c)
		return st
	case "list":
		st, _ := profileCall(w.f.s, "GET", root+"/messages", nil, w.c)
		return st
	}
	panic(op)
}

type slowProfileSender struct {
	delay time.Duration
	sent  atomic.Int64
}

func (p *slowProfileSender) Send(ctx context.Context, _ CommunicationDevice, _ PushHint) error {
	select {
	case <-time.After(p.delay):
	case <-ctx.Done():
		return ctx.Err()
	}
	p.sent.Add(1)
	return nil
}

func percentile(sorted []time.Duration, p float64) time.Duration {
	if len(sorted) == 0 {
		return 0
	}
	i := int(float64(len(sorted)-1) * p)
	return sorted[i]
}

var profileOps = []string{"post", "edit", "react", "read", "call_start", "call_join", "sync", "list"}

func TestCommunicationHotPathProfile(t *testing.T) {
	if os.Getenv("CONNECT_PROFILE") != "1" {
		t.Skip("set CONNECT_PROFILE=1 to run the T013 profile harness")
	}
	f := newProfileFixture(t, profileMembers, 4)
	counter := countStatements(f.db)
	postgres := f.db.Dialector.Name() == "postgres"
	statements := postgres && f.db.Exec("SELECT 1 FROM public.pg_stat_statements LIMIT 1").Error == nil
	pgCalls := func() int64 {
		var n int64
		f.db.Raw("SELECT COALESCE(sum(calls),0) FROM public.pg_stat_statements WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database()) AND query NOT ILIKE '%pg_stat_statements%'").Scan(&n)
		return n
	}
	w := &profileWriter{f: f, c: f.cookies[1], device: f.devices[1], tag: "count"}
	for range 3 {
		w.do("post")
	}
	t.Logf("T013 statement counts, %d company members in the room, dialect %s", profileMembers+1, f.db.Dialector.Name())
	t.Logf("| Operation | Status | GORM statements | pg_stat_statements calls |")
	for _, op := range profileOps {
		w.do(op) // warm the path and its prerequisites
		if statements {
			f.db.Exec("SELECT public.pg_stat_statements_reset()")
		}
		counter.Store(0)
		st := w.do(op)
		n := counter.Load()
		pg := "n/a"
		if statements {
			pg = fmt.Sprint(pgCalls())
		}
		t.Logf("| %s | %d | %d | %s |", op, st, n, pg)
	}
	// Outbox delivery of one event (worker path holding the room lock).
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 1000); e != nil {
		t.Fatal(e)
	}
	w.do("post")
	if statements {
		f.db.Exec("SELECT public.pg_stat_statements_reset()")
	}
	counter.Store(0)
	if n, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil || n != 1 {
		t.Fatal("outbox", n, e)
	}
	pg := "n/a"
	if statements {
		pg = fmt.Sprint(pgCalls())
	}
	t.Logf("| outbox delivery (1 event) | - | %d | %s |", counter.Load(), pg)
	if !postgres {
		t.Log("concurrent load section needs TEST_DATABASE_URL")
		return
	}
	raw, _ := f.db.DB()
	raw.SetMaxOpenConns(64)
	sender := &slowProfileSender{delay: 100 * time.Millisecond}
	f.s.opts.PushSender = sender
	duration := 15 * time.Second
	if v, e := time.ParseDuration(os.Getenv("CONNECT_PROFILE_DURATION")); e == nil {
		duration = v
	}
	ctx, cancel := context.WithTimeout(context.Background(), duration)
	defer cancel()
	origin := httptest.NewServer(f.s)
	defer origin.Close()
	var wg sync.WaitGroup
	// Subscribers: real stream sockets; half read slowly.
	endpoint := "ws" + strings.TrimPrefix(origin.URL, "http") + "/api/companies/" + f.cid + "/conversations/" + f.conv + "/stream"
	const subscribers = 24
	var hints atomic.Int64
	for i := range subscribers {
		ws, _, e := websocket.Dial(ctx, endpoint, &websocket.DialOptions{HTTPHeader: http.Header{"Cookie": {f.cookies[i%len(f.cookies)].String()}}})
		if e != nil {
			t.Fatal(e)
		}
		wg.Add(1)
		go func(i int, ws *websocket.Conn) {
			defer wg.Done()
			defer ws.CloseNow()
			for ctx.Err() == nil {
				if _, _, e := ws.Read(ctx); e != nil {
					return
				}
				hints.Add(1)
				if i%2 == 1 {
					time.Sleep(200 * time.Millisecond)
				}
			}
		}(i, ws)
	}
	var mu sync.Mutex
	latency := map[string][]time.Duration{}
	failures := map[string]int{}
	record := func(op string, start time.Time, st int) {
		mu.Lock()
		defer mu.Unlock()
		latency[op] = append(latency[op], time.Since(start))
		if st != 200 {
			failures[op]++
		}
	}
	for i, c := range f.cookies {
		wg.Add(1)
		go func(w *profileWriter) {
			defer wg.Done()
			cycle := []string{"post", "edit", "react", "read", "post", "call_start", "call_join"}
			for k := 0; ctx.Err() == nil; k++ {
				op := cycle[k%len(cycle)]
				start := time.Now()
				record(op, start, w.do(op))
			}
		}(&profileWriter{f: f, c: c, device: f.devices[i], tag: fmt.Sprintf("load%d", i)})
	}
	for i := range 4 {
		wg.Add(1)
		go func(w *profileWriter) {
			defer wg.Done()
			for k := 0; ctx.Err() == nil; k++ {
				op := []string{"sync", "list"}[k%2]
				start := time.Now()
				record(op, start, w.do(op))
			}
		}(&profileWriter{f: f, c: f.cookies[i%len(f.cookies)], tag: fmt.Sprintf("reader%d", i)})
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		for ctx.Err() == nil {
			_, _ = f.s.RunCommunicationOutbox(ctx, 100)
			_, _ = f.s.RunCommunicationPush(ctx, time.Now())
			time.Sleep(20 * time.Millisecond)
		}
	}()
	// Lock-wait sampler: backends of this database waiting on a heavyweight lock.
	waiting, blockers := map[string]int{}, map[string]int{}
	samples, waitSamples := 0, 0
	wg.Add(1)
	go func() {
		defer wg.Done()
		ticker := time.NewTicker(10 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				var rows []struct{ Query, Blocker string }
				// The blocker's current (or, if idle in transaction, last) statement
				// attributes the wait to the code path holding the lock.
				f.db.Raw("SELECT left(regexp_replace(w.query,'\\s+',' ','g'),90) AS query, COALESCE((SELECT left(regexp_replace(b.query,'\\s+',' ','g'),70) FROM pg_stat_activity b WHERE b.pid=(pg_blocking_pids(w.pid))[1]),'') AS blocker FROM pg_stat_activity w WHERE w.datname=current_database() AND w.pid<>pg_backend_pid() AND w.wait_event_type='Lock'").Scan(&rows)
				samples++
				waitSamples += len(rows)
				for _, r := range rows {
					waiting[r.Query]++
					blockers[r.Blocker]++
				}
			}
		}
	}()
	if statements {
		f.db.Exec("SELECT public.pg_stat_statements_reset()")
	}
	wg.Wait()
	t.Logf("T013 concurrent load: %s, %d members, %d writers, 4 HTTP readers, %d stream sockets (half slow), push sender 100ms", duration, profileMembers+1, len(f.cookies), subscribers)
	t.Logf("| Operation | Count | Non-200 | p50 | p95 | p99 | max |")
	for _, op := range profileOps {
		d := latency[op]
		sort.Slice(d, func(i, j int) bool { return d[i] < d[j] })
		max := time.Duration(0)
		if len(d) > 0 {
			max = d[len(d)-1]
		}
		t.Logf("| %s | %d | %d | %s | %s | %s | %s |", op, len(d), failures[op], percentile(d, .5).Round(time.Millisecond/10), percentile(d, .95).Round(time.Millisecond/10), percentile(d, .99).Round(time.Millisecond/10), max.Round(time.Millisecond/10))
	}
	t.Logf("lock-wait sampling: %d samples at 10ms, %d backend-samples waiting on Lock (~%s backend-time)", samples, waitSamples, time.Duration(waitSamples)*10*time.Millisecond)
	type kv struct {
		q string
		n int
	}
	top := []kv{}
	for q, n := range waiting {
		top = append(top, kv{q, n})
	}
	sort.Slice(top, func(i, j int) bool { return top[i].n > top[j].n })
	for i, e := range top {
		if i == 6 {
			break
		}
		t.Logf("  waiting %4d × %s", e.n, e.q)
	}
	top = top[:0]
	for q, n := range blockers {
		top = append(top, kv{q, n})
	}
	sort.Slice(top, func(i, j int) bool { return top[i].n > top[j].n })
	for i, e := range top {
		if i == 8 {
			break
		}
		t.Logf("  blocked by %4d × %s", e.n, e.q)
	}
	t.Logf("stream hints received: %d; push sends: %d", hints.Load(), sender.sent.Load())
	if statements {
		var total struct {
			Calls int64
			Ms    float64
		}
		f.db.Raw("SELECT COALESCE(sum(calls),0) AS calls, COALESCE(sum(total_exec_time),0) AS ms FROM public.pg_stat_statements WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())").Scan(&total)
		t.Logf("pg_stat_statements during load: %d calls, %.0f ms total execution", total.Calls, total.Ms)
	}
	var seqs []int64
	f.db.Model(&Message{}).Where("conversation_id=?", f.conv).Order("sequence").Pluck("sequence", &seqs)
	for i, v := range seqs {
		if v != int64(i+1) {
			t.Fatalf("message sequences not contiguous at %d: %d", i, v)
		}
	}
	t.Logf("message sequences contiguous 1..%d", len(seqs))
}
