package platform

import (
	"fmt"
	"strings"
	"time"
)

// T043 columns of the revocation matrix. The matrix target is a group or a
// DM, where no stage can be defined through the API, so openStage writes the
// definition, the session and the webinar rows; everything the actor does
// goes through the API.
func (f *matrixFixture) openStage() {
	f.t.Helper()
	now := time.Now().UTC()
	room := CommunicationVoiceRoom{ID: newID("vroom"), CompanyID: f.cid, ConversationID: f.target, Name: "Matrix stage", Kind: "audio", State: voiceRoomOpen, Generation: 1, Version: 1, CreatedBy: f.owner, CreatedAt: now, UpdatedAt: now, Stage: true, AudienceCap: 10}
	f.stage = newID("call")
	// Older than the huddle, so the room's active session stays the huddle.
	call := CommunicationCall{ID: f.stage, CompanyID: f.cid, ConversationID: f.target, CreatedBy: f.owner, RetryKey: "session:" + f.stage, Kind: "audio", Room: newID("room"), State: "active", Version: 1,
		CreatedAt: now.Add(-time.Minute).Format(time.RFC3339Nano), Phase: callPhaseConnecting, LifecycleVersion: 1, Mode: callModeVoiceRoom, VoiceRoomID: room.ID, SessionGeneration: 1, Stage: true}
	webinar := ConnectWebinar{ID: newID("webinar"), CompanyID: f.cid, ConversationID: f.target, VoiceRoomID: room.ID, Title: "Matrix webinar", StartsAt: now.Add(time.Hour), QuestionsOpen: true, State: webinarOpen, Version: 1, CreatedBy: f.owner, CreatedAt: now, UpdatedAt: now}
	for _, row := range []any{&room, &call, &webinar} {
		if e := f.s.db.Create(row).Error; e != nil {
			f.t.Fatal(e)
		}
	}
	token := financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.stage+"/token", map[string]any{"deviceId": f.device, "lifecycleReports": true, "stage": true}, f.actorC)["token"].(string)
	var e error
	if f.stageClaims, e = parseCallToken(token, testLiveKitSecret, testLiveKitKey); e != nil {
		f.t.Fatal(e)
	}
	if f.stageClaims.Video["canPublish"] != false {
		f.t.Fatalf("matrix listener may publish: %v", f.stageClaims.Video)
	}
}

// stageVerdict turns an answer into a verdict: a deny must be an access
// answer, never a conflict or a validation error.
func (f *matrixFixture) stageVerdict(surface string, st int, body string) string {
	if st == 200 {
		return probeAllow
	}
	if !in(fmt.Sprint(st), "401", "403", "404") {
		f.t.Errorf("%s denied by %d, not by access: %s", surface, st, body)
	}
	if strings.Contains(body, "Matrix webinar") || strings.Contains(body, f.owner) {
		f.t.Errorf("%s denied with room content: %s", surface, body)
	}
	return probeDeny
}

func (f *matrixFixture) stageRequest(surface, method, path string, body any) string {
	st, _, w := req(f.t, f.s, method, "/api/companies/"+f.cid+path, body, f.actorC)
	return f.stageVerdict(surface, st, w.Body.String())
}

// probeStageGrant: the listener grant follows the call_grant rule, a denied
// one is evicted, and in no row does a publishing token pass for it.
func probeStageGrant(f *matrixFixture) string {
	publishing := f.stageClaims
	publishing.Video = map[string]any{"room": f.stageClaims.Video["room"], "roomJoin": true, "canPublish": true}
	if e := f.s.authorizeCallGrant(f.t.Context(), publishing, f.cid, f.stage, true); e == nil {
		f.t.Error("a listener connected with a publishing token")
	}
	if e := f.s.authorizeCallGrant(f.t.Context(), f.stageClaims, f.cid, f.stage, false); e == nil {
		return probeAllow
	}
	if _, e := f.s.RunCallRevocations(f.t.Context()); e != nil {
		f.t.Errorf("call revocation sweep: %v", e)
	}
	if _, e := f.s.RunCallCleanup(f.t.Context()); e != nil {
		f.t.Errorf("call cleanup: %v", e)
	}
	if _, ok := f.lk.removedAt(f.stageClaims.Subject); !ok {
		f.t.Errorf("RemoveParticipant not issued for the denied stage grant")
	}
	return probeDeny
}

func probeStageJoin(f *matrixFixture) string {
	return f.stageRequest("stage_join", "POST", "/calls/"+f.stage+"/token", map[string]any{"deviceId": f.device, "lifecycleReports": true, "stage": true})
}

func probeStageView(f *matrixFixture) string {
	return f.stageRequest("stage_view", "GET", "/calls/"+f.stage+"/stage", nil)
}

func probeStageRequest(f *matrixFixture) string {
	return f.stageRequest("stage_request", "POST", "/calls/"+f.stage+"/stage", map[string]any{"action": "request"})
}

// probeStageHost: every host-only surface. The actor is never an owner or
// moderator of the room, so each must deny in every row.
func probeStageHost(f *matrixFixture) string {
	webinar := "/conversations/" + f.target + "/webinar"
	got := probeDeny
	for _, p := range []stageProbe{
		{"POST", "/calls/" + f.stage + "/stage", map[string]any{"action": "take_stage"}},
		{"POST", "/calls/" + f.stage + "/stage", map[string]any{"action": "approve", "userId": f.actor}},
		{"POST", "/calls/" + f.stage + "/stage", map[string]any{"action": "demote", "userId": f.peer}},
		{"GET", "/calls/" + f.stage + "/stage/listeners", nil},
		{"GET", webinar + "/registrations", nil},
		{"POST", webinar, map[string]any{"title": "Actor's own", "startsAt": time.Now().UTC().Add(time.Hour)}},
		{"PATCH", webinar, map[string]any{"expectedVersion": 1, "state": webinarClosed}},
		{"POST", webinar + "/questions/question", map[string]any{"state": questionApproved}},
	} {
		if f.stageRequest("stage_host "+p.method+" "+p.path, p.method, p.path, p.body) == probeAllow {
			f.t.Errorf("a member used the host surface %s %s", p.method, p.path)
			got = probeAllow
		}
	}
	return got
}

func probeWebinarRead(f *matrixFixture) string {
	return f.stageRequest("webinar_read", "GET", "/conversations/"+f.target+"/webinar", nil)
}

func probeWebinarRegister(f *matrixFixture) string {
	return f.stageRequest("webinar_register", "POST", "/conversations/"+f.target+"/webinar/registration", map[string]any{"note": ""})
}

func probeWebinarAsk(f *matrixFixture) string {
	return f.stageRequest("webinar_ask", "POST", "/conversations/"+f.target+"/webinar/questions", map[string]any{"clientKey": "matrix", "body": "Matrix question?"})
}
