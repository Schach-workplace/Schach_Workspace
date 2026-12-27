package platform

import (
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

// T037 fix round 1.

// admittedWithGrant: a guest redeemed, admitted and holding a grant on the
// running meeting call.
func (f *guestFixture) admittedWithGrant(name string) (*http.Cookie, string, string, liveKitClaims) {
	f.t.Helper()
	token, _ := f.issue(nil)
	gC, g := f.redeem(token, name)
	gid := f.guestID(g)
	var call CommunicationCall
	if f.s.db.Where("company_id=? AND state=?", f.cid, "active").Limit(1).Find(&call); call.ID == "" {
		call.ID = f.startCall()
	}
	f.admit(gid)
	st, joined, w := guestReq(f.t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gC)
	if st != 200 {
		f.t.Fatalf("guest token %d %s", st, w.Body.String())
	}
	claims, e := parseCallToken(joined["token"].(string), testLiveKitSecret, testLiveKitKey)
	if e != nil {
		f.t.Fatal(e)
	}
	return gC, gid, call.ID, claims
}

// IMPORTANT 1: what a guest receives about members in the provider room (a
// member grant's identity, name and metadata) carries no user, device,
// company, room or grant id; the server still maps the identity to the
// grant (transport, cleanup jobs, T028 webhooks).
func TestMemberCallIdentityIsOpaqueToGuests(t *testing.T) {
	f := newGuestFixture(t)
	callID := f.startCall()
	device := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Owner"}, f.ownerC)["id"].(string)
	memberToken := financeOK(t, f.s, "POST", f.root+"/calls/"+callID+"/token", map[string]any{"deviceId": device}, f.ownerC)["token"].(string)
	claims, e := parseCallToken(memberToken, testLiveKitSecret, testLiveKitKey)
	if e != nil {
		t.Fatal(e)
	}
	var grant CommunicationCallGrant
	if e := f.s.db.First(&grant, "call_id=? AND user_id=? AND active=?", callID, f.owner, true).Error; e != nil {
		t.Fatal(e)
	}
	var owner User
	f.s.db.First(&owner, "id=?", f.owner)
	// The participant as every other participant (a guest included) sees it.
	visible := claims.Subject + "|" + claims.Name + "|" + claims.Metadata
	for _, id := range []string{f.owner, device, f.cid, f.room, grant.ID, owner.Email} {
		if id != "" && strings.Contains(visible, id) {
			t.Fatalf("member participant shows %q: %s", id, visible)
		}
	}
	if !strings.HasPrefix(claims.Subject, memberCallIdentityPrefix) || len(claims.Subject) != len(memberCallIdentityPrefix)+32 || claims.Metadata != "" || claims.Name != owner.Name || owner.Name == "" {
		t.Fatalf("member claims %+v", claims)
	}
	if grant.Identity != claims.Subject {
		t.Fatalf("grant identity %q, token %q", grant.Identity, claims.Subject)
	}
	// The server maps the identity back: the lookup T028's webhook and the
	// cleanup jobs use, and the member transport.
	found, e := callGrantByIdentity(f.s.db, f.cid, callID, claims.Subject)
	if e != nil || found.ID != grant.ID || found.UserID != f.owner || found.DeviceID != device {
		t.Fatalf("identity lookup %+v %v", found, e)
	}
	if _, e := callGrantByIdentity(f.s.db, f.cid, callID, "guest.x.y"); e == nil {
		t.Fatalf("a guest identity mapped to a member grant")
	}
	if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, callID, true); e != nil {
		t.Fatalf("member transport with opaque identity: %v", e)
	}
	// Server-built claims (cleanup) and tokens minted before this change name
	// the grant in metadata; they still authorize, a forged identity not.
	legacy := claims
	legacy.Metadata = `{"schachGrant":"` + grant.ID + `"}`
	if e := f.s.authorizeCallGrant(t.Context(), legacy, f.cid, callID, true); e != nil {
		t.Fatalf("legacy metadata claims: %v", e)
	}
	forged := claims
	forged.Subject = newMemberCallIdentity()
	if e := f.s.authorizeCallGrant(t.Context(), forged, f.cid, callID, true); e == nil {
		t.Fatalf("unknown identity authorized")
	}
	// A rejoin on the same device gets a new identity; the provider removal
	// of the old participant addresses the old identity.
	second, _ := parseCallToken(financeOK(t, f.s, "POST", f.root+"/calls/"+callID+"/token", map[string]any{"deviceId": device}, f.ownerC)["token"].(string), testLiveKitSecret, testLiveKitKey)
	if second.Subject == claims.Subject {
		t.Fatalf("identity reused")
	}
	var job CommunicationCallJob
	if e := f.s.db.First(&job, "call_id=? AND operation=? AND identity=?", callID, "RemoveParticipant", claims.Subject).Error; e != nil {
		t.Fatalf("old identity not removed: %v", e)
	}
	// A guest's own participant shows its display name and the guest flag,
	// never its grant id.
	_, gid, _, guestClaims := f.admittedWithGrant("Visible Guest")
	var gg ConnectMeetingGuestGrant
	f.s.db.First(&gg, "guest_id=? AND active=?", gid, true)
	if guestClaims.Metadata != guestCallMetadata || strings.Contains(guestClaims.Metadata, gg.ID) || guestClaims.Name != "Visible Guest (guest)" {
		t.Fatalf("guest claims %+v", guestClaims)
	}
	if e := f.s.authorizeCallGrant(t.Context(), guestClaims, f.cid, callID, true); e == nil {
		t.Fatalf("member transport accepted a guest token")
	}
}

// IMPORTANT 2: which calls a guest may use is defined once, by the seam
// (guestCallUsable, T028's meetingCallLive since the batch 3 integration);
// grant issue, the lobby view, the transport and the revocation job all
// follow it.
func TestMeetingGuestCallStatesComeFromTheSeam(t *testing.T) {
	f := newGuestFixture(t)
	gC, _, callID, claims := f.admittedWithGrant("Seam")
	saved := guestCallUsable
	t.Cleanup(func() { guestCallUsable = saved })
	// T028's lifecycle decides, not the legacy state alone: a call whose
	// phase is terminal is refused even while its legacy state still says
	// active (both values pass PostgreSQL's CHECKs).
	if e := f.s.db.Model(&CommunicationCall{}).Where("id=?", callID).Update("phase", callPhaseEnded).Error; e != nil {
		t.Fatal(e)
	}
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), claims, callID, false); e == nil {
		t.Fatalf("a call with a terminal lifecycle phase authorized")
	}
	// The seam is the one definition: allowing the call there allows it in
	// the transport, the lobby view and the revocation job.
	guestCallUsable = func(CommunicationCall) bool { return true }
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), claims, callID, false); e != nil {
		t.Fatalf("a call the seam allows was refused: %v", e)
	}
	if _, view, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, gC); view["meeting"].(map[string]any)["callActive"] != true {
		t.Fatalf("lobby view ignores the seam: %v", view)
	}
	if n, e := f.s.RunMeetingGuestRevocations(t.Context()); e != nil || n != 0 {
		t.Fatalf("revocation job ignores the seam: %d %v", n, e)
	}
	guestCallUsable = func(CommunicationCall) bool { return false }
	if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gC); st != 409 || errorCode(b) != "meeting_not_started" {
		t.Fatalf("grant outside the seam: %d %v", st, b)
	}
	if n, e := f.s.RunMeetingGuestRevocations(t.Context()); e != nil || n != 1 {
		t.Fatalf("revocation job: %d %v", n, e)
	}
}

// Product owner decision (2026-12-16): guest access ends 15 minutes after the
// scheduled occurrence end.
func TestMeetingGuestGraceIsFifteenMinutes(t *testing.T) {
	if meetingGuestOverrun != 15*time.Minute {
		t.Fatalf("grace %v", meetingGuestOverrun)
	}
	f := newGuestFixture(t)
	gC, gid, callID, claims := f.admittedWithGrant("Late")
	end := func(ago time.Duration) {
		now := time.Now().UTC()
		f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Updates(map[string]any{"start_at": now.Add(-time.Hour - ago), "end_at": now.Add(-ago)})
	}
	end(14 * time.Minute)
	if st, _, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, gC); st != 200 {
		t.Fatalf("inside the grace: %d", st)
	}
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), claims, callID, false); e != nil {
		t.Fatalf("media inside the grace: %v", e)
	}
	end(meetingGuestOverrun + time.Second)
	if st, b, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, gC); st != 401 || errorCode(b) != "guest_session_ended" {
		t.Fatalf("after the grace: %d %v", st, b)
	}
	// The session request persisted the end (fix 2), grant included.
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), claims, callID, false); e == nil {
		t.Fatalf("media after the grace")
	}
	var g ConnectMeetingGuest
	if f.s.db.First(&g, "id=?", gid); g.State != guestRemoved || g.EndReason != "meeting_ended" {
		t.Fatalf("guest after the grace: %+v", g)
	}
}

// A browser that redeems again gives up its previous guest session: the old
// guest is not left behind in a lobby.
func TestMeetingGuestRedeemReplacesHeldSession(t *testing.T) {
	f := newGuestFixture(t)
	first, _ := f.issue(nil)
	oldC, old := f.redeem(first, "Twice")
	second, _ := f.issue(nil)
	st, b, w := guestReq(t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": second, "displayName": "Twice"}, oldC)
	if st != 200 {
		t.Fatalf("second redeem %d %s", st, w.Body.String())
	}
	var newC *http.Cookie
	for _, c := range w.Result().Cookies() {
		if c.Name == guestCookieName {
			newC = c
		}
	}
	if newC == nil || newC.Value == oldC.Value {
		t.Fatalf("no new guest cookie")
	}
	var g ConnectMeetingGuest
	f.s.db.First(&g, "id=?", f.guestID(old))
	if g.State != guestLeft || g.EndReason != "replaced" {
		t.Fatalf("old guest %+v", g)
	}
	if st, _, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, oldC); st != 401 {
		t.Fatalf("old session %d", st)
	}
	live := 0
	for _, row := range asList(financeOK(t, f.s, "GET", f.guestsPath(), nil, f.ownerC)["guests"]) {
		if row.(map[string]any)["state"] == guestWaiting {
			live++
		}
	}
	if live != 1 || f.guestID(b) == f.guestID(old) {
		t.Fatalf("lobby after replace: %d waiting", live)
	}
	// A refused redemption leaves the held session alone.
	if st, _, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": first, "displayName": "Again"}, newC); st != 404 {
		t.Fatalf("used link %d", st)
	}
	if st, _, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, newC); st != 200 {
		t.Fatalf("held session after a refusal: %d", st)
	}
}

// The per occurrence guest limit holds across links and under concurrent
// redemptions (counted under the occurrence row lock).
func TestMeetingGuestLobbyLimitAcrossLinks(t *testing.T) {
	f := newGuestFixture(t)
	_, linkA := f.issue(map[string]any{"maxUses": 50})
	now := time.Now().UTC()
	var m ConnectMeeting
	f.s.db.First(&m, "id=?", f.meeting)
	for i := 0; i < maxGuestsPerOccurrence-1; i++ {
		if e := f.s.db.Create(&ConnectMeetingGuest{ID: newID("mgst"), CompanyID: f.cid, MeetingID: f.meeting, OccurrenceID: f.occurrence, ConversationID: m.ConversationID, LinkID: linkA, DisplayName: "Filler", SessionHash: meetingGuestHash("filler", newID("h")), State: guestWaiting, Version: 1, CreatedAt: now}).Error; e != nil {
			t.Fatal(e)
		}
	}
	b, _ := f.issue(nil)
	c, _ := f.issue(nil)
	var wg sync.WaitGroup
	codes := make([]int, 2)
	bodies := make([]map[string]any, 2)
	for i, token := range []string{b, c} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes[i], bodies[i], _ = guestReq(t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": token, "displayName": "Racer"}, nil)
		}()
	}
	wg.Wait()
	ok, full := 0, 0
	for i := range codes {
		switch {
		case codes[i] == 200:
			ok++
		case codes[i] == 409 && errorCode(bodies[i]) == "lobby_full":
			full++
		}
	}
	var live int64
	f.s.db.Model(&ConnectMeetingGuest{}).Where("occurrence_id=? AND state IN ?", f.occurrence, []string{guestWaiting, guestAdmitted}).Count(&live)
	if ok != 1 || full != 1 || live != maxGuestsPerOccurrence {
		t.Fatalf("limit across links: ok=%d full=%d live=%d codes=%v", ok, full, live, codes)
	}
}

// guestJoinBase: production refuses to issue a link without PUBLIC_BASE_URL
// (fail closed); development falls back to the request host.
func TestMeetingGuestJoinURLNeedsPublicBaseInProduction(t *testing.T) {
	f := newGuestFixture(t)
	f.s.opts.PublicBaseURL = ""
	f.s.opts.Production = true
	if st, b, _ := req(t, f.s, "POST", f.linksPath(), map[string]any{"occurrenceId": f.occurrence}, f.ownerC); st != 503 || errorCode(b) != "guest_links_unconfigured" {
		t.Fatalf("production without base: %d %v", st, b)
	}
	var n int64
	f.s.db.Model(&ConnectMeetingGuestLink{}).Count(&n)
	if n != 0 {
		t.Fatalf("a link was issued without a join address")
	}
	f.s.opts.PublicBaseURL = "https://connect.example.test/"
	if url := financeOK(t, f.s, "POST", f.linksPath(), map[string]any{"occurrenceId": f.occurrence}, f.ownerC)["url"].(string); !strings.HasPrefix(url, "https://connect.example.test/#/meet?invite="+guestInvitePrefix) {
		t.Fatalf("production url %q", url)
	}
	f.s.opts.PublicBaseURL, f.s.opts.Production = "", false
	if url := financeOK(t, f.s, "POST", f.linksPath(), map[string]any{"occurrenceId": f.occurrence}, f.ownerC)["url"].(string); !strings.HasPrefix(url, "http://") {
		t.Fatalf("development url %q", url)
	}
}

// A grant's expiry is enforced at join and an unjoined grant past it is
// ended; a joined grant keeps its connection.
func TestMeetingGuestGrantExpiry(t *testing.T) {
	f := newGuestFixture(t)
	_, gid, callID, claims := f.admittedWithGrant("Slow")
	past := time.Now().UTC().Add(-time.Second)
	f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("guest_id=? AND active=?", gid, true).Update("expires_at", past)
	fresh := claims
	fresh.Expires = time.Now().Add(time.Minute).Unix()
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), fresh, callID, true); e == nil {
		t.Fatalf("expired unjoined grant joined")
	}
	if n, e := f.s.RunMeetingGuestRevocations(t.Context()); e != nil || n != 1 {
		t.Fatalf("unjoined expired grant: %d %v", n, e)
	}
	_, gid2, _, claims2 := f.admittedWithGrant("Joined")
	f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("guest_id=? AND active=?", gid2, true).Updates(map[string]any{"expires_at": past, "joined_at": past.Add(-time.Minute)})
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), claims2, callID, false); e != nil {
		t.Fatalf("joined grant cut at its join expiry: %v", e)
	}
	if n, e := f.s.RunMeetingGuestRevocations(t.Context()); e != nil || n != 0 {
		t.Fatalf("joined grant revoked: %d %v", n, e)
	}
}

// The models carry migration 91's CHECKs, so SQLite enforces them too.
func TestMeetingGuestModelChecks(t *testing.T) {
	f := newGuestFixture(t)
	_, linkID := f.issue(map[string]any{"maxUses": 2})
	if e := f.s.db.Model(&ConnectMeetingGuestLink{}).Where("id=?", linkID).Update("use_count", 3).Error; e == nil {
		t.Fatalf("use_count above max_uses accepted")
	}
	if e := f.s.db.Model(&ConnectMeetingGuestLink{}).Where("id=?", linkID).Update("max_uses", 501).Error; e == nil {
		t.Fatalf("max_uses 501 accepted")
	}
	token, _ := f.issue(nil)
	_, g := f.redeem(token, "Checked")
	if e := f.s.db.Model(&ConnectMeetingGuest{}).Where("id=?", f.guestID(g)).Update("state", "bogus").Error; e == nil {
		t.Fatalf("unknown guest state accepted")
	}
}

// A guest is never in a call without a member: no grant while no member is
// in the room, and a joined guest left alone loses its media after
// guestAloneWindow (it stays admitted and can rejoin once a member is back).
func TestMeetingGuestAloneInCallIsEvicted(t *testing.T) {
	f := newGuestFixture(t)
	gC, gid, callID, claims := f.admittedWithGrant("Alone")
	f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("guest_id=? AND active=?", gid, true).Update("joined_at", time.Now().UTC())
	now := time.Now().UTC()
	// A member present clears the mark.
	if n, e := f.s.RunMeetingGuestPresence(t.Context(), now); e != nil || n != 0 {
		t.Fatalf("presence with a member: %d %v", n, e)
	}
	f.lk.occupied.Store(false)
	if n, e := f.s.RunMeetingGuestPresence(t.Context(), now.Add(guestPresenceInterval)); e != nil || n != 0 {
		t.Fatalf("first alone check: %d %v", n, e)
	}
	if n, e := f.s.RunMeetingGuestPresence(t.Context(), now.Add(guestPresenceInterval+guestAloneWindow-time.Second)); e != nil || n != 0 {
		t.Fatalf("inside the window: %d %v", n, e)
	}
	if n, e := f.s.RunMeetingGuestPresence(t.Context(), now.Add(2*guestPresenceInterval+guestAloneWindow)); e != nil || n != 1 {
		t.Fatalf("after the window: %d %v", n, e)
	}
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), claims, callID, false); e == nil {
		t.Fatalf("alone guest still authorized")
	}
	var job CommunicationCallJob
	if e := f.s.db.First(&job, "call_id=? AND operation=? AND identity=?", callID, "RemoveParticipant", claims.Subject).Error; e != nil {
		t.Fatalf("no provider removal: %v", e)
	}
	if st, _, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, gC); st != 200 {
		t.Fatalf("guest lost its lobby place: %d", st)
	}
	if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gC); st != 409 || errorCode(b) != "meeting_host_absent" {
		t.Fatalf("rejoin without a member: %d %v", st, b)
	}
	f.lk.occupied.Store(true)
	if st, _, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gC); st != 200 {
		t.Fatalf("rejoin with a member back: %d", st)
	}
}

// On PostgreSQL (the production schema comes from migration 91), the GORM
// models add nothing: same index, unique and CHECK names, no extra columns.
func TestMeetingGuestModelsMatchMigration91(t *testing.T) {
	db := testDatabase(t)
	if db.Dialector.Name() != "postgres" {
		t.Skip("PostgreSQL only (TEST_DATABASE_URL)")
	}
	shape := func() string {
		var rows []string
		if e := db.Raw(`SELECT tablename || ':' || indexname FROM pg_indexes WHERE schemaname = current_schema() AND tablename LIKE 'connect_meeting_guest%'
			UNION ALL SELECT conrelid::regclass::text || ':' || conname FROM pg_constraint WHERE connamespace = current_schema()::regnamespace AND conrelid::regclass::text LIKE 'connect_meeting_guest%'
			UNION ALL SELECT table_name || ':' || column_name || ':' || data_type FROM information_schema.columns WHERE table_schema = current_schema() AND table_name LIKE 'connect_meeting_guest%'
			ORDER BY 1`).Scan(&rows).Error; e != nil {
			t.Fatal(e)
		}
		return strings.Join(rows, "\n")
	}
	before := shape()
	if e := migrateMeetingGuests(db); e != nil {
		t.Fatal(e)
	}
	after := shape()
	if !strings.Contains(before, "connect_meeting_guest_links_use_count_check") || !strings.Contains(before, "connect_meeting_guests_session_hash_key") {
		t.Fatalf("migration 91 shape:\n%s", before)
	}
	if after != before {
		had := map[string]bool{}
		for _, line := range strings.Split(before, "\n") {
			had[line] = true
		}
		var changed []string
		for _, line := range strings.Split(after, "\n") {
			if !had[line] {
				changed = append(changed, "+ "+line)
			}
			delete(had, line)
		}
		for line := range had {
			changed = append(changed, "- "+line)
		}
		t.Fatalf("models differ from migration 91:\n%s", strings.Join(changed, "\n"))
	}
}
