package platform

import (
	"net/http"
	"testing"
	"time"
)

// T044 integration review fixes. Each test names the finding it reproduces.

// playStatus is the answer to a play request (body ignored).
func playStatus(t *testing.T, s *Server, root, id string, c *http.Cookie) int {
	t.Helper()
	st, _, _ := req(t, s, "GET", root+"/recordings/"+id+"/play", nil, c)
	return st
}

// Finding 1: a person who was in the call only before the recording ran
// (left at 10:05, recording from 10:30) may answer the request, but was
// never captured and never plays it. The member, who was present while it
// ran, still does.
func TestRecordingLeftEarlyGetsNoPlayback(t *testing.T) {
	f := newRecordingFixture(t)
	token := financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.peerDevice, "lifecycleReports": true}, f.peerC)
	f.connected(f.peer)
	reservation := token["participant"].(map[string]any)["reservationId"].(string)
	financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/participant", map[string]any{"deviceId": f.peerDevice, "reservationId": reservation, "seq": 1, "event": "media_active", "reason": ""}, f.peerC)
	financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/participant", map[string]any{"deviceId": f.peerDevice, "reservationId": reservation, "seq": 2, "event": "left", "reason": "user_left"}, f.peerC)

	id := f.running()
	if st, b := f.consent(f.peerC, id, "granted"); st != 200 {
		t.Fatal(st, b)
	}
	var consent ConnectCallRecordingConsent
	f.s.db.First(&consent, "recording_id=? AND user_id=?", id, f.peer)
	if consent.CapturedAt != nil {
		t.Fatalf("absent person stamped as captured: %+v", consent)
	}
	f.stage(id, fakeMP4("the people who were there"))
	f.stopCall(id)
	f.settle()
	if rec := f.rec(id); rec.State != recordingReady {
		t.Fatalf("%+v", rec)
	}
	if st := playStatus(t, f.s, f.root, id, f.peerC); st != 404 {
		t.Fatalf("person who left before the recording played it: %d", st)
	}
	if st := playStatus(t, f.s, f.root, id, f.memberC); st != 200 {
		t.Fatalf("person present during the recording cannot play: %d", st)
	}
}

// Finding 1: a meeting member removed from the occurrence (T039) cannot
// agree to a recording that runs after the removal, and never plays it; a
// member present during it does.
func TestRecordingRemovedMeetingMemberGetsNoPlayback(t *testing.T) {
	f := newModerationFixture(t)
	egress := newFakeRecordingEgress()
	store, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	f.s.opts.MediaStore, f.s.opts.MediaScanner, f.s.opts.RecordingEgress = store, cleanTestScanner{}, egress
	f.s.opts.RecordingCompanies = []string{f.cid}
	// What the gateway and the media report record: the grant joined, the
	// device's media is up.
	joined := func(user string) {
		t.Helper()
		now := time.Now().UTC()
		if e := f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=? AND active=?", f.call, user, true).Update("joined_at", now).Error; e != nil {
			t.Fatal(e)
		}
		if e := f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, user).Updates(map[string]any{"state": participantMediaActive, "signaling_at": now, "media_active_at": now}).Error; e != nil {
			t.Fatal(e)
		}
	}
	f.join(f.ownerC)
	joined(f.owner)
	f.join(f.aliceC)
	joined(f.alice)
	f.join(f.bobC)
	joined(f.bob)
	f.must(f.ownerC, "remove", member(f.alice))
	// The removal was long ago and reached the provider: Alice is no subject.
	f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", f.call, f.alice).Update("left_at", time.Now().UTC().Add(-time.Hour))
	f.s.db.Model(&CommunicationCallJob{}).Where("call_id=? AND operation=?", f.call, "RemoveParticipant").Update("done", true)

	id := financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": "removed"}, f.ownerC)["recording"].(map[string]any)["id"].(string)
	consent := func(c *http.Cookie, decision string) (int, map[string]any) {
		st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording/consent", map[string]any{"recordingId": id, "decision": decision}, c)
		return st, b
	}
	if st, b := consent(f.bobC, "granted"); st != 409 || errorCode(b) != "recording_notice_only" {
		t.Fatal(st, b)
	}
	if _, e := f.s.RunRecordingJobs(t.Context()); e != nil {
		t.Fatal(e)
	}
	var rec ConnectCallRecording
	f.s.db.First(&rec, "id=?", id)
	if rec.State != recordingRecording {
		t.Fatalf("not recording: %+v", rec)
	}
	if st, b := consent(f.aliceC, "granted"); st != 409 || errorCode(b) != "recording_notice_only" {
		t.Fatalf("removed member consented: %d %v", st, b)
	}
	// A legacy client cannot stop a notice-only recording by declining.
	if st, b := consent(f.aliceC, "declined"); st != 409 || errorCode(b) != "recording_notice_only" {
		t.Fatalf("unexpected withdrawal result: %d %v", st, b)
	}

	egress.mu.Lock()
	egress.outputs[id+".mp4"] = fakeMP4("after the removal")
	egress.mu.Unlock()
	financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording/stop", map[string]any{"recordingId": id}, f.ownerC)
	for i := 0; i < 4; i++ {
		f.s.db.Model(&ConnectCallRecordingJob{}).Where("done=?", false).Update("lease_until", nil)
		_, _ = f.s.RunRecordingJobs(t.Context())
		f.s.db.Model(&ConnectCallRecording{}).Where("1=1").UpdateColumn("egress_checked_at", nil)
		_, _ = f.s.RunRecordingReconcile(t.Context(), time.Now())
	}
	f.s.db.First(&rec, "id=?", id)
	if rec.State != recordingReady {
		t.Fatalf("not stored: %+v", rec)
	}
	if st := playStatus(t, f.s, f.root, id, f.aliceC); st != 404 {
		t.Fatalf("removed member played: %d", st)
	}
	if st := playStatus(t, f.s, f.root, id, f.bobC); st != 200 {
		t.Fatalf("present member cannot play: %d", st)
	}
	// Even a granted consent row written behind the API's back buys nothing:
	// Alice was never a subject while it ran.
	now := time.Now().UTC()
	if e := f.s.db.Create(&ConnectCallRecordingConsent{RecordingID: id, UserID: f.alice, CompanyID: f.cid, Decision: "granted", Source: "participant", Version: 1, DecidedAt: now, GrantedAt: &now}).Error; e != nil {
		t.Fatal(e)
	}
	if st := playStatus(t, f.s, f.root, id, f.aliceC); st != 404 {
		t.Fatalf("removed member with a granted row played: %d", st)
	}
}

// Finding 2: a guest whose grant ended long ago still counts while its
// provider removal (RemoveParticipant) is not done.
func TestRecordingGuestCountsUntilProviderRemovalDone(t *testing.T) {
	f := newRecordingFixture(t)
	meeting := financeOK(t, f.s, "POST", f.root+"/meetings", map[string]any{"conversationId": f.room, "retryKey": "rec-guest-removal", "title": "Recorded review", "kind": "one_time",
		"timeZone": "UTC", "localStart": wallIn(5*time.Minute, "UTC"), "durationMinutes": 60, "inviteeIds": []string{f.member}}, f.ownerC)
	occurrence := occurrencesOf(meeting)[0]["id"].(string)
	link := financeOK(t, f.s, "POST", f.root+"/meetings/"+meeting["id"].(string)+"/guest-links", map[string]any{"occurrenceId": occurrence}, f.ownerC)["token"].(string)
	_, redeemed, _ := req(t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": link, "displayName": "Leaving guest"}, nil)
	guestID := redeemed["guest"].(map[string]any)["id"].(string)
	identity := guestIdentityPrefix + guestID + ".g1"
	long := time.Now().UTC().Add(-time.Hour)
	if e := f.s.db.Create(&ConnectMeetingGuestGrant{ID: "g1", CompanyID: f.cid, GuestID: guestID, OccurrenceID: occurrence, ConversationID: f.room, CallID: f.call, Identity: identity, Active: false, ExpiresAt: long.Add(time.Minute), CheckedAt: long, CreatedAt: long}).Error; e != nil {
		t.Fatal(e)
	}
	var call CommunicationCall
	f.s.db.First(&call, "id=?", f.call)
	if e := enqueueCallJob(f.s.db, call, "RemoveParticipant", identity); e != nil {
		t.Fatal(e)
	}
	start := func() (int, string) {
		st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": newID("rk")}, f.ownerC)
		return st, errorCode(b)
	}
	if st, code := start(); st != 409 || code != "recording_guests_present" {
		t.Fatalf("start while the guest's removal is pending: %d %s", st, code)
	}
	f.s.db.Model(&CommunicationCallJob{}).Where("identity=?", identity).Update("done", true)
	id := f.start()["id"].(string)
	rec := f.rec(id)
	if broken, e := recordingConsentBroken(f.s.db, rec); e != nil || !broken {
		// The member has not consented yet: broken for that reason alone.
		t.Fatalf("pending member: %v %v", broken, e)
	}
	f.consent(f.memberC, id, "granted")
	rec = f.rec(id)
	if broken, e := recordingConsentBroken(f.s.db, rec); e != nil || broken {
		t.Fatalf("removal done, consent given: %v %v", broken, e)
	}
	f.s.db.Model(&CommunicationCallJob{}).Where("identity=?", identity).Update("done", false)
	if broken, e := recordingConsentBroken(f.s.db, rec); e != nil || !broken {
		t.Fatalf("guest removal pending, consent not broken: %v %v", broken, e)
	}
}

// Product decision 2026-12-17: on a stage only speakers are recorded
// subjects. A listener is not asked, joins a recorded stage without consent
// (publishing nothing), and their withdrawal neither stops nor discards the
// recording; a listener is made a speaker only after consenting; a listener
// never plays the recording unless captured as a speaker.
func TestRecordingStageListenersAreNoSubjects(t *testing.T) {
	f := newStageFixture(t, 10)
	egress := enableRecording(t, f.s, f.cid)
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	f.mustEnter(t, call, f.bobC, f.bobD)
	f.mustAct(t, call, f.bobC, "request", "", true)
	f.mustAct(t, call, f.aliceC, "approve", f.bob, true)
	f.drain(t)
	// What the gateway records when the transports connect.
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=?", call).Update("joined_at", time.Now().UTC())
	id := financeOK(t, f.s, "POST", f.root+"/calls/"+call+"/recording", map[string]any{"retryKey": "stage-listeners"}, f.aliceC)["recording"].(map[string]any)["id"].(string)
	consent := func(c *http.Cookie, decision string) {
		t.Helper()
		if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+call+"/recording/consent", map[string]any{"recordingId": id, "decision": decision}, c); st != 200 {
			t.Fatal(st, b)
		}
	}
	consent(f.bobC, "granted")
	settle := func() {
		for i := 0; i < 4; i++ {
			f.s.db.Model(&ConnectCallRecordingJob{}).Where("done=?", false).Update("lease_until", nil)
			_, _ = f.s.RunRecordingJobs(t.Context())
			f.s.db.Model(&ConnectCallRecording{}).Where("1=1").UpdateColumn("egress_checked_at", nil)
			_, _ = f.s.RunRecordingReconcile(t.Context(), time.Now())
		}
	}
	state := func() ConnectCallRecording {
		var rec ConnectCallRecording
		f.s.db.First(&rec, "id=?", id)
		return rec
	}
	settle()
	if rec := state(); rec.State != recordingRecording {
		t.Fatalf("not recording: %+v", rec)
	}
	// Carol joins while it records, without consenting: a listener, no media.
	if st, b := f.enter(t, call, f.carolC, f.carolD); st != 200 {
		t.Fatalf("listener refused on a recorded stage: %d %v", st, b)
	}
	if carol := f.claims[f.carolD]; carol.Video["canPublish"] != false || stageSourceCount(carol.Video["canPublishSources"]) != 0 {
		t.Fatalf("listener may publish: %v", carol.Video)
	}
	f.report(t, call, f.carolC, f.carolD, "media_active")
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=?", call, f.carol).Update("joined_at", time.Now().UTC())
	myConsent := func() string {
		t.Helper()
		status := financeOK(t, f.s, "GET", f.root+"/calls/"+call+"/recording", nil, f.carolC)
		rec, _ := status["recording"].(map[string]any)
		if rec == nil || rec["state"] != recordingRecording {
			t.Fatalf("a listener does not see the running recording: %v", status)
		}
		return rec["myConsent"].(string)
	}
	// Clients ask whoever is "pending": a listener is not asked.
	if got := myConsent(); got != "not_required" {
		t.Fatalf("listener asked to consent: %s", got)
	}
	// Carol consents and withdraws as a listener: the recording goes on.
	consent(f.carolC, "granted")
	consent(f.carolC, "declined")
	settle()
	if rec := state(); rec.State != recordingRecording || rec.WithdrawnAt != nil {
		t.Fatalf("a listener's withdrawal stopped the recording: %+v", rec)
	}
	// Promotion without consent stays refused.
	if got := myConsent(); got != "not_required" {
		t.Fatalf("listener who withdrew asked again: %s", got)
	}
	f.mustAct(t, call, f.carolC, "request", "", true)
	// Asking to speak brings the consent question back.
	if got := myConsent(); got != "pending" {
		t.Fatalf("a listener asking to speak is not asked: %s", got)
	}
	if st, b := f.act(t, call, f.aliceC, "approve", f.carol); st != 409 || errorCode(b) != "recording_consent_required" {
		t.Fatalf("promote a listener who withdrew: %d %v", st, b)
	}
	// Carol agrees again but stays a listener: still no subject.
	consent(f.carolC, "granted")
	egress.mu.Lock()
	egress.outputs[id+".mp4"] = fakeMP4("the speakers")
	egress.mu.Unlock()
	financeOK(t, f.s, "POST", f.root+"/calls/"+call+"/recording/stop", map[string]any{"recordingId": id}, f.aliceC)
	settle()
	if rec := state(); rec.State != recordingReady {
		t.Fatalf("recording not kept: %+v", rec)
	}
	if st := playStatus(t, f.s, f.root, id, f.bobC); st != 200 {
		t.Fatalf("speaker cannot play: %d", st)
	}
	if st := playStatus(t, f.s, f.root, id, f.carolC); st != 404 {
		t.Fatalf("listener who consented and joined played: %d", st)
	}
}
