package platform

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// Integration tests of T044 against the merged Connect 2.0 line (T033
// renew/handoff, T037 guests, T039 hosts, T041 call cap, T043 stages).
// See docs/connect-2.0/handoff/reports/integration-t044-report.md.

// enableRecording gives a server the recorder, protected store and scanner a
// recording needs, for one company.
func enableRecording(t *testing.T, s *Server, cid string) *fakeRecordingEgress {
	t.Helper()
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	egress := newFakeRecordingEgress()
	s.opts.MediaStore, s.opts.MediaScanner, s.opts.RecordingEgress = store, cleanTestScanner{}, egress
	s.opts.RecordingCompanies = []string{cid}
	return egress
}

// T037: until guest consent exists, a guest and a recording exclude each
// other through T037's real paths: a recording is refused while a guest is in
// the call or left less than 30 s ago (the leave stamps the grant's end), and
// guest tokens and guest transport upgrades are refused while a recording is
// pending or running.
func TestRecordingGuestsAreRefusedOnTheMergedLine(t *testing.T) {
	f := newGuestFixture(t)
	enableRecording(t, f.s, f.cid)
	tokenA, _ := f.issue(map[string]any{"maxUses": 2})
	gA, bodyA := f.redeem(tokenA, "Guest A")
	gB, bodyB := f.redeem(tokenA, "Guest B")
	callID := f.startCall()
	f.admit(f.guestID(bodyA))
	f.admit(f.guestID(bodyB))
	device := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Owner"}, f.ownerC)["id"].(string)
	financeOK(t, f.s, "POST", f.root+"/calls/"+callID+"/token", map[string]any{"deviceId": device, "lifecycleReports": true}, f.ownerC)
	st, joined, w := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gA)
	if st != 200 {
		t.Fatalf("guest token before any recording: %d %s", st, w.Body.String())
	}
	guestToken := joined["token"].(string)
	start := func() (int, string) {
		t.Helper()
		st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+callID+"/recording", map[string]any{"retryKey": newID("rk")}, f.ownerC)
		return st, errorCode(b)
	}
	if st, code := start(); st != 409 || code != "recording_guests_present" {
		t.Fatalf("start with a guest in the call: %d %s", st, code)
	}

	// A recording that is pending (written directly: the start above is
	// refused on purpose) refuses the guest's transport and new guest tokens.
	now := time.Now().UTC()
	var room string
	f.s.db.Model(&CommunicationCall{}).Where("id=?", callID).Pluck("conversation_id", &room)
	pending := ConnectCallRecording{ID: newID("rec"), CompanyID: f.cid, ConversationID: room, CallID: callID, RequestedBy: f.owner, RetryKey: "guest-merge", State: recordingConsentPending, ConsentDeadlineAt: now.Add(time.Minute), RequestedAt: now, UpdatedAt: now}
	if e := f.s.db.Create(&pending).Error; e != nil {
		t.Fatal(e)
	}
	before := f.lk.transports.Load()
	if w := rawRequest(t, f.s, "GET", "/api/meeting-guest/calls/"+callID+"/transport/rtc?access_token="+guestToken, nil, nil, nil); w.Code < 400 || f.lk.transports.Load() != before {
		t.Fatalf("guest transport during a recording: %d", w.Code)
	}
	if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gB); st != 409 || errorCode(b) != "recording_no_guests" {
		t.Fatalf("guest token during a recording: %d %v", st, b)
	}
	if e := f.s.db.Delete(&pending).Error; e != nil {
		t.Fatal(e)
	}

	// Guest A leaves. Its grant was made long ago, so only the end stamp of
	// endGuestGrantLocked keeps the call unrecordable for the grace.
	old := time.Now().UTC().Add(-time.Hour)
	f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("call_id=?", callID).Updates(map[string]any{"created_at": old, "checked_at": old})
	if st, _, w := guestReq(t, f.s, "POST", "/api/meeting-guest/leave", map[string]any{}, gA); st != 200 {
		t.Fatalf("guest leave: %d %s", st, w.Body.String())
	}
	if st, code := start(); st != 409 || code != "recording_guests_present" {
		t.Fatalf("start right after a guest left: %d %s", st, code)
	}
	f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("call_id=?", callID).Update("checked_at", time.Now().UTC().Add(-time.Minute))
	// Review fix: past the grace the guest still counts while the provider
	// removal endGuestGrantLocked queued is not done.
	if st, code := start(); st != 409 || code != "recording_guests_present" {
		t.Fatalf("start while the guest's provider removal is pending: %d %s", st, code)
	}
	f.s.db.Model(&CommunicationCallJob{}).Where("call_id=? AND operation=?", callID, "RemoveParticipant").Update("done", true)
	if st, code := start(); st != 200 {
		t.Fatalf("start a minute after the guest left: %d %s", st, code)
	}
}

// T041: the recorder joins the provider room as an egress participant, never
// as a member: it is not counted by the guest presence check (a guest alone
// with the recorder is alone) and takes no seat of the call cap.
func TestRecordingRecorderIsNoMember(t *testing.T) {
	listed := ""
	lk := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(listed)) }))
	t.Cleanup(lk.Close)
	s, _ := testServer(t)
	configureTestLiveKit(s, lk.URL)
	for body, want := range map[string]bool{
		`{"participants":[{"identity":"EG_abc","kind":"EGRESS"}]}`:                                          false,
		`{"participants":[{"identity":"EG_abc","kind":2}]}`:                                                 false,
		`{"participants":[{"identity":"agent","kind":"AGENT"},{"identity":"guest.x.y"}]}`:                   false,
		`{"participants":[{"identity":"EG_abc","kind":"EGRESS"},{"identity":"m_1"}]}`:                       true,
		`{"participants":[{"identity":"m_1","kind":"STANDARD"}]}`:                                           true,
		`{"participants":[{"identity":"m_1","kind":0}]}`:                                                    true,
		`{"participants":[{"identity":"guest.x.y","kind":"STANDARD"},{"identity":"EG_1","kind":"EGRESS"}]}`: false,
	} {
		listed = body
		if got, e := s.meetingCallHasMember(t.Context(), "room"); e != nil || got != want {
			t.Fatalf("%s: member %v (%v), want %v", body, got, e, want)
		}
	}

}

// T041: the cap counts people: with a running recording, the third person of
// a call capped at three still gets a seat.
func TestRecordingRecorderTakesNoSeat(t *testing.T) {
	f := newRecordingFixture(t)
	f.s.opts.CallCapacity = 3
	id := f.running()
	if st, b := f.consent(f.peerC, id, "granted"); st != 200 {
		t.Fatal(st, b)
	}
	if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.peerDevice, "lifecycleReports": true}, f.peerC); st != 200 {
		t.Fatalf("the recorder took a seat: %d %v", st, b)
	}
}

// T033: /renew and /handoff mint media grants, so they need consent like
// /token, and their answer carries the recording. A handoff resets the person
// to accepted: they stay a recorded subject until the old device is gone.
func TestRecordingRenewAndHandoffNeedConsent(t *testing.T) {
	f := newRecordingFixture(t)
	id := f.start()["id"].(string)
	second := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Member 2"}, f.memberC)["id"].(string)
	renew := func() (int, map[string]any) {
		t.Helper()
		st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/renew", map[string]any{"deviceId": f.memberDevice, "reservationId": f.memberReservation, "cause": "network_change"}, f.memberC)
		return st, b
	}
	handoff := func() (int, map[string]any) {
		t.Helper()
		st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/handoff", map[string]any{"deviceId": second, "stage": true}, f.memberC)
		return st, b
	}
	participant := func() CommunicationCallParticipant {
		t.Helper()
		var p CommunicationCallParticipant
		if e := f.s.db.First(&p, "call_id=? AND user_id=?", f.call, f.member).Error; e != nil {
			t.Fatal(e)
		}
		return p
	}
	if st, b := renew(); st != 409 || errorCode(b) != "recording_consent_required" {
		t.Fatalf("renew without consent: %d %v", st, b)
	}
	if st, b := handoff(); st != 409 || errorCode(b) != "recording_consent_required" {
		t.Fatalf("handoff without consent: %d %v", st, b)
	}
	if p := participant(); p.DeviceID != f.memberDevice || p.State != participantMediaActive {
		t.Fatalf("a refused renewal or handoff moved the call: %+v", p)
	}
	if st, b := f.consent(f.memberC, id, "granted"); st != 200 {
		t.Fatal(st, b)
	}
	st, b := renew()
	if rec, _ := b["recording"].(map[string]any); st != 200 || rec == nil || rec["id"] != id || rec["myConsent"] != "granted" {
		t.Fatalf("renew with consent: %d %v", st, b)
	}
	st, b = handoff()
	if rec, _ := b["recording"].(map[string]any); st != 200 || rec == nil || rec["id"] != id {
		t.Fatalf("handoff with consent: %d %v", st, b)
	}
	subject := func() bool {
		t.Helper()
		rec := f.rec(id)
		subjects, e := recordingSubjects(f.s.db, rec)
		if e != nil {
			t.Fatal(e)
		}
		return in(f.member, subjects...)
	}
	if p := participant(); p.State != participantAccepted || !subject() {
		t.Fatalf("after a handoff the person is still captured: %+v", p)
	}
	// Each rule on its own: the handoff reservation (accepted, reason
	// handoff), and the old device whose removal is not confirmed yet (its
	// RemoveParticipant job is pending).
	jobs := func(done bool) {
		f.s.db.Model(&CommunicationCallJob{}).Where("call_id=? AND operation=?", f.call, "RemoveParticipant").Update("done", done)
	}
	reason := func(r string) {
		f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, f.member).Update("reason", r)
	}
	jobs(true)
	if !subject() {
		t.Fatal("a handoff reservation is not counted")
	}
	reason("answered")
	if subject() {
		t.Fatal("the old device is gone and the new one has not connected: not captured")
	}
	jobs(false)
	if !subject() {
		t.Fatal("the old device may still be connected, yet the person is no subject")
	}
}

// T043: on a stage a listener's media is not captured, so a listener is no
// recorded subject; only the stage's moderators see who has not consented;
// a listener who has not consented is not made a speaker while it records.
func TestRecordingOnAStage(t *testing.T) {
	f := newStageFixture(t, 10)
	enableRecording(t, f.s, f.cid)
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	f.mustEnter(t, call, f.bobC, f.bobD)
	f.mustEnter(t, call, f.carolC, f.carolD)
	f.mustAct(t, call, f.bobC, "request", "", true)
	f.mustAct(t, call, f.aliceC, "approve", f.bob, true)
	f.drain(t)
	view := financeOK(t, f.s, "POST", f.root+"/calls/"+call+"/recording", map[string]any{"retryKey": "stage"}, f.aliceC)["recording"].(map[string]any)
	id := view["id"].(string)
	if view["consentRequired"] != float64(2) || !sameUsers(anyStrings(view["pendingUserIds"]), f.bob) {
		t.Fatalf("subjects are the speakers, not the listener: %v", view)
	}
	for _, c := range []*http.Cookie{f.bobC, f.carolC} {
		status := financeOK(t, f.s, "GET", f.root+"/calls/"+call+"/recording", nil, c)
		if rec := status["recording"].(map[string]any); len(asList(rec["pendingUserIds"])) != 0 {
			t.Fatalf("a non-moderator sees who has not consented: %v", rec)
		}
	}
	if call := financeOK(t, f.s, "GET", f.root+"/calls/"+call, nil, f.carolC); len(asList(call["recording"].(map[string]any)["pendingUserIds"])) != 0 {
		t.Fatalf("the call view shows a listener who has not consented: %v", call["recording"])
	}
	f.mustAct(t, call, f.carolC, "request", "", true)
	if st, b := f.act(t, call, f.aliceC, "approve", f.carol); st != 409 || errorCode(b) != "recording_consent_required" {
		t.Fatalf("promote a listener who did not consent: %d %v", st, b)
	}
	if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+call+"/recording/consent", map[string]any{"recordingId": id, "decision": "granted"}, f.carolC); st != 200 {
		t.Fatal(st, b)
	}
	f.mustAct(t, call, f.aliceC, "approve", f.carol, true)
	rec := ConnectCallRecording{}
	f.s.db.First(&rec, "id=?", id)
	subjects, e := recordingSubjects(f.s.db, rec)
	if e != nil || !in(f.carol, subjects...) {
		t.Fatalf("a new speaker is captured: %v %v", subjects, e)
	}
}

func anyStrings(v any) []string {
	out := []string{}
	for _, x := range asList(v) {
		if s, ok := x.(string); ok {
			out = append(out, s)
		}
	}
	return out
}
