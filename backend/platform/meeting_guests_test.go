package platform

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

// T037: meeting links and guest isolation.

type guestFixture struct {
	*meetingFixture
	meeting, occurrence string
	lk                  *matrixLiveKit
}

// newGuestFixture: the owner organizes a video meeting in the fixture's
// private group starting in five minutes (inside the join window), Alice and
// Bob invited. Calls go to a fake provider whose rooms report a member in
// them (lk.occupied), so admitted guests may join.
func newGuestFixture(t *testing.T) *guestFixture {
	t.Helper()
	f := &guestFixture{meetingFixture: newMeetingFixture(t), lk: newMatrixLiveKit(t)}
	f.lk.occupied.Store(true)
	configureTestLiveKit(f.s, f.lk.server.URL)
	m := f.create(f.ownerC, map[string]any{"localStart": wallIn(5*time.Minute, "UTC"), "durationMinutes": 60, "description": "Internal margin notes"})
	f.meeting = m["id"].(string)
	f.occurrence = occurrencesOf(m)[0]["id"].(string)
	return f
}

func (f *guestFixture) linksPath() string { return f.root + "/meetings/" + f.meeting + "/guest-links" }
func (f *guestFixture) guestsPath() string {
	return f.root + "/meetings/" + f.meeting + "/guests?occurrenceId=" + f.occurrence
}

// issue makes a link as the organizer and returns (token, link id).
func (f *guestFixture) issue(extra map[string]any) (string, string) {
	f.t.Helper()
	body := map[string]any{"occurrenceId": f.occurrence}
	for k, v := range extra {
		body[k] = v
	}
	out := financeOK(f.t, f.s, "POST", f.linksPath(), body, f.ownerC)
	return out["token"].(string), out["link"].(map[string]any)["id"].(string)
}

// guestReq sends a request carrying only a guest cookie (nil: no credential).
func guestReq(t *testing.T, s *Server, method, path string, body any, guest *http.Cookie) (int, map[string]any, *httptest.ResponseRecorder) {
	t.Helper()
	return req(t, s, method, path, body, guest)
}

// redeem returns the guest cookie of a successful redemption.
func (f *guestFixture) redeem(token, name string) (*http.Cookie, map[string]any) {
	f.t.Helper()
	st, b, w := guestReq(f.t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": token, "displayName": name}, nil)
	if st != 200 {
		f.t.Fatalf("redeem: %d %s", st, w.Body.String())
	}
	for _, c := range w.Result().Cookies() {
		if c.Name == guestCookieName {
			return c, b
		}
	}
	f.t.Fatalf("redeem set no guest cookie: %v", w.Result().Cookies())
	return nil, nil
}

func (f *guestFixture) guestID(b map[string]any) string {
	return b["guest"].(map[string]any)["id"].(string)
}

func (f *guestFixture) admit(id string) map[string]any {
	f.t.Helper()
	var g ConnectMeetingGuest
	if e := f.s.db.First(&g, "id=?", id).Error; e != nil {
		f.t.Fatal(e)
	}
	return financeOK(f.t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/guests/"+id+"/admit", map[string]any{"expectedVersion": g.Version}, f.ownerC)
}

func (f *guestFixture) startCall() string {
	f.t.Helper()
	return financeOK(f.t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/start", map[string]any{"occurrenceId": f.occurrence, "callKind": "video"}, f.ownerC)["callId"].(string)
}

// T037.01: the invite is opaque, random, stored only as a hash, bound to one
// occurrence, bounded in time and uses, and issued by the organizer only.
func TestMeetingGuestLinkIssueStoresOnlyHash(t *testing.T) {
	f := newGuestFixture(t)
	out := financeOK(t, f.s, "POST", f.linksPath(), map[string]any{"occurrenceId": f.occurrence, "maxUses": 3, "label": "Supplier"}, f.ownerC)
	token := out["token"].(string)
	if !strings.HasPrefix(token, guestInvitePrefix) || len(token) != len(guestInvitePrefix)+64 {
		t.Fatalf("token shape %q", token)
	}
	if url, _ := out["url"].(string); !strings.Contains(url, "/#/meet?invite="+token) {
		t.Fatalf("join url %q", url)
	}
	link := out["link"].(map[string]any)
	if link["maxUses"] != float64(3) || link["useCount"] != float64(0) || link["state"] != "active" || link["occurrenceId"] != f.occurrence || link["label"] != "Supplier" {
		t.Fatalf("link view %v", link)
	}
	var row ConnectMeetingGuestLink
	if e := f.s.db.First(&row, "id=?", link["id"]).Error; e != nil {
		t.Fatal(e)
	}
	raw := strings.TrimPrefix(token, guestInvitePrefix)
	dump, _ := json.Marshal(row)
	if row.TokenHash == "" || strings.Contains(string(dump), raw) || row.TokenHash == hashToken(raw) || row.TokenHash == hashToken(token) {
		t.Fatalf("stored token material: %s", dump)
	}
	var o ConnectMeetingOccurrence
	f.s.db.First(&o, "id=?", f.occurrence)
	if at, _ := time.Parse(time.RFC3339Nano, link["expiresAt"].(string)); at.After(o.EndAt) || linkExpiry(defaultCompanyPolicy(row.CompanyID), row, o).After(o.EndAt) {
		t.Fatalf("link outlives occurrence: %v > %v", at, o.EndAt)
	}
	// The list never shows a token again.
	list := financeOK(t, f.s, "GET", f.linksPath()+"?occurrenceId="+f.occurrence, nil, f.ownerC)
	if body, _ := json.Marshal(list); strings.Contains(string(body), raw) || len(asList(list["links"])) != 1 {
		t.Fatalf("list %s", body)
	}
	// Audit carries the link id, never the token.
	var acts []Activity
	f.s.db.Where("company_id=? AND action=?", f.cid, "connect_meeting_guest_link_issued").Find(&acts)
	if len(acts) != 1 || strings.Contains(acts[0].Detail, raw) || !strings.Contains(acts[0].Detail, row.ID) {
		t.Fatalf("issue audit %+v", acts)
	}
	// Organizer only: invitees, other room members and other tenants cannot.
	for _, c := range []*http.Cookie{f.aliceC, f.peerC} {
		if st, _, _ := req(t, f.s, "POST", f.linksPath(), map[string]any{"occurrenceId": f.occurrence}, c); st != 403 {
			t.Fatalf("non-organizer issue %d", st)
		}
		if st, _, _ := req(t, f.s, "GET", f.linksPath(), nil, c); st != 403 {
			t.Fatalf("non-organizer list %d", st)
		}
	}
	st, other, _ := req(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)
	if st != 200 {
		t.Fatal(st)
	}
	addPerson(t, f.s, f.ownerC, other["id"].(string), "eve@example.com", "member")
	eveC := login(t, f.s, "eve@example.com")
	if st, _, _ := req(t, f.s, "POST", f.linksPath(), map[string]any{"occurrenceId": f.occurrence}, eveC); st != 404 {
		t.Fatalf("other tenant issue %d", st)
	}
	// Bounds.
	for _, bad := range []map[string]any{{"maxUses": 0}, {"maxUses": 501}, {"expiresInMinutes": -5}, {"label": strings.Repeat("x", 81)}, {"occurrenceId": "occ_nope"}} {
		body := map[string]any{"occurrenceId": f.occurrence}
		for k, v := range bad {
			body[k] = v
		}
		if st, _, _ := req(t, f.s, "POST", f.linksPath(), body, f.ownerC); st != 422 && st != 404 {
			t.Fatalf("bad link %v: %d", bad, st)
		}
	}
	// A cancelled occurrence takes no new links.
	financeOK(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/cancel", map[string]any{"expectedVersion": 1, "occurrenceId": f.occurrence}, f.ownerC)
	if st, b, _ := req(t, f.s, "POST", f.linksPath(), map[string]any{"occurrenceId": f.occurrence}, f.ownerC); st != 409 || errorCode(b) != "meeting_cancelled" {
		t.Fatalf("cancelled occurrence link %d %v", st, b)
	}
}

// T037.02/.03, E019: redeem into a waiting guest; no grant before admit; the
// organizer admits; the guest joins the running call through the seam with a
// guest-labelled, least-privilege grant; removal evicts it.
func TestMeetingGuestRedeemLobbyAndAdmission(t *testing.T) {
	f := newGuestFixture(t)
	token, _ := f.issue(map[string]any{"maxUses": 2})
	guestC, redeemed := f.redeem(token, "  Sam Supplier ")
	if !guestC.HttpOnly || guestC.Path != "/api/meeting-guest" || guestC.SameSite != http.SameSiteStrictMode || strings.Contains(guestC.Value, strings.TrimPrefix(token, guestInvitePrefix)) {
		t.Fatalf("guest cookie %+v", guestC)
	}
	gid := f.guestID(redeemed)
	if g := redeemed["guest"].(map[string]any); g["state"] != "waiting" || g["displayName"] != "Sam Supplier" {
		t.Fatalf("redeemed %v", redeemed)
	}
	// The guest's own view: meeting title and times and the organizer's
	// display name; no member ids or e-mail addresses, no room, no company id.
	st, view, w := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, guestC)
	if st != 200 {
		t.Fatalf("session %d %s", st, w.Body.String())
	}
	body := w.Body.String()
	for _, secret := range []string{f.owner, f.alice, f.bob, f.room, f.cid, "@example.com", "Internal margin notes", "founder"} {
		if strings.Contains(body, secret) {
			t.Fatalf("guest view leaks %q: %s", secret, body)
		}
	}
	m := view["meeting"].(map[string]any)
	if m["title"] != "Weekly planning" || m["organizerName"] == "" || m["startAt"] == nil || m["callActive"] != false {
		t.Fatalf("guest meeting view %v", view)
	}
	// Lobby policy: no grant before admission, even when the call runs.
	if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, guestC); st != 403 || errorCode(b) != "guest_not_admitted" {
		t.Fatalf("token before admit: %d %v", st, b)
	}
	callID := f.startCall()
	if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, guestC); st != 403 || errorCode(b) != "guest_not_admitted" {
		t.Fatalf("token before admit, call running: %d %v", st, b)
	}
	var grants int64
	f.s.db.Model(&ConnectMeetingGuestGrant{}).Count(&grants)
	if grants != 0 {
		t.Fatalf("grant before admit")
	}
	// Members see the guest, labelled; invitees can read the lobby but only
	// the organizer admits.
	lobby := financeOK(t, f.s, "GET", f.guestsPath(), nil, f.aliceC)
	rows := asList(lobby["guests"])
	if len(rows) != 1 || rows[0].(map[string]any)["guest"] != true || rows[0].(map[string]any)["displayName"] != "Sam Supplier" || rows[0].(map[string]any)["state"] != "waiting" {
		t.Fatalf("lobby %v", lobby)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/guests/"+gid+"/admit", map[string]any{"expectedVersion": 1}, f.aliceC); st != 403 {
		t.Fatalf("invitee admitted: %d", st)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/guests/"+gid+"/admit", map[string]any{"expectedVersion": 7}, f.ownerC); st != 409 {
		t.Fatalf("stale admit: %d", st)
	}
	if g := f.admit(gid)["guest"].(map[string]any); g["state"] != "admitted" {
		t.Fatalf("admit %v", g)
	}
	st, joined, w := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, guestC)
	if st != 200 {
		t.Fatalf("admitted token %d %s", st, w.Body.String())
	}
	if !strings.Contains(joined["url"].(string), "/api/meeting-guest/calls/"+callID+"/transport") {
		t.Fatalf("transport url %v", joined["url"])
	}
	claims, e := parseCallToken(joined["token"].(string), testLiveKitSecret, testLiveKitKey)
	if e != nil {
		t.Fatal(e)
	}
	var call CommunicationCall
	f.s.db.First(&call, "id=?", callID)
	if !strings.HasPrefix(claims.Subject, "guest.") || !strings.HasSuffix(claims.Name, "(guest)") || !strings.Contains(claims.Metadata, `"schachGuest":true`) ||
		claims.Video["room"] != call.Room || claims.Video["canPublishData"] != false || claims.Video["canUpdateOwnMetadata"] != false {
		t.Fatalf("guest claims %+v", claims)
	}
	wantSources := []string{"microphone", "camera", "screen_share", "screen_share_audio"}
	if got := sourcesOf(claims); !slices.Equal(got, wantSources) {
		t.Fatalf("guest publish grant = %v, want %v", got, wantSources)
	}
	if got := asList(joined["publishSources"]); !slices.Equal(got, []any{"microphone", "camera", "screen_share", "screen_share_audio"}) {
		t.Fatalf("guest client publish sources = %v", got)
	}
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), claims, callID, true); e != nil {
		t.Fatalf("admitted guest transport: %v", e)
	}
	// A member grant path never accepts a guest grant.
	if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, callID, true); e == nil {
		t.Fatalf("member call grant path accepted a guest grant")
	}
	// Removal: session ends, grant ends, provider removal queued.
	financeOK(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/guests/"+gid+"/remove", map[string]any{}, f.ownerC)
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), claims, callID, false); e == nil {
		t.Fatalf("removed guest transport still authorized")
	}
	var job CommunicationCallJob
	if e := f.s.db.First(&job, "call_id=? AND operation=? AND identity=?", callID, "RemoveParticipant", claims.Subject).Error; e != nil {
		t.Fatalf("no provider removal: %v", e)
	}
	if st, b, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, guestC); st != 401 || errorCode(b) != "guest_session_ended" {
		t.Fatalf("removed session %d %v", st, b)
	}
	for _, action := range []string{"connect_meeting_guest_redeemed", "connect_meeting_guest_admitted", "connect_meeting_guest_removed"} {
		var n int64
		f.s.db.Model(&Activity{}).Where("company_id=? AND action=?", f.cid, action).Count(&n)
		if n != 1 {
			t.Fatalf("audit %s: %d", action, n)
		}
	}
	// The members' lobby shows the ended guest as removed.
	if rows := asList(financeOK(t, f.s, "GET", f.guestsPath(), nil, f.ownerC)["guests"]); rows[0].(map[string]any)["state"] != "removed" {
		t.Fatalf("lobby after removal %v", rows)
	}
}

// QA-037-02: a guessed, malformed, unknown, expired, revoked, used-up or
// cancelled-meeting link is refused with one identical answer, and no guest
// or grant is made. Redemption attempts are limited per client address.
func TestMeetingGuestRedeemUniformRefusals(t *testing.T) {
	f := newGuestFixture(t)
	refusal := func(token string) string {
		t.Helper()
		st, _, w := guestReq(t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": token, "displayName": "Mallory"}, nil)
		if st != 404 || len(w.Result().Cookies()) != 0 {
			t.Fatalf("refusal %q: %d %s", token, st, w.Body.String())
		}
		f.s.guestRedeems = newAttemptLimiter(guestRedeemAddressLimit)
		return w.Body.String()
	}
	want := refusal(guestInvitePrefix + strings.Repeat("0", 64))
	used, _ := f.issue(nil)
	f.redeem(used, "First")
	revoked, revokedID := f.issue(nil)
	financeOK(t, f.s, "POST", f.linksPath()+"/"+revokedID+"/revoke", map[string]any{}, f.ownerC)
	expired, expiredID := f.issue(nil)
	f.s.db.Model(&ConnectMeetingGuestLink{}).Where("id=?", expiredID).Update("expires_at", time.Now().UTC().Add(-time.Second))
	cases := map[string]string{
		"malformed":       "not-a-token",
		"member session":  strings.Repeat("a", 64),
		"guessed meeting": f.meeting,
		"wrong prefix":    "cri_" + strings.TrimPrefix(used, guestInvitePrefix),
		"single use":      used,
		"revoked":         revoked,
		"expired":         expired,
	}
	for name, token := range cases {
		if got := refusal(token); got != want {
			t.Fatalf("%s answered %s, want %s", name, got, want)
		}
	}
	// Cancelling the occurrence and losing the host make live links refuse
	// the same way.
	live, _ := f.issue(map[string]any{"maxUses": 5})
	f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.room, f.owner).Update("active", false)
	if got := refusal(live); got != want {
		t.Fatalf("host gone: %s", got)
	}
	f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.room, f.owner).Update("active", true)
	f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Update("state", meetingCancelled)
	if got := refusal(live); got != want {
		t.Fatalf("cancelled: %s", got)
	}
	var guests int64
	f.s.db.Model(&ConnectMeetingGuest{}).Count(&guests)
	if guests != 1 {
		t.Fatalf("refusals made guests: %d", guests)
	}
	// Refusals of a real link are audited (forensics), never with the token.
	var acts []Activity
	f.s.db.Where("company_id=? AND action=?", f.cid, "connect_meeting_guest_link_refused").Find(&acts)
	if len(acts) < 4 {
		t.Fatalf("refusal audits %d", len(acts))
	}
	for _, a := range acts {
		if strings.Contains(a.Detail, guestInvitePrefix) {
			t.Fatalf("token in audit %s", a.Detail)
		}
	}
	// Rate limit: the address is cut off after the budget, valid or not.
	for i := 0; i < guestRedeemAddressLimit; i++ {
		guestReq(t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": guestInvitePrefix + strings.Repeat("1", 64), "displayName": "Mallory"}, nil)
	}
	if st, _, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": live, "displayName": "Mallory"}, nil); st != 429 {
		t.Fatalf("rate limit %d", st)
	}
	// Display names are validated.
	f.s.guestRedeems = newAttemptLimiter(guestRedeemAddressLimit)
	for _, bad := range []string{"", "   ", strings.Repeat("n", 61), "bad\x00name"} {
		if st, _, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": live, "displayName": bad}, nil); st != 422 {
			t.Fatalf("display name %q: %d", bad, st)
		}
	}
}

// T037.04: revoking a link ends every guest admitted through it, at once,
// including their call grant; the cap counts redemptions.
func TestMeetingGuestRevokeCapAndLeave(t *testing.T) {
	f := newGuestFixture(t)
	token, linkID := f.issue(map[string]any{"maxUses": 2})
	aC, a := f.redeem(token, "Ana")
	bC, b := f.redeem(token, "Ben")
	if st, _, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": token, "displayName": "Cy"}, nil); st != 404 {
		t.Fatalf("cap: %d", st)
	}
	links := asList(financeOK(t, f.s, "GET", f.linksPath(), nil, f.ownerC)["links"])
	if l := links[0].(map[string]any); l["useCount"] != float64(2) || l["state"] != "used_up" {
		t.Fatalf("used up link %v", l)
	}
	callID := f.startCall()
	f.admit(f.guestID(a))
	f.admit(f.guestID(b))
	_, joined, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, aC)
	claims, _ := parseCallToken(joined["token"].(string), testLiveKitSecret, testLiveKitKey)
	// Ben leaves on his own: his session ends and his cookie is cleared.
	st, _, w := guestReq(t, f.s, "POST", "/api/meeting-guest/leave", map[string]any{}, bC)
	if st != 200 {
		t.Fatalf("leave %d", st)
	}
	cleared := false
	for _, c := range w.Result().Cookies() {
		cleared = cleared || (c.Name == guestCookieName && c.MaxAge < 0)
	}
	if !cleared {
		t.Fatalf("leave kept the guest cookie")
	}
	if st, _, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, bC); st != 401 {
		t.Fatalf("left session %d", st)
	}
	// Revoke: Ana loses session, grant and transport in the same commit.
	financeOK(t, f.s, "POST", f.linksPath()+"/"+linkID+"/revoke", map[string]any{}, f.ownerC)
	if st, _, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, aC); st != 401 {
		t.Fatalf("revoked link session %d", st)
	}
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), claims, callID, false); e == nil {
		t.Fatalf("revoked grant authorized")
	}
	var active int64
	f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("active=?", true).Count(&active)
	if active != 0 {
		t.Fatalf("active grants after revoke: %d", active)
	}
	var g ConnectMeetingGuest
	f.s.db.First(&g, "id=?", f.guestID(a))
	if g.State != guestRemoved || g.EndReason != "link_revoked" {
		t.Fatalf("guest after revoke %+v", g)
	}
	var n int64
	f.s.db.Model(&Activity{}).Where("company_id=? AND action=?", f.cid, "connect_meeting_guest_link_revoked").Count(&n)
	if n != 1 {
		t.Fatalf("revoke audit %d", n)
	}
	// Revoking twice is refused, a second revoke changes nothing.
	if st, _, _ := req(t, f.s, "POST", f.linksPath()+"/"+linkID+"/revoke", map[string]any{}, f.ownerC); st != 409 {
		t.Fatalf("second revoke %d", st)
	}
}

// Guest access follows the meeting and its host on every request; the guest
// revocation job evicts live media for each of these without a host action.
func TestMeetingGuestDynamicRevocation(t *testing.T) {
	cases := []struct {
		name  string
		apply func(f *guestFixture)
	}{
		{"meeting_cancelled", func(f *guestFixture) {
			financeOK(f.t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/cancel", map[string]any{"expectedVersion": 1}, f.ownerC)
		}},
		{"occurrence_ended", func(f *guestFixture) {
			f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Updates(map[string]any{"start_at": time.Now().UTC().Add(-3 * time.Hour), "end_at": time.Now().UTC().Add(-meetingGuestOverrun - time.Second)})
		}},
		{"host_left_room", func(f *guestFixture) {
			f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.room, f.owner).Update("active", false)
		}},
		{"host_suspended", func(f *guestFixture) {
			f.s.db.Model(&User{}).Where("id=?", f.owner).Update("suspended", true)
		}},
		{"call_ended", func(f *guestFixture) {
			f.s.db.Model(&CommunicationCall{}).Where("company_id=?", f.cid).Update("state", "ended")
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := newGuestFixture(t)
			token, _ := f.issue(nil)
			gC, g := f.redeem(token, "Gil")
			callID := f.startCall()
			f.admit(f.guestID(g))
			_, joined, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gC)
			claims, _ := parseCallToken(joined["token"].(string), testLiveKitSecret, testLiveKitKey)
			c.apply(f)
			if e := f.s.authorizeMeetingGuestGrant(t.Context(), claims, callID, false); e == nil {
				t.Fatalf("transport still authorized")
			}
			if c.name != "call_ended" {
				if st, _, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, gC); st != 401 {
					t.Fatalf("session after %s: %d", c.name, st)
				}
			}
			if st, _, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gC); st == 200 {
				t.Fatalf("new grant after %s", c.name)
			}
			// The guest's own request above already ended the grant (fix 2:
			// final denials are persisted); otherwise the job does.
			if _, e := f.s.RunMeetingGuestRevocations(t.Context()); e != nil {
				t.Fatalf("revocation job: %v", e)
			}
			var live int64
			f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("call_id=? AND identity=? AND active=?", callID, claims.Subject, true).Count(&live)
			if live != 0 {
				t.Fatalf("grant still active after %s", c.name)
			}
			var job CommunicationCallJob
			if e := f.s.db.First(&job, "call_id=? AND operation=? AND identity=?", callID, "RemoveParticipant", claims.Subject).Error; e != nil {
				t.Fatalf("no provider removal after %s", c.name)
			}
			if n, _ := f.s.RunMeetingGuestRevocations(t.Context()); n != 0 {
				t.Fatalf("revoked twice")
			}
		})
	}
}

// A link redeemed before the join window opens is refused with
// meeting_not_open and keeps its use for later.
func TestMeetingGuestBeforeJoinWindowKeepsTheLink(t *testing.T) {
	f := &guestFixture{meetingFixture: newMeetingFixture(t)}
	configureTestLiveKit(f.s, "https://livekit.invalid")
	m := f.create(f.ownerC, map[string]any{"localStart": wallIn(3*time.Hour, "UTC")})
	f.meeting, f.occurrence = m["id"].(string), occurrencesOf(m)[0]["id"].(string)
	token, linkID := f.issue(nil)
	st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": token, "displayName": "Early"}, nil)
	if st != 409 || errorCode(b) != "meeting_not_open" {
		t.Fatalf("early redeem %d %v", st, b)
	}
	var l ConnectMeetingGuestLink
	f.s.db.First(&l, "id=?", linkID)
	if l.UseCount != 0 {
		t.Fatalf("early redeem consumed the link")
	}
}

// The guest's signalling goes only through the guest transport, and only
// with a guest grant: a member token is refused there, a guest token is
// refused at the member transport, and a removed guest's token is refused.
func TestMeetingGuestTransportGate(t *testing.T) {
	f := newGuestFixture(t)
	lk := f.lk
	token, _ := f.issue(nil)
	gC, g := f.redeem(token, "Gate")
	callID := f.startCall()
	gid := f.guestID(g)
	f.admit(gid)
	_, joined, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gC)
	guestToken := joined["token"].(string)
	device := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Owner"}, f.ownerC)["id"].(string)
	memberToken := financeOK(t, f.s, "POST", f.root+"/calls/"+callID+"/token", map[string]any{"deviceId": device}, f.ownerC)["token"].(string)
	gate := func(path, jwt string) int {
		w := rawRequest(t, f.s, "GET", path+"/rtc?access_token="+jwt, nil, nil, nil)
		return w.Code
	}
	guestPath := "/api/meeting-guest/calls/" + callID + "/transport"
	memberPath := f.root + "/calls/" + callID + "/transport"
	before := lk.transports.Load()
	gate(guestPath, guestToken)
	if lk.transports.Load() != before+1 {
		t.Fatalf("admitted guest did not reach the provider")
	}
	if st := gate(guestPath, memberToken); st < 400 || lk.transports.Load() != before+1 {
		t.Fatalf("member token on guest transport: %d", st)
	}
	if st := gate(memberPath, guestToken); st < 400 || lk.transports.Load() != before+1 {
		t.Fatalf("guest token on member transport: %d", st)
	}
	financeOK(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/guests/"+gid+"/remove", map[string]any{}, f.ownerC)
	if st := gate(guestPath, guestToken); st < 400 || lk.transports.Load() != before+1 {
		t.Fatalf("removed guest transport: %d", st)
	}
}
