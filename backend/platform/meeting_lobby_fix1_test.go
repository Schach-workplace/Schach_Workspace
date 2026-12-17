package platform

import (
	"net/http"
	"testing"
	"time"
)

// T038 fix round 1 regressions.

// ageDecision moves an entry's last host decision past the request gap.
func (f *guestFixture) ageDecision(user string) {
	f.t.Helper()
	f.s.db.Model(&ConnectMeetingLobbyEntry{}).Where("occurrence_id=? AND user_id=?", f.occurrence, user).Update("decided_at", time.Now().UTC().Add(-meetingLobbyRequestGap-time.Second))
}

func (f *guestFixture) leave(c *http.Cookie) {
	f.t.Helper()
	if st, b, _ := req(f.t, f.s, "POST", f.lobbyPath()+"/leave", map[string]any{"occurrenceId": f.occurrence}, c); st != 200 {
		f.t.Fatalf("leave %d %v", st, b)
	}
}

// A host's "turned away" is sticky: a removed (or rejected) invited member
// who asks again, withdraws and asks once more never gets in without a host
// decision, also through the call token. Only an explicit admit clears it.
func TestMeetingLobbyTurnedAwayIsSticky(t *testing.T) {
	f := newGuestFixture(t)
	call := f.startCall()
	bobDevice := f.device(f.bobC, "Bob web")

	// Removed: Bob (invited) entered directly, the host removes him.
	if st, b := f.join(f.bobC); st != 200 || you(b)["state"] != "admitted" {
		t.Fatalf("bob %d %v", st, b)
	}
	if st, _ := f.decide(f.entryOf(f.bob).ID, "remove", f.ownerC); st != 200 {
		t.Fatal("remove", st)
	}
	f.ageDecision(f.bob)
	if st, b := f.join(f.bobC); st != 200 || you(b)["state"] != "waiting" {
		t.Fatalf("removed asks again %d %v", st, b)
	}
	f.leave(f.bobC)
	if e := f.entryOf(f.bob); e.State != lobbyLeft || e.AdmittedAt != nil || !e.TurnedAway {
		t.Fatalf("withdrawn entry %+v", e)
	}
	if st, b := f.join(f.bobC); st != 200 || you(b)["state"] != "waiting" {
		t.Fatalf("removed member re-entered without the host: %d %v", st, b)
	}
	f.leave(f.bobC)
	// T039: removal is one state with the moderation row; the call path
	// refuses a removed member outright (the lobby route asks again).
	if st, b := f.callToken(call, bobDevice, f.bobC); st != 403 || errorCode(b) != "meeting_removed" {
		t.Fatalf("removed member's token after withdraw: %d %v", st, b)
	}
	if f.activeGrants(call, f.bob) != 0 {
		t.Fatal("removed member got a grant")
	}
	// Only the host's admit clears the marker; then a leave and rejoin need
	// no wait again. (T039: Bob asks through the lobby, not the call path.)
	if st, b := f.join(f.bobC); st != 200 || you(b)["state"] != "waiting" {
		t.Fatalf("removed member asks again %d %v", st, b)
	}
	if st, _ := f.decide(f.entryOf(f.bob).ID, "admit", f.ownerC); st != 200 {
		t.Fatal("admit", st)
	}
	if f.entryOf(f.bob).TurnedAway {
		t.Fatal("admit kept the marker")
	}
	f.leave(f.bobC)
	if st, b := f.join(f.bobC); st != 200 || you(b)["state"] != "admitted" {
		t.Fatalf("admitted rejoin %d %v", st, b)
	}

	// Rejected: Alice (invited) waits in "everyone" mode, the host turns her
	// away, the mode goes back to "guests" (invitees enter directly).
	f.setLobby(map[string]any{"lobbyMode": "everyone"})
	if st, b := f.join(f.aliceC); st != 200 || you(b)["state"] != "waiting" {
		t.Fatalf("alice %d %v", st, b)
	}
	if st, _ := f.decide(f.entryOf(f.alice).ID, "reject", f.ownerC); st != 200 {
		t.Fatal("reject", st)
	}
	f.setLobby(map[string]any{"lobbyMode": "guests"})
	f.ageDecision(f.alice)
	if st, b := f.join(f.aliceC); st != 200 || you(b)["state"] != "waiting" {
		t.Fatalf("rejected asks again %d %v", st, b)
	}
	f.leave(f.aliceC)
	if st, b := f.join(f.aliceC); st != 200 || you(b)["state"] != "waiting" {
		t.Fatalf("rejected member re-entered without the host: %d %v", st, b)
	}
	// Decided or withdrawn requests leave no host notice behind.
	f.leave(f.aliceC)
	var notices int64
	f.s.db.Model(&ConnectMeetingLobbyNotice{}).Where("occurrence_id=?", f.occurrence).Count(&notices)
	if notices != 0 {
		t.Fatalf("obsolete notices kept: %d", notices)
	}
}

// A call bound to a meeting occurrence stays gated after the occurrence is
// over: hosts and admitted people only, new requests meeting_not_open, never
// "any room member". A bound occurrence that cannot be found refuses.
func TestMeetingCallGateOutlivesTheOccurrence(t *testing.T) {
	f := newGuestFixture(t)
	call := f.startCall()
	if st, b := f.join(f.aliceC); st != 200 || you(b)["state"] != "admitted" {
		t.Fatalf("alice %d %v", st, b)
	}
	aliceDevice := f.device(f.aliceC, "Alice web")
	peerDevice := f.device(f.peerC, "Peer web")
	ownerDevice := f.device(f.ownerC, "Owner web")
	st, b := f.callToken(call, aliceDevice, f.aliceC)
	if st != 200 {
		t.Fatalf("alice token %d %v", st, b)
	}
	claims, e := parseCallToken(b["token"].(string), testLiveKitSecret, testLiveKitKey)
	if e != nil {
		t.Fatal(e)
	}
	// The occurrence is over (past end + the 15-minute grace); the call runs on.
	f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Updates(map[string]any{"start_at": time.Now().UTC().Add(-3 * time.Hour), "end_at": time.Now().UTC().Add(-meetingGuestOverrun - time.Minute)})
	if st, b := f.callToken(call, peerDevice, f.peerC); st != 409 || errorCode(b) != "meeting_not_open" {
		t.Fatalf("room member after the end: %d %v", st, b)
	}
	if f.activeGrants(call, f.peer) != 0 {
		t.Fatal("room member got media after the occurrence end")
	}
	if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, call, false); e != nil {
		t.Fatal("admitted grant refused after the end", e)
	}
	st, b = f.callToken(call, aliceDevice, f.aliceC)
	if st != 200 {
		t.Fatalf("admitted after the end %d %v", st, b)
	}
	if claims, e = parseCallToken(b["token"].(string), testLiveKitSecret, testLiveKitKey); e != nil {
		t.Fatal(e)
	}
	if st, b := f.callToken(call, ownerDevice, f.ownerC); st != 200 {
		t.Fatalf("host after the end %d %v", st, b)
	}
	if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, call, false); e != nil {
		t.Fatal("re-issued admitted grant refused after the end", e)
	}
	// Removed after the end: the old grant stops, no way back.
	if st, _ := f.decide(f.entryOf(f.alice).ID, "remove", f.ownerC); st != 200 {
		t.Fatal("remove", st)
	}
	if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, call, false); e == nil {
		t.Fatal("removed member's grant authorizes after the end")
	}
	f.ageDecision(f.alice)
	if st, b := f.callToken(call, aliceDevice, f.aliceC); st != 403 || errorCode(b) != "meeting_removed" {
		t.Fatalf("removed after the end %d %v", st, b)
	}

	// The bound occurrence disappears (removed from its series): the call
	// refuses every token instead of granting ungated.
	f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Update("state", meetingRemoved)
	if st, b := f.callToken(call, peerDevice, f.peerC); st != 409 || errorCode(b) != "meeting_not_open" {
		t.Fatalf("token for a call whose occurrence is gone: %d %v", st, b)
	}
	if f.activeGrants(call, f.peer) != 0 {
		t.Fatal("granted through a missing occurrence")
	}
}

// The host notice narrows the audience of the event it created itself (not
// "the latest meeting_lobby event of the room") to the host.
func TestMeetingLobbyNoticeUsesItsOwnEvent(t *testing.T) {
	f := newGuestFixture(t)
	f.startCall()
	if st, b := f.join(f.peerC); st != 200 || you(b)["state"] != "waiting" {
		t.Fatalf("peer %d %v", st, b)
	}
	var notice ConnectMeetingLobbyNotice
	if e := f.s.db.First(&notice, "subject_id=?", f.entryOf(f.peer).ID).Error; e != nil {
		t.Fatal(e)
	}
	var event CommunicationEvent
	if e := f.s.db.First(&event, "id=?", notice.EventID).Error; e != nil || event.Kind != eventMeetingLobby {
		t.Fatalf("notice event %+v %v", event, e)
	}
	var audience []string
	f.s.db.Model(&CommunicationAudience{}).Where("event_id=?", event.ID).Pluck("user_id", &audience)
	if len(audience) != 1 || audience[0] != f.owner {
		t.Fatalf("notice audience %v", audience)
	}
}

// Batch 3 x T033: a renewal or a move of a meeting call mints no grant or
// relay credentials for someone the lobby does not admit, also when their
// reservation had no active grant for the removal to end.
func TestMeetingCallRenewAndHandoffAskTheLobby(t *testing.T) {
	f := newGuestFixture(t)
	call := f.startCall()
	bobDevice := f.device(f.bobC, "Bob web")
	if st, b := f.join(f.bobC); st != 200 || you(b)["state"] != "admitted" {
		t.Fatalf("bob %d %v", st, b)
	}
	st, b := f.callToken(call, bobDevice, f.bobC)
	if st != 200 {
		t.Fatalf("token %d %v", st, b)
	}
	reservation := b["participant"].(map[string]any)["reservationId"].(string)
	// The reservation stays, its grant is gone (as after /answer alone).
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=?", call, f.bob).Update("active", false)
	if st, _ := f.decide(f.entryOf(f.bob).ID, "remove", f.ownerC); st != 200 {
		t.Fatal("remove", st)
	}
	for path, body := range map[string]map[string]any{
		"/renew":   {"deviceId": bobDevice, "reservationId": reservation, "cause": "signal_lost"},
		"/handoff": {"deviceId": f.device(f.bobC, "Bob phone")},
	} {
		if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+call+path, body, f.bobC); st == 200 {
			t.Fatalf("%s for a removed member: %d %v", path, st, b)
		}
		if n := f.activeGrants(call, f.bob); n != 0 {
			t.Fatalf("%s minted a grant for a removed member", path)
		}
	}
}
