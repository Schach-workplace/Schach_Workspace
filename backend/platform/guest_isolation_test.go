package platform

import (
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"
)

// T037 acceptance: "no project/HR/finance or other history access". A guest
// principal is deny-by-default at the authentication layer: its credential
// is a different credential (cookie schach_guest, path /api/meeting-guest),
// never a session, and every route registered with s.route (everything but
// the /api/meeting-guest surfaces registered with s.guestRoute) refuses a
// request that carries it. This sweep walks the server's own route table, so
// a route added later is covered without editing this test.

var routeWildcard = regexp.MustCompile(`\{([A-Za-z]+)(\.\.\.)?\}`)

// sweepTarget fills a route pattern with the guest's own ids where a name
// matches (its company, meeting, room, call), so a leak would show as data.
func sweepTarget(pattern string, ids map[string]string) (method, path string) {
	method, path = "GET", pattern
	if i := strings.IndexByte(pattern, ' '); i > 0 {
		method, path = pattern[:i], pattern[i+1:]
	}
	path = routeWildcard.ReplaceAllStringFunc(path, func(w string) string {
		name := routeWildcard.FindStringSubmatch(w)[1]
		if v, ok := ids[name]; ok {
			return v
		}
		return "x"
	})
	if strings.HasSuffix(path, "/") && path != "/api/" {
		path += "x"
	}
	return method, path
}

type sweepCredential struct {
	name  string
	apply func(r *http.Request)
}

func sweep(s *Server, method, path string, cred func(*http.Request)) *httptest.ResponseRecorder {
	// Abuse limits are state: every probe starts from fresh budgets, so the
	// answers compare credentials, not request order.
	s.loginPairs, s.loginAddresses = newAttemptLimiter(loginPairLimit), newAttemptLimiter(loginAddressLimit)
	s.resetAddresses, s.resetEmails = newAttemptLimiter(passwordResetAddressLimit), newAttemptLimiter(passwordResetEmailLimit)
	s.inviteActors, s.inviteAddresses = newAttemptLimiter(invitationActorLimit), newAttemptLimiter(invitationAddressLimit)
	s.guestRedeems = newAttemptLimiter(guestRedeemAddressLimit)
	var body *strings.Reader
	if method == "GET" || method == "HEAD" {
		body = strings.NewReader("")
	} else {
		body = strings.NewReader("{}")
	}
	r := httptest.NewRequest(method, path, body)
	r.Header.Set("Content-Type", "application/json")
	if cred != nil {
		cred(r)
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	return w
}

func TestGuestCredentialIsRejectedByEveryNonGuestRoute(t *testing.T) {
	f := newGuestFixture(t)
	token, _ := f.issue(nil)
	guestC, g := f.redeem(token, "Isolated Guest")
	callID := f.startCall()
	f.admit(f.guestID(g))
	if st, _, w := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, guestC); st != 200 {
		t.Fatalf("guest join %d %s", st, w.Body.String())
	}
	raw := guestC.Value
	ids := map[string]string{"cid": f.cid, "mid": f.meeting, "id": f.room, "oid": f.occurrence, "call": callID, "projectId": "x", "path": "rtc"}
	credentials := []sweepCredential{
		{"guest cookie", func(r *http.Request) { r.AddCookie(&http.Cookie{Name: guestCookieName, Value: raw}) }},
		{"guest authorization", func(r *http.Request) { r.Header.Set("Authorization", "Guest "+raw) }},
	}
	// The guest token presented as if it were a member session (cookie or
	// bearer) is simply not a session: same answer as no credential at all.
	impersonations := []sweepCredential{
		{"as session cookie", func(r *http.Request) { r.AddCookie(&http.Cookie{Name: cookieName, Value: raw}) }},
		{"as session cookie body", func(r *http.Request) {
			r.AddCookie(&http.Cookie{Name: cookieName, Value: strings.TrimPrefix(raw, guestSessionPrefix)})
		}},
		{"as bearer", func(r *http.Request) { r.Header.Set("Authorization", "Bearer "+raw) }},
		{"as bearer body", func(r *http.Request) {
			r.Header.Set("Authorization", "Bearer "+strings.TrimPrefix(raw, guestSessionPrefix))
		}},
	}
	routes, guestRoutes := 0, 0
	for _, rt := range f.s.routeTable {
		if rt.guest {
			guestRoutes++
			if !strings.HasPrefix(strings.SplitN(rt.pattern, " ", 2)[len(strings.SplitN(rt.pattern, " ", 2))-1], guestRoutePrefix) {
				t.Errorf("guest route outside %s: %s", guestRoutePrefix, rt.pattern)
			}
			continue
		}
		routes++
		method, path := sweepTarget(rt.pattern, ids)
		if strings.HasPrefix(path, guestRoutePrefix) {
			t.Errorf("non-guest route under the guest prefix: %s", rt.pattern)
		}
		for _, c := range credentials {
			w := sweep(f.s, method, path, c.apply)
			if w.Code != 401 || !strings.Contains(w.Body.String(), `"guest_not_allowed"`) {
				t.Errorf("%s %s with %s: %d %s", method, path, c.name, w.Code, w.Body.String())
			}
		}
		anon := sweep(f.s, method, path, nil)
		for _, c := range impersonations {
			w := sweep(f.s, method, path, c.apply)
			if w.Code != anon.Code || (w.Code >= 200 && w.Code < 300 && !publicRoute(rt.pattern)) {
				t.Errorf("%s %s %s: %d, anonymous %d", method, path, c.name, w.Code, anon.Code)
			}
		}
		if strings.Contains(rt.pattern, "/api/companies/{cid}") && anon.Code != 401 && anon.Code != 403 && anon.Code != 404 && anon.Code != 405 && anon.Code != 400 && anon.Code != 422 && anon.Code != 503 {
			t.Errorf("anonymous %s %s: %d", method, path, anon.Code)
		}
	}
	if routes < 200 || guestRoutes < 5 {
		t.Fatalf("route table looks incomplete: %d routes, %d guest routes", routes, guestRoutes)
	}
	t.Logf("swept %d routes x %d guest credentials (+%d impersonations); %d guest routes", routes, len(credentials), len(impersonations), guestRoutes)
	// The guest is still fine on its own surface after the sweep.
	if st, _, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, guestC); st != 200 {
		t.Fatalf("guest session after sweep %d", st)
	}
}

// publicRoute: routes that answer anonymous callers with 2xx by design.
func publicRoute(pattern string) bool {
	// Logout answers 200 to anyone: it only clears the caller's own cookie.
	return in(pattern, "GET /api/health", "GET /api/auth/password-reset", "POST /api/auth/logout")
}

// Guest surfaces accept only a guest credential: a member session gets the
// same refusal as nobody, and a guest of one meeting reaches nothing of
// another (there is no meeting or company id in any guest path).
func TestGuestSurfacesRefuseMemberSessionsAndOtherGuests(t *testing.T) {
	f := newGuestFixture(t)
	for _, path := range []string{"/api/meeting-guest/session"} {
		if st, b, _ := req(t, f.s, "GET", path, nil, f.ownerC); st != 401 || errorCode(b) != "guest_unauthenticated" {
			t.Fatalf("member on guest surface %d %v", st, b)
		}
	}
	if st, _, _ := req(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, f.ownerC); st != 401 {
		t.Fatalf("member on guest token %d", st)
	}
	// A second meeting in the same room: its guest sees only its own meeting.
	other := f.create(f.ownerC, map[string]any{"localStart": wallIn(5*time.Minute, "UTC"), "title": "Board only"})
	tokenA, _ := f.issue(nil)
	out := financeOK(t, f.s, "POST", f.root+"/meetings/"+other["id"].(string)+"/guest-links", map[string]any{"occurrenceId": occurrencesOf(other)[0]["id"]}, f.ownerC)
	aC, _ := f.redeem(tokenA, "A")
	bC, _ := f.redeem(out["token"].(string), "B")
	_, av, w := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, aC)
	if strings.Contains(w.Body.String(), "Board only") || av["meeting"].(map[string]any)["title"] != "Weekly planning" {
		t.Fatalf("guest A view %s", w.Body.String())
	}
	_, bv, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, bC)
	if bv["meeting"].(map[string]any)["title"] != "Board only" {
		t.Fatalf("guest B view %v", bv)
	}
	// Guest A cannot act on guest B (no id-based guest route exists) and a
	// forged cookie is refused like none.
	if st, b, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, &http.Cookie{Name: guestCookieName, Value: guestSessionPrefix + strings.Repeat("f", 64)}); st != 401 || errorCode(b) != "guest_session_ended" {
		t.Fatalf("forged guest cookie %d %v", st, b)
	}
}
