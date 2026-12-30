package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestMeetingPhase3GuestOfficeBacklog(t *testing.T) {
	var q guestAddressQueue
	for range guestAddressBacklog {
		if !q.claim("192.0.2.1") {
			t.Fatal("a valid shared-office burst was refused")
		}
	}
	if q.claim("192.0.2.1") || !q.claim("192.0.2.2") {
		t.Fatal("one address occupied the reserved capacity")
	}
	for range guestAddressBacklog {
		q.release("192.0.2.1")
	}
	q.release("192.0.2.2")
	if len(q.pending) != 0 {
		t.Fatal("empty queue kept addresses")
	}
}

func TestMeetingGuestLinkIsolation(t *testing.T) {
	s := &Server{guestEntryGate: newCallJoinGate(), guestEntryQueue: make(chan struct{}, callCapacityMax+callTotalSlots)}
	join := func(ctx context.Context, address, link string) (func(), error) {
		req := httptest.NewRequestWithContext(ctx, "POST", "/api/meeting-guest/redeem", nil)
		return s.enterGuestRedemption(httptest.NewRecorder(), req, address, link)
	}
	first, err := join(t.Context(), "office", "popular")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var group sync.WaitGroup
	for i := range guestAddressBacklog - 1 {
		group.Go(func() {
			release, err := join(ctx, fmt.Sprintf("office-%d", i%3), "popular")
			if release != nil {
				release()
			}
			if !errors.Is(err, context.Canceled) {
				t.Errorf("unexpected waiter result: %v", err)
			}
		})
	}
	deadline := time.Now().Add(5 * time.Second)
	for len(s.guestEntryQueue) < guestAddressBacklog && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if len(s.guestEntryQueue) != guestAddressBacklog || len(s.guestEntryGate.total) != 1 {
		t.Fatal("one invitation monopolized admission workers")
	}
	if release, err := join(t.Context(), "fourth", "popular"); err == nil {
		release()
		t.Fatal("one invitation occupied reserved backlog")
	}
	for _, office := range []string{"office", "another"} {
		limited, stop := context.WithTimeout(t.Context(), time.Second)
		release, err := join(limited, office, "independent")
		stop()
		if err != nil {
			t.Fatalf("independent meeting blocked: %v", err)
		}
		release()
	}
	cancel()
	group.Wait()
	first()
	if len(s.guestEntryQueue) != 0 || len(s.guestEntryGate.total) != 0 || len(s.guestEntryByLink.links) != 0 || len(s.guestEntryByAddress.pending) != 0 {
		t.Fatal("canceled arrivals retained pending entries or workers")
	}
}

func TestMeetingPhase3GuestAddressTrust(t *testing.T) {
	s := &Server{opts: Options{TrustedProxies: []netip.Prefix{netip.MustParsePrefix("10.42.0.1/32")}}}
	r := httptest.NewRequest("POST", "/", nil)
	r.RemoteAddr = "[::ffff:192.0.2.8]:1234"
	r.Header.Set("X-Forwarded-For", "192.0.2.99")
	if got := s.clientAddress(r); got != "192.0.2.8" {
		t.Fatalf("untrusted forwarding or alternate address form changed the limit key: %s", got)
	}
	r.RemoteAddr = "10.42.0.1:1234"
	r.Header.Set("X-Forwarded-For", "192.0.2.99, ::ffff:192.0.2.8, 10.42.0.1")
	if got := s.clientAddress(r); got != "192.0.2.8" {
		t.Fatalf("trusted proxy chain selected %s", got)
	}
}

func phase3Request(ctx context.Context, s *Server, address, method, path string, data any, cookie *http.Cookie) *httptest.ResponseRecorder {
	var body bytes.Buffer
	if data != nil {
		if err := json.NewEncoder(&body).Encode(data); err != nil {
			panic(err)
		}
	}
	r := httptest.NewRequestWithContext(ctx, method, path, &body)
	r.RemoteAddr = net.JoinHostPort(address, "34121")
	r.Header.Set("Content-Type", "application/json")
	if cookie != nil {
		r.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	return w
}

func TestMeetingPhase3SharedGuestLimits(t *testing.T) {
	redis := os.Getenv("TEST_MEETING_REDIS_ADDR")
	if redis == "" {
		t.Skip("set TEST_MEETING_REDIS_ADDR for a disposable Redis primary")
	}
	f := newGuestFixture(t)
	opts := f.s.opts
	opts.Realtime.RedisAddr = redis
	opts.MeetingSharedLimits = true
	opts.ReplayCursorKey = []byte(newID("cursor"))
	makeReplica := func() *Server {
		s, err := New(f.s.db, opts)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	replicas := []*Server{makeReplica(), makeReplica(), makeReplica()}
	addr := "2001:db8::" + newID("office")[7:11]
	const redeem = "/api/meeting-guest/redeem"
	bad := map[string]any{"token": "not-an-invitation", "displayName": "Local QA"}
	for i := range guestRedeemAddressLimit {
		if w := phase3Request(t.Context(), replicas[i%3], addr, "POST", redeem, bad, nil); w.Code != 404 {
			t.Fatalf("attempt %d returned %d", i, w.Code)
		}
	}
	for _, s := range []*Server{replicas[1], makeReplica()} {
		w := phase3Request(t.Context(), s, addr, "POST", redeem, bad, nil)
		if w.Code != 429 || w.Header().Get("Retry-After") == "" {
			t.Fatalf("shared budget lost at replica change: %d", w.Code)
		}
	}
	if w := phase3Request(t.Context(), replicas[0], addr, "POST", "/api/meeting-guest/preview", map[string]any{"token": bad["token"]}, nil); w.Code != 404 {
		t.Fatalf("redeem budget interfered with preview: %d", w.Code)
	}

	token, link := f.issue(map[string]any{"maxUses": 1})
	seed := newID("proof")
	body := map[string]any{"token": token, "displayName": "Local QA", "retrySecret": strings.Repeat(seed[6:], 2)}
	var same sync.WaitGroup
	for i := range 6 {
		same.Go(func() {
			w := phase3Request(t.Context(), replicas[i%3], "2001:db8:1::"+addr[strings.LastIndexByte(addr, ':')+1:], "POST", redeem, body, nil)
			if w.Code != 200 {
				t.Errorf("valid retry returned %d", w.Code)
			}
		})
	}
	same.Wait()
	if f.linkUses(link) != 1 {
		t.Fatal("valid replica retries consumed more than one use")
	}

	opts.Realtime.RedisAddr = "127.0.0.1:1"
	unavailable := makeReplica()
	w := phase3Request(t.Context(), unavailable, "192.0.2.50", "POST", redeem, body, nil)
	if w.Code != 503 || !strings.Contains(w.Body.String(), "guest_limits_unavailable") || f.linkUses(link) != 1 {
		t.Fatalf("shared limiter outage did not fail closed: %d", w.Code)
	}
}

func TestMeetingPhase3SharedRefundWindow(t *testing.T) {
	address := os.Getenv("TEST_MEETING_REDIS_ADDR")
	if address == "" {
		t.Skip("set TEST_MEETING_REDIS_ADDR for a disposable Redis primary")
	}
	conn, err := dialRESP(t.Context(), address, "", "", 0, guestBudgetTimeout)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.close()
	office := newID("office")
	old, wait, err := takeSharedGuestBudget(conn, office, "test-refund", 1, time.Minute)
	if err != nil || wait != 0 {
		t.Fatal("initial reservation failed", err)
	}
	if _, err = conn.do(guestBudgetTimeout, "DEL", old.key); err != nil {
		t.Fatal(err)
	}
	next, wait, err := takeSharedGuestBudget(conn, office, "test-refund", 1, time.Minute)
	if err != nil || wait != 0 {
		t.Fatal("next window reservation failed", err)
	}
	old.refund(conn)
	_, wait, err = takeSharedGuestBudget(conn, office, "test-refund", 1, time.Minute)
	if err != nil || wait <= 0 {
		t.Fatal("stale refund affected the new window", err)
	}
	next.refund(conn)
	_, wait, err = takeSharedGuestBudget(conn, office, "test-refund", 1, time.Minute)
	if err != nil || wait != 0 {
		t.Fatal("current refund did not release capacity", err)
	}
}
