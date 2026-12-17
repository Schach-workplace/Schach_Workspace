package platform

import (
	"context"
	"net/http"
	"slices"
	"testing"
	"time"

	"gorm.io/gorm"
)

// Integration tests of T045 against the merged Connect 2.0 line (T044's
// consent model as merged, T037 guests, T043 stages). See
// docs/connect-2.0/handoff/reports/integration-t045-report.md.

// Guests cannot consent yet: while captions run, a guest gets no call token
// and no transport (the same exclusion as a recording, recordingGuestRefusal).
func TestCaptionsRefuseGuestJoinsWhileRunning(t *testing.T) {
	f := newGuestFixture(t)
	tokenA, _ := f.issue(map[string]any{"maxUses": 2})
	gA, bodyA := f.redeem(tokenA, "Guest A")
	gB, bodyB := f.redeem(tokenA, "Guest B")
	callID := f.startCall()
	f.admit(f.guestID(bodyA))
	f.admit(f.guestID(bodyB))
	st, joined, w := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gA)
	if st != 200 {
		t.Fatalf("guest token before captions: %d %s", st, w.Body.String())
	}
	guestToken := joined["token"].(string)
	// Captions running (written directly: a start with a guest in the call
	// is refused on purpose, TestCaptionsRefuseGuests).
	now := time.Now().UTC()
	var room string
	f.s.db.Model(&CommunicationCall{}).Where("id=?", callID).Pluck("conversation_id", &room)
	running := ConnectCaptionSession{ID: newID("cap"), CompanyID: f.cid, ConversationID: room, CallID: callID, RequestedBy: f.owner, RetryKey: "guest-merge", State: captionActive, Reason: "requested", Version: 1, RetentionDays: 90, StartedAt: now, UpdatedAt: now}
	if e := f.s.db.Create(&running).Error; e != nil {
		t.Fatal(e)
	}
	before := f.lk.transports.Load()
	if w := rawRequest(t, f.s, "GET", "/api/meeting-guest/calls/"+callID+"/transport/rtc?access_token="+guestToken, nil, nil, nil); w.Code < 400 || f.lk.transports.Load() != before {
		t.Fatalf("guest transport while captions run: %d", w.Code)
	}
	if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gB); st != 409 || errorCode(b) != "captions_no_guests" {
		t.Fatalf("guest token while captions run: %d %v", st, b)
	}
	// Ended captions no longer refuse.
	f.s.db.Model(&ConnectCaptionSession{}).Where("id=?", running.ID).Update("state", captionEnded)
	if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gB); st != 200 {
		t.Fatalf("guest token after captions ended: %d %v", st, b)
	}
}

// Transcript readers (T044's captured_at semantics): a person who consented
// and was in the call but was never captured while captions ran reads
// nothing; a captured person does until removed from the room; outsiders and
// another company get the uniform 404.
func TestTranscriptReadersNeedCapture(t *testing.T) {
	f := newCaptionFixture(t)
	id := f.startCaptions()
	if st, b := f.decide(f.memberC, id, "granted"); st != 200 {
		t.Fatal(st, b)
	}
	// The member leaves before capture ever reached them.
	financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/participant", map[string]any{"deviceId": f.memberDevice, "reservationId": f.memberReservation, "seq": 2, "event": "left", "reason": "user_left"}, f.memberC)
	f.tick()
	f.say(f.owner, 1000)
	f.waitSegments(id, 1)
	f.stopCaptions(id)
	var consent ConnectCaptionConsent
	f.s.db.First(&consent, "session_id=? AND user_id=?", id, f.member)
	if consent.Decision != "granted" || consent.CapturedAt != nil {
		t.Fatalf("member consent %+v", consent)
	}
	var owner ConnectCaptionConsent
	f.s.db.First(&owner, "session_id=? AND user_id=?", id, f.owner)
	if owner.CapturedAt == nil {
		t.Fatalf("owner was captured but not stamped: %+v", owner)
	}
	if st, _ := f.transcript(id, f.memberC); st != 404 {
		t.Fatalf("consented, joined, never captured: %d", st)
	}
	if st, _ := f.transcript(id, f.peerC); st != 404 {
		t.Fatalf("room member outside the call: %d", st)
	}
	if st, _, _ := req(t, f.s, "GET", "/api/companies/"+f.otherCID+"/transcripts/"+id, nil, f.eveC); st != 404 {
		t.Fatalf("another company: %d", st)
	}
	// The same rule through T046's seam.
	for c, want := range map[*http.Cookie]bool{f.memberC: false, f.peerC: false} {
		if e := f.scopeRead(c, func(tx *gorm.DB, a *conversationScope) error {
			ok, e := (transcriptStore{}).CanRead(tx, a, id)
			if e == nil && ok != want {
				t.Fatalf("CanRead %v, want %v", ok, want)
			}
			list, e2 := (transcriptStore{}).ForCall(tx, a, f.call)
			if e2 == nil && len(list) != 0 {
				t.Fatalf("ForCall lists %d", len(list))
			}
			return e
		}); e != nil {
			t.Fatal(e)
		}
	}

	// A second session in which the member is captured: they read it until
	// they are removed from the room.
	f.join(f.memberC, f.memberDevice)
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=?", f.call).Update("joined_at", time.Now().UTC())
	second := f.startCaptions()
	f.decide(f.memberC, second, "granted")
	f.tick()
	f.say(f.member, 2000)
	f.waitSegments(second, 1)
	f.stopCaptions(second)
	if st, _ := f.transcript(second, f.memberC); st != 200 {
		t.Fatalf("captured member: %d", st)
	}
	f.s.db.Model(&ConversationMember{}).Where("company_id=? AND conversation_id=? AND user_id=?", f.cid, f.room, f.member).Update("active", false)
	if st, _ := f.transcript(second, f.memberC); st != 404 {
		t.Fatalf("removed member: %d", st)
	}
}

// Product decision 2026-12-17: on a stage only speakers are subjects. A
// listener who consented is never captured and never reads the transcript;
// a speaker is captured and reads it.
func TestCaptionsStageListenersAreNoSubjects(t *testing.T) {
	f := newStageFixture(t, 10)
	audio := &fakeCaptionAudio{streams: map[string]*fakeCaptionStream{}}
	f.s.opts.CaptionEngine, f.s.opts.CaptionAudio, f.s.opts.CaptionCompanies = &fakeCaptionEngine{lang: map[int]string{}}, audio, []string{f.cid}
	ctx, cancel := context.WithCancel(context.Background())
	f.s.captions.start(ctx)
	t.Cleanup(func() {
		cancel()
		f.s.captions.shutdown()
	})
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	f.mustEnter(t, call, f.bobC, f.bobD)
	f.mustEnter(t, call, f.carolC, f.carolD)
	f.mustAct(t, call, f.bobC, "request", "", true)
	f.mustAct(t, call, f.aliceC, "approve", f.bob, true)
	f.drain(t)
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=?", call).Update("joined_at", time.Now().UTC())
	path := f.root + "/calls/" + call + "/captions"
	id := financeOK(t, f.s, "POST", path, map[string]any{"retryKey": "stage-captions"}, f.aliceC)["session"].(map[string]any)["id"].(string)
	for _, c := range []*http.Cookie{f.bobC, f.carolC} {
		if st, b, _ := req(t, f.s, "POST", path+"/consent", map[string]any{"sessionId": id, "decision": "granted"}, c); st != 200 {
			t.Fatal(st, b)
		}
	}
	identity := func(user string) string {
		var g CommunicationCallGrant
		f.s.db.Where("call_id=? AND user_id=? AND active=?", call, user, true).Order("expires_at DESC").First(&g)
		return g.Identity
	}
	if e := f.s.captions.tick(t.Context(), time.Now().UTC()); e != nil {
		t.Fatal(e)
	}
	eventually(t, "speaker stream", func() bool { return audio.stream(identity(f.bob)) != nil })
	if slices.Contains(audio.opens(), identity(f.carol)) {
		t.Fatal("a stage listener's audio was opened")
	}
	stamped := func(user string) bool {
		var c ConnectCaptionConsent
		f.s.db.First(&c, "session_id=? AND user_id=?", id, user)
		return c.CapturedAt != nil
	}
	if !stamped(f.bob) || stamped(f.carol) {
		t.Fatalf("captured_at: speaker %v, listener %v", stamped(f.bob), stamped(f.carol))
	}
	financeOK(t, f.s, "POST", path+"/stop", map[string]any{"sessionId": id}, f.aliceC)
	eventually(t, "complete", func() bool {
		var s ConnectCaptionSession
		f.s.db.First(&s, "id=?", id)
		return transcriptComplete(s)
	})
	read := func(c *http.Cookie) int {
		st, _, _ := req(t, f.s, "GET", f.root+"/transcripts/"+id, nil, c)
		return st
	}
	if st := read(f.bobC); st != 200 {
		t.Fatalf("speaker read %d", st)
	}
	if st := read(f.carolC); st != 404 {
		t.Fatalf("listener who consented read %d", st)
	}
}

// T033: a person moving between devices. Captions capture only a consenting
// person's current grant: after a handoff the old device's stream closes,
// and a withdrawal made while moving means the new device is never captured.
func TestCaptionsFollowHandoffAndWithdrawal(t *testing.T) {
	f := newCaptionFixture(t)
	id := f.startCaptions()
	f.decide(f.memberC, id, "granted")
	f.tick()
	oldIdentity := f.identity(f.member)
	eventually(t, "old device stream", func() bool { return f.audio.stream(oldIdentity) != nil })
	stream := f.audio.stream(oldIdentity)
	second := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Member 2"}, f.memberC)["id"].(string)
	moved := financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/handoff", map[string]any{"deviceId": second}, f.memberC)
	f.tick()
	eventually(t, "old device stream closed", func() bool { return !stream.open() })
	if st, b := f.decide(f.memberC, id, "declined"); st != 200 {
		t.Fatal(st, b)
	}
	reservation := moved["participant"].(map[string]any)["reservationId"].(string)
	financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/participant", map[string]any{"deviceId": second, "reservationId": reservation, "seq": 1, "event": "media_active", "reason": ""}, f.memberC)
	f.tick()
	newIdentity := f.identity(f.member)
	if newIdentity == oldIdentity {
		t.Fatal("handoff kept the grant")
	}
	time.Sleep(50 * time.Millisecond)
	f.tick()
	if slices.Contains(f.audio.opens(), newIdentity) {
		t.Fatal("a person who withdrew while moving was captured on the new device")
	}
}
