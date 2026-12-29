package platform

import (
	"net/http"
	"net/http/httptest"
	"testing"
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
