package platform

import (
	"net/http"
	"testing"
	"time"
)

// Integration of T043 with T041 (the call participant cap) and T033 (/renew,
// /handoff). Each test names the rule it guards.

func (f *stageFixture) renew(t *testing.T, call string, c *http.Cookie, device string) (int, map[string]any) {
	t.Helper()
	st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+call+"/renew", map[string]any{"deviceId": device, "reservationId": f.reservations[call+device], "cause": "network_change"}, c)
	return st, b
}

func (f *stageFixture) handoff(t *testing.T, call string, c *http.Cookie, device string, stage bool) (int, map[string]any) {
	t.Helper()
	body := map[string]any{"deviceId": device}
	if stage {
		body["stage"] = true
	}
	st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+call+"/handoff", body, c)
	return st, b
}

func (f *stageFixture) newDevice(t *testing.T, c *http.Cookie) string {
	t.Helper()
	return financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "second"}, c)["id"].(string)
}

func tokenSources(t *testing.T, b map[string]any) liveKitClaims {
	t.Helper()
	claims, e := parseCallToken(b["token"].(string), testLiveKitSecret, testLiveKitKey)
	if e != nil {
		t.Fatal(e)
	}
	return claims
}

// T041 x T043: a stage's listeners are not counted against the call cap,
// and the cap does not refuse them; they follow the stage audience cap.
func TestStageListenersSkipTheCallCapacity(t *testing.T) {
	f := newStageFixture(t, 10)
	f.s.opts.CallCapacity = 2
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD) // the moderator speaks
	cookies, devices := f.crowd(t, 4)
	for i := range cookies {
		if st, b := f.enter(t, call, cookies[i], devices[i]); st != 200 {
			t.Fatalf("listener %d refused by the call cap: %d %v", i, st, b)
		}
	}
	// The same call cap still refuses a seat on a plain voice room.
	var room CommunicationVoiceRoom
	f.s.db.First(&room, "conversation_id=?", f.conv)
	plain := CommunicationCall{ID: "x", State: "active", Stage: false}
	if !f.s.callSeatCapped(plain, callSeat{UserID: f.bob}, nil) {
		t.Fatal("a seat outside a stage must be capped")
	}
}

// The stage audience cap is its own check, independent of the call cap.
func TestStageAudienceCapIsItsOwnLimit(t *testing.T) {
	f := newStageFixture(t, 2)
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	cookies, devices := f.crowd(t, 3)
	for i := range cookies {
		st, b := f.enter(t, call, cookies[i], devices[i])
		if i < 2 && st != 200 {
			t.Fatalf("listener %d: %d %v", i, st, b)
		}
		if i == 2 && (st != 409 || errorCode(b) != "stage_full") {
			t.Fatalf("third listener past the audience cap: %d %v", st, b)
		}
	}
}

// The tested limit: a new stage gets an audience of 39, which is also the
// most a moderator can choose, until a lab run passes the product owner's 100.
func TestStageAudienceDefaultsToTheTestedLimit(t *testing.T) {
	if maxStageAudienceCap != 39 || defaultStageAudienceCap != 39 {
		t.Fatalf("audience limit %d, default %d", maxStageAudienceCap, defaultStageAudienceCap)
	}
	f := newHuddleFixture(t, "channel")
	room := financeOK(t, f.s, "POST", f.roomPath(), map[string]any{"name": "Hall", "stage": true}, f.aliceC)
	if v := room["voiceRoom"]; v != nil {
		room = v.(map[string]any)
	}
	if room["audienceCap"] != float64(39) {
		t.Fatalf("default audience cap %v", room["audienceCap"])
	}
	if !validAudienceCap(39) || validAudienceCap(40) {
		t.Fatal("the audience limit is 39")
	}
	if st, _, _ := req(t, f.s, "PATCH", f.roomPath(), map[string]any{"expectedVersion": 1, "audienceCap": 40}, f.aliceC); st == 200 {
		t.Fatal("an audience of 40 was accepted")
	}
}

// T041 x T043: speakers stay capped. With a call cap of 2, the moderator and
// one promoted listener fill it; a second promotion is refused.
func TestStageSpeakersStayCapped(t *testing.T) {
	f := newStageFixture(t, 10)
	f.s.opts.CallCapacity = 2
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	f.mustEnter(t, call, f.bobC, f.bobD)
	f.mustEnter(t, call, f.carolC, f.carolD)
	f.mustAct(t, call, f.aliceC, "invite", f.bob, true)
	f.mustAct(t, call, f.bobC, "accept_invite", "", true)
	f.mustAct(t, call, f.aliceC, "invite", f.carol, true)
	if st, b := f.act(t, call, f.carolC, "accept_invite", ""); st != 409 || errorCode(b) != "call_full" {
		t.Fatalf("a third speaker past the call cap: %d %v", st, b)
	}
	// Room again once a speaker steps down.
	f.mustAct(t, call, f.bobC, "step_down", "", true)
	f.mustAct(t, call, f.aliceC, "invite", f.carol, false)
	f.mustAct(t, call, f.carolC, "accept_invite", "", true)
}

// T033 x T043: /renew on a stage signs exactly the person's stage sources:
// none for a listener, the room's for a speaker; it never refuses a present
// person, and it never renews a lapsed seat into a counted one.
func TestStageRenewFollowsTheRole(t *testing.T) {
	f := newStageFixture(t, 10)
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	f.mustEnter(t, call, f.bobC, f.bobD)
	st, b := f.renew(t, call, f.bobC, f.bobD)
	if st != 200 {
		t.Fatalf("listener renew refused: %d %v", st, b)
	}
	if claims := tokenSources(t, b); claims.Video["canPublish"] != false || stageSourceCount(claims.Video["canPublishSources"]) != 0 {
		t.Fatalf("a listener's renewed token may publish: %v", claims.Video)
	}
	st, b = f.renew(t, call, f.aliceC, f.aliceD)
	if st != 200 {
		t.Fatalf("speaker renew refused: %d %v", st, b)
	}
	if claims := tokenSources(t, b); claims.Video["canPublish"] != true || stageSourceCount(claims.Video["canPublishSources"]) == 0 {
		t.Fatalf("a speaker's renewed token cannot publish: %v", claims.Video)
	}
	// A listener whose seat lapsed (media active, provider gone longer than
	// the grace) asks the audience cap again through /token.
	f.report(t, call, f.bobC, f.bobD, "media_active")
	gone := time.Now().UTC().Add(-callReconnectGrace - time.Second)
	f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", call, f.bob).UpdateColumns(map[string]any{"state": participantMediaActive, "provider_left_at": gone})
	if st, b := f.renew(t, call, f.bobC, f.bobD); st != 403 || errorCode(b) != "call_seat_lapsed" {
		t.Fatalf("a lapsed seat was renewed: %d %v", st, b)
	}
}

// T033 x T043: /handoff on a stage needs a client that knows stages, signs
// the listener's (empty) sources, and admits a lapsed seat against the
// audience cap like any join.
func TestStageHandoffFollowsTheRoleAndTheCap(t *testing.T) {
	f := newStageFixture(t, 1)
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	f.mustEnter(t, call, f.bobC, f.bobD)
	second := f.newDevice(t, f.bobC)
	if st, b := f.handoff(t, call, f.bobC, second, false); st != 409 || errorCode(b) != "stage_client_unsupported" {
		t.Fatalf("an older client took a stage by handoff: %d %v", st, b)
	}
	st, b := f.handoff(t, call, f.bobC, second, true)
	if st != 200 || b["handedOff"] != true {
		t.Fatalf("handoff of a present listener: %d %v", st, b)
	}
	if claims := tokenSources(t, b); claims.Video["canPublish"] != false || stageSourceCount(claims.Video["canPublishSources"]) != 0 {
		t.Fatalf("a listener's handoff token may publish: %v", claims.Video)
	}
	// Bob's seat lapses and Carol takes the only audience seat. Bob's
	// handoff back to his first device must not seat him past the cap.
	old := time.Now().UTC().Add(-callConnectWindow - time.Second)
	f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", call, f.bob).UpdateColumns(map[string]any{"reserved_at": old, "updated_at": old, "reason": "x"})
	f.mustEnter(t, call, f.carolC, f.carolD)
	if st, b := f.handoff(t, call, f.bobC, f.bobD, true); st != 409 || errorCode(b) != "stage_full" {
		t.Fatalf("a lapsed seat was handed past the audience cap: %d %v", st, b)
	}
}

// T037 x T043: a guest grant never publishes on a stage.
func TestStageGuestSourcesAreEmpty(t *testing.T) {
	sources, e := guestGrantSources(nil, CommunicationCall{Stage: true, Kind: "video"}, "guest")
	if e != nil || len(sources) != 0 {
		t.Fatalf("guest sources on a stage: %v %v", sources, e)
	}
}
