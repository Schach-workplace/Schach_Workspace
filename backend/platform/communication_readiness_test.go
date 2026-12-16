package platform

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/oauth2"
)

// fakeClamd answers one INSTREAM-free PING per connection like clamd does.
func fakeClamd(t *testing.T) (string, func()) {
	t.Helper()
	listener, e := net.Listen("tcp", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	go func() {
		for {
			conn, e := listener.Accept()
			if e != nil {
				return
			}
			go func(conn net.Conn) {
				defer conn.Close()
				buffer := make([]byte, 64)
				n, _ := conn.Read(buffer)
				if string(buffer[:n]) == "zPING\x00" {
					_, _ = conn.Write([]byte("PONG\x00"))
				}
			}(conn)
		}
	}()
	return listener.Addr().String(), func() { _ = listener.Close() }
}

func closedAddress(t *testing.T) string {
	t.Helper()
	listener, e := net.Listen("tcp", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	address := listener.Addr().String()
	_ = listener.Close()
	return address
}

func readiness(t *testing.T, s *Server, cid string, cookie *http.Cookie) (map[string]any, string) {
	t.Helper()
	s.readinessMu.Lock()
	s.readinessAt = s.readinessAt.AddDate(-1, 0, 0) // expire the probe cache between configuration changes
	s.readinessMu.Unlock()
	status, body, w := req(t, s, "GET", "/api/companies/"+cid+"/communication/readiness", nil, cookie)
	if status != 200 {
		t.Fatalf("readiness %d %s", status, w.Body.String())
	}
	if w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("readiness response must not be cached")
	}
	return body, w.Body.String()
}

func feature(t *testing.T, body map[string]any, name string) map[string]any {
	t.Helper()
	features, ok := body["features"].(map[string]any)
	if !ok {
		t.Fatalf("features missing: %v", body)
	}
	f, ok := features[name].(map[string]any)
	if !ok {
		t.Fatalf("feature %s missing: %v", name, features)
	}
	return f
}

func components(t *testing.T, body map[string]any) map[string]map[string]any {
	t.Helper()
	list, ok := body["components"].([]any)
	if !ok {
		t.Fatalf("components missing: %v", body)
	}
	out := map[string]map[string]any{}
	for _, raw := range list {
		c := raw.(map[string]any)
		out[c["name"].(string)] = c
	}
	return out
}

func TestHealthCertifiesOnlyDatabaseLiveness(t *testing.T) {
	s, _ := testServer(t)
	status, body, w := req(t, s, "GET", "/api/health", nil, nil)
	if status != 200 || body["ok"] != true {
		t.Fatalf("health %d %s", status, w.Body.String())
	}
	if body["scope"] != "database" {
		t.Fatalf("health must state it covers only the database: %s", w.Body.String())
	}
	checks, _ := body["checks"].(map[string]any)
	if checks["database"] != "reachable" || len(checks) != 1 {
		t.Fatalf("health checks = %v", checks)
	}
	for _, claim := range []string{"call", "scan", "push", "livekit", "clamav", "features"} {
		if strings.Contains(strings.ToLower(w.Body.String()), claim) {
			t.Fatalf("public health must not claim %q readiness: %s", claim, w.Body.String())
		}
	}
}

func TestCommunicationReadinessReportsMissingDependenciesWithoutDetailForMembers(t *testing.T) {
	s, c, cid, _, _, mc := conversationFixture(t)
	if status, _, _ := req(t, s, "GET", "/api/companies/"+cid+"/communication/readiness", nil, nil); status != 401 {
		t.Fatalf("unauthenticated readiness returned %d", status)
	}
	body, raw := readiness(t, s, cid, mc)
	if body["ready"] != false {
		t.Fatalf("readiness without providers must not be ready: %s", raw)
	}
	for _, name := range []string{"calls", "mediaScanning", "pushAlerts"} {
		f := feature(t, body, name)
		if f["available"] != false || f["reason"] != "not_configured" {
			t.Fatalf("%s = %v", name, f)
		}
	}
	if push := feature(t, body, "pushAlerts"); push["android"] != false || push["ios"] != false {
		t.Fatalf("push platforms = %v", push)
	}
	if _, present := body["components"]; present {
		t.Fatalf("member received operator component detail: %s", raw)
	}
	// Company leadership is not the platform operator.
	addPerson(t, s, c, cid, "company-admin@example.com", "admin")
	if body, raw := readiness(t, s, cid, login(t, s, "company-admin@example.com")); body["components"] != nil {
		t.Fatalf("company admin received operator component detail: %s", raw)
	}
	body, raw = readiness(t, s, cid, c)
	parts := components(t, body)
	for _, name := range []string{"postgresql", "livekit", "clamav", "media_store", "fcm", "apns"} {
		if parts[name] == nil {
			t.Fatalf("component %s missing: %s", name, raw)
		}
	}
	for _, name := range []string{"livekit", "clamav", "media_store", "fcm", "apns"} {
		if parts[name]["state"] != "not_configured" {
			t.Fatalf("%s = %v", name, parts[name])
		}
	}
	if !strings.Contains(raw, "LIVEKIT_INTERNAL_URL") || !strings.Contains(raw, "CLAMAV_ADDRESS") || !strings.Contains(raw, "FCM_SERVICE_ACCOUNT_FILE") || !strings.Contains(raw, "APNS_AUTH_KEY_FILE") {
		t.Fatalf("operator detail must name the missing settings: %s", raw)
	}
	database := parts["postgresql"]
	if s.db.Dialector.Name() == "postgres" {
		if database["state"] != "reachable" {
			t.Fatalf("postgresql = %v", database)
		}
	} else if database["state"] != "not_configured" || !strings.Contains(raw, "DATABASE_URL") {
		t.Fatalf("SQLite fallback must not certify PostgreSQL: %v", database)
	}
}

func TestCommunicationReadinessProbesProvidersWithoutLeakingSecrets(t *testing.T) {
	s, c, cid, _, _, mc := conversationFixture(t)
	livekit := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("OK")) }))
	defer livekit.Close()
	clamd, stop := fakeClamd(t)
	defer stop()
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s.opts.LiveKitURL = livekit.URL
	s.opts.LiveKitAPIKey = "lab-key-identifier"
	s.opts.LiveKitAPISecret = "lab-secret-value-at-least-32-characters"
	s.opts.MediaStore = store
	s.opts.MediaScanner = ClamAVScanner{Address: clamd}
	s.opts.PushSender = &NativePushProviders{FCMProject: "lab-project-id", FCMToken: oauth2.StaticTokenSource(&oauth2.Token{AccessToken: "lab-access-token"})}

	body, raw := readiness(t, s, cid, mc)
	for _, name := range []string{"calls", "mediaScanning", "pushAlerts"} {
		if f := feature(t, body, name); f["available"] != true || f["reason"] != nil {
			t.Fatalf("%s = %v (%s)", name, f, raw)
		}
	}
	if push := feature(t, body, "pushAlerts"); push["android"] != true || push["ios"] != false {
		t.Fatalf("push platforms = %v", push)
	}
	if body["ready"] != true {
		t.Fatalf("all providers present but not ready: %s", raw)
	}
	for _, private := range []string{"127.0.0.1", "lab-key-identifier", "lab-secret", "lab-project-id", "lab-access-token", "components"} {
		if strings.Contains(raw, private) {
			t.Fatalf("member readiness leaked %q: %s", private, raw)
		}
	}
	body, raw = readiness(t, s, cid, c)
	parts := components(t, body)
	if parts["livekit"]["state"] != "reachable" || parts["clamav"]["state"] != "reachable" || parts["media_store"]["state"] != "configured" || parts["fcm"]["state"] != "configured" || parts["apns"]["state"] != "not_configured" {
		t.Fatalf("operator components = %s", raw)
	}
	for _, secret := range []string{"lab-key-identifier", "lab-secret", "lab-access-token"} {
		if strings.Contains(raw, secret) {
			t.Fatalf("operator readiness leaked credential %q: %s", secret, raw)
		}
	}

	// QA-005-02: removing RTC or scanner reachability degrades only that feature.
	s.opts.LiveKitURL = "http://" + closedAddress(t)
	s.opts.MediaScanner = ClamAVScanner{Address: closedAddress(t)}
	body, raw = readiness(t, s, cid, mc)
	for _, name := range []string{"calls", "mediaScanning"} {
		if f := feature(t, body, name); f["available"] != false || f["reason"] != "unreachable" {
			t.Fatalf("%s = %v (%s)", name, f, raw)
		}
	}
	if body["ready"] != false || feature(t, body, "pushAlerts")["available"] != true {
		t.Fatalf("degraded readiness = %s", raw)
	}
	// Fail-closed gates are unchanged: an unconfigured scanner still quarantines.
	s.opts.MediaScanner = nil
	body, raw = readiness(t, s, cid, mc)
	if f := feature(t, body, "mediaScanning"); f["reason"] != "not_configured" {
		t.Fatalf("mediaScanning = %v (%s)", f, raw)
	}
}

func TestClamAVPingRequiresPong(t *testing.T) {
	address, stop := fakeClamd(t)
	defer stop()
	if e := (ClamAVScanner{Address: address}).Ping(context.Background()); e != nil {
		t.Fatalf("ping: %v", e)
	}
	silent, e := net.Listen("tcp", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	defer silent.Close()
	go func() {
		conn, e := silent.Accept()
		if e == nil {
			_, _ = conn.Write([]byte("UNKNOWN COMMAND\x00"))
			_ = conn.Close()
		}
	}()
	if e := (ClamAVScanner{Address: silent.Addr().String()}).Ping(context.Background()); e == nil {
		t.Fatal("non-PONG reply accepted as reachable scanner")
	}
}

// slowClamd answers PING after a delay and counts probes.
func slowClamd(t *testing.T, delay time.Duration, pings *atomic.Int32) string {
	t.Helper()
	listener, e := net.Listen("tcp", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { _ = listener.Close() })
	go func() {
		for {
			conn, e := listener.Accept()
			if e != nil {
				return
			}
			go func(conn net.Conn) {
				defer conn.Close()
				buffer := make([]byte, 64)
				n, _ := conn.Read(buffer)
				if string(buffer[:n]) == "zPING\x00" {
					pings.Add(1)
					time.Sleep(delay)
					_, _ = conn.Write([]byte("PONG\x00"))
				}
			}(conn)
		}
	}()
	return listener.Addr().String()
}

func TestReadinessProbesRunOnceConcurrentlyForConcurrentCallers(t *testing.T) {
	s, _ := testServer(t)
	const delay = 400 * time.Millisecond
	var liveKitHits, pings atomic.Int32
	livekit := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		liveKitHits.Add(1)
		time.Sleep(delay)
		_, _ = w.Write([]byte("OK"))
	}))
	defer livekit.Close()
	s.opts.LiveKitURL = livekit.URL
	s.opts.LiveKitAPIKey = "lab-key-identifier"
	s.opts.LiveKitAPISecret = "lab-secret-value-at-least-32-characters"
	s.opts.MediaScanner = ClamAVScanner{Address: slowClamd(t, delay, &pings)}

	begin := time.Now()
	var group sync.WaitGroup
	for range 12 {
		group.Add(1)
		go func() {
			defer group.Done()
			parts, _, e := s.readinessComponents(context.Background())
			if e != nil || len(parts) != 7 {
				t.Errorf("readiness = %v, %v", parts, e)
			}
		}()
	}
	group.Wait()
	elapsed := time.Since(begin)
	if liveKitHits.Load() != 1 || pings.Load() != 1 {
		t.Fatalf("concurrent callers ran %d LiveKit and %d scanner probes, want one round", liveKitHits.Load(), pings.Load())
	}
	// Serial probing would take at least 2×delay; concurrent probing ≈ the slowest probe.
	if elapsed >= 2*delay-50*time.Millisecond {
		t.Fatalf("probe round took %v, want about the slowest probe (%v)", elapsed, delay)
	}
	// Within the cache window callers get the cached result without probing.
	if _, _, e := s.readinessComponents(context.Background()); e != nil || liveKitHits.Load() != 1 {
		t.Fatalf("cached read probed again: hits=%d err=%v", liveKitHits.Load(), e)
	}
}

func TestReadinessCallerCanLeaveAnInFlightProbe(t *testing.T) {
	s, _ := testServer(t)
	release := make(chan struct{})
	livekit := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { <-release }))
	defer livekit.Close()
	defer close(release)
	s.opts.LiveKitURL = livekit.URL
	s.opts.LiveKitAPIKey = "lab-key-identifier"
	s.opts.LiveKitAPISecret = "lab-secret-value-at-least-32-characters"
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	begin := time.Now()
	if _, _, e := s.readinessComponents(ctx); e == nil {
		t.Fatal("cancelled caller received a result before the probe finished")
	}
	if waited := time.Since(begin); waited > time.Second {
		t.Fatalf("cancelled caller waited %v", waited)
	}
}

func TestReadinessIsNotReadyWhenDatabaseUnreachable(t *testing.T) {
	s, _ := testServer(t)
	livekit := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("OK")) }))
	defer livekit.Close()
	clamd, stop := fakeClamd(t)
	defer stop()
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s.opts.LiveKitURL = livekit.URL
	s.opts.LiveKitAPIKey = "lab-key-identifier"
	s.opts.LiveKitAPISecret = "lab-secret-value-at-least-32-characters"
	s.opts.MediaStore = store
	s.opts.MediaScanner = ClamAVScanner{Address: clamd}
	s.opts.PushSender = &NativePushProviders{FCMToken: oauth2.StaticTokenSource(&oauth2.Token{AccessToken: "x"})}
	raw, e := s.db.DB()
	if e != nil {
		t.Fatal(e)
	}
	_ = raw.Close()
	report, e := s.readinessReport(context.Background(), true)
	if e != nil {
		t.Fatal(e)
	}
	if report["ready"] != false {
		t.Fatalf("unreachable database reported ready: %v", report)
	}
	for _, c := range report["components"].([]readinessComponent) {
		if c.Name == "postgresql" && c.State != readinessUnreachable {
			t.Fatalf("postgresql = %+v", c)
		}
	}
}
