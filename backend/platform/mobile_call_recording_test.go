package platform

import (
	"net/http"
	"testing"
)

// U-CALL-16 (M8-T15.5): recording starts at once and everyone is told, also a
// guest and a person who joins later. Captions still ask for consent.

func recordingNotice(t *testing.T, who string, b map[string]any) {
	t.Helper()
	rec, _ := b["recording"].(map[string]any)
	if rec == nil || rec["noticeOnly"] != true || rec["myConsent"] != "not_required" {
		t.Fatalf("%s is not told: %v", who, b["recording"])
	}
}

func TestMobileRecordingStartsAtOnceAndTellsEveryone(t *testing.T) {
	for _, kind := range []string{"audio", "video"} {
		t.Run(kind, func(t *testing.T) {
			f := newRecordingFixture(t, kind)
			path := f.root + "/calls/" + f.call
			started := financeOK(t, f.s, "POST", path+"/recording", map[string]any{"retryKey": "at-once"}, f.ownerC)
			recordingNotice(t, "the person who records", started)
			// Nobody answered anything, and it runs.
			f.jobs()
			if rec := f.rec(started["recording"].(map[string]any)["id"].(string)); rec.State != recordingRecording {
				t.Fatalf("it waits: %+v", rec)
			}
			recordingNotice(t, "a person in the call", financeOK(t, f.s, "GET", path, nil, f.memberC))
			// The notice comes with the answer to a late join.
			late := financeOK(t, f.s, "POST", path+"/token", map[string]any{"deviceId": f.peerDevice, "lifecycleReports": true}, f.peerC)
			recordingNotice(t, "a person who joins later", late)
			recordingNotice(t, "a person who joined later", financeOK(t, f.s, "GET", path, nil, f.peerC))
		})
	}
}

func TestMobileRecordingTellsGuestsWhoJoinLater(t *testing.T) {
	f := newGuestFixture(t)
	egress := enableRecording(t, f.s, f.cid)
	invite, _ := f.issue(map[string]any{"maxUses": 2})
	early, earlyBody := f.redeem(invite, "Early guest")
	call := f.startCall()
	f.admit(f.guestID(earlyBody))
	device := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Owner"}, f.ownerC)["id"].(string)
	financeOK(t, f.s, "POST", f.root+"/calls/"+call+"/token", map[string]any{"deviceId": device, "lifecycleReports": true}, f.ownerC)
	recordingNotice(t, "the host", financeOK(t, f.s, "POST", f.root+"/calls/"+call+"/recording", map[string]any{"retryKey": "guests"}, f.ownerC))
	if _, e := f.s.RunRecordingJobs(t.Context()); e != nil {
		t.Fatal(e)
	}
	if started, _ := egress.counts(); started != 1 {
		t.Fatalf("recorder starts: %d", started)
	}
	// This guest comes when the recording already runs.
	late, lateBody := f.redeem(invite, "Late guest")
	f.admit(f.guestID(lateBody))
	for name, cookie := range map[string]*http.Cookie{"early": early, "late": late} {
		st, b, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, cookie)
		if st != 200 || b["meeting"].(map[string]any)["recording"] != recordingRecording {
			t.Fatalf("the %s guest is not told: %d %v", name, st, b)
		}
		if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, cookie); st != 200 {
			t.Fatalf("the %s guest cannot join: %d %v", name, st, b)
		}
	}
}

func TestMobileCaptionsStillAskForConsent(t *testing.T) {
	f := newCaptionFixture(t)
	// A running recording is no consent to captions.
	recordingNotice(t, "the host", financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/recording", map[string]any{"retryKey": "beside-captions"}, f.ownerC))
	id := f.startCaptions()
	session := f.status(f.memberC)["session"].(map[string]any)
	if session["myConsent"] != "pending" {
		t.Fatalf("captions without a question: %v", session)
	}
	if st, b := f.decide(f.memberC, id, "declined"); st != 200 || b["session"].(map[string]any)["myConsent"] != "declined" {
		t.Fatalf("declined captions: %d %v", st, b)
	}
}
