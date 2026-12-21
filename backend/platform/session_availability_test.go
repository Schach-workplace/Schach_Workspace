package platform

import (
	"database/sql"
	"net/http"
	"testing"
	"time"

	"gorm.io/gorm"
)

func TestAuthenticationRecoversAfterTemporaryDatabaseFailure(t *testing.T) {
	s, db := testServer(t)
	cookie := login(t, s, "founder@example.com")
	company := firstCompany(t, s, cookie)
	var table string
	var failAt, seen int
	if err := db.Callback().Query().Before("gorm:query").Register("test:session-connection-failure", func(tx *gorm.DB) {
		if table != "" && tx.Statement.Table == table {
			seen++
			if seen == failAt {
				tx.AddError(sql.ErrConnDone)
			}
		}
	}); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, path, table string
		failAt            int
	}{
		{"initial session lookup", "/api/auth/session", "sessions", 1},
		{"initial account lookup", "/api/auth/session", "users", 1},
		{"locked session lookup", "/api/auth/session", "sessions", 2},
		{"locked account lookup", "/api/auth/session", "users", 2},
		{"device session lookup", "/api/devices", "sessions", 2},
		{"conversation session lookup", "/api/companies/" + company + "/conversations", "sessions", 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			table, failAt, seen = tc.table, tc.failAt, 0
			status, body, response := req(t, s, "GET", tc.path, nil, cookie)
			hit := seen >= failAt
			table = ""
			if !hit {
				t.Fatal("the database failure was not triggered")
			}
			// Recovery uses exactly the original cookie. No fresh login or token
			// issuance is needed even though the server briefly could not verify it.
			if recovered, _, _ := req(t, s, "GET", "/api/auth/session", nil, cookie); recovered != http.StatusOK {
				t.Fatal("original session failed after reconnect", recovered)
			}
			if status != http.StatusServiceUnavailable || body["error"].(map[string]any)["code"] != "session_unavailable" {
				t.Fatalf("database failure returned %d %v even though the original session remains valid", status, body)
			}
			if len(response.Result().Cookies()) != 0 {
				t.Fatal("temporary failure changed the session cookie")
			}
		})
	}
	// Starting another app instance against the same database preserves sessions.
	restarted, err := New(db, Options{AllowedOrigins: []string{"http://localhost:5173"}})
	if err != nil {
		t.Fatal(err)
	}
	if status, _, _ := req(t, restarted, "GET", "/api/auth/session", nil, cookie); status != http.StatusOK {
		t.Fatal("restart rejected a persisted session", status)
	}
}

func TestRealInvalidSessionsStillRequireSignIn(t *testing.T) {
	s, db := testServer(t)
	cookie := login(t, s, "founder@example.com")
	if e := db.Model(&SessionRecord{}).Where("token_hash=?", hashToken(cookie.Value)).Update("expires_at", time.Now().Add(-time.Minute)).Error; e != nil {
		t.Fatal(e)
	}
	for _, c := range []*http.Cookie{nil, cookie} {
		if status, _, _ := req(t, s, "GET", "/api/auth/session", nil, c); status != http.StatusUnauthorized {
			t.Fatalf("missing or expired session returned %d", status)
		}
	}
	valid := login(t, s, "founder@example.com")
	if e := db.Where("token_hash=?", hashToken(valid.Value)).Delete(&SessionRecord{}).Error; e != nil {
		t.Fatal(e)
	}
	if status, _, _ := req(t, s, "GET", "/api/auth/session", nil, valid); status != http.StatusUnauthorized {
		t.Fatalf("revoked session returned %d", status)
	}
}
