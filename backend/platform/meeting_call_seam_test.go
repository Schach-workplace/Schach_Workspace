package platform

import (
	"net/http"
	"testing"
	"time"
)

// M4 integration: the meeting seam starts calls through T028's lifecycle
// (beginCall) and the people join through T028's answer/token path, while
// T036's reuse rule and room_call_busy stay as they were.
func TestMeetingCallStartsThroughCallLifecycle(t *testing.T) {
	f := newMeetingFixture(t)
	lk := newFakeLiveKit(t)
	configureTestLiveKit(f.s, lk.server.URL)
	aliceDevice := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Alice web"}, f.aliceC)["id"].(string)
	bobDevice := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Bob phone"}, f.bobC)["id"].(string)
	start := func(m map[string]any, kind string, c *http.Cookie) (int, map[string]any) {
		t.Helper()
		st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+m["id"].(string)+"/start", map[string]any{"occurrenceId": occurrencesOf(m)[0]["id"], "callKind": kind}, c)
		return st, b
	}
	load := func(id string) CommunicationCall {
		t.Helper()
		var call CommunicationCall
		if e := f.s.db.First(&call, "id=?", id).Error; e != nil {
			t.Fatal(e)
		}
		return call
	}

	// A new call enters the T028 state machine with the starter as initiator.
	first := f.create(f.ownerC, map[string]any{"localStart": wallIn(5*time.Minute, "UTC")})
	// The attendee can join with their camera off, but cannot choose the
	// meeting's capabilities. A scheduled room defaults to video.
	st, b := start(first, "audio", f.aliceC)
	if st != 200 {
		t.Fatalf("start %d %v", st, b)
	}
	callID := b["callId"].(string)
	call := load(callID)
	if call.Phase != callPhaseRinging || call.LifecycleVersion != 1 || call.State != "active" || call.Kind != "video" || call.CreatedBy != f.alice || call.ConversationID != f.room {
		t.Fatalf("meeting call outside the lifecycle: %+v", call)
	}
	var starter CommunicationCallParticipant
	if e := f.s.db.First(&starter, "call_id=? AND user_id=?", callID, f.alice).Error; e != nil || starter.State != participantAccepted || starter.Reason != "initiator" {
		t.Fatalf("starter participant %+v %v", starter, e)
	}
	var initiated int64
	f.s.db.Model(&CommunicationCallParticipantEvent{}).Where("call_id=? AND user_id=? AND event=?", callID, f.alice, "initiated").Count(&initiated)
	if initiated != 1 {
		t.Fatalf("initiated history rows %d", initiated)
	}

	// The starter joins through T028's token path (reservation and grant);
	// an invitee answers through /answer.
	st, tok, _ := req(t, f.s, "POST", f.root+"/calls/"+callID+"/token", map[string]any{"deviceId": aliceDevice, "lifecycleReports": true}, f.aliceC)
	if p, _ := tok["participant"].(map[string]any); st != 200 || p == nil || p["reservationId"] == "" || tok["token"] == "" {
		t.Fatalf("starter token %d %v", st, tok)
	}
	var grants int64
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=?", callID).Count(&grants)
	if grants == 0 {
		t.Fatal("no join grant for the meeting call")
	}
	st, ans, _ := req(t, f.s, "POST", f.root+"/calls/"+callID+"/answer", map[string]any{"deviceId": bobDevice, "lifecycleReports": true}, f.bobC)
	if p, _ := ans["participant"].(map[string]any); st != 200 || p == nil || p["reservationId"] == "" {
		t.Fatalf("invitee answer %d %v", st, ans)
	}
	if phase := callPhase(load(callID)); phase != callPhaseConnecting {
		t.Fatalf("answered meeting call in phase %s", phase)
	}

	// A second start of the same occurrence joins the same call and starts
	// nothing new.
	st, again := start(first, "audio", f.bobC)
	if st != 200 || again["callId"] != callID {
		t.Fatalf("second start %d %v", st, again)
	}
	var calls int64
	f.s.db.Model(&CommunicationCall{}).Where("conversation_id=?", f.room).Count(&calls)
	if calls != 1 {
		t.Fatalf("calls in the room %d", calls)
	}

	// Starting the media call does not make the attendee the meeting host.
	if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+callID+"/end", map[string]any{"expectedVersion": load(callID).Version}, f.aliceC); st != 403 || errorCode(b) != "host_only" {
		t.Fatalf("attendee ended meeting %d %v", st, b)
	}
	version := load(callID).Version
	if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+callID+"/end", map[string]any{"expectedVersion": version}, f.ownerC); st != 200 {
		t.Fatalf("host end %d %v", st, b)
	}
	if !callPhaseTerminal(callPhase(load(callID))) {
		t.Fatal("ended call still live")
	}
	if st, ended := start(first, "audio", f.ownerC); st != 409 || errorCode(ended) != "meeting_ended" {
		t.Fatalf("meeting started after explicit host end %d %v", st, ended)
	}
	if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+callID+"/end", map[string]any{"expectedVersion": version}, f.ownerC); st != 200 {
		t.Fatalf("repeat host end %d %v", st, b)
	}
	// An organizer can explicitly configure an audio-only scheduled room,
	// and a video request by an attendee cannot upgrade it.
	audio := f.create(f.ownerC, map[string]any{"localStart": wallIn(5*time.Minute, "UTC"), "callKind": "audio"})
	st, opened := start(audio, "video", f.aliceC)
	if st != 200 || load(opened["callId"].(string)).Kind != "audio" {
		t.Fatalf("explicit audio room %d %v", st, opened)
	}
	next := load(opened["callId"].(string))
	if st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+next.ID+"/end", map[string]any{"expectedVersion": next.Version}, f.ownerC); st != 200 {
		t.Fatalf("end %d %v", st, b)
	}

	// A room call started without a meeting is reused (it keeps its kind);
	// once linked to that running occurrence, another occurrence gets 409.
	roomCall := financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/calls", map[string]any{"kind": "audio", "retryKey": "m4-room"}, f.ownerC)["id"].(string)
	linked := f.create(f.ownerC, map[string]any{"localStart": wallIn(6*time.Minute, "UTC")})
	financeOK(t, f.s, "POST", f.root+"/calls/"+roomCall+"/token", map[string]any{"deviceId": aliceDevice}, f.aliceC) // Alice is in it
	st, reused := start(linked, "video", f.aliceC)
	if st != 200 || reused["callId"] != roomCall || load(roomCall).Kind != "audio" {
		t.Fatalf("room call not reused %d %v", st, reused)
	}
	other := f.create(f.ownerC, map[string]any{"localStart": wallIn(7*time.Minute, "UTC")})
	if st, b := start(other, "video", f.aliceC); st != 409 || errorCode(b) != "room_call_busy" {
		t.Fatalf("busy room call %d %v", st, b)
	}
}
