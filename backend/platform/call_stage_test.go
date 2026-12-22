package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"schach.local/workspace/backend/migrations"
)

// recordingProvider is the CallParticipantProvider double.
type recordingProvider struct {
	mu      sync.Mutex
	fail    bool
	updates []providerUpdate
	// during runs inside an update, before it is recorded.
	during func()
}

type providerUpdate struct {
	identity string
	perms    CallParticipantPermissions
}

func (p *recordingProvider) UpdateParticipantPermissions(_ context.Context, _, identity string, perms CallParticipantPermissions) error {
	if p.during != nil {
		p.during()
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.fail {
		return errors.New("provider down")
	}
	p.updates = append(p.updates, providerUpdate{identity, perms})
	return nil
}
func (p *recordingProvider) RemoveParticipant(context.Context, string, string) error { return nil }

func (p *recordingProvider) last(t *testing.T) providerUpdate {
	t.Helper()
	p.mu.Lock()
	defer p.mu.Unlock()
	if len(p.updates) == 0 {
		t.Fatal("the provider received no permission update")
	}
	return p.updates[len(p.updates)-1]
}

// stageFixture is the huddle fixture's channel with its voice room as a stage:
// Alice owns the channel, Bob and Carol are members, Eve is outside it.
type stageFixture struct {
	*huddleFixture
	provider *recordingProvider
	claims   map[string]liveKitClaims
}

func newStageFixture(t *testing.T, audienceCap int) *stageFixture {
	t.Helper()
	f := &stageFixture{huddleFixture: newHuddleFixture(t, "channel"), provider: &recordingProvider{}, claims: map[string]liveKitClaims{}}
	f.s.callParticipants = f.provider
	financeOK(t, f.s, "POST", f.roomPath(), map[string]any{"name": "Town hall", "stage": true, "audienceCap": audienceCap}, f.aliceC)
	return f
}

// Check a fresh read, not just the in-memory PATCH response.
func TestStageSettingsPersistWithoutRename(t *testing.T) {
	f := newStageFixture(t, 10)
	read := func() map[string]any {
		_, b, _ := f.view(t, f.aliceC)
		return b["voiceRoom"].(map[string]any)
	}
	version := read()["version"].(float64)
	patch := func(key string, value any) map[string]any {
		financeOK(t, f.s, "PATCH", f.roomPath(), map[string]any{"expectedVersion": version, key: value}, f.aliceC)
		return read()
	}
	if room := patch("audienceCap", 9); room["audienceCap"] != float64(9) || room["version"] != version+1 {
		t.Fatalf("lost capacity change: %v", room)
	}
	version++
	if room := patch("audienceCap", 9); room["version"] != version {
		t.Fatal("identical capacity bumped the version")
	}
	if room := patch("stage", false); room["stage"] == true || room["version"] != version+1 {
		t.Fatalf("lost stage removal: %v", room)
	}
	version++
	if room := patch("stage", true); room["stage"] != true || room["version"] != version+1 {
		t.Fatalf("lost stage activation: %v", room)
	}
	version++
	patch("archived", true)
	if st, _, _ := req(t, f.s, "PATCH", f.roomPath(), map[string]any{"expectedVersion": version + 1, "audienceCap": 3}, f.aliceC); st < 400 || st >= 500 {
		t.Fatalf("unexpected archived stage status %d", st)
	}
}

func TestStageStaleCommandsDoNotTargetReplacements(t *testing.T) {
	f := newStageFixture(t, 10)
	_, view, _ := f.view(t, f.aliceC)
	original := view["voiceRoom"].(map[string]any)
	old := map[string]any{"expectedVersion": original["version"], "expectedRoomId": original["id"]}
	financeOK(t, f.s, "DELETE", f.roomPath(), old, f.aliceC)
	financeOK(t, f.s, "POST", f.roomPath(), map[string]any{"name": "New stage", "stage": true}, f.aliceC)
	if st, _, _ := req(t, f.s, "DELETE", f.roomPath(), old, f.aliceC); st != 409 {
		t.Fatalf("stale delete returned %d", st)
	}
	old["name"] = "Stale rename"
	if st, _, _ := req(t, f.s, "PATCH", f.roomPath(), old, f.aliceC); st != 409 {
		t.Fatalf("stale update returned %d", st)
	}
	first := f.webinar(t, true)
	closeFirst := map[string]any{"expectedVersion": first["version"], "expectedWebinarId": first["id"], "state": "closed"}
	financeOK(t, f.s, "PATCH", f.webinarPath(), closeFirst, f.aliceC)
	second := f.webinar(t, true)
	if st, _, _ := req(t, f.s, "PATCH", f.webinarPath(), closeFirst, f.aliceC); st != 409 {
		t.Fatalf("stale close returned %d", st)
	}
	result := financeOK(t, f.s, "GET", f.webinarPath(), nil, f.aliceC)["webinar"].(map[string]any)
	if result["id"] != second["id"] || result["state"] != "open" {
		t.Fatal("replacement webinar was changed")
	}
}

// open starts the session as Alice.
func (f *stageFixture) open(t *testing.T) string {
	t.Helper()
	st, b := f.start(t, f.aliceC, map[string]any{"stage": true})
	if st != 200 {
		t.Fatalf("start stage %d %v", st, b)
	}
	return b["call"].(map[string]any)["id"].(string)
}

// enter takes a stage token on the person's device. It returns the status and
// the body, and keeps the token's claims.
func (f *stageFixture) enter(t *testing.T, call string, c *http.Cookie, device string) (int, map[string]any) {
	t.Helper()
	st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+call+"/token", map[string]any{"deviceId": device, "lifecycleReports": true, "stage": true}, c)
	if st == 200 {
		claims, e := parseCallToken(b["token"].(string), testLiveKitSecret, testLiveKitKey)
		if e != nil {
			t.Fatal(e)
		}
		f.claims[device] = claims
		f.reservations[call+device] = b["participant"].(map[string]any)["reservationId"].(string)
	}
	return st, b
}

func (f *stageFixture) mustEnter(t *testing.T, call string, c *http.Cookie, device string) liveKitClaims {
	t.Helper()
	if st, b := f.enter(t, call, c, device); st != 200 {
		t.Fatalf("enter stage %d %v", st, b)
	}
	f.report(t, call, c, device, "media_active")
	return f.claims[device]
}

func (f *stageFixture) act(t *testing.T, call string, c *http.Cookie, action, user string) (int, map[string]any) {
	t.Helper()
	body := map[string]any{"action": action}
	if user != "" {
		body["userId"] = user
	}
	st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+call+"/stage", body, c)
	return st, b
}

func (f *stageFixture) mustAct(t *testing.T, call string, c *http.Cookie, action, user string, changed bool) map[string]any {
	t.Helper()
	st, b := f.act(t, call, c, action, user)
	if st != 200 || b["changed"] != changed {
		t.Fatalf("%s: %d %v, want 200 changed=%v", action, st, b, changed)
	}
	return b["stage"].(map[string]any)
}

func (f *stageFixture) stage(t *testing.T, call string, c *http.Cookie) map[string]any {
	t.Helper()
	return financeOK(t, f.s, "GET", f.root+"/calls/"+call+"/stage", nil, c)["stage"].(map[string]any)
}

func (f *stageFixture) drain(t *testing.T) {
	t.Helper()
	if _, e := f.s.RunMeetingProviderOps(t.Context()); e != nil {
		t.Fatal(e)
	}
}

// connects asks the transport gateway's check with the claims, as a new
// connection (joining) or a live one.
func (f *stageFixture) connects(t *testing.T, call string, claims liveKitClaims, joining bool) bool {
	t.Helper()
	return f.s.authorizeCallGrant(t.Context(), claims, f.cid, call, joining) == nil
}

func stageUsers(view map[string]any, key string) []string {
	out := []string{}
	for _, raw := range asList(view[key]) {
		out = append(out, raw.(map[string]any)["userId"].(string))
	}
	return out
}

func stageSourceCount(v any) int { return len(asList(v)) }

// QA-043-01 / E022: listeners join subscribe-only, one asks to speak, the
// moderator promotes and then demotes. Client state (the view), server state
// (the token, the row) and the provider permission agree at every step.
func TestStagePromoteThenDemoteChangesAudioRights(t *testing.T) {
	f := newStageFixture(t, 10)
	call := f.open(t)
	if c := f.load(t, call); !c.Stage || c.Mode != callModeVoiceRoom {
		t.Fatalf("stage call %+v", c)
	}
	// The moderator joins as a speaker, Bob and Carol as listeners.
	if claims := f.mustEnter(t, call, f.aliceC, f.aliceD); claims.Video["canPublish"] != true || stageSourceCount(claims.Video["canPublishSources"]) == 0 {
		t.Fatalf("moderator token %v", claims.Video)
	}
	bob := f.mustEnter(t, call, f.bobC, f.bobD)
	if bob.Video["canPublish"] != false || bob.Video["canSubscribe"] != true || stageSourceCount(bob.Video["canPublishSources"]) != 0 {
		t.Fatalf("a listener's token must not publish: %v", bob.Video)
	}
	f.mustEnter(t, call, f.carolC, f.carolD)
	// Bob raises a hand: only the moderators and Bob are woken, and only the
	// moderator sees the queue.
	before := f.eventCount(t, eventCallSessionChanged, call)
	f.mustAct(t, call, f.bobC, "request", "", true)
	f.mustAct(t, call, f.bobC, "request", "", false)
	if f.eventCount(t, eventCallSessionChanged, call) != before {
		t.Fatal("a raised hand must not reload the whole room")
	}
	var audience []string
	f.s.db.Table("communication_audiences ca").Joins("JOIN communication_events e ON e.id=ca.event_id").Where("e.kind=? AND e.call_id=?", eventCallStageChanged, call).Pluck("ca.user_id", &audience)
	if !sameUsers(audience, f.alice, f.bob) {
		t.Fatalf("request audience %v", audience)
	}
	if got := stageUsers(f.stage(t, call, f.aliceC), "requests"); !sameUsers(got, f.bob) {
		t.Fatalf("queue %v", got)
	}
	if carol := f.stage(t, call, f.carolC); carol["requests"] != nil || carol["listeners"] != nil || carol["audience"] != float64(2) {
		t.Fatalf("a listener must not see who asked or who listens: %v", carol)
	}
	// Promote: the provider gets publish rights for Bob's live connection.
	f.mustAct(t, call, f.aliceC, "approve", f.bob, true)
	if me := f.stage(t, call, f.bobC)["me"].(map[string]any); me["role"] != stageSpeaker || me["applied"] != false {
		t.Fatalf("before the provider confirmed: %v", me)
	}
	f.drain(t)
	if u := f.provider.last(t); u.identity != bob.Subject || !u.perms.CanPublish || !u.perms.CanSubscribe || len(u.perms.CanPublishSources) == 0 || u.perms.CanPublishData {
		t.Fatalf("promotion at the provider %+v", u)
	}
	if me := f.stage(t, call, f.bobC)["me"].(map[string]any); me["applied"] != true {
		t.Fatalf("after the provider confirmed: %v", me)
	}
	speaking := f.mustEnter(t, call, f.bobC, f.bobD)
	if speaking.Video["canPublish"] != true || !f.connects(t, call, speaking, true) {
		t.Fatalf("a speaker's token must publish: %v", speaking.Video)
	}
	if got := stageUsers(f.stage(t, call, f.carolC), "speakers"); !sameUsers(got, f.alice, f.bob) {
		t.Fatalf("speakers %v", got)
	}
	// Demote: token, gateway and provider follow in the same commit.
	f.mustAct(t, call, f.aliceC, "demote", f.bob, true)
	if f.connects(t, call, speaking, true) {
		t.Fatal("the speaker token still connects after the demotion")
	}
	f.drain(t)
	if u := f.provider.last(t); u.identity != speaking.Subject || u.perms.CanPublish || len(u.perms.CanPublishSources) != 0 || !u.perms.CanSubscribe {
		t.Fatalf("demotion at the provider %+v", u)
	}
	if !f.connects(t, call, speaking, false) {
		t.Fatal("a demoted speaker keeps listening once the provider confirmed")
	}
	if again := f.mustEnter(t, call, f.bobC, f.bobD); again.Video["canPublish"] != false || !f.connects(t, call, again, true) {
		t.Fatalf("after the demotion the token listens only: %v", again.Video)
	}
	for _, action := range []string{"connect_stage_request", "connect_stage_approve", "connect_stage_demote"} {
		if len(connectAudits(t, f.s, f.cid, action)) != 1 {
			t.Fatalf("audit %s missing", action)
		}
	}
}

// T043.01: nobody is unmuted or put on stage by someone else.
func TestStageNeedsThePersonsOwnConsent(t *testing.T) {
	f := newStageFixture(t, 10)
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	f.mustEnter(t, call, f.bobC, f.bobD)
	if st, b := f.act(t, call, f.aliceC, "approve", f.bob); st != 409 || errorCode(b) != "stage_no_request" {
		t.Fatalf("approve without a request %d %v", st, b)
	}
	for _, action := range []string{"unmute", "mute", "promote", ""} {
		if st, _ := f.act(t, call, f.aliceC, action, f.bob); st != 422 {
			t.Fatalf("%q must not exist: %d", action, st)
		}
	}
	f.mustAct(t, call, f.aliceC, "invite", f.bob, true)
	if me := f.stage(t, call, f.bobC)["me"].(map[string]any); me["role"] != stageListener || me["request"] != stageInvited {
		t.Fatalf("an invitation alone changes no right: %v", me)
	}
	f.drain(t)
	if len(f.provider.updates) != 0 {
		t.Fatal("an invitation reached the provider")
	}
	f.mustAct(t, call, f.bobC, "decline_invite", "", true)
	if st, b := f.act(t, call, f.bobC, "accept_invite", ""); st != 409 {
		t.Fatalf("accept after declining %d %v", st, b)
	}
	f.mustAct(t, call, f.aliceC, "invite", f.bob, true)
	f.mustAct(t, call, f.aliceC, "withdraw_invite", f.bob, true)
	f.mustAct(t, call, f.aliceC, "invite", f.bob, true)
	f.mustAct(t, call, f.bobC, "accept_invite", "", true)
	f.mustAct(t, call, f.bobC, "step_down", "", true)
	if me := f.stage(t, call, f.bobC)["me"].(map[string]any); me["role"] != stageListener {
		t.Fatalf("after stepping down %v", me)
	}
	// Decline leaves the role alone; a new request waits a few seconds.
	f.mustAct(t, call, f.bobC, "request", "", true)
	f.mustAct(t, call, f.aliceC, "decline", f.bob, true)
	if st, b := f.act(t, call, f.bobC, "request", ""); st != 429 {
		t.Fatalf("request again at once %d %v", st, b)
	}
	// The moderator steps down and takes the stage back with their own click.
	f.mustAct(t, call, f.aliceC, "step_down", "", true)
	f.mustAct(t, call, f.aliceC, "take_stage", "", true)
}

// T043.02: who may decide. Listeners moderate nothing, outsiders get the
// room's 404, a moderator does not demote an owner and a stale decision is a
// conflict.
func TestStageModerationAuthority(t *testing.T) {
	f := newStageFixture(t, 10)
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	f.mustEnter(t, call, f.bobC, f.bobD)
	f.mustEnter(t, call, f.carolC, f.carolD)
	f.mustAct(t, call, f.bobC, "request", "", true)
	for _, action := range []string{"approve", "decline", "invite", "withdraw_invite", "demote"} {
		if st, _ := f.act(t, call, f.carolC, action, f.bob); st != 403 {
			t.Fatalf("a listener may %s: %d", action, st)
		}
	}
	if st, _ := f.act(t, call, f.bobC, "take_stage", ""); st != 403 {
		t.Fatalf("a listener took the stage: %d", st)
	}
	if st, _ := f.act(t, call, f.eveC, "request", ""); st != 404 {
		t.Fatalf("an outsider got %d", st)
	}
	if st, _, w := req(t, f.s, "GET", f.root+"/calls/"+call+"/stage", nil, f.eveC); st != 404 || strings.Contains(w.Body.String(), f.alice) {
		t.Fatalf("an outsider read the stage: %d %s", st, w.Body.String())
	}
	if st, _ := f.act(t, call, f.aliceC, "invite", f.eve); st != 409 {
		t.Fatalf("inviting someone outside the stage %d", st)
	}
	st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+call+"/stage", map[string]any{"action": "approve", "userId": f.bob, "expectedRevision": 99}, f.aliceC)
	if st != 409 || errorCode(b) != "version_conflict" {
		t.Fatalf("stale revision %d %v", st, b)
	}
	f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.conv, f.carol).Update("role", "moderator")
	if st, _ := f.act(t, call, f.carolC, "demote", f.alice); st != 403 {
		t.Fatalf("a moderator demoted the owner: %d", st)
	}
	f.mustAct(t, call, f.carolC, "approve", f.bob, true)
	// An ordinary voice room has no stage surface.
	if st, _, _ := req(t, f.s, "GET", f.root+"/calls/missing/stage", nil, f.aliceC); st != 404 {
		t.Fatalf("unknown call %d", st)
	}
}

// QA-043-02: a listener who bypasses the UI. A signed token that claims
// publishing is refused unless the person speaks now, and a demotion the
// provider never confirms ends the connection instead of leaving it open.
func TestStageListenerCannotPublishWithAnyToken(t *testing.T) {
	f := newStageFixture(t, 10)
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	listener := f.mustEnter(t, call, f.bobC, f.bobD)
	for _, publish := range []any{true, nil} {
		forged := listener
		forged.Video = map[string]any{"room": listener.Video["room"], "roomJoin": true, "canSubscribe": true}
		if publish != nil {
			forged.Video["canPublish"] = publish
		}
		if f.connects(t, call, forged, true) {
			t.Fatalf("a listener connected with canPublish=%v", publish)
		}
	}
	if !f.connects(t, call, listener, true) {
		t.Fatal("the listener's own token must connect")
	}
	f.mustAct(t, call, f.bobC, "request", "", true)
	f.mustAct(t, call, f.aliceC, "approve", f.bob, true)
	f.drain(t)
	// An old client stays connected with the grant it has; the provider is
	// down when the moderator demotes.
	f.provider.fail = true
	f.mustAct(t, call, f.aliceC, "demote", f.bob, true)
	if _, e := f.s.RunMeetingProviderOps(t.Context()); e == nil {
		t.Fatal("the failing provider must be reported")
	}
	if !f.connects(t, call, listener, false) {
		t.Fatal("the demotion gets a short time to apply")
	}
	f.s.db.Model(&ConnectStageParticipant{}).Where("call_id=? AND user_id=?", call, f.bob).Update("unconfirmed_since", time.Now().UTC().Add(-stageDemotionGrace-time.Second))
	if f.connects(t, call, listener, false) {
		t.Fatal("an unconfirmed demotion left the transport open")
	}
	if _, e := f.s.RunCallRevocations(t.Context()); e != nil {
		t.Fatal(e)
	}
	var removals int64
	f.s.db.Model(&CommunicationCallJob{}).Where("call_id=? AND operation=? AND identity=?", call, "RemoveParticipant", listener.Subject).Count(&removals)
	if removals != 1 {
		t.Fatalf("the participant is not removed: %d", removals)
	}
}

// The T039 seam: a newer revision queued while an older one is in flight is
// applied next, so the last word at the provider is always the newest role.
func TestStageProviderPermissionIsFencedByRevision(t *testing.T) {
	f := newStageFixture(t, 10)
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	f.mustEnter(t, call, f.bobC, f.bobD)
	f.mustAct(t, call, f.bobC, "request", "", true)
	f.mustAct(t, call, f.aliceC, "approve", f.bob, true)
	f.provider.during = func() {
		f.provider.during = nil
		f.mustAct(t, call, f.aliceC, "demote", f.bob, true)
		f.drain(t) // another worker: the row is still leased
	}
	f.drain(t)
	f.drain(t)
	if u := f.provider.last(t); u.perms.CanPublish {
		t.Fatalf("the promotion landed last: %+v", f.provider.updates)
	}
	if n := len(f.provider.updates); n != 2 {
		t.Fatalf("%d provider updates, want the promotion then the demotion", n)
	}
}

// The LiveKit side of the seam: RoomService UpdateParticipant with the
// permission of the role, for the one room and identity.
func TestStageLiveKitUpdateParticipantRequest(t *testing.T) {
	f := newStageFixture(t, 10)
	f.s.callParticipants = nil
	var got []map[string]any
	lk := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		body["path"] = r.URL.Path
		got = append(got, body)
		_, _ = w.Write([]byte("{}"))
	}))
	defer lk.Close()
	f.s.opts.LiveKitURL = lk.URL
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	f.mustAct(t, call, f.aliceC, "step_down", "", true)
	f.drain(t)
	if len(got) != 1 {
		t.Fatalf("provider calls %v", got)
	}
	permission := got[0]["permission"].(map[string]any)
	if got[0]["path"] != "/twirp/livekit.RoomService/UpdateParticipant" || got[0]["room"] != f.load(t, call).Room || got[0]["identity"] != f.claims[f.aliceD].Subject ||
		permission["canPublish"] != false || permission["canSubscribe"] != true || len(permission["canPublishSources"].([]any)) != 0 {
		t.Fatalf("UpdateParticipant body %v", got[0])
	}
}

// Older builds are refused before anything is reserved; they never hold a
// grant on a stage, so never as a speaker.
func TestStageRefusesClientsWithoutStageSupport(t *testing.T) {
	f := newStageFixture(t, 10)
	for _, c := range []*http.Cookie{f.aliceC, f.bobC} {
		if st, b := f.start(t, c, map[string]any{"kind": "audio"}); st != 409 || errorCode(b) != "stage_client_unsupported" {
			t.Fatalf("old client starts a stage %d %v", st, b)
		}
	}
	call := f.open(t)
	for _, path := range []string{"/answer", "/token"} {
		st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+call+path, map[string]any{"deviceId": f.aliceD, "lifecycleReports": true}, f.aliceC)
		if st != 409 || errorCode(b) != "stage_client_unsupported" {
			t.Fatalf("%s from an old client %d %v", path, st, b)
		}
	}
	if st, b := f.start(t, f.bobC, nil); st != 409 {
		t.Fatalf("old client joins a running stage %d %v", st, b)
	}
	var grants, seats int64
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=?", call).Count(&grants)
	f.s.db.Model(&CommunicationCallParticipant{}).Where("call_id=?", call).Count(&seats)
	if grants != 0 || seats != 0 {
		t.Fatalf("a refused client holds %d grants, %d seats", grants, seats)
	}
}

// A member waits for a moderator to start; the switch is fixed while a session
// runs; a speaker who loses the room and returns is a listener.
func TestStageStartSwitchAndAccessLoss(t *testing.T) {
	f := newStageFixture(t, 10)
	if st, b := f.start(t, f.bobC, map[string]any{"stage": true}); st != 409 || errorCode(b) != "stage_not_started" {
		t.Fatalf("a member starts the stage %d %v", st, b)
	}
	if _, b, _ := f.view(t, f.bobC); b["canJoin"] != false {
		t.Fatalf("canJoin before the start %v", b)
	}
	call := f.open(t)
	if _, b, _ := f.view(t, f.bobC); b["canJoin"] != true {
		t.Fatalf("canJoin after the start %v", b)
	}
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	f.mustEnter(t, call, f.bobC, f.bobD)
	f.mustEnter(t, call, f.carolC, f.carolD)
	if _, b, users := f.view(t, f.bobC); !sameUsers(users, f.alice, f.bob) || b["session"].(map[string]any)["occupied"] != float64(3) {
		t.Fatalf("roster %v %v", users, b)
	}
	version := func() float64 {
		_, b, _ := f.view(t, f.aliceC)
		return b["voiceRoom"].(map[string]any)["version"].(float64)
	}
	if st, b, _ := req(t, f.s, "PATCH", f.roomPath(), map[string]any{"expectedVersion": version(), "stage": false}, f.aliceC); st != 409 || errorCode(b) != "stage_session_active" {
		t.Fatalf("switch during a session %d %v", st, b)
	}
	for _, n := range []int{0, maxStageAudienceCap + 1} {
		if st, _, _ := req(t, f.s, "PATCH", f.roomPath(), map[string]any{"expectedVersion": version(), "audienceCap": n}, f.aliceC); st != 422 {
			t.Fatalf("cap %d accepted: %d", n, st)
		}
	}
	f.mustAct(t, call, f.bobC, "request", "", true)
	f.mustAct(t, call, f.aliceC, "approve", f.bob, true)
	member := func(active bool) {
		var c Conversation
		f.s.db.First(&c, "id=?", f.conv)
		financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/members", map[string]any{"expectedVersion": c.Version, "userId": f.bob, "role": "member", "active": active}, f.aliceC)
	}
	member(false)
	if st, _ := f.act(t, call, f.bobC, "step_down", ""); st != 404 {
		t.Fatalf("removed speaker acts: %d", st)
	}
	member(true)
	if claims := f.mustEnter(t, call, f.bobC, f.bobD); claims.Video["canPublish"] != false {
		t.Fatalf("a re-added speaker kept the role: %v", claims.Video)
	}
}

// Found by the stage_audience load run: the revocation sweep lists active
// grants, and a token refresh on the same device may supersede one before the
// sweep reaches it. The superseded grant is denied, but its person did not
// lose access: the fresh reservation and grant must survive.
func TestRevocationSweepKeepsASeatWhoseGrantWasRefreshed(t *testing.T) {
	f := newStageFixture(t, 10)
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	f.mustEnter(t, call, f.bobC, f.bobD)
	var listed CommunicationCallGrant
	if e := f.s.db.First(&listed, "call_id=? AND user_id=? AND active=?", call, f.bob, true).Error; e != nil {
		t.Fatal(e)
	}
	fresh := f.mustEnter(t, call, f.bobC, f.bobD) // the refresh
	revoked, e := f.s.revokeCallGrantIfDenied(t.Context(), listed)
	if e != nil || revoked {
		t.Fatalf("a superseded grant counted as revoked: %v %v", revoked, e)
	}
	if me := f.stage(t, call, f.bobC)["me"].(map[string]any); me["joined"] != true {
		t.Fatalf("the sweep took the seat of a person who still has access: %v", me)
	}
	if !f.connects(t, call, fresh, false) {
		t.Fatal("the refreshed grant no longer connects")
	}
}

// crowd adds n people to the channel, each with a device.
func (f *stageFixture) crowd(t *testing.T, n int) ([]*http.Cookie, []string) {
	t.Helper()
	cookies, devices := []*http.Cookie{}, []string{}
	for i := 0; i < n; i++ {
		email := fmt.Sprintf("crowd%d@example.com", i)
		id := addPerson(t, f.s, f.aliceC, f.cid, email, "member")
		c := login(t, f.s, email)
		var conv Conversation
		f.s.db.First(&conv, "id=?", f.conv)
		financeOK(t, f.s, "POST", f.root+"/conversations/"+f.conv+"/members", map[string]any{"expectedVersion": conv.Version, "userId": id, "role": "member", "active": true}, f.aliceC)
		cookies = append(cookies, c)
		devices = append(devices, financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": email}, c)["id"].(string))
	}
	return cookies, devices
}

// T043.03: concurrent joins never pass the audience cap, a seated listener
// keeps the seat on a token refresh, and a leave frees one.
func TestStageAudienceCapIsAtomic(t *testing.T) {
	const seats, people = 3, 8
	f := newStageFixture(t, seats)
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	cookies, devices := f.crowd(t, people)
	codes := make([]int, people)
	bodies := make([]map[string]any, people)
	var wg sync.WaitGroup
	for i := range cookies {
		wg.Add(1)
		go func() {
			defer wg.Done()
			// A busy room answers 503; a client asks again.
			for codes[i] = 503; codes[i] == 503; {
				codes[i], bodies[i], _ = req(t, f.s, "POST", f.root+"/calls/"+call+"/token", map[string]any{"deviceId": devices[i], "lifecycleReports": true, "stage": true}, cookies[i])
			}
		}()
	}
	wg.Wait()
	seated, full := []int{}, 0
	for i, code := range codes {
		switch {
		case code == 200:
			seated = append(seated, i)
		case code == 409 && errorCode(bodies[i]) == "stage_full":
			full++
		default:
			t.Fatalf("join %d: %d %v", i, code, bodies[i])
		}
	}
	if len(seated) != seats || full != people-seats {
		t.Fatalf("%d seated, %d refused; the cap is %d", len(seated), full, seats)
	}
	var grants int64
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND active=?", call, true).Count(&grants)
	if grants != seats+1 {
		t.Fatalf("%d active grants", grants)
	}
	f.mustEnter(t, call, cookies[seated[0]], devices[seated[0]])
	if st, _ := f.enter(t, call, f.bobC, f.bobD); st != 409 {
		t.Fatalf("over the cap: %d", st)
	}
	f.report(t, call, cookies[seated[0]], devices[seated[0]], "left")
	f.mustEnter(t, call, f.bobC, f.bobD)
}

// T018 / T020 style cross-tenant probes: another company's member reaches no
// stage or webinar surface under either company path.
func TestStageAndWebinarCrossTenant(t *testing.T) {
	f := newStageFixture(t, 10)
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	f.webinar(t, true)
	st, other, w := req(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.aliceC)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	foreign := other["id"].(string)
	addPerson(t, f.s, f.aliceC, foreign, "mallory@example.com", "admin")
	mallory := login(t, f.s, "mallory@example.com")
	for _, p := range stageProbes(f.conv, call, f.alice) {
		for _, cid := range []string{f.cid, foreign} {
			if st, _, w := req(t, f.s, p.method, "/api/companies/"+cid+p.path, p.body, mallory); st != 404 {
				t.Errorf("%s %s under %s: %d %s", p.method, p.path, cid, st, w.Body.String())
			}
		}
	}
}

// Migration 95: mirrored byte for byte; on PostgreSQL its checks on existing
// tables are NOT VALID until the online runner validates them, and
// down/up/down/up round-trips. Down ends a live stage and archives its room.
func TestMigration95StageWebinarDownUp(t *testing.T) {
	for _, name := range []string{"95_connect_stage_webinar.up.sql", "95_connect_stage_webinar.down.sql"} {
		a, e := os.ReadFile("../migrations/" + name)
		if e != nil {
			t.Fatal(e)
		}
		b, e := os.ReadFile("../../encore/api/migrations/" + name)
		if e != nil || !bytes.Equal(a, b) {
			t.Fatal("migration 95 mirror differs", name, e)
		}
	}
	registered := map[string]bool{}
	for _, c := range migrations.OnlineConstraints {
		registered[c.Name] = c.Version == 95 || registered[c.Name]
	}
	checks := []string{"communication_voice_rooms_stage_check", "communication_calls_stage_check"}
	for _, name := range checks {
		if !registered[name] {
			t.Fatal("not registered for online validation", name)
		}
	}
	if os.Getenv("TEST_DATABASE_URL") == "" {
		return
	}
	f := newStageFixture(t, 5)
	validated := func() int64 {
		var n int64
		if e := f.s.db.Raw("SELECT count(*) FROM pg_constraint WHERE conname IN ? AND connamespace=current_schema()::regnamespace AND convalidated", checks).Scan(&n).Error; e != nil {
			t.Fatal(e)
		}
		return n
	}
	if validated() != 0 {
		t.Fatal("the checks must start NOT VALID")
	}
	call := f.open(t)
	f.mustEnter(t, call, f.aliceC, f.aliceD)
	f.webinar(t, true)
	down, _ := os.ReadFile("../migrations/95_connect_stage_webinar.down.sql")
	up, _ := os.ReadFile("../migrations/95_connect_stage_webinar.up.sql")
	if e := f.s.db.Exec(string(down)).Error; e != nil {
		t.Fatal(e)
	}
	var state, room string
	var active int64
	f.s.db.Raw("SELECT state FROM communication_calls WHERE id=?", call).Scan(&state)
	f.s.db.Raw("SELECT state FROM communication_voice_rooms WHERE conversation_id=?", f.conv).Scan(&room)
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND active=?", call, true).Count(&active)
	if state != "ended" || active != 0 || room != voiceRoomArchived {
		t.Fatal("down must end live stages and archive their rooms", state, active, room)
	}
	if e := f.s.db.Exec(string(up)).Error; e != nil {
		t.Fatal(e)
	}
	for _, bad := range []string{
		"UPDATE communication_voice_rooms SET audience_cap=1001",
		"UPDATE communication_voice_rooms SET stage=true, audience_cap=0",
		"UPDATE communication_calls SET stage=true, mode='', voice_room_id=''",
	} {
		if e := f.s.db.Exec(bad).Error; e == nil {
			t.Fatal("accepted:", bad)
		}
	}
	if e := f.s.db.Exec(string(down)).Error; e != nil {
		t.Fatal(e)
	}
	if e := f.s.db.Exec(string(up)).Error; e != nil {
		t.Fatal(e)
	}
	if _, e := migrations.ApplyOnline(context.Background(), f.s.db); e != nil {
		t.Fatal("online validation", e)
	}
	if validated() != 2 {
		t.Fatal("the checks were not validated online")
	}
}
