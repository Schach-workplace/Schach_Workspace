package platform

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T052: controlled external shared channels.

type externalFixture struct {
	t                         *testing.T
	s                         *Server
	server                    *httptest.Server
	cid, owner, admin, member string
	ownerC, adminC, memberC   *http.Cookie
	channel, other            string
	root                      string
	oldMessage                string
}

// newExternalFixture: a company with the flag on, a private channel (owner,
// admin, member), another private channel the guest must never see, and a
// message from before anyone was invited.
func newExternalFixture(t *testing.T) *externalFixture {
	t.Helper()
	s, _ := testServer(t)
	f := &externalFixture{t: t, s: s}
	f.ownerC = login(t, s, "founder@example.com")
	f.cid, f.owner = firstCompany(t, s, f.ownerC), me(t, s, f.ownerC)
	f.admin = addPerson(t, s, f.ownerC, f.cid, "ext-admin@example.com", "admin")
	f.member = addPerson(t, s, f.ownerC, f.cid, "ext-member@example.com", "member")
	f.adminC, f.memberC = login(t, s, "ext-admin@example.com"), login(t, s, "ext-member@example.com")
	files, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s.opts.MediaStore, s.opts.MediaScanner = files, cleanTestScanner{}
	s.opts.MediaStreamRecheck = 50 * time.Millisecond
	s.opts.ExternalChannelsApproved = true
	f.root = "/api/companies/" + f.cid
	f.channel = newConversation(t, s, f.ownerC, f.cid, []string{f.owner, f.admin, f.member}, "channel")
	f.other = newConversation(t, s, f.ownerC, f.cid, []string{f.owner, f.admin, f.member}, "channel")
	f.oldMessage = sendMessage(t, s, f.ownerC, f.cid, f.channel, "old", "Internal history")["id"].(string)
	f.flag(true)
	return f
}

func (f *externalFixture) flag(on bool) {
	f.t.Helper()
	financeOK(f.t, f.s, "PUT", f.root+"/connect/v2/features/external_channels", map[string]any{"enabled": on}, f.ownerC)
}

func (f *externalFixture) guestsPath() string {
	return f.root + "/conversations/" + f.channel + "/external-guests"
}

func (f *externalFixture) invite(name string, extra map[string]any) (token, id string) {
	f.t.Helper()
	body := map[string]any{"name": name, "organization": "Vendor Ltd", "expiresInDays": 30}
	for k, v := range extra {
		body[k] = v
	}
	out := financeOK(f.t, f.s, "POST", f.guestsPath(), body, f.adminC)
	if !strings.Contains(out["url"].(string), "/#/external?invite="+out["token"].(string)) {
		f.t.Fatalf("invitation url %v", out["url"])
	}
	return out["token"].(string), out["guest"].(map[string]any)["id"].(string)
}

func (f *externalFixture) accept(token string) *http.Cookie {
	f.t.Helper()
	st, _, w := req(f.t, f.s, "POST", "/api/external/accept", map[string]any{"token": token, "accept": true, "noticeVersion": 1}, nil)
	if st != 200 {
		f.t.Fatalf("accept %d %s", st, w.Body.String())
	}
	for _, c := range w.Result().Cookies() {
		if c.Name == externalCookieName {
			return c
		}
	}
	f.t.Fatal("no external cookie")
	return nil
}

func (f *externalFixture) join(name string, extra map[string]any) (*http.Cookie, string) {
	f.t.Helper()
	token, id := f.invite(name, extra)
	return f.accept(token), id
}

func (f *externalFixture) send(c *http.Cookie, key, body string, extra map[string]any) map[string]any {
	f.t.Helper()
	in := map[string]any{"clientMessageId": key, "body": body}
	for k, v := range extra {
		in[k] = v
	}
	return financeOK(f.t, f.s, "POST", "/api/external/messages", in, c)["message"].(map[string]any)
}

func (f *externalFixture) reserve(c *http.Cookie, name string, content []byte) string {
	f.t.Helper()
	return financeOK(f.t, f.s, "POST", "/api/external/media", map[string]any{"fileName": name, "size": len(content), "sha256": sha256Hex(content)}, c)["id"].(string)
}

func (f *externalFixture) uploadRaw(c *http.Cookie, id string, content []byte) int {
	r := httptest.NewRequest("POST", "/api/external/media/"+id+"/upload", bytes.NewReader(content))
	r.AddCookie(c)
	w := httptest.NewRecorder()
	f.s.ServeHTTP(w, r)
	return w.Code
}

func (f *externalFixture) upload(c *http.Cookie, name string, content []byte) string {
	f.t.Helper()
	id := f.reserve(c, name, content)
	if st := f.uploadRaw(c, id, content); st != 200 {
		f.t.Fatalf("external upload %d", st)
	}
	financeOK(f.t, f.s, "POST", "/api/external/media/"+id+"/finalize", map[string]any{}, c)
	return id
}

func (f *externalFixture) revoke(id string) {
	f.t.Helper()
	out := financeOK(f.t, f.s, "POST", f.guestsPath()+"/"+id+"/revoke", map[string]any{}, f.adminC)["guest"].(map[string]any)
	if out["state"] != "ended" || out["endReason"] != "revoked" {
		f.t.Fatalf("revoked guest %v", out)
	}
}

func (f *externalFixture) row(id string) ConnectExternalGuest {
	f.t.Helper()
	var g ConnectExternalGuest
	if e := f.s.db.First(&g, "id=?", id).Error; e != nil {
		f.t.Fatal(e)
	}
	return g
}

func (f *externalFixture) dial(ctx context.Context, c *http.Cookie) *v2Client {
	f.t.Helper()
	socket, response, e := dialTestSocket(f.t, ctx, f.server, "ws"+strings.TrimPrefix(f.server.URL, "http")+"/api/external/stream", c)
	if e != nil {
		f.t.Fatalf("external socket: %v %v", e, response)
	}
	socket.waitFor(func(m map[string]any) bool { return m["kind"] == "ready" }, 5*time.Second)
	return socket
}

func externalBodies(b map[string]any) []string {
	out := []string{}
	for _, raw := range asList(b["messages"]) {
		out = append(out, raw.(map[string]any)["body"].(string))
	}
	return out
}

// --- T052.01 ---------------------------------------------------------------------

// With the flag off (the default), the host and the guest surfaces answer like
// something that does not exist, the room carries no label, and an invitation
// made earlier is dead.
func TestExternalChannelsOffByDefault(t *testing.T) {
	f := newExternalFixture(t)
	token, invited := f.invite("Early Guest", nil)
	guestC, active := f.join("Active Guest", nil)
	f.flag(false)
	_, _, unknown := req(t, f.s, "GET", "/api/external/no-such-path", nil, nil)
	_, _, outsider := req(t, f.s, "GET", f.root+"/conversations/conv_missing/messages", nil, f.ownerC)
	for _, c := range []*http.Cookie{f.ownerC, f.adminC, f.memberC} {
		for _, p := range []struct{ method, path string }{{"GET", f.guestsPath()}, {"POST", f.guestsPath()}, {"POST", f.guestsPath() + "/" + active + "/revoke"}} {
			body := map[string]any{}
			if p.path == f.guestsPath() && p.method == "POST" {
				body = map[string]any{"name": "N", "organization": "O"}
			}
			if st, _, w := req(t, f.s, p.method, p.path, body, c); st != 404 || w.Body.String() != outsider.Body.String() {
				t.Fatalf("flag off %s %s: %d %s", p.method, p.path, st, w.Body.String())
			}
		}
	}
	for _, pattern := range externalRouteAllowList {
		method, path := externalSweepTarget(pattern, nil)
		for _, c := range []*http.Cookie{nil, guestC} {
			if st, _, w := req(t, f.s, method, path, map[string]any{"token": token}, c); st != 404 || w.Body.String() != unknown.Body.String() {
				t.Fatalf("flag off %s: %d %s, want %s", pattern, st, w.Body.String(), unknown.Body.String())
			}
		}
	}
	_, list, _ := req(t, f.s, "GET", f.root+"/conversations", nil, f.ownerC)
	for _, raw := range asList(list["conversations"]) {
		if raw.(map[string]any)["externalShared"] != nil {
			t.Fatal("flag off still labels a channel")
		}
	}
	// Switching off ended both grants; switching back on revives neither.
	f.flag(true)
	if g := f.row(active); g.State != externalEnded || g.EndReason != "feature_off" || g.SessionHash != nil {
		t.Fatalf("grant after flag off %+v", g)
	}
	if f.row(invited).State != externalEnded {
		t.Fatal("invitation survived the flag")
	}
	if st, b, _ := req(t, f.s, "GET", "/api/external/session", nil, guestC); st != 401 || errorCode(b) != "external_session_ended" {
		t.Fatalf("revived session %d %v", st, b)
	}
	// Another company's flag never opens this one: a token of a company whose
	// flag is off gets the answer of an unknown token.
	late, _ := f.invite("Late Guest", nil)
	f.flag(false)
	other := financeOK(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "ext-b", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)["id"].(string)
	financeOK(t, f.s, "PUT", "/api/companies/"+other+"/connect/v2/features/external_channels", map[string]any{"enabled": true}, f.ownerC)
	if st, b, _ := req(t, f.s, "POST", "/api/external/invitation", map[string]any{"token": late}, nil); st != 404 || errorCode(b) != "invite_unavailable" {
		t.Fatalf("flag-off tenant token %d %v", st, b)
	}
}

// T051 seam: a company policy that forbids guests ends external guests too,
// and a shorter link lifetime applies to invitations made before it.
func TestExternalGuestsFollowTheGuestPolicy(t *testing.T) {
	f := newExternalFixture(t)
	guestC, active := f.join("Active Guest", nil)
	token, _ := f.invite("Early Guest", nil)
	before := externalGuestPolicy
	defer func() { externalGuestPolicy = before }()
	externalGuestPolicy = func(_ *gorm.DB, g ConnectExternalGuest) (bool, time.Time, error) {
		return true, g.CreatedAt, nil
	}
	if st, _, _ := req(t, f.s, "POST", "/api/external/invitation", map[string]any{"token": token}, nil); st != 404 {
		t.Fatalf("invitation past the policy's lifetime %d", st)
	}
	if st, _, _ := req(t, f.s, "GET", "/api/external/session", nil, guestC); st != 200 {
		t.Fatalf("link lifetime ended an accepted guest: %d", st)
	}
	externalGuestPolicy = func(*gorm.DB, ConnectExternalGuest) (bool, time.Time, error) { return false, time.Time{}, nil }
	if st, b, _ := req(t, f.s, "POST", f.guestsPath(), map[string]any{"name": "N", "organization": "O"}, f.adminC); st != 403 || errorCode(b) != "guests_not_allowed" {
		t.Fatalf("invite against the policy %d %v", st, b)
	}
	if st, _, _ := req(t, f.s, "GET", "/api/external/session", nil, guestC); st != 401 {
		t.Fatalf("session against the policy %d", st)
	}
	if g := f.row(active); g.State != externalEnded || g.EndReason != "guests_not_allowed" {
		t.Fatalf("grant against the policy %+v", g)
	}
}

func TestExternalFlagOnlyByLeadership(t *testing.T) {
	f := newExternalFixture(t)
	if st, _, _ := req(t, f.s, "PUT", f.root+"/connect/v2/features/external_channels", map[string]any{"enabled": false}, f.memberC); st != 403 {
		t.Fatalf("member switched the flag: %d", st)
	}
	if st, _, _ := req(t, f.s, "PUT", f.root+"/connect/v2/features/other", map[string]any{"enabled": true}, f.ownerC); st != 404 {
		t.Fatalf("unknown flag: %d", st)
	}
	_, b, _ := req(t, f.s, "GET", f.root+"/connect/v2/features", nil, f.memberC)
	if b["features"].(map[string]any)["externalChannels"] != true || b["canManage"] != false || b["flags"] != nil {
		t.Fatalf("member features %v", b)
	}
	if n := len(connectAudits(t, f.s, f.cid, "tenant_feature_changed")); n != 1 {
		t.Fatalf("flag audits %d", n)
	}
}

// Only a company admin who is in the channel creates a grant, for one open
// channel, bounded in time; the guest is neither a user nor a member.
func TestExternalGrantCreationRules(t *testing.T) {
	f := newExternalFixture(t)
	s := f.s
	valid := map[string]any{"name": "Vera Vendor", "organization": "Vendor Ltd"}
	// The member owns a channel of their own: owning a room is not enough.
	own := newConversation(t, s, f.memberC, f.cid, []string{f.member}, "channel")
	addPerson(t, s, f.ownerC, f.cid, "ext-admin2@example.com", "admin")
	outsideC := login(t, s, "ext-admin2@example.com")
	group := newConversation(t, s, f.adminC, f.cid, []string{f.admin, f.member}, "group")
	dm := newConversation(t, s, f.adminC, f.cid, []string{f.admin, f.member}, "dm")
	archived := newConversation(t, s, f.adminC, f.cid, []string{f.admin}, "channel")
	financeOK(t, s, "PATCH", f.root+"/conversations/"+archived, map[string]any{"expectedVersion": 1, "archived": true}, f.adminC)
	public := financeOK(t, s, "POST", f.root+"/conversations", map[string]any{"title": "Public", "kind": "channel", "public": true, "participantIds": []string{f.admin}}, f.adminC)["id"].(string)
	fromJoin := financeOK(t, s, "POST", f.root+"/conversations", map[string]any{"title": "From join", "kind": "channel", "public": true, "historyVisibility": "from_join", "participantIds": []string{f.admin}}, f.adminC)["id"].(string)
	at := func(room string) string { return f.root + "/conversations/" + room + "/external-guests" }
	with := func(k string, v any) map[string]any {
		out := map[string]any{"name": "Vera Vendor", "organization": "Vendor Ltd"}
		out[k] = v
		return out
	}
	for _, c := range []struct {
		name   string
		path   string
		body   map[string]any
		cookie *http.Cookie
		want   int
	}{
		{"member", at(f.channel), valid, f.memberC, 403},
		{"room owner who is no admin", at(own), valid, f.memberC, 403},
		{"admin outside the private channel", at(f.channel), valid, outsideC, 404},
		{"admin who has not joined the public channel", at(public), valid, outsideC, 403},
		{"anonymous", at(f.channel), valid, nil, 401},
		{"group", at(group), valid, f.adminC, 422},
		{"dm", at(dm), valid, f.adminC, 422},
		{"archived", at(archived), valid, f.adminC, 422},
		{"no name", at(f.channel), with("name", " "), f.adminC, 422},
		{"bidi name", at(f.channel), with("name", "Vera‮roodneV"), f.adminC, 422},
		{"no organization", at(f.channel), with("organization", ""), f.adminC, 422},
		{"too long", at(f.channel), with("expiresInDays", externalMaxDays+1), f.adminC, 422},
		{"negative", at(f.channel), with("expiresInDays", -1), f.adminC, 422},
		{"bad history", at(f.channel), with("history", "everything"), f.adminC, 422},
		{"full history of a from_join channel", at(fromJoin), with("history", "full"), f.adminC, 422},
		{"admin", at(f.channel), valid, f.adminC, 200},
		{"admin in a public channel", at(public), valid, f.adminC, 200},
	} {
		if st, _, w := req(t, s, "POST", c.path, c.body, c.cookie); st != c.want {
			t.Errorf("%s: %d, want %d: %s", c.name, st, c.want, w.Body.String())
		}
	}
	var users, members int64
	s.db.Model(&User{}).Where("name=?", "Vera Vendor").Count(&users)
	s.db.Model(&Membership{}).Where("user_id LIKE ?", externalGuestPrefix+"%").Count(&members)
	if users != 0 || members != 0 {
		t.Fatalf("a guest became a user or member: %d %d", users, members)
	}
	// Only hashes are stored, and the token reaches no audit row.
	token, id := f.invite("Hash Check", nil)
	secret := strings.TrimPrefix(token, externalInvitePrefix)
	if g := f.row(id); strings.Contains(g.TokenHash, secret) || g.InvitedBy != f.admin {
		t.Fatalf("stored grant %+v", g)
	}
	var leaked int64
	s.db.Model(&Activity{}).Where("detail LIKE ?", "%"+secret+"%").Count(&leaked)
	if n := len(connectAudits(t, s, f.cid, "connect_external_guest_invited")); leaked != 0 || n != 3 {
		t.Fatalf("invite audits %d, leaks %d", n, leaked)
	}
	for i := 0; i < maxExternalGuestsPerChannel-2; i++ {
		f.invite(fmt.Sprintf("Guest %d", i), nil)
	}
	if st, b, _ := req(t, s, "POST", at(f.channel), valid, f.adminC); st != 409 || errorCode(b) != "external_limit" {
		t.Fatalf("limit %d %v", st, b)
	}
}

// --- T052.02 ---------------------------------------------------------------------

func TestExternalInvitationNeedsExplicitConsent(t *testing.T) {
	f := newExternalFixture(t)
	s := f.s
	token, id := f.invite("Vera Vendor", nil)
	_, preview, w := req(t, s, "POST", "/api/external/invitation", map[string]any{"token": token}, nil)
	view, _ := preview["invitation"].(map[string]any)
	if w.Code != 200 || view["name"] != "Vera Vendor" || view["organization"] != "Vendor Ltd" || view["channel"] != "Private coordination" || view["history"] != "from_acceptance" {
		t.Fatalf("preview %d %s", w.Code, w.Body.String())
	}
	for _, internal := range []string{f.cid, f.channel, f.admin, id} {
		if strings.Contains(w.Body.String(), internal) {
			t.Fatalf("preview shows an internal id: %s", w.Body.String())
		}
	}
	// Opening the link grants nothing.
	if g := f.row(id); g.State != externalInvited || g.SessionHash != nil || len(w.Result().Cookies()) != 0 {
		t.Fatalf("preview changed the grant %+v", g)
	}
	for _, body := range []map[string]any{{"token": token}, {"token": token, "accept": false, "noticeVersion": 1}, {"token": token, "accept": true}, {"token": token, "accept": true, "noticeVersion": 99}} {
		if st, b, _ := req(t, s, "POST", "/api/external/accept", body, nil); st != 422 || errorCode(b) != "consent_required" {
			t.Fatalf("accepted without consent %v: %d %v", body, st, b)
		}
	}
	st, accepted, w := req(t, s, "POST", "/api/external/accept", map[string]any{"token": token, "accept": true, "noticeVersion": 1}, nil)
	if st != 200 || accepted["canPost"] != true {
		t.Fatalf("accept %d %s", st, w.Body.String())
	}
	cookie := w.Result().Cookies()[0]
	if cookie.Path != externalCookiePath || !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode || !strings.HasPrefix(cookie.Value, externalSessionPrefix) {
		t.Fatalf("cookie %+v", cookie)
	}
	g := f.row(id)
	if g.State != externalActive || g.NoticeVersion != 1 || g.AcceptedAt == nil || *g.SessionHash == cookie.Value {
		t.Fatalf("accepted grant %+v", g)
	}
	// The link is used up: the same answer as an unknown link, audited.
	_, _, unknown := req(t, s, "POST", "/api/external/invitation", map[string]any{"token": externalInvitePrefix + strings.Repeat("a", 64)}, nil)
	for _, path := range []string{"/api/external/invitation", "/api/external/accept", "/api/external/decline"} {
		body := map[string]any{"token": token}
		if strings.HasSuffix(path, "accept") {
			body["accept"], body["noticeVersion"] = true, 1
		}
		if st, _, w := req(t, s, "POST", path, body, nil); st != 404 || w.Body.String() != unknown.Body.String() {
			t.Fatalf("used link at %s: %d %s", path, st, w.Body.String())
		}
	}
	if n := len(connectAudits(t, s, f.cid, "connect_external_invitation_refused")); n != 3 {
		t.Fatalf("refusal audits %d", n)
	}
	if n := len(connectAudits(t, s, f.cid, "connect_external_guest_accepted")); n != 1 {
		t.Fatalf("consent audits %d", n)
	}
	// Declining ends the invitation.
	token2, id2 := f.invite("Dan Decline", nil)
	financeOK(t, s, "POST", "/api/external/decline", map[string]any{"token": token2}, nil)
	if g := f.row(id2); g.State != externalEnded || g.EndReason != "declined" {
		t.Fatalf("declined grant %+v", g)
	}
	// A working session is never replaced silently.
	token3, id3 := f.invite("Second", nil)
	if st, b, _ := req(t, s, "POST", "/api/external/accept", map[string]any{"token": token3, "accept": true, "noticeVersion": 1}, cookie); st != 409 || errorCode(b) != "external_session_active" {
		t.Fatalf("second channel in one browser %d %v", st, b)
	}
	// Expired invitations are dead.
	s.db.Model(&ConnectExternalGuest{}).Where("id=?", id3).Update("invite_expires_at", time.Now().UTC().Add(-time.Second))
	if st, _, _ := req(t, s, "POST", "/api/external/invitation", map[string]any{"token": token3}, nil); st != 404 {
		t.Fatalf("expired invitation %d", st)
	}
	// Guessing is limited per address.
	limited := false
	for i := 0; i <= externalInviteAddressLimit; i++ {
		st, _, _ := req(t, s, "POST", "/api/external/invitation", map[string]any{"token": externalInvitePrefix + strings.Repeat("b", 64)}, nil)
		limited = limited || st == 429
	}
	if !limited {
		t.Fatal("invitation guessing is not limited")
	}
}

// The channel and every message of a guest carry the external label for
// members: list, room, messages, search, forwards; also after the guest is
// gone.
func TestExternalLabelsForMembers(t *testing.T) {
	f := newExternalFixture(t)
	s := f.s
	shared := func() map[string]bool {
		out := map[string]bool{}
		_, list, _ := req(t, s, "GET", f.root+"/conversations", nil, f.memberC)
		for _, raw := range asList(list["conversations"]) {
			c := raw.(map[string]any)
			out[c["id"].(string)] = c["externalShared"] == true
		}
		_, room, _ := req(t, s, "GET", f.root+"/conversations/"+f.channel, nil, f.memberC)
		if out[f.channel] != (room["conversation"].(map[string]any)["externalShared"] == true) {
			t.Fatal("list and room disagree on the external label")
		}
		return out
	}
	if l := shared(); l[f.channel] || l[f.other] {
		t.Fatalf("label before any invitation %v", l)
	}
	token, id := f.invite("Vera Vendor", nil)
	if l := shared(); !l[f.channel] || l[f.other] {
		t.Fatalf("label with an open invitation %v", l)
	}
	guestC := f.accept(token)
	mid := f.send(guestC, "g1", "Zirconium quote attached", nil)["id"].(string)
	want := func(where string, raw any) {
		t.Helper()
		label, _ := raw.(map[string]any)
		if label["name"] != "Vera Vendor" || label["organization"] != "Vendor Ltd" {
			t.Fatalf("%s: external label %v", where, raw)
		}
	}
	find := func(b map[string]any, key string) map[string]any {
		t.Helper()
		for _, raw := range asList(b[key]) {
			if m := raw.(map[string]any); m["id"] == mid {
				return m
			}
		}
		t.Fatalf("guest message not in %s: %v", key, b)
		return nil
	}
	check := func() {
		t.Helper()
		_, page, _ := req(t, s, "GET", f.root+"/conversations/"+f.channel+"/messages", nil, f.memberC)
		want("messages", find(page, "messages")["external"])
		for _, raw := range asList(page["messages"]) {
			if m := raw.(map[string]any); m["senderId"] == f.owner && m["external"] != nil {
				t.Fatalf("member message labelled external %v", m)
			}
		}
		_, hits, _ := req(t, s, "GET", f.root+"/communication/search?q=zirconium", nil, f.memberC)
		want("search", find(hits, "messages")["external"])
		_, hits, _ = req(t, s, "GET", f.root+"/connect/v2/search/messages?q=zirconium", nil, f.memberC)
		want("search v2", find(hits, "results")["external"])
	}
	check()
	// Members answer in a thread; the guest follows nothing.
	financeOK(t, s, "POST", f.root+"/conversations/"+f.channel+"/messages", map[string]any{"clientMessageId": "r1", "body": "Thanks", "replyToId": mid}, f.memberC)
	f.send(guestC, "g2", "You are welcome", map[string]any{"replyToId": mid})
	var follows int64
	s.db.Model(&CommunicationThreadFollow{}).Where("user_id LIKE ?", externalGuestPrefix+"%").Count(&follows)
	if follows != 0 {
		t.Fatal("a guest follows a thread")
	}
	// A forwarded copy keeps the label of its source.
	s.db.Model(&Conversation{}).Where("id IN ?", []string{f.channel, f.other}).Update("forwarding", "selected")
	var copied Message
	s.db.First(&copied, "id=?", mid)
	copied.ForwardConversationID, copied.ForwardMessageID, copied.ForwardSequence, copied.ForwardSenderID = f.channel, mid, copied.Sequence, copied.SenderID
	ref := projectForwardSources(s.db, &conversationScope{CompanyID: f.cid, UserID: f.member}, []Message{copied})[mid]
	if ref == nil || !ref.Accessible || ref.External == nil || ref.External.Name != "Vera Vendor" {
		t.Fatalf("forward source label %+v", ref)
	}
	// Everyone in the room sees who from outside is there.
	_, guests, _ := req(t, s, "GET", f.guestsPath(), nil, f.memberC)
	row := asList(guests["guests"])[0].(map[string]any)
	if guests["canManage"] != false || row["name"] != "Vera Vendor" || row["external"] != true || row["invitedBy"] != nil {
		t.Fatalf("member guest list %v", guests)
	}
	f.revoke(id)
	if shared()[f.channel] {
		t.Fatal("label stays after the last guest left")
	}
	check()
	if _, guests, _ := req(t, s, "GET", f.guestsPath(), nil, f.memberC); len(asList(guests["guests"])) != 0 {
		t.Fatalf("ended guest listed to members %v", guests)
	}
	// The fan-out of guest messages works, and never targets the guest.
	if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	var toGuest, toMember int64
	s.db.Model(&CommunicationInbox{}).Where("user_id LIKE ?", externalGuestPrefix+"%").Count(&toGuest)
	s.db.Model(&CommunicationInbox{}).Where("user_id=?", f.member).Count(&toMember)
	if toGuest != 0 || toMember == 0 {
		t.Fatalf("inbox rows: guest %d, member %d", toGuest, toMember)
	}
}

// --- T052.03 ---------------------------------------------------------------------

var externalWildcard = regexp.MustCompile(`\{([A-Za-z]+)(\.\.\.)?\}`)

func externalSweepTarget(pattern string, ids map[string]string) (method, path string) {
	method, path = "GET", pattern
	if i := strings.IndexByte(pattern, ' '); i > 0 {
		method, path = pattern[:i], pattern[i+1:]
	}
	path = externalWildcard.ReplaceAllStringFunc(path, func(w string) string {
		if v, ok := ids[externalWildcard.FindStringSubmatch(w)[1]]; ok {
			return v
		}
		return "x"
	})
	if strings.HasSuffix(path, "/") {
		path += "x"
	}
	return method, path
}

// The allow-list sweep: an external credential is refused by every registered
// route that is not on externalRouteAllowList. It walks the server's own route
// table, so a route added later is covered (and denied) without any edit here.
func TestExternalCredentialIsRejectedByEveryOtherRoute(t *testing.T) {
	f := newExternalFixture(t)
	guestC, _ := f.join("Vera Vendor", nil)
	ids := map[string]string{"cid": f.cid, "id": f.channel, "mid": f.oldMessage, "uid": f.member}
	raw := guestC.Value
	credentials := map[string]func(*http.Request){
		"cookie":        func(r *http.Request) { r.AddCookie(&http.Cookie{Name: externalCookieName, Value: raw}) },
		"authorization": func(r *http.Request) { r.Header.Set("Authorization", "External "+raw) },
		"cookie next to a member session": func(r *http.Request) {
			r.AddCookie(&http.Cookie{Name: externalCookieName, Value: raw})
			r.AddCookie(f.memberC)
		},
	}
	// The same secret dressed as a member session is no session at all.
	impersonations := map[string]func(*http.Request){
		"session cookie": func(r *http.Request) { r.AddCookie(&http.Cookie{Name: cookieName, Value: raw}) },
		"raw session cookie": func(r *http.Request) {
			r.AddCookie(&http.Cookie{Name: cookieName, Value: strings.TrimPrefix(raw, externalSessionPrefix)})
		},
		"bearer": func(r *http.Request) { r.Header.Set("Authorization", "Bearer "+raw) },
		"raw bearer": func(r *http.Request) {
			r.Header.Set("Authorization", "Bearer "+strings.TrimPrefix(raw, externalSessionPrefix))
		},
	}
	probe := func(method, path string, apply func(*http.Request)) *httptest.ResponseRecorder {
		// Abuse limits are state: every probe starts from fresh budgets, so
		// answers compare credentials, not request order.
		f.s.loginPairs, f.s.loginAddresses = newAttemptLimiter(loginPairLimit), newAttemptLimiter(loginAddressLimit)
		f.s.resetAddresses, f.s.resetEmails = newAttemptLimiter(passwordResetAddressLimit), newAttemptLimiter(passwordResetEmailLimit)
		f.s.inviteActors, f.s.inviteAddresses = newAttemptLimiter(invitationActorLimit), newAttemptLimiter(invitationAddressLimit)
		body := "{}"
		if method == "GET" {
			body = ""
		}
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		if apply != nil {
			apply(r)
		}
		w := httptest.NewRecorder()
		f.s.ServeHTTP(w, r)
		return w
	}
	denied, named := 0, []string{}
	for _, rt := range f.s.routeTable {
		method, path := externalSweepTarget(rt.pattern, ids)
		if rt.external {
			named = append(named, rt.pattern)
			continue
		}
		denied++
		if strings.HasPrefix(path, externalRoutePrefix) {
			t.Errorf("member route under the external prefix: %s", rt.pattern)
		}
		for name, apply := range credentials {
			if w := probe(method, path, apply); w.Code != 401 || !strings.Contains(w.Body.String(), `"external_not_allowed"`) {
				t.Errorf("%s with external %s: %d %s", rt.pattern, name, w.Code, w.Body.String())
			}
		}
		anonymous := probe(method, path, nil)
		for name, apply := range impersonations {
			w := probe(method, path, apply)
			if w.Code != anonymous.Code || (w.Code < 300 && !in(rt.pattern, "GET /api/health", "GET /api/auth/password-reset", "POST /api/auth/logout")) {
				t.Errorf("%s as %s: %d, anonymous %d", rt.pattern, name, w.Code, anonymous.Code)
			}
		}
	}
	slices.Sort(named)
	want := slices.Clone(externalRouteAllowList)
	slices.Sort(want)
	if !slices.Equal(named, want) {
		t.Errorf("external routes %v, allow-list %v", named, want)
	}
	if denied < 200 {
		t.Fatalf("route table looks incomplete: %d", denied)
	}
	t.Logf("swept %d routes x %d external credentials (+%d impersonations); %d allowed external routes", denied, len(credentials), len(impersonations), len(named))
	if st, _, _ := req(t, f.s, "GET", "/api/external/session", nil, guestC); st != 200 {
		t.Fatalf("guest session after the sweep %d", st)
	}
	// And the other way: a member session opens no external surface.
	for _, path := range []string{"/api/external/session", "/api/external/messages", "/api/external/stream"} {
		if st, b, _ := req(t, f.s, "GET", path, nil, f.ownerC); st != 401 || errorCode(b) != "external_unauthenticated" {
			t.Fatalf("member at %s: %d %v", path, st, b)
		}
	}
	// A route outside the allow-list cannot be registered as external.
	defer func() {
		if recover() == nil {
			t.Fatal("an unnamed external route was accepted")
		}
	}()
	f.s.externalRoute("GET /api/external/directory", func(http.ResponseWriter, *http.Request) error { return nil })
}

// QA-052-01/02: the guest reads its one channel and the permitted history and
// nothing else, and no response carries internal ids or metadata.
func TestExternalGuestSeesOnlyItsChannel(t *testing.T) {
	f := newExternalFixture(t)
	s := f.s
	post := func(c *http.Cookie, room string, body map[string]any) string {
		t.Helper()
		return financeOK(t, s, "POST", f.root+"/conversations/"+room+"/messages", body, c)["message"].(map[string]any)["id"].(string)
	}
	oldFile := uploadCleanTestMedia(t, s, f.ownerC, f.cid, f.channel, "old.txt", []byte("old internal file"))
	post(f.ownerC, f.channel, map[string]any{"clientMessageId": "of", "body": "old.txt", "mediaIds": []string{oldFile}})
	otherFile := uploadCleanTestMedia(t, s, f.ownerC, f.cid, f.other, "other.txt", []byte("another channel's file"))
	otherMessage := post(f.ownerC, f.other, map[string]any{"clientMessageId": "ot", "body": "Other channel secret", "mediaIds": []string{otherFile}})
	recentC, recentID := f.join("Recent Guest", nil)
	fullC, _ := f.join("Full Guest", map[string]any{"history": "full"})
	newFile := uploadCleanTestMedia(t, s, f.memberC, f.cid, f.channel, "plan.txt", []byte("shared plan"))
	draft := uploadCleanTestMedia(t, s, f.memberC, f.cid, f.channel, "draft.txt", []byte("not posted yet"))
	shared := post(f.memberC, f.channel, map[string]any{"clientMessageId": "n1", "body": "Shared plan", "mediaIds": []string{newFile}, "mentionIds": []string{f.owner}, "replyToId": f.oldMessage})

	_, recent, rw := req(t, s, "GET", "/api/external/messages", nil, recentC)
	if got := externalBodies(recent); !slices.Equal(got, []string{"Shared plan"}) {
		t.Fatalf("recent guest reads %v", got)
	}
	_, full, _ := req(t, s, "GET", "/api/external/messages", nil, fullC)
	if got := externalBodies(full); !slices.Equal(got, []string{"Internal history", "", "Shared plan"}) {
		t.Fatalf("full guest reads %v", got)
	}
	m := asList(recent["messages"])[0].(map[string]any)
	keys := []string{}
	for k := range m {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	if !slices.Equal(keys, []string{"author", "body", "createdAt", "files", "id", "revision", "sequence"}) || m["author"].(map[string]any)["kind"] != "member" || len(asList(m["files"])) != 1 {
		t.Fatalf("recent guest message %v", m)
	}
	_, _, session := req(t, s, "GET", "/api/external/session", nil, recentC)
	for _, text := range []string{rw.Body.String(), session.Body.String()} {
		for _, internal := range []string{f.cid, f.channel, f.other, f.owner, f.admin, f.member, f.oldMessage, "example.com", externalGuestPrefix} {
			if strings.Contains(text, internal) {
				t.Fatalf("guest response contains %s: %s", internal, text)
			}
		}
	}
	// Files: the shared one, never an old, foreign, unposted or unknown one,
	// all with the same answer.
	get := func(c *http.Cookie, id string) (int, string) {
		st, _, w := req(t, s, "GET", "/api/external/media/"+id+"/download", nil, c)
		return st, w.Body.String()
	}
	if st, body := get(recentC, newFile); st != 200 || body != "shared plan" {
		t.Fatalf("shared file %d %s", st, body)
	}
	if st, body := get(fullC, oldFile); st != 200 || body != "old internal file" {
		t.Fatalf("full history file %d %s", st, body)
	}
	_, unknown := get(recentC, "med_unknown")
	for name, id := range map[string]string{"old": oldFile, "other channel": otherFile, "unposted": draft} {
		if st, body := get(recentC, id); st != 404 || body != unknown {
			t.Fatalf("%s file: %d %s", name, st, body)
		}
	}
	// Replies and attachments cannot reach outside either.
	for name, body := range map[string]map[string]any{
		"old message":     {"clientMessageId": "a", "body": "x", "replyToId": f.oldMessage},
		"other channel":   {"clientMessageId": "b", "body": "x", "replyToId": otherMessage},
		"someone's draft": {"clientMessageId": "c", "body": "x", "mediaIds": []string{draft}},
	} {
		if st, _, _ := req(t, s, "POST", "/api/external/messages", body, recentC); st != 404 {
			t.Fatalf("%s: %d", name, st)
		}
	}
	// No mention, format, channel or company can be named at all.
	for _, extra := range []string{"mentionIds", "mentionAll", "format", "conversationId", "companyId", "senderId"} {
		if st, _, _ := req(t, s, "POST", "/api/external/messages", map[string]any{"clientMessageId": "z", "body": "x", extra: "y"}, recentC); st < 400 || st >= 500 {
			t.Fatalf("guest named %s: %d", extra, st)
		}
	}
	// Retries are idempotent.
	first := f.send(recentC, "same", "Once", nil)
	if again := f.send(recentC, "same", "Once", nil); again["id"] != first["id"] || again["author"].(map[string]any)["kind"] != "you" {
		t.Fatalf("retry %v", again)
	}
	// Pages walk back without leaving the window.
	_, page, _ := req(t, s, "GET", "/api/external/messages?limit=1", nil, recentC)
	_, back, _ := req(t, s, "GET", fmt.Sprintf("/api/external/messages?limit=50&before=%.0f", asList(page["messages"])[0].(map[string]any)["sequence"].(float64)), nil, recentC)
	if page["hasMore"] != true || back["hasMore"] != false || !slices.Equal(externalBodies(back), []string{"Shared plan"}) {
		t.Fatalf("paging %v %v", page, back)
	}
	// A removed message is empty and its file is gone.
	financeOK(t, s, "PATCH", f.root+"/conversations/"+f.channel+"/messages/"+shared, map[string]any{"expectedRevision": 1, "removed": true}, f.memberC)
	_, after, _ := req(t, s, "GET", "/api/external/messages", nil, fullC)
	for _, raw := range asList(after["messages"]) {
		if m := raw.(map[string]any); m["id"] == shared && (m["body"] != "" || m["removed"] != true || len(asList(m["files"])) != 0) {
			t.Fatalf("removed message %v", m)
		}
	}
	if st, _ := get(recentC, newFile); st != 404 {
		t.Fatalf("file of a removed message %d", st)
	}
	// Members cannot address the guest as a person.
	for name, p := range map[string]struct {
		path string
		body map[string]any
	}{
		"mention": {"/conversations/" + f.channel + "/messages", map[string]any{"clientMessageId": "m", "body": "@x", "mentionIds": []string{recentID}}},
		"dm":      {"/conversations", map[string]any{"title": "x", "kind": "dm", "participantIds": []string{f.member, recentID}}},
	} {
		if st, _, _ := req(t, s, "POST", f.root+p.path, p.body, f.memberC); st != 422 {
			t.Fatalf("%s of a guest: %d", name, st)
		}
	}
	// An announcement channel is read-only for a guest, like for readers.
	s.db.Model(&Conversation{}).Where("id=?", f.channel).Update("posting_policy", "announcement")
	if st, _, _ := req(t, s, "POST", "/api/external/messages", map[string]any{"clientMessageId": "an", "body": "x"}, recentC); st != 403 {
		t.Fatalf("guest posted to an announcement channel: %d", st)
	}
	if st, _, _ := req(t, s, "POST", "/api/external/media", map[string]any{"fileName": "a.txt", "size": 1, "sha256": strings.Repeat("a", 64)}, recentC); st != 403 {
		t.Fatalf("guest uploaded to an announcement channel: %d", st)
	}
}

// The guest socket says only "changed", only for messages it may read.
func TestExternalStreamHintsNothingElse(t *testing.T) {
	f := newExternalFixture(t)
	guestC, _ := f.join("Vera Vendor", nil)
	f.server = httptest.NewServer(f.s)
	defer f.server.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	socket := f.dial(ctx, guestC)
	// Events a guest must not even notice, and an edit before its window.
	var c Conversation
	f.s.db.First(&c, "id=?", f.channel)
	for _, event := range []string{eventReactionChanged, eventPinsChanged, eventRecordCreated, eventCallStarted, eventExpenseLinked, eventMeetingUpdated, eventWorkLinked} {
		if e := f.s.db.Transaction(func(tx *gorm.DB) error {
			return appendCommunicationEvent(tx, &conversationScope{CompanyID: f.cid, UserID: f.owner, Conversation: c}, event, f.oldMessage, 0)
		}); e != nil {
			t.Fatal(e)
		}
	}
	financeOK(t, f.s, "PATCH", f.root+"/conversations/"+f.channel+"/messages/"+f.oldMessage, map[string]any{"expectedRevision": 1, "body": "Edited internal history"}, f.ownerC)
	time.Sleep(300 * time.Millisecond)
	if frames := socket.snapshot(); len(frames) != 1 {
		t.Fatalf("guest noticed internal events: %v", frames)
	}
	sendMessage(t, f.s, f.ownerC, f.cid, f.channel, "live", "Hello outside")
	socket.waitFor(func(m map[string]any) bool { return m["kind"] == "changed" }, 5*time.Second)
	for _, frame := range socket.snapshot() {
		if len(frame.body) != 1 {
			t.Fatalf("frame carries more than its kind: %s", frame.raw)
		}
	}
	// A foreign origin gets no socket.
	r, _ := http.NewRequest("GET", f.server.URL+"/api/external/stream", nil)
	r.Header.Set("Origin", "https://evil.example")
	r.AddCookie(guestC)
	response, e := http.DefaultClient.Do(r)
	if e != nil || response.StatusCode != 403 {
		t.Fatalf("foreign origin %v %v", e, response)
	}
	_ = response.Body.Close()
}

// --- T052.04 ---------------------------------------------------------------------

// Revoking one guest ends its session, socket, running download and unposted
// uploads at once; the other guest keeps everything; posted content stays a
// company record.
func TestExternalRevocationIsImmediateAndIndependent(t *testing.T) {
	f := newExternalFixture(t)
	s := f.s
	plain := s.opts.MediaStore
	oneC, one := f.join("Guest One", nil)
	twoC, _ := f.join("Guest Two", nil)
	posted := f.upload(oneC, "quote.txt", []byte("posted quote"))
	mid := f.send(oneC, "p1", "Our quote", map[string]any{"mediaIds": []string{posted}})["id"].(string)
	pendingContent := []byte("reserved only")
	pending := f.reserve(oneC, "pending.txt", pendingContent)
	unposted := f.upload(oneC, "unposted.txt", []byte("uploaded, never posted"))
	keep := f.upload(twoC, "keep.txt", []byte("guest two draft"))
	big := bytes.Repeat([]byte("0123456789abcdef"), 1<<16)
	bigID := uploadCleanTestMedia(t, s, f.ownerC, f.cid, f.channel, "big.txt", big)
	financeOK(t, s, "POST", f.root+"/conversations/"+f.channel+"/messages", map[string]any{"clientMessageId": "big", "body": "big.txt", "mediaIds": []string{bigID}}, f.ownerC)
	s.opts.MediaStore = slowMediaStore{MediaStore: plain, chunk: 16 << 10, delay: 20 * time.Millisecond}
	f.server = httptest.NewServer(s)
	defer f.server.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	socketOne, socketTwo := f.dial(ctx, oneC), f.dial(ctx, twoC)
	started, done := make(chan struct{}), make(chan int, 1)
	go func() {
		r, _ := http.NewRequest("GET", f.server.URL+"/api/external/media/"+bigID+"/download", nil)
		r.AddCookie(oneC)
		response, e := http.DefaultClient.Do(r)
		close(started)
		if e != nil {
			done <- -1
			return
		}
		defer response.Body.Close()
		n, _ := io.Copy(io.Discard, response.Body)
		done <- int(n)
	}()
	<-started
	at := time.Now()
	f.revoke(one)
	for _, p := range []struct {
		method, path string
		body         map[string]any
	}{
		{"GET", "/api/external/session", nil},
		{"GET", "/api/external/messages", nil},
		{"POST", "/api/external/messages", map[string]any{"clientMessageId": "late", "body": "late"}},
		{"POST", "/api/external/media", map[string]any{"fileName": "a.txt", "size": 1, "sha256": strings.Repeat("a", 64)}},
		{"POST", "/api/external/media/" + pending + "/finalize", map[string]any{}},
		{"GET", "/api/external/media/" + posted + "/download", nil},
		{"GET", "/api/external/media/" + posted + "/preview", nil},
		{"GET", "/api/external/stream", nil},
		{"POST", "/api/external/leave", map[string]any{}},
	} {
		var body any
		if p.body != nil {
			body = p.body
		}
		if st, b, _ := req(t, s, p.method, p.path, body, oneC); st != 401 || errorCode(b) != "external_session_ended" {
			t.Errorf("revoked guest %s %s: %d %v", p.method, p.path, st, b)
		}
	}
	if st := f.uploadRaw(oneC, pending, pendingContent); st != 401 {
		t.Errorf("revoked guest finished an upload: %d", st)
	}
	select {
	case <-socketOne.closed:
		t.Logf("socket closed within %d ms of the revocation request (recheck every 50 ms in this test, 1 s by default)", time.Since(at).Milliseconds())
	case <-time.After(3 * time.Second):
		t.Fatal("revoked guest's socket stays open")
	}
	if n := <-done; n < 0 || n >= len(big) {
		t.Fatalf("revoked guest's download: %d of %d bytes", n, len(big))
	}
	state := func(id string) string {
		var m CommunicationMedia
		s.db.First(&m, "id=?", id)
		return m.State
	}
	if state(pending) != "purged" || state(unposted) != "purged" || state(posted) != "clean" || state(keep) != "clean" {
		t.Fatalf("uploads after revoke: %s %s %s %s", state(pending), state(unposted), state(posted), state(keep))
	}
	if r, e := plain.Open(withMediaCompany(t.Context(), f.cid), unposted); e == nil {
		_ = r.Close()
		t.Fatal("bytes of a purged guest upload remain")
	}
	// Guest two is untouched.
	select {
	case <-socketTwo.closed:
		t.Fatal("the other guest's socket closed")
	default:
	}
	f.send(twoC, "t1", "Still here", map[string]any{"mediaIds": []string{keep}})
	// Members keep the posted message and file, labelled.
	s.opts.MediaStore = plain
	if st, _, w := req(t, s, "GET", f.root+"/conversations/"+f.channel+"/media/"+posted+"/download", nil, f.memberC); st != 200 || w.Body.String() != "posted quote" {
		t.Fatalf("company record %d", st)
	}
	_, page, _ := req(t, s, "GET", f.root+"/conversations/"+f.channel+"/messages", nil, f.memberC)
	if !matrixMessagesContain(page, mid) {
		t.Fatal("posted guest message disappeared")
	}
	// Revoking again succeeds and changes nothing; an unknown guest is 404.
	f.revoke(one)
	if st, _, _ := req(t, s, "POST", f.guestsPath()+"/xguest_none/revoke", map[string]any{}, f.adminC); st != 404 {
		t.Fatalf("unknown guest %d", st)
	}
	if n := len(connectAudits(t, s, f.cid, "connect_external_guest_ended")); n != 1 {
		t.Fatalf("ending audits %d", n)
	}
	// Leaving is the guest's own ending.
	financeOK(t, s, "POST", "/api/external/leave", map[string]any{}, twoC)
	if st, _, _ := req(t, s, "GET", "/api/external/session", nil, twoC); st != 401 {
		t.Fatalf("session after leaving %d", st)
	}
}

// --- Migration -------------------------------------------------------------------

func TestMigration101MirrorsCoversModelsAndDownUp(t *testing.T) {
	read := func(name string) []byte {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
		return a
	}
	up, down := read("101_connect_external_channels.up.sql"), read("101_connect_external_channels.down.sql")
	f := newExternalFixture(t)
	db := f.s.db
	statement := &gorm.Statement{DB: db}
	if e := statement.Parse(&ConnectExternalGuest{}); e != nil {
		t.Fatal(e)
	}
	for _, field := range statement.Schema.Fields {
		if field.DBName != "" && !bytes.Contains(up, []byte("\n "+field.DBName+" ")) {
			t.Errorf("%s is not created by migration 101", field.DBName)
		}
	}
	if db.Dialector.Name() != "postgres" {
		return
	}
	run := func(sql []byte) {
		t.Helper()
		if e := db.Exec(string(sql)).Error; e != nil {
			t.Fatal(e)
		}
	}
	validated := func(name string) bool {
		t.Helper()
		var v bool
		if e := db.Raw("SELECT convalidated FROM pg_constraint WHERE conname=? AND connamespace=current_schema()::regnamespace", name).Scan(&v).Error; e != nil {
			t.Fatal(e)
		}
		return v
	}
	sequence := int64(900000)
	insert := func(id, sender string) error {
		sequence++
		return db.Create(&Message{ID: id, CompanyID: f.cid, ConversationID: f.channel, SenderID: sender, ClientMessageID: id, RequestHash: "h", Body: "b", Sequence: sequence, Revision: 1, MentionIDs: []string{}, MediaIDs: []string{}, CreatedAt: nowString(), UpdatedAt: nowString()}).Error
	}
	// No guest wrote anything: a clean round trip, both keys validated.
	run(down)
	for _, key := range []string{"messages.messages_company_id_sender_id_fkey", "communication_media.communication_media_company_id_user_id_fkey"} {
		table, name, _ := strings.Cut(key, ".")
		if validated(name) {
			t.Fatalf("%s is validated under the rollback's locks", name)
		}
		// No guest wrote anything: the operator's online step succeeds.
		run([]byte("ALTER TABLE " + table + " VALIDATE CONSTRAINT " + name))
		if !validated(name) {
			t.Fatalf("%s was not validated", name)
		}
	}
	run(up)
	f.flag(true)
	_, id := f.join("Vera Vendor", nil)
	if e := insert("msg_ok", id); e != nil {
		t.Fatalf("guest author refused: %v", e)
	}
	if insert("msg_nobody", "usr_nobody") == nil {
		t.Fatal("a message without a member or guest author was accepted")
	}
	for name, sql := range map[string]string{
		"a guest author moved to another channel":   "UPDATE messages SET conversation_id='" + f.other + "' WHERE id='msg_ok'",
		"a membership with messages was deleted":    "DELETE FROM memberships WHERE company_id='" + f.cid + "' AND user_id='" + f.owner + "'",
		"an active grant without a session":         "UPDATE connect_external_guests SET session_hash=NULL WHERE id='" + id + "'",
		"an active grant without consent":           "UPDATE connect_external_guests SET accepted_at=NULL WHERE id='" + id + "'",
		"an unknown tenant feature":                 "UPDATE connect_tenant_features SET feature='anything'",
		"a guest id that could be a member's":       "UPDATE connect_external_guests SET id='usr_x' WHERE id='" + id + "'",
		"a guest of a channel that does not exist":  "UPDATE connect_external_guests SET conversation_id='conv_x' WHERE id='" + id + "'",
		"a guest invited by someone not a member":   "UPDATE connect_external_guests SET invited_by='usr_x' WHERE id='" + id + "'",
		"a guest with an unknown state":             "UPDATE connect_external_guests SET state='member',session_hash=NULL WHERE id='" + id + "'",
		"a guest with an unknown history selection": "UPDATE connect_external_guests SET history='all' WHERE id='" + id + "'",
	} {
		if db.Exec(sql).Error == nil {
			t.Errorf("accepted: %s", name)
		}
	}
	// With guest content the way back keeps it; new rows are checked again.
	run(down)
	if validated("messages_company_id_sender_id_fkey") {
		t.Fatal("the sender key claims to be validated over guest messages")
	}
	if insert("msg_late", id) == nil {
		t.Fatal("after down a guest author was accepted")
	}
	var kept int64
	db.Model(&Message{}).Where("id=?", "msg_ok").Count(&kept)
	if kept != 1 {
		t.Fatal("down deleted a guest message")
	}
	run(up)
}
