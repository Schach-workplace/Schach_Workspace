package platform

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"
)

type captureMailer struct {
	mu   sync.Mutex
	sent []EmailMessage
	fail error
}

func (m *captureMailer) Send(_ context.Context, msg EmailMessage) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.fail != nil {
		return m.fail
	}
	m.sent = append(m.sent, msg)
	return nil
}

func resetServer(t *testing.T, key bool) (*Server, *captureMailer) {
	t.Helper()
	db := testDatabase(t)
	if err := Bootstrap(db, "founder@example.com", strongPassword, "Founder"); err != nil {
		t.Fatal(err)
	}
	mailer := &captureMailer{}
	opts := Options{AllowedOrigins: []string{"http://localhost:5173"}, Mailer: mailer, PublicBaseURL: "https://work.example.test"}
	if key {
		opts.MFAEncryptionKey = []byte("0123456789abcdef0123456789abcdef")
	}
	s, err := New(db, opts)
	if err != nil {
		t.Fatal(err)
	}
	return s, mailer
}

var resetLink = regexp.MustCompile(`https://work\.example\.test/#/reset-password\?token=([0-9a-f]{64})`)

func requestReset(t *testing.T, s *Server, email string) map[string]any {
	t.Helper()
	st, b, _ := req(t, s, "POST", "/api/auth/password-reset/request", map[string]any{"email": email}, nil)
	if st != 202 {
		t.Fatalf("request reset: %d %v", st, b)
	}
	return b
}

func deliveredToken(t *testing.T, s *Server, m *captureMailer) string {
	t.Helper()
	if _, err := s.RunEmailOutbox(t.Context(), 10); err != nil {
		t.Fatal(err)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.sent) == 0 {
		t.Fatal("no email sent")
	}
	match := resetLink.FindStringSubmatch(m.sent[len(m.sent)-1].Body)
	if match == nil {
		t.Fatal("email has no reset link")
	}
	return match[1]
}

func TestPasswordResetByEmailChangesPasswordOnceAndSignsOut(t *testing.T) {
	for _, sealed := range []bool{false, true} {
		t.Run(map[bool]string{false: "plain", true: "sealed"}[sealed], func(t *testing.T) {
			s, mailer := resetServer(t, sealed)
			old := login(t, s, "founder@example.com")
			known := requestReset(t, s, "Founder@Example.com ")
			token := deliveredToken(t, s, mailer)
			if mailer.sent[0].To != "founder@example.com" {
				t.Fatal("sent to wrong address", mailer.sent[0].To)
			}
			var stored EmailOutbox
			if err := s.db.First(&stored).Error; err != nil {
				t.Fatal(err)
			}
			if len(stored.Body) != 0 || stored.SentAt == nil {
				t.Fatal("delivered email body must be scrubbed", len(stored.Body))
			}
			var count int64
			s.db.Model(&PasswordResetToken{}).Where("token_hash=?", token).Count(&count)
			if count != 0 {
				t.Fatal("raw token must never be stored")
			}

			if st, _, _ := req(t, s, "POST", "/api/auth/password-reset/confirm", map[string]any{"token": token, "password": "Reset12"}, nil); st != 422 {
				t.Fatalf("seven-character reset password returned %d", st)
			}
			st, b, _ := req(t, s, "POST", "/api/auth/password-reset/confirm", map[string]any{"token": token, "password": "Reset123"}, nil)
			if st != 200 {
				t.Fatalf("confirm: %d %v", st, b)
			}
			if st, _, _ := req(t, s, "GET", "/api/auth/session", nil, old); st != 401 {
				t.Fatalf("existing session must be revoked: %d", st)
			}
			if st, _ := loginFrom(t, s, "192.0.2.1:1", "", "founder@example.com", "Reset123"); st != 200 {
				t.Fatalf("new password must work: %d", st)
			}
			st, b, _ = req(t, s, "POST", "/api/auth/password-reset/confirm", map[string]any{"token": token, "password": "Third-strong-pass!2026"}, nil)
			if st != 400 || b["error"].(map[string]any)["code"] != "reset_link_invalid" {
				t.Fatalf("token must be single use: %d %v", st, b)
			}
			var activity Activity
			if err := s.db.Where("action=?", "password_reset_by_email").First(&activity).Error; err != nil {
				t.Fatal(err)
			}
			if strings.Contains(activity.Detail, token) || strings.Contains(activity.Detail, "usr_") {
				t.Fatal("activity must not expose tokens or ids", activity.Detail)
			}

			unknown := requestReset(t, s, "nobody@example.com")
			if known["message"] != unknown["message"] {
				t.Fatal("responses must not reveal whether an account exists")
			}
		})
	}
}

func TestPasswordResetLinkExpiresAndIsReplacedByNewerLink(t *testing.T) {
	s, mailer := resetServer(t, false)
	requestReset(t, s, "founder@example.com")
	first := deliveredToken(t, s, mailer)
	requestReset(t, s, "founder@example.com")
	second := deliveredToken(t, s, mailer)
	if st, _, _ := req(t, s, "POST", "/api/auth/password-reset/confirm", map[string]any{"token": first, "password": "Another-strong-pass!2026"}, nil); st != 400 {
		t.Fatalf("older link must stop working once a newer one is sent: %d", st)
	}
	s.db.Model(&PasswordResetToken{}).Where("token_hash=?", resetTokenHash(second)).Update("expires_at", time.Now().UTC().Add(-time.Minute))
	if st, _, _ := req(t, s, "POST", "/api/auth/password-reset/confirm", map[string]any{"token": second, "password": "Another-strong-pass!2026"}, nil); st != 400 {
		t.Fatalf("expired link must fail: %d", st)
	}
	if st, _ := loginFrom(t, s, "192.0.2.1:1", "", "founder@example.com", strongPassword); st != 200 {
		t.Fatal("password must be unchanged after failed resets")
	}
}

func TestPasswordResetRequestsAreLimitedWithoutRevealingAccounts(t *testing.T) {
	s, mailer := resetServer(t, false)
	for i := 0; i < 5; i++ {
		requestReset(t, s, "founder@example.com")
	}
	if _, err := s.RunEmailOutbox(t.Context(), 20); err != nil {
		t.Fatal(err)
	}
	if len(mailer.sent) != passwordResetEmailLimit {
		t.Fatalf("per-email limit should cap emails at %d, got %d", passwordResetEmailLimit, len(mailer.sent))
	}
	for i := 0; i < passwordResetAddressLimit; i++ {
		req(t, s, "POST", "/api/auth/password-reset/request", map[string]any{"email": "x" + string(rune('a'+i)) + "@example.com"}, nil)
	}
	if st, _, _ := req(t, s, "POST", "/api/auth/password-reset/request", map[string]any{"email": "late@example.com"}, nil); st != 429 {
		t.Fatalf("per-address limit should apply: %d", st)
	}
}

func TestEmailOutboxRetriesFailuresAndDropsExpiredMail(t *testing.T) {
	s, mailer := resetServer(t, false)
	mailer.fail = errors.New("relay unavailable")
	requestReset(t, s, "founder@example.com")
	if _, err := s.RunEmailOutbox(t.Context(), 10); err == nil {
		t.Fatal("failure must be reported")
	}
	var row EmailOutbox
	s.db.First(&row)
	if row.Attempts != 1 || row.SentAt != nil || !row.NextAttemptAt.After(time.Now()) || row.LastError == "" {
		t.Fatalf("failed send must back off: %+v", row)
	}
	mailer.fail = nil
	s.db.Model(&EmailOutbox{}).Where("id=?", row.ID).Update("expires_at", time.Now().UTC().Add(-time.Second))
	if n, err := s.RunEmailOutbox(t.Context(), 10); err != nil || n != 0 {
		t.Fatal(n, err)
	}
	s.db.First(&row)
	if len(row.Body) != 0 || len(mailer.sent) != 0 {
		t.Fatal("expired mail must be scrubbed and never sent")
	}
}

func TestPasswordResetAvailabilityFollowsMailer(t *testing.T) {
	s, _ := resetServer(t, false)
	if _, b, _ := req(t, s, "GET", "/api/auth/password-reset", nil, nil); b["available"] != true {
		t.Fatal(b)
	}
	t.Run("without mailer", func(t *testing.T) {
		plain, _ := testServer(t)
		if _, b, _ := req(t, plain, "GET", "/api/auth/password-reset", nil, nil); b["available"] != false {
			t.Fatal(b)
		}
	})
}

func TestRenderEmailBlocksHeaderInjectionAndDotStuffs(t *testing.T) {
	out := string(renderEmail("Schach <no-reply@example.test>", EmailMessage{To: "a@example.test\r\nBcc: evil@example.test", Subject: "Hi\nBcc: x", Body: ".hidden\nline"}))
	if strings.Contains(out, "\r\nBcc:") {
		t.Fatal("header injection", out)
	}
	if !strings.Contains(out, "\r\n..hidden\r\n") {
		t.Fatal("leading dots must be stuffed", out)
	}
}
