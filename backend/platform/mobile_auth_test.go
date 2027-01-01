package platform

import (
	"context"
	"encoding/json"
	"maps"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"
)

const (
	phoneClient   = "android/1.0.0 cap=1"
	loginPassword = "A-strong-password!2026"
)

// signInAt signs in at one of the two sign-in routes and returns the opaque
// token, the answer and the lifetime the server stored.
func signInAt(t *testing.T, s *Server, path, email string, headers map[string]string) (string, map[string]any, time.Duration) {
	t.Helper()
	h := map[string]string{"Content-Type": "application/json"}
	maps.Copy(h, headers)
	w := rawRequest(t, s, "POST", path, strings.NewReader(`{"email":"`+email+`","password":"`+loginPassword+`"}`), h, nil)
	body := map[string]any{}
	if e := json.Unmarshal(w.Body.Bytes(), &body); e != nil || w.Code != 200 {
		t.Fatalf("%s %d %s", path, w.Code, w.Body.String())
	}
	token, _ := body["token"].(string)
	cookies := w.Result().Cookies()
	if path == "/api/auth/login" {
		if len(cookies) != 1 {
			t.Fatal("website sign-in without its cookie")
		}
		token = cookies[0].Value
	} else if len(cookies) != 0 {
		t.Fatal("native sign-in set a cookie")
	}
	var row SessionRecord
	if e := s.db.First(&row, "token_hash=?", hashToken(token)).Error; e != nil {
		t.Fatal(e)
	}
	lifetime := row.ExpiresAt.Sub(row.CreatedAt).Round(time.Second)
	if len(cookies) == 1 && cookies[0].MaxAge != int(lifetime/time.Second) {
		t.Fatalf("cookie lives %ds, session %s", cookies[0].MaxAge, lifetime)
	}
	return token, body, lifetime
}

// phoneSignIn is the phone app: a 30-day session, used as a bearer token.
func phoneSignIn(t *testing.T, s *Server, email string) string {
	t.Helper()
	token, _, lifetime := signInAt(t, s, "/api/auth/mobile-login", email, map[string]string{"X-Schach-Client": phoneClient})
	if lifetime != 30*24*time.Hour {
		t.Fatalf("phone session lives %s", lifetime)
	}
	return token
}

func phoneGet(t *testing.T, s *Server, path, token string) (int, string) {
	t.Helper()
	w := rawRequest(t, s, "GET", path, nil, map[string]string{"Authorization": "Bearer " + token, "X-Schach-Client": phoneClient}, nil)
	return w.Code, w.Body.String()
}

func TestMobileAuthThirtyDaysOnlyForThePhone(t *testing.T) {
	s, _ := testServer(t)
	const website, native = "/api/auth/login", "/api/auth/mobile-login"
	const phone, days3 = 30 * 24 * time.Hour, 72 * time.Hour
	for _, tc := range []struct {
		name, path string
		headers    map[string]string
		want       time.Duration
	}{
		{"android app", native, map[string]string{"X-Schach-Client": phoneClient}, phone},
		{"iphone app", native, map[string]string{"X-Schach-Client": "ios/1.0.0 cap=1"}, phone},
		{"app from before the client name", native, nil, days3},
		{"unreadable client name", native, map[string]string{"X-Schach-Client": "android"}, days3},
		{"web build of the app", native, map[string]string{"X-Schach-Client": "web/1.0.0 cap=1"}, days3},
		{"browser that claims to be a phone", native, map[string]string{"X-Schach-Client": phoneClient, "Origin": "http://localhost:5173"}, days3},
		{"browser without an origin", native, map[string]string{"X-Schach-Client": phoneClient, "Sec-Fetch-Site": "same-origin"}, days3},
		{"website", website, map[string]string{"X-Schach-Client": "web/1.1.0 cap=1", "Origin": "http://localhost:5173"}, days3},
		{"website route with a phone name", website, map[string]string{"X-Schach-Client": phoneClient}, days3},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, body, lifetime := signInAt(t, s, tc.path, "founder@example.com", tc.headers)
			if lifetime != tc.want {
				t.Fatalf("session lives %s, want %s", lifetime, tc.want)
			}
			// The answer keeps its shape for every client.
			want, session := []string{"companies", "termsAccepted", "termsVersion", "user"}, body
			if tc.path == native {
				if keys := slices.Sorted(maps.Keys(body)); !slices.Equal(keys, []string{"session", "token"}) {
					t.Fatalf("native answer %v", keys)
				}
				session = body["session"].(map[string]any)
			}
			if keys := slices.Sorted(maps.Keys(session)); !slices.Equal(keys, want) {
				t.Fatalf("session answer %v", keys)
			}
		})
	}
	// SESSION_HOURS keeps ruling the website, and only the website.
	s.opts.SessionHours = 5
	if _, _, lifetime := signInAt(t, s, website, "founder@example.com", nil); lifetime != 5*time.Hour {
		t.Fatalf("website session lives %s", lifetime)
	}
	phoneSignIn(t, s, "founder@example.com")
}

// Thirty days is a longest time: each of these ends the phone at its next
// request, closes its open realtime socket and stops its push messages.
func TestMobileAuthAccessEndsAtOnce(t *testing.T) {
	type scene struct {
		s                       *Server
		cid, uid, device, token string
		owner, website          *http.Cookie
	}
	for _, tc := range []struct {
		name string
		// websiteLives: the person's own browser session is not affected.
		websiteLives bool
		end          func(*testing.T, scene)
	}{
		{"removed from the company", false, func(t *testing.T, f scene) {
			financeOK(t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+f.uid, map[string]any{"active": false}, f.owner)
		}},
		{"offboarded everywhere", false, func(t *testing.T, f scene) {
			financeOK(t, f.s, "POST", "/api/admin/users/"+f.uid+"/offboard", nil, f.owner)
		}},
		{"suspended, session row kept", false, func(t *testing.T, f scene) {
			if e := f.s.db.Model(&User{}).Where("id=?", f.uid).Update("suspended", true).Error; e != nil {
				t.Fatal(e)
			}
		}},
		{"phone signed out from another device", true, func(t *testing.T, f scene) {
			financeOK(t, f.s, "POST", "/api/devices/"+f.device+"/revoke", map[string]any{}, f.website)
		}},
		{"signed out on the phone", true, func(t *testing.T, f scene) {
			if w := rawRequest(t, f.s, "POST", "/api/auth/logout", nil, map[string]string{"Authorization": "Bearer " + f.token}, nil); w.Code != 200 {
				t.Fatal(w.Code, w.Body.String())
			}
		}},
		{"session row deleted", true, func(t *testing.T, f scene) {
			if e := f.s.db.Where("token_hash=?", hashToken(f.token)).Delete(&SessionRecord{}).Error; e != nil {
				t.Fatal(e)
			}
		}},
		{"password changed on the website", true, func(t *testing.T, f scene) {
			financeOK(t, f.s, "POST", "/api/auth/password", map[string]any{"currentPassword": loginPassword, "newPassword": "Another-strong-pass!1"}, f.website)
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := realtimeFixture(t, nil)
			ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
			defer cancel()
			sender := &testPushSender{}
			f.s.opts.PushSender = sender
			token := phoneSignIn(t, f.s, "member@example.com")
			// The test helpers carry a session as a cookie; it is the same session.
			asCookie := &http.Cookie{Name: cookieName, Value: token}
			device := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Own phone", "pushProvider": "fcm", "pushToken": "own-phone-push"}, asCookie)["id"].(string)
			room := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "group")
			push := func(key string) int {
				t.Helper()
				sendMessage(t, f.s, f.oc.c, f.cid, room, key, "Site update")
				if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
					t.Fatal(e)
				}
				before := len(sender.Hints)
				if _, e := f.s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil {
					t.Fatal(e)
				}
				return len(sender.Hints) - before
			}
			workspace := "/api/companies/" + f.cid + "/workspace"
			if st, _ := phoneGet(t, f.s, workspace, token); st != 200 {
				t.Fatal("phone before", st)
			}
			if n := push("before"); n != 1 {
				t.Fatal("push before", n)
			}
			socket := mustDialV2(t, ctx, f.server, f.cid, asCookie)

			tc.end(t, scene{f.s, f.cid, f.uid, device, token, f.oc.c, f.mc.c})

			for _, path := range []string{workspace, "/api/auth/session", "/api/companies"} {
				if st, body := phoneGet(t, f.s, path, token); st != 401 {
					t.Fatalf("%s after: %d %s", path, st, body)
				}
			}
			socket.waitClosed(5 * time.Second)
			if _, response, e := dialV2(t, ctx, f.server, f.cid, asCookie); e == nil || response == nil || response.StatusCode != 401 {
				t.Fatalf("phone reopened realtime: %v %v", e, response)
			}
			if n := push("after"); n != 0 {
				t.Fatal("push after", n)
			}
			want := 401
			if tc.websiteLives {
				want = 200
			}
			if st, _, _ := req(t, f.s, "GET", workspace, nil, f.mc.c); st != want {
				t.Fatalf("own website session %d, want %d", st, want)
			}
		})
	}
}

// Removal from one company: that company is refused, the other one still works.
func TestMobileAuthRemovalFromOneOfTwoCompanies(t *testing.T) {
	s, owner, cid, _, uid, _ := conversationFixture(t)
	other := financeOK(t, s, "POST", "/api/companies", map[string]any{"name": "Second company", "slug": "second", "timezone": "UTC", "color": "#6366F1"}, owner)["id"].(string)
	if id := addPerson(t, s, owner, other, "member@example.com", "member"); id != uid {
		t.Fatal("a second account was made")
	}
	check := func(token string) {
		t.Helper()
		if st, body := phoneGet(t, s, "/api/companies/"+cid+"/workspace", token); st != 403 {
			t.Fatalf("removed company %d %s", st, body)
		}
		if st, _ := phoneGet(t, s, "/api/companies/"+other+"/workspace", token); st != 200 {
			t.Fatalf("other company %d", st)
		}
		if st, body := phoneGet(t, s, "/api/auth/session", token); st != 200 || strings.Contains(body, cid) || !strings.Contains(body, other) {
			t.Fatalf("session answer %d %s", st, body)
		}
	}
	// Even a session that survived is refused: membership is read each time.
	token := phoneSignIn(t, s, "member@example.com")
	if e := s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", cid, uid).Update("active", false).Error; e != nil {
		t.Fatal(e)
	}
	check(token)
	if e := s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", cid, uid).Update("active", true).Error; e != nil {
		t.Fatal(e)
	}
	// The real removal also ends every session of the account; after a new
	// sign-in only the other company is open.
	financeOK(t, s, "PATCH", "/api/companies/"+cid+"/people/"+uid, map[string]any{"active": false}, owner)
	if st, _ := phoneGet(t, s, "/api/companies/"+other+"/workspace", token); st != 401 {
		t.Fatalf("old phone session %d", st)
	}
	check(phoneSignIn(t, s, "member@example.com"))
}

// BE-SHELL-02: the second line of the switch sheet is the company's own
// "industry" text. It was already in the session answer; this pins that it is
// there, only for the person's companies, and the same for every client.
func TestMobileAuthCompanyLineInSession(t *testing.T) {
	s, owner, cid, _, _, _ := conversationFixture(t)
	financeOK(t, s, "PATCH", "/api/companies/"+cid, map[string]any{"industry": "Practice company"}, owner)
	hidden := financeOK(t, s, "POST", "/api/companies", map[string]any{"name": "Hidden tenant", "slug": "hidden", "industry": "Secret line", "timezone": "UTC", "color": "#6366F1"}, owner)["id"].(string)

	token, answer, _ := signInAt(t, s, "/api/auth/mobile-login", "member@example.com", map[string]string{"X-Schach-Client": phoneClient})
	signedIn := answer["session"].(map[string]any)["companies"].([]any)
	if len(signedIn) != 1 || signedIn[0].(map[string]any)["industry"] != "Practice company" {
		t.Fatalf("sign-in answer %v", signedIn)
	}
	st, phone := phoneGet(t, s, "/api/auth/session", token)
	if st != 200 || !strings.Contains(phone, `"industry":"Practice company"`) {
		t.Fatalf("session answer %d %s", st, phone)
	}
	for _, private := range []string{hidden, "Hidden tenant", "Secret line"} {
		if strings.Contains(phone, private) {
			t.Fatalf("session names a company the person is not in: %s", phone)
		}
	}
	// An app or website that sends no client name gets the same bytes.
	if w := rawRequest(t, s, "GET", "/api/auth/session", nil, nil, &http.Cookie{Name: cookieName, Value: token}); w.Code != 200 || w.Body.String() != phone {
		t.Fatalf("answer without a client name %d %s", w.Code, w.Body.String())
	}
	if w := rawRequest(t, s, "GET", "/api/auth/session", nil, nil, nil); w.Code != 401 || strings.Contains(w.Body.String(), "Practice company") {
		t.Fatalf("anonymous %d %s", w.Code, w.Body.String())
	}
}
