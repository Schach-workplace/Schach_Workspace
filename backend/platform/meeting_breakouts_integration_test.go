package platform

import (
	"net/http"
	"testing"
	"time"
)

// T042 integration with the Connect 2.0 line: T028's call lifecycle, T033's
// renewal and handoff, T038's lobby and T041's seat cap.

func (f *breakoutFixture) report(c *http.Cookie, answer map[string]any, seq int, event string) (int, map[string]any) {
	f.t.Helper()
	reservation, _ := answer["participant"].(map[string]any)["reservationId"].(string)
	st, b, _ := req(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/participant", map[string]any{"deviceId": f.deviceOf(c), "reservationId": reservation, "seq": seq, "event": event, "reason": "user_left"}, c)
	return st, b
}

func (f *breakoutFixture) callState() string {
	f.t.Helper()
	var call CommunicationCall
	if e := f.s.db.First(&call, "id=?", f.call).Error; e != nil {
		f.t.Fatal(e)
	}
	return call.State
}

// Merge note 1 (T028): the last person in the main room leaving, and the
// participant sweeper, never end a call whose people are in breakout rooms.
// The provider reconciliation (TestBreakoutRoomsKeepTheCallAlive) ends it
// once nobody is in any of its rooms.
func TestBreakoutMainCallSurvivesAnEmptyMainRoom(t *testing.T) {
	f := newBreakoutFixture(t)
	f.joinMain(f.ownerC)
	f.joinMain(f.aliceC)
	st, bob := f.mainToken(f.bobC, true)
	if st != 200 {
		t.Fatalf("bob %d %v", st, bob)
	}
	f.connect(bob)
	f.plan([]map[string]any{inRoom(f.owner), inRoom(f.alice)}, nil)
	f.open()
	f.jobs(time.Now())
	f.joinRoom(f.ownerC)
	f.joinRoom(f.aliceC)
	// Bob, the last one in the main room, leaves: a T028 explicit leave
	// settles the call with allowEnd.
	if st, b := f.report(f.bobC, bob, 1, "left"); st != 200 {
		t.Fatalf("leave %d %v", st, b)
	}
	if got := f.callState(); got != "active" {
		t.Fatalf("main call %s after the main room emptied", got)
	}
	for _, at := range []time.Duration{time.Minute, time.Hour} {
		if _, e := f.s.RunCallParticipantExpiry(t.Context(), time.Now().Add(at)); e != nil {
			t.Fatal(e)
		}
		if _, e := f.s.RunMissedCalls(t.Context(), time.Now().Add(at)); e != nil {
			t.Fatal(e)
		}
	}
	if got := f.callState(); got != "active" {
		t.Fatalf("main call %s after the sweepers", got)
	}
	if v := f.view(f.ownerC); v["state"] != "open" {
		t.Fatalf("rooms closed: %v", v["state"])
	}
	// Ending the call closes the rooms in the same commit, by that person.
	var call CommunicationCall
	f.s.db.First(&call, "id=?", f.call)
	financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/end", map[string]any{"expectedVersion": call.Version}, f.ownerC)
	if v := f.view(f.ownerC); v["state"] != "closed" || v["closeReason"] != "meeting_ended" {
		t.Fatalf("rooms after the call ended: %v %v", v["state"], v["closeReason"])
	}
	closed := connectAudits(t, f.s, f.cid, "connect_meeting_breakouts_closed")
	if len(closed) != 1 || closed[0]["actor"] != f.owner || closed[0]["after"].(map[string]any)["reason"] != "meeting_ended" {
		t.Fatalf("close audit %v", closed)
	}
}

// Merge note (T041): a person is one seat, wherever they are. People in
// breakout rooms keep theirs, coming back is never refused as full, and
// nobody is counted twice on the way back.
func TestBreakoutSeatsCountEachPersonOnce(t *testing.T) {
	f := newBreakoutFixture(t)
	f.joinMain(f.ownerC)
	f.joinMain(f.aliceC)
	f.joinMain(f.bobC)
	f.plan([]map[string]any{inRoom(f.alice), inRoom(f.bob)}, nil)
	f.open()
	f.jobs(time.Now())
	f.joinRoom(f.aliceC)
	f.joinRoom(f.bobC)
	// Three people, one in the main room: one seat is free, not three.
	extra := addPerson(t, f.s, f.ownerC, f.cid, "seat-extra@example.com", "member")
	extraC := login(t, f.s, "seat-extra@example.com")
	var room Conversation
	f.s.db.First(&room, "id=?", f.room)
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": room.Version, "userId": extra, "role": "member", "active": true}, f.ownerC)
	// The lobby's own cap (T038) counts admissions; the seat cap is tested
	// here, so everyone is admitted before it is lowered to four.
	f.letIn(extraC, f.ownerC)
	f.s.opts.CallCapacity = 4
	f.joinMain(f.peerC)
	if st, b := f.mainToken(extraC, true); st != 409 || errorCode(b) != "call_full" {
		t.Fatalf("a fifth person while two are in breakout rooms: %d %v", st, b)
	}
	// Everyone comes back: their seats wait for them.
	f.ok(f.ownerC, "close", map[string]any{"generation": 1})
	f.jobs(time.Now())
	f.joinMain(f.aliceC)
	f.joinMain(f.bobC)
	if st, b := f.mainToken(extraC, true); st != 409 || errorCode(b) != "call_full" {
		t.Fatalf("a fifth person after the return: %d %v", st, b)
	}
	// Peer leaves: exactly one seat is free (Alice and Bob count once each).
	if e := f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, f.peer).Update("state", participantLeft).Error; e != nil {
		t.Fatal(e)
	}
	if st, b := f.mainToken(extraC, true); st != 200 {
		t.Fatalf("the free seat: %d %v", st, b)
	}
}

// Merge note (T033): the main room's /renew and /handoff never put someone
// whose place is a breakout room back into the main room. In a room, a new
// breakout token is the renewal (and, on another device, the handoff).
func TestBreakoutRenewAndHandoff(t *testing.T) {
	f := newBreakoutFixture(t)
	f.joinMain(f.ownerC)
	st, alice := f.mainToken(f.aliceC, true)
	if st != 200 {
		t.Fatalf("alice %d %v", st, alice)
	}
	f.connect(alice)
	reservation := alice["participant"].(map[string]any)["reservationId"]
	f.plan([]map[string]any{inRoom(f.alice)}, nil)
	f.open()
	f.jobs(time.Now())
	st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/renew", map[string]any{"deviceId": f.deviceOf(f.aliceC), "reservationId": reservation, "cause": "signal_lost"}, f.aliceC)
	if st < 400 || errorCode(b) == "validation" {
		t.Fatalf("renewed a main grant from a breakout room: %d %v", st, b)
	}
	phoneC := login(t, f.s, "alice@example.com")
	phone := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Phone"}, phoneC)["id"].(string)
	st, b, _ = req(t, f.s, "POST", f.root+"/calls/"+f.call+"/handoff", map[string]any{"deviceId": phone, "breakouts": true}, phoneC)
	if st < 400 || errorCode(b) == "validation" {
		t.Fatalf("handed a main grant off from a breakout room: %d %v", st, b)
	}
	var mains int64
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=? AND active=?", f.call, f.alice, true).Count(&mains)
	if mains != 0 {
		t.Fatalf("%d main grants while in a breakout room", mains)
	}
	// The room's own renewal: a fresh breakout token for the same place.
	first := f.joinRoom(f.aliceC)
	_, room, generation := f.place(f.aliceC)
	st, again := f.post(phoneC, "token", map[string]any{"deviceId": phone, "roomId": room, "generation": generation})
	if st != 200 {
		t.Fatalf("breakout token on another device: %d %v", st, again)
	}
	if e := f.s.withAuthorizedBreakoutGrant(t.Context(), first.claims, f.cid, room, false, nil); e == nil {
		t.Fatal("the first device keeps its breakout grant after the move to the phone")
	}
	f.assertOnePlace()
	// The issue gate itself (issueCallGrant, every main grant): even with a
	// live main reservation (a release that did not happen), /renew answers
	// breakout_assigned and issues nothing.
	if e := f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, f.alice).Updates(map[string]any{"state": participantMediaActive, "updated_at": time.Now().UTC(), "left_at": nil}).Error; e != nil {
		t.Fatal(e)
	}
	st, b, _ = req(t, f.s, "POST", f.root+"/calls/"+f.call+"/renew", map[string]any{"deviceId": f.deviceOf(f.aliceC), "reservationId": reservation, "cause": "signal_lost"}, f.aliceC)
	if st != 409 || errorCode(b) != "breakout_assigned" {
		t.Fatalf("renewal of a live reservation in a room: %d %v", st, b)
	}
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=? AND active=?", f.call, f.alice, true).Count(&mains)
	if mains != 0 {
		t.Fatalf("%d main grants after the refused renewal", mains)
	}
	if st, b := f.mainToken(f.aliceC, true); st != 409 || errorCode(b) != "breakout_assigned" {
		t.Fatalf("main token in a room: %d %v", st, b)
	}
}

// Merge note (T038): someone the lobby turned away, or a member waiting in
// it, is never placed in a room, and a breakout token takes the lobby's
// admission like the main token does.
func TestBreakoutLobbyRules(t *testing.T) {
	f := newBreakoutFixture(t)
	f.joinMain(f.ownerC)
	eve := addPerson(t, f.s, f.ownerC, f.cid, "eve-lobby@example.com", "member")
	eveC := login(t, f.s, "eve-lobby@example.com")
	var room Conversation
	f.s.db.First(&room, "id=?", f.room)
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": room.Version, "userId": eve, "role": "member", "active": true}, f.ownerC)
	view := financeOK(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/lobby/join", map[string]any{"occurrenceId": f.occurrence}, eveC)
	you := view["you"].(map[string]any)
	if you["state"] != "waiting" {
		t.Fatalf("eve %v", you)
	}
	financeOK(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/lobby/"+you["entryId"].(string)+"/reject", map[string]any{"expectedVersion": num(you["version"])}, f.ownerC)
	version := num(f.view(f.ownerC)["version"])
	if st, b := f.post(f.ownerC, "", map[string]any{"expectedVersion": version, "rooms": []map[string]any{{"name": "A", "people": []map[string]any{inRoom(eve)}}}}); st != 404 || errorCode(b) != "participant_not_found" {
		t.Fatalf("turned away person planned: %d %v", st, b)
	}
	// Bob is invited and never joined: planned and moved at the opening, he
	// is admitted by his first breakout token, as the main token would.
	f.plan([]map[string]any{inRoom(f.bob)}, nil)
	f.open()
	f.jobs(time.Now())
	f.joinRoom(f.bobC)
	var admitted int64
	f.s.db.Model(&ConnectMeetingLobbyEntry{}).Where("occurrence_id=? AND user_id=? AND state=?", f.occurrence, f.bob, lobbyAdmitted).Count(&admitted)
	if admitted != 1 {
		t.Fatal("breakout token did not take the lobby admission")
	}
}

// Coordinator note (T044): a breakout room is a separate provider room, so
// the main call's recording never captures it. The recorder is started for
// the main room only; someone only in a breakout room needs no consent for
// it there and is never stamped as captured; coming back into the recorded
// main room takes the consent check of every main grant (issueCallGrant).
func TestBreakoutRoomsAreOutsideTheMainRecording(t *testing.T) {
	f := newBreakoutFixture(t)
	egress := newFakeRecordingEgress()
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	f.s.opts.MediaStore, f.s.opts.MediaScanner = store, cleanTestScanner{}
	f.s.opts.RecordingEgress, f.s.opts.RecordingCompanies = egress, []string{f.cid}
	f.joinMain(f.ownerC)
	f.joinMain(f.aliceC)
	f.plan([]map[string]any{inRoom(f.alice)}, nil)
	f.open()
	f.jobs(time.Now())
	f.joinRoom(f.aliceC)
	if e := f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=? AND active=?", f.call, f.owner, true).Update("joined_at", time.Now().UTC()).Error; e != nil {
		t.Fatal(e)
	}
	// Right after the move her main-room session may still be at the
	// provider, so T044 counts her as a subject for callReconnectGrace
	// (fail closed). The recording here starts after that.
	if e := f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, f.alice).Update("left_at", time.Now().UTC().Add(-2*callReconnectGrace)).Error; e != nil {
		t.Fatal(e)
	}
	rec := financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": "breakout-rec"}, f.ownerC)["recording"].(map[string]any)
	id := rec["id"].(string)
	financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording/consent", map[string]any{"recordingId": id, "decision": "granted"}, f.ownerC)
	if _, e := f.s.RunRecordingJobs(t.Context()); e != nil {
		t.Fatal(e)
	}
	var stored ConnectCallRecording
	f.s.db.First(&stored, "id=?", id)
	if stored.State != recordingRecording {
		t.Fatalf("recording %s (%s): a person only in a breakout room held it up", stored.State, stored.Reason)
	}
	var call CommunicationCall
	f.s.db.First(&call, "id=?", f.call)
	var media []string
	f.s.db.Model(&ConnectBreakoutRoom{}).Where("company_id=? AND media_room<>''", f.cid).Pluck("media_room", &media)
	if len(egress.started) != 1 || egress.started[0].Room != call.Room || len(media) == 0 {
		t.Fatalf("recorder rooms %+v (main %s, breakout %v)", egress.started, call.Room, media)
	}
	for _, room := range media {
		if room == call.Room {
			t.Fatal("a breakout room shares the main room's provider room")
		}
	}
	// In the room: a new breakout token needs no consent, and the room's
	// media is no capture.
	again := f.joinRoom(f.aliceC)
	_ = again
	var captured int64
	f.s.db.Model(&ConnectCallRecordingConsent{}).Where("recording_id=? AND user_id=? AND captured_at IS NOT NULL", id, f.alice).Count(&captured)
	if captured != 0 {
		t.Fatal("a person in a breakout room was stamped as captured")
	}
	// Back to the main room (the host moves her): the recorded room asks
	// for consent first, and no main grant is issued before it.
	_, _, generation := f.place(f.aliceC)
	f.ok(f.ownerC, "move", map[string]any{"kind": "member", "id": f.alice, "roomId": "", "generation": generation})
	f.jobs(time.Now())
	if st, b := f.mainToken(f.aliceC, true); st != 409 || errorCode(b) != "recording_consent_required" {
		t.Fatalf("back in the recorded main room without consent: %d %v", st, b)
	}
	var mains int64
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=? AND active=?", f.call, f.alice, true).Count(&mains)
	if mains != 0 {
		t.Fatalf("%d main grants before consent", mains)
	}
	financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording/consent", map[string]any{"recordingId": id, "decision": "granted"}, f.aliceC)
	if st, b := f.mainToken(f.aliceC, true); st != 200 {
		t.Fatalf("after consent: %d %v", st, b)
	}
}

// T044 x T042 for guests: no recording starts while a guest is in one of the
// call's breakout rooms, and a guest's breakout grant and token end once a
// recording of the call is pending (a guest has no consent to give).
func TestBreakoutGuestsAndRecording(t *testing.T) {
	f := newBreakoutFixture(t)
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	f.s.opts.MediaStore, f.s.opts.MediaScanner = store, cleanTestScanner{}
	f.s.opts.RecordingEgress, f.s.opts.RecordingCompanies = newFakeRecordingEgress(), []string{f.cid}
	f.joinMain(f.ownerC)
	f.joinMain(f.aliceC)
	token, _ := f.issue(nil)
	guestC, g := f.redeem(token, "Supplier Sam")
	sam := f.guestID(g)
	f.admit(sam)
	_, b := f.plan([]map[string]any{inRoom(f.bob)}, []map[string]any{inRoom(f.alice), guestInRoom(sam)})
	f.open()
	f.jobs(time.Now())
	f.joinRoom(f.aliceC)
	_, view, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, guestC)
	generation := view["breakout"].(map[string]any)["generation"]
	st, body, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/breakouts/token", map[string]any{"roomId": b, "generation": generation}, guestC)
	if st != 200 {
		t.Fatalf("guest breakout token %d %v", st, body)
	}
	inB := f.connect(body)
	// The main room has no guest; the room has one: no recording.
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=? AND active=?", f.call, f.owner, true).Update("joined_at", time.Now().UTC())
	if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": "g1"}, f.ownerC); st != 409 || errorCode(b) != "recording_guests_present" {
		t.Fatalf("recording with a guest in a breakout room: %d %v", st, b)
	}
	// A recording that is pending anyway (written directly): the guest's
	// grant fails its next check and no new token is issued.
	var room string
	f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Pluck("conversation_id", &room)
	now := time.Now().UTC()
	if e := f.s.db.Create(&ConnectCallRecording{ID: newID("rec"), CompanyID: f.cid, ConversationID: room, CallID: f.call, RequestedBy: f.owner, RetryKey: "g2", State: recordingConsentPending, ConsentDeadlineAt: now.Add(time.Minute), RequestedAt: now, UpdatedAt: now}).Error; e != nil {
		t.Fatal(e)
	}
	if e := f.s.withAuthorizedBreakoutGrant(t.Context(), inB.claims, f.cid, b, false, nil); e == nil {
		t.Fatal("guest breakout grant holds while the call's recording is pending")
	}
	if st, body, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/breakouts/token", map[string]any{"roomId": b, "generation": generation}, guestC); st != 409 || errorCode(body) != "recording_no_guests" {
		t.Fatalf("guest breakout token during a recording: %d %v", st, body)
	}
}
