package platform

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

const strongPassword = "A-strong-password!2026"

func loginFrom(t *testing.T, s *Server, remote, forwarded, email, password string) (int, map[string]any) {
	t.Helper()
	r := httptest.NewRequest("POST", "/api/auth/login", strings.NewReader(`{"email":"`+email+`","password":"`+password+`"}`))
	r.Header.Set("Content-Type", "application/json")
	r.RemoteAddr = remote
	if forwarded != "" {
		r.Header.Set("X-Forwarded-For", forwarded)
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	out := map[string]any{}
	_ = decodeJSONBody(w, &out)
	return w.Code, out
}

func proxiedServer(t *testing.T) *Server {
	t.Helper()
	db := testDatabase(t)
	if err := Bootstrap(db, "founder@example.com", strongPassword, "Founder"); err != nil {
		t.Fatal(err)
	}
	s, err := New(db, Options{AllowedOrigins: []string{"http://localhost:5173"}, TrustedProxies: []netip.Prefix{netip.MustParsePrefix("172.16.0.0/12")}})
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// Behind the documented reverse proxy every request arrives from the proxy
// address. One client's failures must not lock the account for everyone.
func TestLoginThrottleUsesForwardedClientBehindTrustedProxy(t *testing.T) {
	s := proxiedServer(t)
	for i := 0; i < 6; i++ {
		if st, _ := loginFrom(t, s, "172.18.0.1:5000", "203.0.113.9", "founder@example.com", "wrong-password-123"); st != 401 {
			t.Fatalf("attempt %d: %d", i, st)
		}
	}
	if st, b := loginFrom(t, s, "172.18.0.1:5000", "203.0.113.9", "founder@example.com", strongPassword); st != 429 {
		t.Fatalf("attacker should be throttled: %d %v", st, b)
	}
	if st, b := loginFrom(t, s, "172.18.0.1:5000", "198.51.100.7", "founder@example.com", strongPassword); st != 200 {
		t.Fatalf("legitimate user behind same proxy was locked out: %d %v", st, b)
	}
}

// An untrusted peer cannot choose its throttle key by sending the header.
func TestLoginThrottleIgnoresForwardedHeaderFromUntrustedPeer(t *testing.T) {
	s := proxiedServer(t)
	for i := 0; i < 6; i++ {
		loginFrom(t, s, "192.0.2.50:4000", "203.0.113."+string(rune('1'+i)), "founder@example.com", "wrong-password-123")
	}
	if st, _ := loginFrom(t, s, "192.0.2.50:4000", "198.51.100.200", "founder@example.com", strongPassword); st != 429 {
		t.Fatalf("spoofed X-Forwarded-For bypassed throttle: %d", st)
	}
}

func TestClientAddressTakesRightmostUntrustedHop(t *testing.T) {
	s := proxiedServer(t)
	for _, c := range []struct{ remote, xff, want string }{
		{"172.18.0.1:1", "", "172.18.0.1"},
		{"172.18.0.1:1", "203.0.113.9", "203.0.113.9"},
		{"172.18.0.1:1", "6.6.6.6, 203.0.113.9", "203.0.113.9"},
		{"172.18.0.1:1", "203.0.113.9, 172.20.0.5", "203.0.113.9"},
		{"172.18.0.1:1", "not-an-ip", "172.18.0.1"},
		{"192.0.2.50:1", "203.0.113.9", "192.0.2.50"},
	} {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = c.remote
		if c.xff != "" {
			r.Header.Set("X-Forwarded-For", c.xff)
		}
		if got := s.clientAddress(r); got != c.want {
			t.Errorf("%s %q: got %s want %s", c.remote, c.xff, got, c.want)
		}
	}
}

// Rotating emails from one address (password spraying) hits a per-address budget.
func TestLoginThrottleLimitsSprayingAcrossEmails(t *testing.T) {
	s, _ := testServer(t)
	limited := false
	for i := 0; i < loginAddressLimit+1; i++ {
		email := "nobody" + strings.Repeat("x", i%40) + string(rune('a'+i%26)) + "@example.com"
		if st, _ := loginFrom(t, s, "192.0.2.77:1", "", email, "wrong-password-123"); st == 429 {
			limited = true
			break
		}
	}
	if !limited {
		t.Fatal("per-address login budget never applied")
	}
}

func TestMFAFailuresAreLimitedPerAccount(t *testing.T) {
	s, db := testServer(t)
	key := make([]byte, 32)
	for i := range key {
		key[i] = byte(i + 1)
	}
	s.opts.MFAEncryptionKey = key
	cookie := login(t, s, "founder@example.com")
	enableTestMFA(t, s, db, cookie)
	for i := 0; i < mfaFailureLimit; i++ {
		// Different client addresses: the per-account limit must still apply.
		r := httptest.NewRequest("POST", "/api/auth/login", strings.NewReader(`{"email":"founder@example.com","password":"`+strongPassword+`","code":"000000"}`))
		r.Header.Set("Content-Type", "application/json")
		r.RemoteAddr = "198.51.100." + string(rune('1'+i%9)) + ":1"
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code != 401 {
			t.Fatalf("attempt %d: %d %s", i, w.Code, w.Body)
		}
	}
	r := httptest.NewRequest("POST", "/api/auth/login", strings.NewReader(`{"email":"founder@example.com","password":"`+strongPassword+`","code":"000000"}`))
	r.Header.Set("Content-Type", "application/json")
	r.RemoteAddr = "192.0.2.200:1"
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	if w.Code != http.StatusTooManyRequests {
		t.Fatalf("MFA guessing not limited per account: %d %s", w.Code, w.Body)
	}
}

func TestPasswordRecheckIsLimitedPerUser(t *testing.T) {
	s, _ := testServer(t)
	cookie := login(t, s, "founder@example.com")
	for i := 0; i < passwordRecheckLimit; i++ {
		if st, _, w := req(t, s, "POST", "/api/auth/password", map[string]any{"currentPassword": "wrong-password-123", "newPassword": "Another-strong-pass!1"}, cookie); st != 403 {
			t.Fatalf("attempt %d: %d %s", i, st, w.Body)
		}
	}
	if st, _, w := req(t, s, "POST", "/api/auth/password", map[string]any{"currentPassword": strongPassword, "newPassword": "Another-strong-pass!1"}, cookie); st != 429 {
		t.Fatalf("current-password guessing not limited: %d %s", st, w.Body)
	}
}

func decodeJSONBody(w *httptest.ResponseRecorder, out *map[string]any) error {
	return json.Unmarshal(w.Body.Bytes(), out)
}

func enableTestMFA(t *testing.T, s *Server, _ *gorm.DB, cookie *http.Cookie) {
	t.Helper()
	st, start, w := req(t, s, "POST", "/api/auth/mfa/setup", map[string]any{"password": strongPassword}, cookie)
	if st != 200 {
		t.Fatalf("mfa setup %d %s", st, w.Body)
	}
	decoded, e := mfaSecretEncoding.DecodeString(start["secret"].(string))
	if e != nil {
		t.Fatal(e)
	}
	code := totpCode(decoded, time.Now().Unix()/30, 6)
	if st, _, w := req(t, s, "POST", "/api/auth/mfa/confirm", map[string]any{"code": code}, cookie); st != 200 {
		t.Fatalf("mfa confirm %d %s", st, w.Body)
	}
}

// The operator's identity-verification reason is private to the operator; the
// company Activity feed (readable by leadership and viewers) only records that
// a recovery happened.
func TestOperatorRecoveryReasonStaysOutOfCompanyActivity(t *testing.T) {
	_, db := testServer(t)
	if e := RecoverAccount(db, "founder@example.com", "Recovered-password!2026", true, "PRIVATE-ID-CHECK-REASON"); e != nil {
		t.Fatal(e)
	}
	var leaked, recorded int64
	if e := db.Model(&Activity{}).Where("detail LIKE ?", "%PRIVATE-ID-CHECK-REASON%").Count(&leaked).Error; e != nil {
		t.Fatal(e)
	}
	if e := db.Model(&Activity{}).Where("action = ?", "operator_mfa_recovery").Count(&recorded).Error; e != nil {
		t.Fatal(e)
	}
	if leaked != 0 || recorded == 0 {
		t.Fatalf("leaked=%d recorded=%d", leaked, recorded)
	}
}
