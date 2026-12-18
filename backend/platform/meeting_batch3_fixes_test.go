package platform

import (
	"net/http"
	"testing"
	"time"

	"gorm.io/gorm"
)

// Batch 3 review fixes: how long a meeting's call lives, and who may make a
// running call the meeting's call.

// enterCall joins c's person to call on a new device like the transport
// gateway does (token, signaling upgrade) and returns the claims.
func (f *guestFixture) enterCall(call, user string, c *http.Cookie) (liveKitClaims, string) {
	f.t.Helper()
	device := f.device(c, "In call "+newID("d"))
	st, b := f.callToken(call, device, c)
	if st != 200 {
		f.t.Fatalf("enter call: %d %v", st, b)
	}
	claims, e := parseCallToken(b["token"].(string), testLiveKitSecret, testLiveKitKey)
	if e != nil {
		f.t.Fatal(e)
	}
	if e := f.s.db.Transaction(func(tx *gorm.DB) error {
		var grant CommunicationCallGrant
		if e := tx.First(&grant, "call_id=? AND user_id=? AND active=?", call, user, true).Error; e != nil {
			return e
		}
		now := time.Now().UTC()
		if e := tx.Model(&grant).Update("joined_at", now).Error; e != nil {
			return e
		}
		return markParticipantSignaling(tx, grant, "gateway", now)
	}); e != nil {
		f.t.Fatal(e)
	}
	return claims, device
}

func (f *guestFixture) enterAsGuest(name string) (*http.Cookie, string, liveKitClaims) {
	f.t.Helper()
	gC, gid, _, claims := f.admittedWithGrant(name)
	if e := f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("guest_id=? AND active=?", gid, true).Update("joined_at", time.Now().UTC()).Error; e != nil {
		f.t.Fatal(e)
	}
	return gC, gid, claims
}

func (f *guestFixture) loadCall(id string) CommunicationCall {
	f.t.Helper()
	var call CommunicationCall
	if e := f.s.db.First(&call, "id=?", id).Error; e != nil {
		f.t.Fatal(e)
	}
	return call
}

// outcomes runs the worker jobs that can end a call, at now.
func (f *guestFixture) outcomes(now time.Time) {
	f.t.Helper()
	for name, job := range map[string]func() (int, error){
		"missed":    func() (int, error) { return f.s.RunMissedCalls(f.t.Context(), now) },
		"expiry":    func() (int, error) { return f.s.RunCallParticipantExpiry(f.t.Context(), now) },
		"occupancy": func() (int, error) { return f.s.RunCallOccupancy(f.t.Context(), now) },
		"presence":  func() (int, error) { return f.s.RunMeetingGuestPresence(f.t.Context(), now) },
	} {
		if _, e := job(); e != nil {
			f.t.Fatalf("%s: %v", name, e)
		}
	}
}

// ageCall makes the call older than every ring and connect window.
func (f *guestFixture) ageCall(id string, by time.Duration) {
	f.t.Helper()
	if e := f.s.db.Model(&CommunicationCall{}).Where("id=?", id).Update("created_at", time.Now().UTC().Add(-by).Format(time.RFC3339Nano)).Error; e != nil {
		f.t.Fatal(e)
	}
}

// Critical 1: a meeting's call is not a ringing call. The host and an
// external guest talk past the ring window; an invitee still joins late; when
// the host leaves, T037's alone rule ends the guest's media and only then the
// empty call closes.
func TestMeetingCallOutlivesTheRingWindowWithAGuest(t *testing.T) {
	f := newGuestFixture(t)
	call := f.startCall()
	host, hostDevice := f.enterCall(call, f.owner, f.ownerC)
	_, gid, guest := f.enterAsGuest("External")
	f.lk.listOnly(host.Subject, guest.Subject)
	f.ageCall(call, 10*time.Minute)
	now := time.Now().UTC()
	for _, at := range []time.Duration{0, time.Minute, 10 * time.Minute} {
		f.outcomes(now.Add(at))
		if row := f.loadCall(call); !meetingCallLive(row) {
			t.Fatalf("host and guest cut after %v: %s %s", at, row.Phase, row.EndReason)
		}
	}
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), guest, call, false); e != nil {
		t.Fatal("guest media", e)
	}
	// Late to the meeting is not "call expired".
	device := f.device(f.aliceC, "Alice late")
	if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+call+"/answer", map[string]any{"deviceId": device, "lifecycleReports": true}, f.aliceC); st != 200 {
		t.Fatalf("late invitee %d %v", st, b)
	}
	leave := func(c *http.Cookie, user, device string) {
		t.Helper()
		p := participantOf(t, f.s, call, user)
		financeOK(t, f.s, "POST", f.root+"/calls/"+call+"/participant", map[string]any{"deviceId": device, "reservationId": p.ReservationID, "seq": p.ReportSeq + 1, "event": "left", "reason": "user_left"}, c)
	}
	leave(f.aliceC, f.alice, device)
	leave(f.ownerC, f.owner, hostDevice)
	if row := f.loadCall(call); !meetingCallLive(row) {
		t.Fatalf("the last member's leave cut the guest at once: %s", row.EndReason)
	}
	f.lk.listOnly(guest.Subject)
	now = now.Add(11 * time.Minute) // after the checks above
	f.outcomes(now)
	if f.guestRow(gid).State != guestAdmitted || !meetingCallLive(f.loadCall(call)) {
		t.Fatal("guest alone for a moment lost the call")
	}
	f.outcomes(now.Add(guestAloneWindow + time.Second))
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), guest, call, false); e == nil {
		t.Fatal("guest alone past the window keeps media")
	}
	f.lk.listOnly()
	now = now.Add(guestAloneWindow + time.Minute)
	f.outcomes(now)
	f.outcomes(now.Add(meetingCallEmptyGrace + time.Second))
	if row := f.loadCall(call); row.Phase != callPhaseEnded || row.EndReason != "empty_after_grace" {
		t.Fatalf("empty meeting call still open: %s %s", row.Phase, row.EndReason)
	}
}

// Critical 1: the host waits alone while someone is in the lobby.
func TestMeetingCallWaitsWithTheHost(t *testing.T) {
	f := newGuestFixture(t)
	call := f.startCall()
	host, _ := f.enterCall(call, f.owner, f.ownerC)
	if st, b := f.join(f.peerC); st != 200 || you(b)["state"] != "waiting" {
		t.Fatalf("peer %d %v", st, b)
	}
	f.lk.listOnly(host.Subject)
	f.ageCall(call, 10*time.Minute)
	now := time.Now().UTC()
	f.outcomes(now)
	f.outcomes(now.Add(20 * time.Minute))
	if row := f.loadCall(call); !meetingCallLive(row) {
		t.Fatalf("the waiting host's call ended: %s %s", row.Phase, row.EndReason)
	}
	if st, b := f.decide(f.entryOf(f.peer).ID, "admit", f.ownerC); st != 200 {
		t.Fatalf("admit %d %v", st, b)
	}
	f.enterCall(call, f.peer, f.peerC)
}

// Critical 1: a meeting call nobody is in closes after its grace, as ended
// (nobody missed it), and the next start makes a new call.
func TestEmptyMeetingCallCloses(t *testing.T) {
	f := newGuestFixture(t)
	call := f.startCall()
	f.lk.listOnly()
	f.ageCall(call, 10*time.Minute)
	now := time.Now().UTC()
	f.outcomes(now)
	// The provider is asked every callOccupancyInterval.
	f.outcomes(now.Add(meetingCallEmptyGrace - callOccupancyInterval))
	if row := f.loadCall(call); !meetingCallLive(row) {
		t.Fatalf("no grace for a host on the way: %s", row.EndReason)
	}
	f.outcomes(now.Add(meetingCallEmptyGrace + time.Second))
	if row := f.loadCall(call); row.Phase != callPhaseEnded {
		t.Fatalf("empty call after the grace: %s", row.Phase)
	}
	var missed int64
	f.s.db.Model(&CommunicationEvent{}).Where("call_id=? AND kind=?", call, eventCallMissed).Count(&missed)
	if missed != 0 {
		t.Fatal("a meeting call was reported missed")
	}
	if next := f.startCall(); next == call {
		t.Fatal("ended call reused")
	}
}

// A scheduled meeting in a direct room uses the lobby. A stale decline
// request must leave the host's meeting running and the invitee able to join.
func TestMeetingCallInADMIgnoresStaleDecline(t *testing.T) {
	f := newGuestFixture(t)
	dm := newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.alice}, "dm")
	m := f.create(f.ownerC, map[string]any{"conversationId": dm, "retryKey": "dm-meeting", "localStart": wallIn(5*time.Minute, "UTC"), "inviteeIds": []string{f.alice}})
	f.meeting, f.occurrence = m["id"].(string), occurrencesOf(m)[0]["id"].(string)
	call := f.startCall()
	financeOK(t, f.s, "POST", f.root+"/calls/"+call+"/decline", map[string]any{}, f.aliceC)
	if row := f.loadCall(call); !meetingCallLive(row) {
		t.Fatalf("decline ended the meeting: %s", row.EndReason)
	}
	var declines int64
	if err := f.s.db.Model(&CommunicationCallDecline{}).Where("call_id=? AND user_id=?", call, f.alice).Count(&declines).Error; err != nil || declines != 0 {
		t.Fatalf("recorded %d declines, query error: %v", declines, err)
	}
	if st, b := f.join(f.aliceC); st != 200 || you(b)["state"] != "admitted" {
		t.Fatalf("invitee could not enter the lobby: %d %v", st, b)
	}
}

// Important 2: only a host of the occurrence a call is bound to may move it
// to another meeting. Someone the host removed, or any other member, cannot
// take an overrunning meeting's call with "Meet now" or a meeting of their
// own and put everyone in their lobby.
func TestRunningMeetingCallCannotBeTakenOver(t *testing.T) {
	f := newGuestFixture(t)
	call := f.startCall()
	host, _ := f.enterCall(call, f.owner, f.ownerC)
	alice, _ := f.enterCall(call, f.alice, f.aliceC)
	if st, b := f.join(f.peerC); st != 200 {
		t.Fatalf("peer %d %v", st, b)
	}
	for _, action := range []string{"admit", "remove"} {
		if st, b := f.decide(f.entryOf(f.peer).ID, action, f.ownerC); st != 200 {
			t.Fatalf("%s %d %v", action, st, b)
		}
	}
	// The meeting overruns: its occurrence has ended, its call has not.
	now := time.Now().UTC()
	f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Updates(map[string]any{"start_at": now.Add(-time.Hour), "end_at": now.Add(-time.Minute)})
	for name, c := range map[string]*http.Cookie{"removed": f.peerC, "member in the call": f.aliceC, "member": f.bobC} {
		if st, b, _ := req(t, f.s, "POST", f.root+"/meetings", map[string]any{"conversationId": f.room, "retryKey": "take-" + name, "title": "Mine now", "kind": "instant", "timeZone": "UTC", "durationMinutes": 30, "inviteeIds": []string{}, "callKind": "video"}, c); st != 409 || errorCode(b) != "room_call_busy" {
			t.Errorf("%s: meet now %d %v", name, st, b)
		}
		own := f.create(c, map[string]any{"retryKey": "own-" + name, "localStart": wallIn(5*time.Minute, "UTC"), "inviteeIds": []string{}})
		if st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+own["id"].(string)+"/start", map[string]any{"occurrenceId": occurrencesOf(own)[0]["id"], "callKind": "video"}, c); st != 409 || errorCode(b) != "room_call_busy" {
			t.Errorf("%s: own meeting %d %v", name, st, b)
		}
	}
	if bound, _, _ := meetingCallBinding(f.s.db, f.cid, call); bound.OccurrenceID != f.occurrence {
		t.Fatalf("call moved to %s", bound.OccurrenceID)
	}
	for name, claims := range map[string]liveKitClaims{"host": host, "alice": alice} {
		if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, call, false); e != nil {
			t.Errorf("%s lost media: %v", name, e)
		}
	}
}

// Important 3: an ordinary running call becomes the meeting's call only when
// someone in it starts the meeting, and everyone in it is admitted in that
// commit; the host removes people afterwards.
func TestMeetingAdoptsAnOrdinaryCallWithItsPeople(t *testing.T) {
	setup := func(t *testing.T) (*guestFixture, string, map[string]liveKitClaims) {
		f := newGuestFixture(t)
		call := financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/calls", map[string]any{"kind": "audio", "retryKey": "ordinary"}, f.bobC)["id"].(string)
		in := map[string]liveKitClaims{}
		in["bob"], _ = f.enterCall(call, f.bob, f.bobC)
		in["alice"], _ = f.enterCall(call, f.alice, f.aliceC)
		in["peer"], _ = f.enterCall(call, f.peer, f.peerC)
		return f, call, in
	}
	start := func(f *guestFixture, c *http.Cookie) (int, map[string]any) {
		st, b, _ := req(f.t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/start", map[string]any{"occurrenceId": f.occurrence, "callKind": "video"}, c)
		return st, b
	}
	media := func(t *testing.T, f *guestFixture, call string, in map[string]liveKitClaims, want map[string]bool) {
		t.Helper()
		for name, claims := range in {
			if e := f.s.authorizeCallGrant(t.Context(), claims, f.cid, call, false); (e == nil) != want[name] {
				t.Errorf("%s media=%v want %v (%v)", name, e == nil, want[name], e)
			}
		}
	}
	everyone := map[string]bool{"bob": true, "alice": true, "peer": true}
	unbound := func(t *testing.T, f *guestFixture, call string) {
		t.Helper()
		if _, bound, _ := meetingCallBinding(f.s.db, f.cid, call); bound {
			t.Error("the call was bound")
		}
		var entries int64
		f.s.db.Model(&ConnectMeetingLobbyEntry{}).Where("occurrence_id=? AND state=?", f.occurrence, lobbyAdmitted).Count(&entries)
		if entries != 0 {
			t.Errorf("a refused start admitted %d people", entries)
		}
	}
	t.Run("everyone in it is admitted", func(t *testing.T) {
		f, call, in := setup(t)
		// Not in the call: the host cannot pull it into the meeting.
		if st, b := start(f, f.ownerC); st != 409 || errorCode(b) != "room_call_busy" {
			t.Fatalf("outsider adopts %d %v", st, b)
		}
		if st, b, _ := req(t, f.s, "POST", f.root+"/meetings", map[string]any{"conversationId": f.room, "retryKey": "now", "title": "Now", "kind": "instant", "timeZone": "UTC", "durationMinutes": 30, "inviteeIds": []string{}, "callKind": "video"}, f.ownerC); st != 409 || errorCode(b) != "room_call_busy" {
			t.Fatalf("outsider meets now %d %v", st, b)
		}
		unbound(t, f, call)
		media(t, f, call, in, everyone)
		// Bob is in the call: the meeting continues in it.
		if st, b := start(f, f.bobC); st != 200 || b["callId"] != call {
			t.Fatalf("adopt %d %v", st, b)
		}
		media(t, f, call, in, everyone)
		for _, user := range []string{f.bob, f.alice, f.peer} {
			if e := f.entryOf(user); e.State != lobbyAdmitted || e.AdmittedAt == nil {
				t.Errorf("entry %+v", e)
			}
		}
		if len(connectAudits(t, f.s, f.cid, "connect_meeting_lobby_admitted")) != 2 {
			t.Error("the people brought along are not audited")
		}
		// The host joins and can still remove people.
		f.enterCall(call, f.owner, f.ownerC)
		if st, b := f.decide(f.entryOf(f.peer).ID, "remove", f.ownerC); st != 200 {
			t.Fatalf("remove %d %v", st, b)
		}
		media(t, f, call, in, map[string]bool{"bob": true, "alice": true})
	})
	t.Run("they must all fit", func(t *testing.T) {
		f, call, in := setup(t)
		f.setLobby(map[string]any{"capacity": 3}) // two seats besides the host's
		if st, b := start(f, f.bobC); st != 409 || errorCode(b) != "meeting_full" {
			t.Fatalf("too many people %d %v", st, b)
		}
		unbound(t, f, call)
		media(t, f, call, in, everyone)
		f.setLobby(map[string]any{"capacity": 4})
		if st, b := start(f, f.bobC); st != 200 || b["callId"] != call {
			t.Fatalf("exactly full %d %v", st, b)
		}
		media(t, f, call, in, everyone)
	})
	t.Run("the host's decisions stand", func(t *testing.T) {
		f, call, in := setup(t)
		if st, b := f.join(f.peerC); st != 200 || you(b)["state"] != "waiting" {
			t.Fatalf("peer %d %v", st, b)
		}
		if st, b := f.decide(f.entryOf(f.peer).ID, "reject", f.ownerC); st != 200 {
			t.Fatalf("reject %d %v", st, b)
		}
		// "Everyone waits": an attendee cannot bring people past the host.
		f.setLobby(map[string]any{"lobbyMode": "everyone"})
		if st, b := f.join(f.bobC); st != 200 || you(b)["state"] != "waiting" {
			t.Fatalf("bob %d %v", st, b)
		}
		if st, b := f.decide(f.entryOf(f.bob).ID, "admit", f.ownerC); st != 200 {
			t.Fatalf("admit bob %d %v", st, b)
		}
		if st, b := start(f, f.bobC); st != 409 || errorCode(b) != "room_call_busy" {
			t.Fatalf("attendee bypasses the lobby %d %v", st, b)
		}
		media(t, f, call, in, everyone)
		// The host, in the call, brings everyone except the person they
		// turned away.
		in["host"], _ = f.enterCall(call, f.owner, f.ownerC)
		if st, b := start(f, f.ownerC); st != 200 || b["callId"] != call {
			t.Fatalf("host adopts %d %v", st, b)
		}
		media(t, f, call, in, map[string]bool{"host": true, "bob": true, "alice": true})
	})
}
