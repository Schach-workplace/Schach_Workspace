package platform

import (
	"bytes"
	"net/http"
	"os"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T038: prejoin and lobby. One admission state machine for members and
// guests: waiting -> admitted | rejected, lock, rejoin and seats.

func (f *guestFixture) lobbyPath() string { return f.root + "/meetings/" + f.meeting + "/lobby" }

// lobbyView reads the caller's lobby view of the fixture's occurrence.
func (f *guestFixture) lobbyView(c *http.Cookie) map[string]any {
	f.t.Helper()
	return financeOK(f.t, f.s, "GET", f.lobbyPath()+"?occurrenceId="+f.occurrence, nil, c)
}

// join asks to enter the fixture's occurrence as c.
func (f *guestFixture) join(c *http.Cookie) (int, map[string]any) {
	f.t.Helper()
	st, b, _ := req(f.t, f.s, "POST", f.lobbyPath()+"/join", map[string]any{"occurrenceId": f.occurrence}, c)
	return st, b
}

func you(b map[string]any) map[string]any {
	y, _ := b["you"].(map[string]any)
	return y
}

// decide sends a host action (admit, reject, remove) for a lobby entry
// (a member entry or a guest) at its current version.
func (f *guestFixture) decide(id, action string, c *http.Cookie) (int, map[string]any) {
	f.t.Helper()
	version := int64(0)
	var entry ConnectMeetingLobbyEntry
	if f.s.db.Where("id=?", id).Limit(1).Find(&entry); entry.ID != "" {
		version = entry.Version
	} else {
		var g ConnectMeetingGuest
		f.s.db.Where("id=?", id).Limit(1).Find(&g)
		version = g.Version
	}
	st, b, _ := req(f.t, f.s, "POST", f.lobbyPath()+"/"+id+"/"+action, map[string]any{"expectedVersion": version}, c)
	return st, b
}

func (f *guestFixture) entryOf(user string) ConnectMeetingLobbyEntry {
	f.t.Helper()
	var e ConnectMeetingLobbyEntry
	f.s.db.Where("occurrence_id=? AND user_id=?", f.occurrence, user).Limit(1).Find(&e)
	return e
}

func (f *guestFixture) entryOfOccurrence(occurrence, user string) ConnectMeetingLobbyEntry {
	f.t.Helper()
	var e ConnectMeetingLobbyEntry
	f.s.db.Where("occurrence_id=? AND user_id=?", occurrence, user).Limit(1).Find(&e)
	return e
}

func (f *guestFixture) setLobby(body map[string]any) map[string]any {
	f.t.Helper()
	body["occurrenceId"] = f.occurrence
	return financeOK(f.t, f.s, "POST", f.lobbyPath()+"/settings", body, f.ownerC)
}

func (f *guestFixture) lock(locked bool) {
	f.t.Helper()
	financeOK(f.t, f.s, "POST", f.lobbyPath()+"/lock", map[string]any{"occurrenceId": f.occurrence, "locked": locked}, f.ownerC)
}

func (f *guestFixture) device(c *http.Cookie, name string) string {
	f.t.Helper()
	return financeOK(f.t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": name}, c)["id"].(string)
}

// callToken asks for a member call grant; it returns the status and body.
func (f *guestFixture) callToken(call, device string, c *http.Cookie) (int, map[string]any) {
	f.t.Helper()
	st, b, _ := req(f.t, f.s, "POST", f.root+"/calls/"+call+"/token", map[string]any{"deviceId": device}, c)
	return st, b
}

func (f *guestFixture) activeGrants(call, user string) int64 {
	var n int64
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=? AND active=?", call, user, true).Count(&n)
	return n
}

// Migration 93 is mirrored byte for byte for Encore and declares every
// column the GORM models write.
func TestMigration93MirrorsAndCoversModels(t *testing.T) {
	up, e := os.ReadFile("../migrations/93_connect_meeting_lobby.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"93_connect_meeting_lobby.up.sql", "93_connect_meeting_lobby.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	s, _ := testServer(t)
	for _, model := range []any{&ConnectMeetingLobby{}, &ConnectMeetingLobbyEntry{}, &ConnectMeetingLobbyNotice{}} {
		statement := &gorm.Statement{DB: s.db}
		if e := statement.Parse(model); e != nil {
			t.Fatal(e)
		}
		if !bytes.Contains(up, []byte("CREATE TABLE "+statement.Schema.Table+" (")) {
			t.Fatalf("table %s missing", statement.Schema.Table)
		}
		for _, field := range statement.Schema.Fields {
			// T039's migration 94 adds connect_meeting_lobbies.bound_at
			// (TestMigration94MirrorsAndCoversModels).
			if statement.Schema.Table == "connect_meeting_lobbies" && field.DBName == "bound_at" {
				continue
			}
			if field.DBName != "" && !bytes.Contains(up, []byte("\n "+field.DBName+" ")) {
				t.Errorf("%s.%s is not created by migration 93", statement.Schema.Table, field.DBName)
			}
		}
		for _, index := range statement.Schema.ParseIndexes() {
			if !bytes.Contains(up, []byte(" "+index.Name+" ")) {
				t.Errorf("index %s is not created by migration 93", index.Name)
			}
		}
	}
}

// T038.03: the one state machine, for members and guests.
func TestMeetingAdmissionStateMachine(t *testing.T) {
	cases := []struct {
		kind, from, action, to, reason, code string
	}{
		{lobbyMember, "", admissionRequest, lobbyWaiting, "", ""},
		{lobbyMember, lobbyRejected, admissionRequest, lobbyWaiting, "", ""},
		{lobbyMember, lobbyRemoved, admissionRequest, lobbyWaiting, "", ""},
		{lobbyMember, lobbyWaiting, admissionAdmit, lobbyAdmitted, "", ""},
		{lobbyMember, lobbyWaiting, admissionReject, lobbyRejected, "rejected", ""},
		{lobbyMember, lobbyWaiting, admissionRemove, lobbyRejected, "rejected", ""},
		{lobbyMember, lobbyAdmitted, admissionRemove, lobbyRemoved, "removed", ""},
		{lobbyMember, lobbyAdmitted, admissionLeave, lobbyLeft, "left", ""},
		{lobbyMember, lobbyWaiting, admissionLeave, lobbyLeft, "withdrawn", ""},
		{lobbyMember, lobbyLeft, admissionRejoin, lobbyAdmitted, "", ""},
		{lobbyMember, lobbyAdmitted, admissionAdmit, "", "", "lobby_not_waiting"},
		{lobbyMember, lobbyRejected, admissionAdmit, "", "", "lobby_not_waiting"},
		{lobbyMember, lobbyRemoved, admissionRejoin, "", "", "lobby_not_admitted"},
		{lobbyMember, lobbyRejected, admissionRemove, "", "", "lobby_not_active"},
		{lobbyGuest, lobbyWaiting, admissionAdmit, guestAdmitted, "", ""},
		{lobbyGuest, lobbyWaiting, admissionReject, guestRemoved, "denied", ""},
		{lobbyGuest, lobbyWaiting, admissionRemove, guestRemoved, "denied", ""},
		{lobbyGuest, lobbyAdmitted, admissionRemove, guestRemoved, "removed", ""},
		{lobbyGuest, lobbyAdmitted, admissionLeave, guestLeft, "left", ""},
		{lobbyGuest, lobbyAdmitted, admissionAdmit, "", "", "guest_not_waiting"},
		{lobbyGuest, guestRemoved, admissionRemove, "", "", "guest_not_active"},
		// A guest never asks again with its session: a new request is a new
		// redemption of a link use (T037).
		{lobbyGuest, guestRemoved, admissionRequest, "", "", "guest_session_ended"},
		{lobbyGuest, guestLeft, admissionRejoin, "", "", "guest_session_ended"},
	}
	for _, c := range cases {
		to, reason, e := admissionStep(c.kind, c.from, c.action)
		code := ""
		if api, ok := e.(*apiError); ok {
			code = api.Code
		} else if e != nil {
			t.Fatalf("%v: %v", c, e)
		}
		if to != c.to || reason != c.reason || code != c.code {
			t.Errorf("%s %q --%s--> %q %q %q, want %q %q %q", c.kind, c.from, c.action, to, reason, code, c.to, c.reason, c.code)
		}
	}
}

// T038.02/.03, QA-038-01: an invited member enters directly; a room member
// who is not invited waits, the host is notified (realtime and notification
// center), and no call grant exists before admission. Removal ends media at
// once; a removed or rejected person must ask again, and asking is limited.
func TestMeetingLobbyMemberAdmissionAndHostNotice(t *testing.T) {
	f := newGuestFixture(t)
	call := f.startCall()
	// The host (organizer) needs no admission.
	if y := you(f.lobbyView(f.ownerC)); y["state"] != "host" {
		t.Fatalf("host view %v", y)
	}
	ownerDevice := f.device(f.ownerC, "Owner web")
	if st, b := f.callToken(call, ownerDevice, f.ownerC); st != 200 {
		t.Fatalf("host token %d %v", st, b)
	}
	// Alice, invited, enters directly (default lobby mode: only guests wait).
	st, b := f.join(f.aliceC)
	if st != 200 || you(b)["state"] != "admitted" {
		t.Fatalf("invitee join %d %v", st, b)
	}
	aliceDevice := f.device(f.aliceC, "Alice web")
	if st, b := f.callToken(call, aliceDevice, f.aliceC); st != 200 || b["token"] == "" {
		t.Fatalf("admitted token %d %v", st, b)
	}
	// Peer, a room member who is not invited, waits; no grant before admit.
	st, b = f.join(f.peerC)
	if st != 200 || you(b)["state"] != "waiting" {
		t.Fatalf("non-invitee join %d %v", st, b)
	}
	peerDevice := f.device(f.peerC, "Peer web")
	if st, b := f.callToken(call, peerDevice, f.peerC); st != 409 || errorCode(b) != "meeting_lobby_waiting" {
		t.Fatalf("token before admission %d %v", st, b)
	}
	if f.activeGrants(call, f.peer) != 0 {
		t.Fatal("a grant exists before admission")
	}
	// /start never starts or joins for someone who is not admitted.
	if st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/start", map[string]any{"occurrenceId": f.occurrence, "callKind": "video"}, f.peerC); st != 403 && !(st == 409 && errorCode(b) == "meeting_lobby_waiting") {
		t.Fatalf("waiting start %d %v", st, b)
	}
	// The host is notified: a meeting_lobby event addressed to the host only.
	var notice ConnectMeetingLobbyNotice
	if e := f.s.db.First(&notice, "occurrence_id=? AND subject_kind=?", f.occurrence, lobbyMember).Error; e != nil {
		t.Fatal("no lobby notice", e)
	}
	var event CommunicationEvent
	f.s.db.First(&event, "id=?", notice.EventID)
	if event.Kind != eventMeetingLobby || event.ConversationID != f.room || event.ActorID != f.peer {
		t.Fatalf("notice event %+v", event)
	}
	var audience []CommunicationAudience
	f.s.db.Where("event_id=?", notice.EventID).Find(&audience)
	if len(audience) != 1 || audience[0].UserID != f.owner {
		t.Fatalf("notice audience %+v", audience)
	}
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	lobbyItems := func(c *http.Cookie) []map[string]any {
		out := []map[string]any{}
		for _, raw := range asList(financeOK(t, f.s, "GET", f.root+"/communication/notifications", nil, c)["items"]) {
			if item := raw.(map[string]any); item["reason"] == "meeting_lobby" {
				out = append(out, item)
			}
		}
		return out
	}
	if items := lobbyItems(f.ownerC); len(items) != 1 || items[0]["meetingId"] != f.meeting || items[0]["occurrenceId"] != f.occurrence {
		t.Fatalf("host center %v", items)
	}
	if len(lobbyItems(f.aliceC)) != 0 || len(lobbyItems(f.peerC)) != 0 {
		t.Fatal("lobby notice reached someone who is not the host")
	}
	target := financeOK(t, f.s, "GET", f.root+"/communication/notifications/"+notice.EventID+"/target", nil, f.ownerC)
	if target["meetingId"] != f.meeting || target["occurrenceId"] != f.occurrence {
		t.Fatalf("notice target %v", target)
	}
	// Everyone who reads the meeting sees the lobby; only the host decides.
	view := f.lobbyView(f.aliceC)
	entries := asList(view["entries"])
	if len(entries) != 2 {
		t.Fatalf("lobby entries %v", entries)
	}
	peerEntry := f.entryOf(f.peer)
	if st, _ := f.decide(peerEntry.ID, "admit", f.aliceC); st != 403 {
		t.Fatalf("non-host admit %d", st)
	}
	if st, b := f.decide(peerEntry.ID, "admit", f.ownerC); st != 200 || b["entry"].(map[string]any)["state"] != "admitted" {
		t.Fatalf("host admit %d %v", st, b)
	}
	// The notice is no longer current once the request was decided.
	if len(lobbyItems(f.ownerC)) != 0 {
		t.Fatal("a decided request is still in the host's center")
	}
	st, b = f.callToken(call, peerDevice, f.peerC)
	if st != 200 {
		t.Fatalf("token after admission %d %v", st, b)
	}
	claims, e := parseCallToken(b["token"].(string), testLiveKitSecret, testLiveKitKey)
	if e != nil {
		t.Fatal(e)
	}
	if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, call, true); e != nil {
		t.Fatal("admitted grant refused", e)
	}
	// Removal ends the grant in the same commit and queues provider removal;
	// the transport refuses the old grant.
	if st, b := f.decide(peerEntry.ID, "remove", f.ownerC); st != 200 || b["entry"].(map[string]any)["state"] != "removed" {
		t.Fatalf("remove %d %v", st, b)
	}
	if f.activeGrants(call, f.peer) != 0 {
		t.Fatal("removed member keeps a grant")
	}
	var job CommunicationCallJob
	if e := f.s.db.First(&job, "call_id=? AND operation=? AND identity=?", call, "RemoveParticipant", claims.Subject).Error; e != nil {
		t.Fatal("no provider removal", e)
	}
	if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, call, false); e == nil {
		t.Fatal("removed member's grant still authorizes")
	}
	// A removed member asks again (after the request gap) and waits, never
	// straight back in. Asking inside the gap is rate limited.
	if st, b := f.join(f.peerC); st != 429 || errorCode(b) != "lobby_request_limited" {
		t.Fatalf("rejoin inside the gap %d %v", st, b)
	}
	f.s.db.Model(&ConnectMeetingLobbyEntry{}).Where("id=?", peerEntry.ID).Update("decided_at", time.Now().UTC().Add(-meetingLobbyRequestGap-time.Second))
	if st, b := f.join(f.peerC); st != 200 || you(b)["state"] != "waiting" {
		t.Fatalf("rejoin after removal %d %v", st, b)
	}
	if st, _ := f.decide(f.entryOf(f.peer).ID, "reject", f.ownerC); st != 200 {
		t.Fatal("reject", st)
	}
	// T039: never re-admitted since the removal, so still removed.
	if st, b := f.callToken(call, peerDevice, f.peerC); st != 403 || errorCode(b) != "meeting_removed" {
		t.Fatalf("token right after rejection %d %v", st, b)
	}
	if st, b := f.join(f.peerC); st != 429 || errorCode(b) != "lobby_request_limited" {
		t.Fatalf("request right after rejection %d %v", st, b)
	}
	// After the gap a new request is possible, up to the per-occurrence limit.
	for i := 0; ; i++ {
		f.s.db.Model(&ConnectMeetingLobbyEntry{}).Where("id=?", peerEntry.ID).Update("decided_at", time.Now().UTC().Add(-meetingLobbyRequestGap-time.Second))
		st, b := f.join(f.peerC)
		if i >= meetingLobbyMaxRequests-2 {
			if st != 429 || errorCode(b) != "lobby_request_limited" {
				t.Fatalf("request %d beyond the limit: %d %v", i, st, b)
			}
			break
		}
		if st != 200 || you(b)["state"] != "waiting" {
			t.Fatalf("request %d: %d %v", i, st, b)
		}
		if st, _ := f.decide(peerEntry.ID, "reject", f.ownerC); st != 200 {
			t.Fatal("reject", st)
		}
	}
	// Audit trail, connect: keyed.
	for _, action := range []string{"connect_meeting_lobby_requested", "connect_meeting_lobby_admitted", "connect_meeting_lobby_removed", "connect_meeting_lobby_rejected"} {
		if len(connectAudits(t, f.s, f.cid, action)) == 0 {
			t.Errorf("no %s audit", action)
		}
	}
}

// T038.03, QA-038-01, E019 "host locks": a locked meeting blocks every new
// entrant (members and guests) except the host; admitted people rejoin
// without waiting, removed ones cannot.
func TestMeetingLobbyLockAndRejoin(t *testing.T) {
	f := newGuestFixture(t)
	call := f.startCall()
	token, linkID := f.issue(map[string]any{"maxUses": 3})
	guestC, redeemed := f.redeem(token, "Sam Supplier")
	gid := f.guestID(redeemed)
	if st, _ := f.decide(gid, "admit", f.ownerC); st != 200 {
		t.Fatal("admit guest through the unified lobby", st)
	}
	if st, b := f.join(f.aliceC); st != 200 || you(b)["state"] != "admitted" {
		t.Fatalf("alice %d %v", st, b)
	}
	if st, b := f.join(f.peerC); st != 200 || you(b)["state"] != "waiting" {
		t.Fatalf("peer %d %v", st, b)
	}
	// Only the host locks.
	if st, _, _ := req(t, f.s, "POST", f.lobbyPath()+"/lock", map[string]any{"occurrenceId": f.occurrence, "locked": true}, f.aliceC); st != 403 {
		t.Fatal("non-host lock", st)
	}
	f.lock(true)
	if l := f.lobbyView(f.aliceC)["lobby"].(map[string]any); l["locked"] != true {
		t.Fatalf("lobby %v", l)
	}
	// New entrants are blocked: an invited member, a new guest redemption
	// (no link use consumed), a direct call token.
	if st, b := f.join(f.bobC); st != 409 || errorCode(b) != "meeting_locked" {
		t.Fatalf("locked join %d %v", st, b)
	}
	bobDevice := f.device(f.bobC, "Bob web")
	if st, b := f.callToken(call, bobDevice, f.bobC); st != 409 || errorCode(b) != "meeting_locked" {
		t.Fatalf("locked token %d %v", st, b)
	}
	if f.activeGrants(call, f.bob) != 0 {
		t.Fatal("locked meeting granted a new entrant")
	}
	st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": token, "displayName": "Second"}, nil)
	if st != 409 || errorCode(b) != "meeting_locked" {
		t.Fatalf("locked redemption %d %v", st, b)
	}
	var link ConnectMeetingGuestLink
	f.s.db.First(&link, "id=?", linkID)
	if link.UseCount != 1 {
		t.Fatalf("locked redemption consumed a use: %d", link.UseCount)
	}
	// The host still enters, and still admits someone already waiting.
	if y := you(f.lobbyView(f.ownerC)); y["state"] != "host" {
		t.Fatal("host view", y)
	}
	if st, _ := f.decide(f.entryOf(f.peer).ID, "admit", f.ownerC); st != 200 {
		t.Fatal("admit waiting while locked", st)
	}
	// Admitted people rejoin without waiting: Alice leaves and comes back,
	// the admitted guest gets a new grant.
	if st, _, _ := req(t, f.s, "POST", f.lobbyPath()+"/leave", map[string]any{"occurrenceId": f.occurrence}, f.aliceC); st != 200 {
		t.Fatal("leave", st)
	}
	if f.entryOf(f.alice).State != lobbyLeft {
		t.Fatal("leave did not record")
	}
	if st, b := f.join(f.aliceC); st != 200 || you(b)["state"] != "admitted" {
		t.Fatalf("locked rejoin %d %v", st, b)
	}
	if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, guestC); st != 200 {
		t.Fatalf("admitted guest rejoin while locked %d %v", st, b)
	}
	// Removed while locked: no way back in.
	f.decide(f.entryOf(f.alice).ID, "remove", f.ownerC)
	if st, b := f.join(f.aliceC); st != 409 || errorCode(b) != "meeting_locked" {
		t.Fatalf("removed rejoin while locked %d %v", st, b)
	}
	// Unlock: new entrants are back (Bob, invited, enters directly).
	f.lock(false)
	if st, b := f.join(f.bobC); st != 200 || you(b)["state"] != "admitted" {
		t.Fatalf("after unlock %d %v", st, b)
	}
	for _, action := range []string{"connect_meeting_locked", "connect_meeting_unlocked"} {
		if len(connectAudits(t, f.s, f.cid, action)) == 0 {
			t.Errorf("no %s audit", action)
		}
	}
}

// T038.02: in "everyone" mode invited members wait too, and an older client
// that goes straight to /start or to the call token waits in the lobby
// (its request is recorded, the host notified) instead of getting media.
func TestMeetingLobbyEveryoneModeGatesOlderClients(t *testing.T) {
	f := newGuestFixture(t)
	if st, _, _ := req(t, f.s, "POST", f.lobbyPath()+"/settings", map[string]any{"occurrenceId": f.occurrence, "lobbyMode": "everyone"}, f.aliceC); st != 403 {
		t.Fatal("non-host settings", st)
	}
	out := f.setLobby(map[string]any{"lobbyMode": "everyone"})
	if out["lobby"].(map[string]any)["lobbyMode"] != "everyone" {
		t.Fatalf("settings %v", out)
	}
	// No call yet: a waiting member cannot start one.
	st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/start", map[string]any{"occurrenceId": f.occurrence, "callKind": "video"}, f.aliceC)
	if st != 409 || errorCode(b) != "meeting_lobby_waiting" {
		t.Fatalf("waiting start %d %v", st, b)
	}
	var o ConnectMeetingOccurrence
	f.s.db.First(&o, "id=?", f.occurrence)
	if o.CallID != "" {
		t.Fatal("a waiting member started the call")
	}
	if e := f.entryOf(f.alice); e.State != lobbyWaiting {
		t.Fatalf("implicit request not recorded: %+v", e)
	}
	call := f.startCall()
	bobDevice := f.device(f.bobC, "Bob web")
	if st, b := f.callToken(call, bobDevice, f.bobC); st != 409 || errorCode(b) != "meeting_lobby_waiting" {
		t.Fatalf("older client token %d %v", st, b)
	}
	if e := f.entryOf(f.bob); e.State != lobbyWaiting {
		t.Fatalf("token request not recorded: %+v", e)
	}
	var notices int64
	f.s.db.Model(&ConnectMeetingLobbyNotice{}).Where("occurrence_id=?", f.occurrence).Count(&notices)
	if notices != 2 {
		t.Fatalf("notices %d", notices)
	}
	// Asking again while waiting is idempotent: no second notice.
	f.join(f.bobC)
	f.s.db.Model(&ConnectMeetingLobbyNotice{}).Where("occurrence_id=?", f.occurrence).Count(&notices)
	if notices != 2 {
		t.Fatalf("repeated request notified again: %d", notices)
	}
	f.decide(f.entryOf(f.bob).ID, "admit", f.ownerC)
	if st, b := f.callToken(call, bobDevice, f.bobC); st != 200 {
		t.Fatalf("admitted token %d %v", st, b)
	}
}

// T038.04, QA-038-02: the capacity check and the admission write are one
// transaction under the room and occurrence locks. With capacity 4 (one
// seat held for the host) and eight people waiting, eight concurrent admits
// yield exactly three admissions; every other one is 409 meeting_full.
func TestMeetingSeatReservationIsAtomic(t *testing.T) {
	f := newGuestFixture(t)
	f.setLobby(map[string]any{"capacity": 4, "lobbyMode": "everyone"})
	ids := []string{}
	for _, c := range []*http.Cookie{f.aliceC, f.bobC, f.peerC} {
		if st, b := f.join(c); st != 200 || you(b)["state"] != "waiting" {
			t.Fatalf("join %d %v", st, b)
		}
	}
	for _, u := range []string{f.alice, f.bob, f.peer} {
		ids = append(ids, f.entryOf(u).ID)
	}
	token, _ := f.issue(map[string]any{"maxUses": 5})
	for i := 0; i < 5; i++ {
		_, redeemed := f.redeem(token, "Guest "+string(rune('A'+i)))
		ids = append(ids, f.guestID(redeemed))
	}
	versions := map[string]int64{}
	for _, id := range ids {
		var entry ConnectMeetingLobbyEntry
		if f.s.db.Where("id=?", id).Limit(1).Find(&entry); entry.ID != "" {
			versions[id] = entry.Version
			continue
		}
		var g ConnectMeetingGuest
		f.s.db.First(&g, "id=?", id)
		versions[id] = g.Version
	}
	var wg sync.WaitGroup
	codes := make([]int, len(ids))
	bodies := make([]map[string]any, len(ids))
	for i, id := range ids {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes[i], bodies[i], _ = req(t, f.s, "POST", f.lobbyPath()+"/"+id+"/admit", map[string]any{"expectedVersion": versions[id]}, f.ownerC)
		}()
	}
	wg.Wait()
	admitted, full := 0, 0
	for i := range codes {
		switch {
		case codes[i] == 200:
			admitted++
		case codes[i] == 409 && errorCode(bodies[i]) == "meeting_full":
			full++
		default:
			t.Errorf("admit %s: %d %v", ids[i], codes[i], bodies[i])
		}
	}
	var members, guests int64
	f.s.db.Model(&ConnectMeetingLobbyEntry{}).Where("occurrence_id=? AND state=?", f.occurrence, lobbyAdmitted).Count(&members)
	f.s.db.Model(&ConnectMeetingGuest{}).Where("occurrence_id=? AND state=?", f.occurrence, guestAdmitted).Count(&guests)
	if admitted != 3 || full != len(ids)-3 || members+guests != 3 {
		t.Fatalf("seats: admitted=%d full=%d stored=%d codes=%v", admitted, full, members+guests, codes)
	}
	view := f.lobbyView(f.ownerC)["lobby"].(map[string]any)
	if view["seatsTaken"] != float64(3) || view["capacity"] != float64(4) {
		t.Fatalf("lobby view %v", view)
	}
	// The host always has its seat.
	if y := you(f.lobbyView(f.ownerC)); y["state"] != "host" {
		t.Fatal(y)
	}
	call := f.startCall()
	if st, _ := f.callToken(call, f.device(f.ownerC, "Owner"), f.ownerC); st != 200 {
		t.Fatal("host locked out by a full meeting", st)
	}
	// A seat frees when someone leaves; the capacity can be raised, not
	// below 2 or above 150.
	for _, bad := range []any{1, 151} {
		if st, _, _ := req(t, f.s, "POST", f.lobbyPath()+"/settings", map[string]any{"occurrenceId": f.occurrence, "capacity": bad}, f.ownerC); st != 422 {
			t.Fatalf("capacity %v: %d", bad, st)
		}
	}
}

// T037 routes stay: the guest admit route now reserves a seat too.
func TestMeetingGuestAdmitRouteReservesSeat(t *testing.T) {
	f := newGuestFixture(t)
	f.setLobby(map[string]any{"capacity": 2})
	token, _ := f.issue(map[string]any{"maxUses": 2})
	_, a := f.redeem(token, "First")
	_, b := f.redeem(token, "Second")
	f.admit(f.guestID(a))
	var g ConnectMeetingGuest
	f.s.db.First(&g, "id=?", f.guestID(b))
	st, body, _ := req(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/guests/"+g.ID+"/admit", map[string]any{"expectedVersion": g.Version}, f.ownerC)
	if st != 409 || errorCode(body) != "meeting_full" {
		t.Fatalf("second guest admit %d %v", st, body)
	}
	// A guest waiting in the lobby notified the host; the admitted guest's
	// notice was dropped with the decision, the waiting one stays.
	var notices int64
	f.s.db.Model(&ConnectMeetingLobbyNotice{}).Where("occurrence_id=? AND subject_kind=? AND subject_id=?", f.occurrence, lobbyGuest, g.ID).Count(&notices)
	if notices != 1 {
		t.Fatalf("waiting guest notices %d", notices)
	}
	f.s.db.Model(&ConnectMeetingLobbyNotice{}).Where("occurrence_id=? AND subject_kind=?", f.occurrence, lobbyGuest).Count(&notices)
	if notices != 1 {
		t.Fatalf("guest notices %d", notices)
	}
}
