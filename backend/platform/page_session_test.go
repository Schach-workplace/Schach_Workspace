package platform

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestPageSessionPilotSeparatesWebAndNative(t *testing.T) {
	s, _ := testServer(t)
	legacy := login(t, s, "founder@example.com")
	if legacy.Name != cookieName || legacy.Path != "/api" {
		t.Fatal("default login must issue an API-scoped cookie")
	}
	cid := firstCompany(t, s, legacy)
	const otherEmail = "page-session-member@example.com"
	other := addPerson(t, s, legacy, cid, otherEmail, "member")
	s.opts.PageSessions = true
	s.opts.SecureCookies = true
	page := login(t, s, otherEmail)
	if page.Name != pageCookieName || page.Path != "/" || !page.HttpOnly || !page.Secure ||
		page.SameSite != http.SameSiteLaxMode {
		t.Fatal("pilot login must issue a protected root cookie")
	}

	call := func(method, path string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, nil)
		for _, cookie := range cookies {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		return w
	}
	if w := call("GET", "/api/auth/session", legacy); w.Code != 200 {
		t.Fatalf("legacy session %d", w.Code)
	}
	if u, _, err := s.authenticate(func() *http.Request {
		r := httptest.NewRequest("GET", "/api/auth/session", nil)
		r.AddCookie(legacy)
		r.AddCookie(page)
		return r
	}()); err != nil || u.ID != other {
		t.Fatal("page session must select the same actor as the page")
	}
	if w := call("GET", "/api/auth/session", legacy, &http.Cookie{Name: pageCookieName, Value: "invalid"}); w.Code != 401 {
		t.Fatalf("malformed page cookie must not fall back: %d", w.Code)
	}
	if w := call("GET", "/api/auth/session", page, page); w.Code != 401 {
		t.Fatalf("ambiguous page cookie must be rejected: %d", w.Code)
	}
	status, native, w := req(t, s, "POST", "/api/auth/mobile-login", map[string]string{
		"email": otherEmail, "password": "A-strong-password!2026",
	}, nil)
	token, _ := native["token"].(string)
	if status != 200 || len(token) != 64 || len(w.Result().Cookies()) != 0 {
		t.Fatal("native login must still return its bearer session")
	}
	nativeSession := httptest.NewRequest("GET", "/api/auth/session", nil)
	nativeSession.Header.Set("Authorization", "Bearer "+token)
	w = httptest.NewRecorder()
	s.ServeHTTP(w, nativeSession)
	if w.Code != http.StatusOK {
		t.Fatalf("native bearer session rejected while the pilot is enabled (%d)", w.Code)
	}
	logout := call("POST", "/api/auth/logout", page)
	cleared := map[string]string{}
	for _, cookie := range logout.Result().Cookies() {
		if cookie.MaxAge < 0 {
			cleared[cookie.Name] = cookie.Path
		}
	}
	if logout.Code != 200 || cleared[cookieName] != "/api" || cleared[pageCookieName] != "/" {
		t.Fatal("logout must clear both web cookies")
	}
	if w := call("GET", "/api/auth/session", page); w.Code != 401 {
		t.Fatalf("logged out page session was accepted: %d", w.Code)
	}
}

func TestPageSessionRespectsPasswordGateExpiryAndRollback(t *testing.T) {
	s, _ := testServer(t)
	s.opts.PageSessions = true
	page := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, page)
	if err := s.db.Model(&User{}).Where("email = ?", "founder@example.com").Update("password_change_required", true).Error; err != nil {
		t.Fatal(err)
	}
	status, state, _ := req(t, s, "GET", "/api/auth/session", nil, page)
	if status != http.StatusOK || state["passwordChangeRequired"] != true {
		t.Fatalf("password gate missing from page session (%d)", status)
	}
	status, failure, _ := req(t, s, "GET", "/api/companies/"+cid+"/planning/overview-summary", nil, page)
	if status != http.StatusForbidden || failure["error"].(map[string]any)["code"] != "password_change_required" {
		t.Fatalf("password gate did not deny private summary (%d)", status)
	}
	s.opts.PageSessions = false
	if status, _, _ := req(t, s, "GET", "/api/auth/session", nil, page); status != http.StatusOK {
		t.Fatalf("rollback dropped an existing page session (%d)", status)
	}
	if err := s.db.Model(&SessionRecord{}).Where("token_hash = ?", hashToken(page.Value)).Update("expires_at", time.Now().Add(-time.Minute)).Error; err != nil {
		t.Fatal(err)
	}
	if status, _, _ := req(t, s, "GET", "/api/auth/session", nil, page); status != http.StatusUnauthorized {
		t.Fatalf("expired page session accepted after rollback (%d)", status)
	}
}

func TestPageSessionRequiresMFAAndAcceptsSingleUseRecovery(t *testing.T) {
	s, _ := testServer(t)
	s.opts.PageSessions = true
	s.opts.MFAEncryptionKey = make([]byte, 32)
	page := login(t, s, "founder@example.com")
	setup := financeOK(t, s, "POST", "/api/auth/mfa/setup", map[string]any{"password": strongPassword}, page)
	secret, err := mfaSecretEncoding.DecodeString(setup["secret"].(string))
	if err != nil {
		t.Fatal(err)
	}
	confirmed := financeOK(t, s, "POST", "/api/auth/mfa/confirm", map[string]any{"code": totpCode(secret, time.Now().Unix()/30-1, 6)}, page)
	input := map[string]any{"email": "founder@example.com", "password": strongPassword}
	status, failure, denied := req(t, s, "POST", "/api/auth/login", input, nil)
	if status != http.StatusUnauthorized || failure["error"].(map[string]any)["code"] != "mfa_required" || len(denied.Result().Cookies()) != 0 {
		t.Fatalf("password alone must not establish a page session (%d)", status)
	}
	input["recoveryCode"] = confirmed["recoveryCodes"].([]any)[0]
	status, _, accepted := req(t, s, "POST", "/api/auth/login", input, nil)
	if status != http.StatusOK || len(accepted.Result().Cookies()) == 0 || accepted.Result().Cookies()[0].Name != pageCookieName {
		t.Fatalf("MFA recovery did not establish a page session (%d)", status)
	}
	status, _, denied = req(t, s, "POST", "/api/auth/login", input, nil)
	if status != http.StatusUnauthorized || len(denied.Result().Cookies()) != 0 {
		t.Fatalf("reused recovery code established a page session (%d)", status)
	}
}
