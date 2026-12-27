package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T039: host roles and moderation.

// fakeParticipantProvider records the provider seam's calls.
type fakeParticipantProvider struct {
	mu   sync.Mutex
	ops  []fakeProviderCall
	fail atomic.Bool
	// during, when set, runs inside an apply (an operation in flight).
	during func(identity string)
}

type fakeProviderCall struct {
	op, call, identity string
	sources            []string
	at                 time.Time
}

func (p *fakeParticipantProvider) UpdateParticipantPermissions(_ context.Context, callID, identity string, perms CallParticipantPermissions) error {
	if p.fail.Load() {
		return errors.New("provider down")
	}
	if p.during != nil {
		p.during(identity)
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if perms.CanPublish != (len(perms.CanPublishSources) > 0) || !perms.CanSubscribe || perms.CanPublishData {
		return errors.New("inconsistent permissions")
	}
	p.ops = append(p.ops, fakeProviderCall{op: "update", call: callID, identity: identity, sources: append([]string{}, perms.CanPublishSources...), at: time.Now()})
	return nil
}

func (p *fakeParticipantProvider) RemoveParticipant(_ context.Context, callID, identity string) error {
	if p.fail.Load() {
		return errors.New("provider down")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.ops = append(p.ops, fakeProviderCall{op: "remove", call: callID, identity: identity, at: time.Now()})
	return nil
}

// last returns the newest call for identity ("" op when none).
func (p *fakeParticipantProvider) last(identity string) fakeProviderCall {
	p.mu.Lock()
	defer p.mu.Unlock()
	for i := len(p.ops) - 1; i >= 0; i-- {
		if p.ops[i].identity == identity {
			return p.ops[i]
		}
	}
	return fakeProviderCall{}
}

func (p *fakeParticipantProvider) count() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return len(p.ops)
}

type moderationFixture struct {
	*guestFixture
	provider *fakeParticipantProvider
	call     string
	devices  map[*http.Cookie]string
}

// newModerationFixture: the T037 guest fixture (owner organizes a video
// meeting starting in five minutes, Alice and Bob invited, Peer a room member
// who is not invited) with its call running and the provider seam faked.
func newModerationFixture(t *testing.T) *moderationFixture {
	t.Helper()
	f := &moderationFixture{guestFixture: newGuestFixture(t), provider: &fakeParticipantProvider{}, devices: map[*http.Cookie]string{}}
	f.s.callParticipants = f.provider
	f.call = f.startCall()
	return f
}

func (f *moderationFixture) path() string {
	return f.root + "/meetings/" + f.meeting + "/occurrences/" + f.occurrence + "/moderation"
}

func (f *moderationFixture) moderate(c *http.Cookie, action string, extra map[string]any) (int, map[string]any) {
	f.t.Helper()
	body := map[string]any{"action": action}
	for k, v := range extra {
		body[k] = v
	}
	st, b, _ := req(f.t, f.s, "POST", f.path(), body, c)
	return st, b
}

func (f *moderationFixture) must(c *http.Cookie, action string, extra map[string]any) map[string]any {
	f.t.Helper()
	st, b := f.moderate(c, action, extra)
	if st != 200 {
		f.t.Fatalf("%s: %d %v", action, st, b)
	}
	return b
}

func member(id string) map[string]any { return map[string]any{"targetKind": "member", "targetId": id} }
func guestTarget(id string) map[string]any {
	return map[string]any{"targetKind": "guest", "targetId": id}
}

func (f *moderationFixture) state(c *http.Cookie) map[string]any {
	f.t.Helper()
	return financeOK(f.t, f.s, "GET", f.path(), nil, c)
}

// join issues a call grant and records the connect as the gateway does
// (TestMeetingGatewayRecordsPresenceAndRequeuesPermissions runs the real one).
func (f *moderationFixture) join(c *http.Cookie) liveKitClaims {
	f.t.Helper()
	st, claims, b := f.token(c)
	if st != 200 {
		f.t.Fatalf("join %d %v", st, b)
	}
	var grant CommunicationCallGrant
	if e := f.s.db.First(&grant, "identity=?", claims.Subject).Error; e != nil {
		f.t.Fatal(e)
	}
	if e := requeueCallPermission(f.s.db, claims, grant, time.Now().UTC()); e != nil {
		f.t.Fatal(e)
	}
	if e := meetingPresent(f.s.db, f.cid, f.call, grant.UserID, time.Now().UTC()); e != nil {
		f.t.Fatal(e)
	}
	return claims
}

// token issues a member call grant on the meeting call and returns its
// status, claims and body.
func (f *moderationFixture) token(c *http.Cookie) (int, liveKitClaims, map[string]any) {
	f.t.Helper()
	device, known := f.devices[c]
	if !known {
		device = financeOK(f.t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Moderation"}, c)["id"].(string)
		f.devices[c] = device
	}
	st, b, _ := req(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/token", map[string]any{"deviceId": device}, c)
	if st != 200 {
		return st, liveKitClaims{}, b
	}
	claims, e := parseCallToken(b["token"].(string), testLiveKitSecret, testLiveKitKey)
	if e != nil {
		f.t.Fatal(e)
	}
	return st, claims, b
}

// letIn asks to enter the occurrence as c (T038 lobby) and, when the person
// waits, has host admit them: people who are not invited wait in the lobby
// since the T038 merge.
func (f *moderationFixture) letIn(c, host *http.Cookie) {
	f.t.Helper()
	view := financeOK(f.t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/lobby/join", map[string]any{"occurrenceId": f.occurrence}, c)
	you := view["you"].(map[string]any)
	if you["state"] != "waiting" {
		return
	}
	financeOK(f.t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/lobby/"+you["entryId"].(string)+"/admit", map[string]any{"expectedVersion": num(you["version"])}, host)
}

// boundAgo makes the running call look started, and bound to the
// occurrence, d ago (meetingHostAway counts from the later of the two).
func (f *moderationFixture) boundAgo(d time.Duration) {
	f.t.Helper()
	at := time.Now().UTC().Add(-d)
	if e := f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Update("created_at", at.Format(time.RFC3339Nano)).Error; e != nil {
		f.t.Fatal(e)
	}
	if e := f.s.db.Model(&ConnectMeetingLobby{}).Where("occurrence_id=?", f.occurrence).Update("bound_at", at).Error; e != nil {
		f.t.Fatal(e)
	}
}

func sourcesOf(claims liveKitClaims) []string {
	out := []string{}
	if list, ok := claims.Video["canPublishSources"].([]any); ok {
		for _, s := range list {
			out = append(out, s.(string))
		}
	}
	return out
}

func (f *moderationFixture) runProvider() {
	f.t.Helper()
	if _, e := f.s.RunMeetingProviderOps(f.t.Context()); e != nil && !f.provider.fail.Load() {
		f.t.Fatal(e)
	}
}

func moderationParticipantOf(b map[string]any, id string) map[string]any {
	view := b
	if m, ok := b["moderation"].(map[string]any); ok {
		view = m
	}
	for _, raw := range asList(view["participants"]) {
		if p := raw.(map[string]any); p["id"] == id {
			return p
		}
	}
	return nil
}

func meOf(b map[string]any) map[string]any {
	view := b
	if m, ok := b["moderation"].(map[string]any); ok {
		view = m
	}
	return view["me"].(map[string]any)
}

// T039.01: roles per occurrence. The organizer hosts by default; only the
// host promotes and demotes co-hosts; a co-host moderates but cannot act on
// the host, change roles or end the meeting for all; guests are never
// promoted; recording is host-only; outsiders get nothing.
func TestMeetingModerationRolesAndAuthority(t *testing.T) {
	f := newModerationFixture(t)
	owner := f.state(f.ownerC)
	if owner["hostId"] != f.owner || meOf(owner)["role"] != "host" || meOf(owner)["canEndForAll"] != true || meOf(owner)["canRecord"] != true {
		t.Fatalf("organizer view %v", owner)
	}
	alice := f.state(f.aliceC)
	if me := meOf(alice); me["role"] != "participant" || me["canModerate"] != false || me["canRecord"] != false || me["canManageRoles"] != false {
		t.Fatalf("participant view %v", me)
	}
	// A participant reaches no host action (QA-039-02).
	for _, action := range []string{"mute", "remove", "stop_share", "request_unmute"} {
		if st, b := f.moderate(f.aliceC, action, member(f.bob)); st != 403 || errorCode(b) != "moderator_only" {
			t.Fatalf("participant %s: %d %v", action, st, b)
		}
	}
	for _, action := range []string{"end_for_all", "promote_cohost", "transfer_host"} {
		if st, b := f.moderate(f.aliceC, action, member(f.bob)); st != 403 || errorCode(b) != "host_only" {
			t.Fatalf("participant %s: %d %v", action, st, b)
		}
	}
	if st, b := f.moderate(f.aliceC, "lock", map[string]any{"locked": true}); st != 403 {
		t.Fatalf("participant lock: %d %v", st, b)
	}
	// The host promotes Alice (idempotent).
	f.join(f.aliceC)
	promoted := f.must(f.ownerC, "promote_cohost", member(f.alice))
	if promoted["changed"] != true || moderationParticipantOf(promoted, f.alice)["role"] != "cohost" {
		t.Fatalf("promote %v", promoted)
	}
	if again := f.must(f.ownerC, "promote_cohost", member(f.alice)); again["changed"] != false {
		t.Fatalf("second promote changed: %v", again)
	}
	if n := len(connectAudits(t, f.s, f.cid, "connect_meeting_cohost_promoted")); n != 1 {
		t.Fatalf("promotion audits %d", n)
	}
	if me := meOf(f.state(f.aliceC)); me["role"] != "cohost" || me["canModerate"] != true || me["canEndForAll"] != false || me["canManageRoles"] != false || me["canRecord"] != false {
		t.Fatalf("co-host view %v", me)
	}
	// The co-host moderates participants...
	if b := f.must(f.aliceC, "mute", member(f.bob)); b["changed"] != true || moderationParticipantOf(b, f.bob)["audioMuted"] != true {
		t.Fatalf("co-host mute %v", b)
	}
	f.must(f.aliceC, "lock", map[string]any{"locked": true})
	f.must(f.aliceC, "lock", map[string]any{"locked": false})
	// ...but never the host, roles or the meeting's end.
	for _, action := range []string{"mute", "remove", "stop_video", "request_unmute"} {
		if st, b := f.moderate(f.aliceC, action, member(f.owner)); st != 403 || errorCode(b) != "target_is_host" {
			t.Fatalf("co-host %s on host: %d %v", action, st, b)
		}
	}
	for _, c := range []struct{ action, target string }{{"demote_cohost", f.owner}, {"promote_cohost", f.bob}, {"transfer_host", f.bob}, {"end_for_all", ""}} {
		if st, b := f.moderate(f.aliceC, c.action, member(c.target)); st != 403 || errorCode(b) != "host_only" {
			t.Fatalf("co-host %s: %d %v", c.action, st, b)
		}
	}
	// A co-host may step down; the host demotes.
	f.join(f.bobC)
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	if b := f.must(f.bobC, "demote_cohost", member(f.bob)); moderationParticipantOf(b, f.bob)["role"] != "participant" {
		t.Fatalf("step down %v", b)
	}
	if b := f.must(f.ownerC, "demote_cohost", member(f.alice)); moderationParticipantOf(b, f.alice)["role"] != "participant" {
		t.Fatalf("demote %v", b)
	}
	if st, b := f.moderate(f.aliceC, "mute", member(f.peer)); st != 403 {
		t.Fatalf("demoted co-host still moderates: %d %v", st, b)
	}
	// Guests are never promoted: by the API and by the database.
	token, _ := f.issue(nil)
	_, g := f.redeem(token, "Supplier Sam")
	gid := f.guestID(g)
	f.admit(gid)
	for _, action := range []string{"promote_cohost", "transfer_host"} {
		if st, b := f.moderate(f.ownerC, action, guestTarget(gid)); st != 422 || errorCode(b) != "guest_not_promotable" {
			t.Fatalf("guest %s: %d %v", action, st, b)
		}
	}
	bad := ConnectMeetingParticipant{OccurrenceID: f.occurrence, PrincipalID: gid, CompanyID: f.cid, MeetingID: f.meeting, ConversationID: f.room, PrincipalKind: principalGuest, Role: meetingRoleCohost, Version: 1, UpdatedAt: time.Now().UTC()}
	if e := f.s.db.Create(&bad).Error; e == nil {
		t.Fatal("database accepted a guest co-host")
	}
	// Recording is host-only (T044 uses meetingCanRecord).
	for _, c := range []struct {
		user string
		want bool
	}{{f.owner, true}, {f.alice, false}, {f.peer, false}} {
		var m ConnectMeeting
		var o ConnectMeetingOccurrence
		f.s.db.First(&m, "id=?", f.meeting)
		f.s.db.First(&o, "id=?", f.occurrence)
		scope, e := conversationAccess(f.s.db, c.user, f.cid, f.room)
		if e != nil {
			t.Fatal(e)
		}
		if got, e := meetingCanRecord(f.s.db, scope, CommunicationCall{ID: f.call, CompanyID: f.cid}); e != nil || got != c.want {
			t.Fatalf("canRecord %s = %v (%v), want %v", c.user, got, e, c.want)
		}
	}
	// A room member reads the state like the meeting; an outsider gets 404.
	if meOf(f.state(f.peerC))["role"] != "participant" {
		t.Fatal("room member view")
	}
	addPerson(t, f.s, f.ownerC, f.cid, "eve-outsider@example.com", "member")
	eveC := login(t, f.s, "eve-outsider@example.com")
	if st, _, _ := req(t, f.s, "GET", f.path(), nil, eveC); st != 404 {
		t.Fatalf("non-member read %d", st)
	}
	if st, _ := f.moderate(eveC, "mute", member(f.bob)); st != 404 {
		t.Fatalf("non-member action %d", st)
	}
	if st, b := f.moderate(f.ownerC, "shout", nil); st != 422 {
		t.Fatalf("unknown action %d %v", st, b)
	}
}

// T039.02 and T039.04: mute, consent before unmute, mute-all with and
// without "allow unmute", stop video and screen share; every change reaches
// new grants and the provider; no moderator can unmute anyone.
func TestMeetingModerationMuteConsentAndProvider(t *testing.T) {
	f := newModerationFixture(t)
	st, alice, _ := f.token(f.aliceC)
	if st != 200 || !slices.Equal(sourcesOf(alice), []string{"microphone", "camera", "screen_share", "screen_share_audio"}) {
		t.Fatalf("alice grant %d %v", st, sourcesOf(alice))
	}
	f.join(f.bobC)
	f.must(f.ownerC, "mute", member(f.alice))
	f.runProvider()
	if op := f.provider.last(alice.Subject); op.op != "update" || op.call != f.call || slices.Contains(op.sources, "microphone") || !slices.Contains(op.sources, "camera") {
		t.Fatalf("provider after mute %+v", op)
	}
	_, again, _ := f.token(f.aliceC)
	if slices.Contains(sourcesOf(again), "microphone") {
		t.Fatalf("muted person got a microphone grant: %v", sourcesOf(again))
	}
	// The regrant replaced her provider identity; later updates address it.
	alice = again
	// Idempotent: the second mute changes nothing and queues nothing.
	before := f.provider.count()
	if b := f.must(f.ownerC, "mute", member(f.alice)); b["changed"] != false {
		t.Fatalf("second mute %v", b)
	}
	f.runProvider()
	if f.provider.count() != before {
		t.Fatal("idempotent mute reached the provider again")
	}
	if n := len(connectAudits(t, f.s, f.cid, "connect_meeting_participant_muted")); n != 1 {
		t.Fatalf("mute audits %d", n)
	}
	// No forced unmute: there is no such action, and a request only asks.
	if st, _ := f.moderate(f.ownerC, "unmute", member(f.alice)); st != 422 {
		t.Fatalf("forced unmute %d", st)
	}
	asked := f.must(f.ownerC, "request_unmute", member(f.alice))
	if p := moderationParticipantOf(asked, f.alice); p["audioMuted"] != true || p["unmuteAllowed"] != true {
		t.Fatalf("request unmute changed the mute: %v", p)
	}
	if me := meOf(f.state(f.aliceC)); me["audioMuted"] != true || me["unmuteRequested"] != true || me["canUnmute"] != true {
		t.Fatalf("alice after request %v", me)
	}
	// Alice consents.
	if b := f.must(f.aliceC, "unmute_self", nil); meOf(b)["audioMuted"] != false {
		t.Fatalf("unmute self %v", b)
	}
	f.runProvider()
	if op := f.provider.last(alice.Subject); !slices.Contains(op.sources, "microphone") {
		t.Fatalf("provider after consent %+v", op)
	}
	// Mute all with the audio lock: the host stays, participants cannot
	// unmute themselves until allowed or asked.
	all := f.must(f.ownerC, "mute_all", map[string]any{"allowUnmute": false})
	if m := all["moderation"].(map[string]any); m["audioLocked"] != true || moderationParticipantOf(all, f.alice)["audioMuted"] != true || moderationParticipantOf(all, f.bob)["audioMuted"] != true || moderationParticipantOf(all, f.owner)["audioMuted"] != false {
		t.Fatalf("mute all %v", all)
	}
	if st, b := f.moderate(f.aliceC, "unmute_self", nil); st != 403 || errorCode(b) != "unmute_locked" {
		t.Fatalf("unmute under the lock %d %v", st, b)
	}
	f.must(f.ownerC, "request_unmute", member(f.bob))
	if b := f.must(f.bobC, "unmute_self", nil); meOf(b)["audioMuted"] != false {
		t.Fatalf("asked person unmutes under the lock %v", b)
	}
	f.must(f.ownerC, "set_allow_unmute", map[string]any{"allowUnmute": true})
	f.must(f.aliceC, "unmute_self", nil)
	// A newcomer joining under the audio lock starts muted.
	f.must(f.ownerC, "mute_all", map[string]any{"allowUnmute": false})
	f.letIn(f.peerC, f.ownerC)
	if _, peer, _ := f.token(f.peerC); slices.Contains(sourcesOf(peer), "microphone") || !slices.Contains(sourcesOf(peer), "camera") {
		t.Fatalf("newcomer under the audio lock %v", sourcesOf(peer))
	}
	f.must(f.ownerC, "set_allow_unmute", map[string]any{"allowUnmute": true})
	// Video: stopped by a moderator, restarted only by the person.
	f.must(f.ownerC, "stop_video", member(f.alice))
	if _, c, _ := f.token(f.aliceC); slices.Contains(sourcesOf(c), "camera") {
		t.Fatalf("stopped video in grant %v", sourcesOf(c))
	}
	f.must(f.aliceC, "start_video_self", nil)
	// Screen share: restricted by a moderator, lifted only by a moderator.
	f.must(f.aliceC, "unmute_self", nil)
	f.join(f.bobC)
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	shared := f.must(f.bobC, "stop_share", member(f.alice))
	if moderationParticipantOf(shared, f.alice)["shareStopped"] != true {
		t.Fatalf("stop share %v", shared)
	}
	_, latest, _ := f.token(f.aliceC)
	if s := sourcesOf(latest); slices.Contains(s, "screen_share") || slices.Contains(s, "screen_share_audio") || !slices.Contains(s, "microphone") {
		t.Fatalf("restricted share grant %v", s)
	}
	f.runProvider()
	if op := f.provider.last(latest.Subject); op.op != "" && slices.Contains(op.sources, "screen_share") {
		t.Fatalf("provider kept screen share %+v", op)
	}
	if st, _ := f.moderate(f.aliceC, "allow_share", member(f.alice)); st != 403 {
		t.Fatalf("participant lifted her own share restriction: %d", st)
	}
	f.must(f.bobC, "allow_share", member(f.alice))
	if _, c, _ := f.token(f.aliceC); !slices.Contains(sourcesOf(c), "screen_share") {
		t.Fatalf("share not restored %v", sourcesOf(c))
	}
	// Guests: muted at the provider, told through their session, and they
	// unmute themselves.
	gC, gid, _, guestClaims := f.admittedWithGrant("Supplier Sam")
	f.must(f.ownerC, "mute", guestTarget(gid))
	f.runProvider()
	if op := f.provider.last(guestClaims.Subject); op.op != "update" || slices.Contains(op.sources, "microphone") || !slices.Contains(op.sources, "camera") {
		t.Fatalf("guest provider %+v", op)
	}
	_, session, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, gC)
	if m := session["moderation"].(map[string]any); m["audioMuted"] != true || m["canUnmute"] != true {
		t.Fatalf("guest session moderation %v", session["moderation"])
	}
	st, regrant, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gC)
	if st != 200 {
		t.Fatalf("guest regrant %d", st)
	}
	c, _ := parseCallToken(regrant["token"].(string), testLiveKitSecret, testLiveKitKey)
	if slices.Contains(sourcesOf(c), "microphone") {
		t.Fatalf("muted guest grant %v", sourcesOf(c))
	}
	if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/media", map[string]any{"action": "unmute"}, gC); st != 200 || b["changed"] != true {
		t.Fatalf("guest unmute %d %v", st, b)
	}
	f.runProvider()
	if op := f.provider.last(c.Subject); !slices.Contains(op.sources, "microphone") {
		t.Fatalf("guest provider after unmute %+v", op)
	}
	if st, _, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/media", map[string]any{"action": "unmute"}, nil); st != 401 {
		t.Fatalf("anonymous guest media %d", st)
	}
	// Every action is audited under the connect key.
	for _, action := range []string{"connect_meeting_unmute_requested", "connect_meeting_participant_unmuted_self", "connect_meeting_muted_all", "connect_meeting_unmute_policy_changed",
		"connect_meeting_participant_video_stopped", "connect_meeting_participant_video_restarted", "connect_meeting_participant_share_stopped", "connect_meeting_participant_share_allowed", "connect_meeting_guest_media_restored"} {
		if len(connectAudits(t, f.s, f.cid, action)) == 0 {
			t.Errorf("no audit %s", action)
		}
	}
}

// T039.02, E019 and QA-039-02: removal ends the grant now, reaches the
// provider and blocks every new grant until re-admitted; the lock keeps
// newcomers (members and lobby guests) out.
func TestMeetingModerationRemoveLockAndReadmit(t *testing.T) {
	f := newModerationFixture(t)
	_, alice, _ := f.token(f.aliceC)
	f.join(f.bobC)
	removed := f.must(f.ownerC, "remove", member(f.alice))
	if moderationParticipantOf(removed, f.alice)["removed"] != true {
		t.Fatalf("remove %v", removed)
	}
	var grant CommunicationCallGrant
	f.s.db.First(&grant, "identity=?", alice.Subject)
	if grant.Active {
		t.Fatal("removed person's grant is still active")
	}
	if e := f.s.authorizeCallGrant(t.Context(), alice, f.cid, f.call, false); e == nil {
		t.Fatal("removed person's transport still authorized")
	}
	// The provider removal is T028's call job (revokeCallGrantsLocked),
	// which also releases the T028 participant.
	var removal CommunicationCallJob
	f.s.db.Where("call_id=? AND operation=? AND identity=?", f.call, "RemoveParticipant", alice.Subject).Limit(1).Find(&removal)
	if removal.CallID != f.call {
		t.Fatalf("provider removal not queued: %+v", removal)
	}
	var entry ConnectMeetingLobbyEntry
	f.s.db.Where("occurrence_id=? AND user_id=?", f.occurrence, f.alice).Limit(1).Find(&entry)
	if entry.State != lobbyRemoved || !entry.TurnedAway {
		t.Fatalf("removal is not one state with the lobby: %+v", entry)
	}
	// No new grant, even through a fresh call of the same occurrence.
	if st, _, b := f.token(f.aliceC); st != 403 || errorCode(b) != "meeting_removed" {
		t.Fatalf("removed person regrant %d %v", st, b)
	}
	if st, b := f.moderate(f.aliceC, "unmute_self", nil); st != 403 || errorCode(b) != "meeting_removed" {
		t.Fatalf("removed self action %d %v", st, b)
	}
	// Even a forged active grant row is refused by the per-second check.
	f.s.db.Model(&CommunicationCallGrant{}).Where("id=?", grant.ID).Update("active", true)
	if e := f.s.authorizeCallGrant(t.Context(), alice, f.cid, f.call, false); e == nil {
		t.Fatal("removal not enforced by the grant check")
	}
	f.s.db.Model(&CommunicationCallGrant{}).Where("id=?", grant.ID).Update("active", false)
	if b := f.must(f.ownerC, "remove", member(f.alice)); b["changed"] != false {
		t.Fatalf("second removal %v", b)
	}
	f.must(f.ownerC, "readmit", member(f.alice))
	if st, _, b := f.token(f.aliceC); st != 200 {
		t.Fatalf("re-admitted person %d %v", st, b)
	}
	// Lock: someone who never joined this occurrence is kept out; people
	// who joined and the host are not (T038's lock, 409).
	f.must(f.ownerC, "lock", map[string]any{"locked": true})
	if st, _, b := f.token(f.peerC); st != 409 || errorCode(b) != "meeting_locked" {
		t.Fatalf("newcomer into a locked meeting %d %v", st, b)
	}
	if st, _, _ := f.token(f.bobC); st != 200 {
		t.Fatalf("joined participant in a locked meeting %d", st)
	}
	if st, _, _ := f.token(f.ownerC); st != 200 {
		t.Fatalf("host in a locked meeting %d", st)
	}
	// E019 with T038's lock: a locked meeting takes no new guest (the link
	// redemption is refused), but a guest who already waits may still be
	// admitted by a moderator (controller decision: an explicit admit is a
	// deliberate act).
	f.must(f.ownerC, "lock", map[string]any{"locked": false})
	token, _ := f.issue(nil)
	gC, g := f.redeem(token, "Supplier Sam")
	gid := f.guestID(g)
	var row ConnectMeetingGuest
	f.s.db.First(&row, "id=?", gid)
	late, _ := f.issue(nil)
	f.must(f.ownerC, "lock", map[string]any{"locked": true})
	if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": late, "displayName": "Late Larry"}, nil); st != 409 || errorCode(b) != "meeting_locked" {
		t.Fatalf("redemption into a locked meeting %d %v", st, b)
	}
	// A co-host admits through the lobby seam, then removes the guest
	// (E019: the old grant and the session are dead).
	f.join(f.bobC)
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	f.must(f.bobC, "admit_guest", map[string]any{"targetKind": "guest", "targetId": gid, "expectedVersion": row.Version})
	if b := f.must(f.bobC, "admit_guest", map[string]any{"targetKind": "guest", "targetId": gid, "expectedVersion": row.Version}); b["changed"] != false {
		t.Fatalf("a repeated admit changed something: %v", b)
	}
	f.must(f.ownerC, "lock", map[string]any{"locked": false})
	st, joined, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gC)
	if st != 200 {
		t.Fatalf("admitted guest %d", st)
	}
	claims, _ := parseCallToken(joined["token"].(string), testLiveKitSecret, testLiveKitKey)
	f.must(f.bobC, "remove", guestTarget(gid))
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), claims, f.call, false); e == nil {
		t.Fatal("removed guest's grant still authorized")
	}
	if st, _, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gC); st == 200 {
		t.Fatal("removed guest got a new grant")
	}
	if _, e := f.s.RunCallCleanup(t.Context()); e != nil {
		t.Fatal(e)
	}
	if _, ok := f.lk.removedAt(claims.Subject); !ok {
		t.Fatal("removed guest not removed at the provider")
	}
	// A co-host cannot remove another co-host; the host can.
	f.join(f.aliceC)
	f.must(f.ownerC, "promote_cohost", member(f.alice))
	if st, b := f.moderate(f.bobC, "remove", member(f.alice)); st != 403 || errorCode(b) != "host_only" {
		t.Fatalf("co-host removes co-host %d %v", st, b)
	}
	f.must(f.ownerC, "remove", member(f.alice))
	if me := meOf(f.state(f.aliceC)); me["role"] != "participant" || me["removed"] != true {
		t.Fatalf("removed co-host keeps the role: %v", me)
	}
	for _, action := range []string{"connect_meeting_participant_removed", "connect_meeting_participant_readmitted", "connect_meeting_locked", "connect_meeting_unlocked", "connect_meeting_guest_admitted", "connect_meeting_lobby_removed"} {
		if len(connectAudits(t, f.s, f.cid, action)) == 0 {
			t.Errorf("no audit %s", action)
		}
	}
}

// T039.03: host transfer, end for all, and the takeover when the host or
// the organizer is gone (the T036 gap).
func TestMeetingHostTransferTakeoverAndEndForAll(t *testing.T) {
	f := newModerationFixture(t)
	f.join(f.aliceC)
	moved := f.must(f.ownerC, "transfer_host", member(f.alice))
	if moved["moderation"].(map[string]any)["hostId"] != f.alice || meOf(f.state(f.ownerC))["role"] != "participant" {
		t.Fatalf("transfer %v", moved)
	}
	if st, _ := f.moderate(f.ownerC, "mute", member(f.bob)); st != 403 {
		t.Fatalf("former host still moderates: %d", st)
	}
	if n := len(connectAudits(t, f.s, f.cid, "connect_meeting_host_transferred")); n != 1 {
		t.Fatalf("transfer audits %d", n)
	}
	// While Alice can host, nobody claims.
	f.join(f.bobC)
	f.must(f.aliceC, "promote_cohost", member(f.bob))
	if st, b := f.moderate(f.bobC, "claim_host", nil); st != 409 || errorCode(b) != "host_present" {
		t.Fatalf("claim with host present %d %v", st, b)
	}
	// Alice leaves the room: the co-host takes over, audited; Peer cannot.
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/leave", map[string]any{}, f.aliceC)
	if b := f.state(f.bobC); b["hostAvailable"] != false || meOf(b)["canClaimHost"] != true {
		t.Fatalf("host gone view %v", b)
	}
	if st, b := f.moderate(f.peerC, "claim_host", nil); st != 403 || errorCode(b) != "claim_not_allowed" {
		t.Fatalf("participant claims %d %v", st, b)
	}
	claimed := f.must(f.bobC, "claim_host", nil)
	if claimed["moderation"].(map[string]any)["hostId"] != f.bob || meOf(claimed)["role"] != "host" {
		t.Fatalf("claim %v", claimed)
	}
	audit := connectAudits(t, f.s, f.cid, "connect_meeting_host_claimed")
	if len(audit) != 1 {
		t.Fatalf("claim audits %v", audit)
	}
	// End for all: host only; the call ends, grants end, the provider room
	// is deleted and the occurrence cannot be restarted or joined.
	f.letIn(f.peerC, f.bobC)
	f.join(f.peerC)
	f.must(f.bobC, "promote_cohost", member(f.peer))
	if st, b := f.moderate(f.peerC, "end_for_all", nil); st != 403 || errorCode(b) != "host_only" {
		t.Fatalf("co-host ends for all %d %v", st, b)
	}
	f.join(f.peerC)
	ended := f.must(f.bobC, "end_for_all", nil)
	if ended["moderation"].(map[string]any)["ended"] != true {
		t.Fatalf("end for all %v", ended)
	}
	var call CommunicationCall
	f.s.db.First(&call, "id=?", f.call)
	var live int64
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND active=?", f.call, true).Count(&live)
	var job CommunicationCallJob
	f.s.db.Where("call_id=? AND operation=?", f.call, "DeleteRoom").Limit(1).Find(&job)
	if call.State != "ended" || live != 0 || job.CallID == "" {
		t.Fatalf("after end for all: state %s live grants %d job %+v", call.State, live, job)
	}
	if st, b, _ := req(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/start", map[string]any{"occurrenceId": f.occurrence, "callKind": "video"}, f.bobC); st != 409 || errorCode(b) != "meeting_ended" {
		t.Fatalf("restart after end for all %d %v", st, b)
	}
	if st, b := f.moderate(f.bobC, "mute", member(f.peer)); st != 409 || errorCode(b) != "meeting_ended" {
		t.Fatalf("moderation after end %d %v", st, b)
	}
	if len(connectAudits(t, f.s, f.cid, "connect_meeting_ended_for_all")) != 1 {
		t.Fatal("end for all not audited")
	}
}

func TestMeetingCallHistoriesSkipsDeniedRecoveryScopes(t *testing.T) {
	f := newModerationFixture(t)
	scope, err := conversationAccess(f.s.db, f.owner, f.cid, f.room)
	if err != nil {
		t.Fatal(err)
	}
	// Calendar recovery caches denied room scopes alongside readable ones.
	history, err := meetingCallHistories(f.s.db, f.cid, []string{f.occurrence}, map[string]*conversationScope{
		f.room:        scope,
		"denied-room": nil,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !containsString(history[f.occurrence], f.call) {
		t.Fatalf("missing authorized call history: %v", history)
	}
}

// The T036 gap: the organizer leaves the room; a co-host takes over the
// series, so the meeting can be managed again and its guests keep a host.
func TestMeetingOrganizerTakeover(t *testing.T) {
	f := newModerationFixture(t)
	var m ConnectMeeting
	f.s.db.First(&m, "id=?", f.meeting)
	organizer := f.root + "/meetings/" + f.meeting + "/organizer"
	// While the organizer is here only they hand over.
	if v := financeOK(t, f.s, "GET", f.root+"/meetings/"+f.meeting, nil, f.aliceC); v["canTakeOver"] == true {
		t.Fatal("takeover offered while organizer still authorized")
	}
	if st, b, _ := req(t, f.s, "POST", organizer, map[string]any{"userId": f.alice, "expectedVersion": m.Version}, f.aliceC); st != 403 || errorCode(b) != "organizer_only" {
		t.Fatalf("takeover with organizer present %d %v", st, b)
	}
	token, _ := f.issue(nil)
	gC, g := f.redeem(token, "Supplier Sam")
	f.admit(f.guestID(g))
	f.join(f.aliceC)
	f.must(f.ownerC, "promote_cohost", member(f.alice))
	// The organizer (the room's owner here) leaves the room, handing the
	// room (not the meeting) to Peer.
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/leave", map[string]any{"transferTo": f.peer}, f.ownerC)
	if st, _, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, gC); st == 200 {
		t.Fatal("guest kept access with no host")
	}
	if st, b, _ := req(t, f.s, "PATCH", f.root+"/meetings/"+f.meeting, map[string]any{"title": "Renamed", "expectedVersion": m.Version}, f.aliceC); st != 403 {
		t.Fatalf("nobody could manage before the takeover, got %d %v", st, b)
	}
	// Bob is neither co-host nor admin; Alice (co-host) takes over for herself.
	if v := financeOK(t, f.s, "GET", f.root+"/meetings/"+f.meeting, nil, f.aliceC); v["canTakeOver"] != true {
		t.Fatalf("eligible co-host could not discover recovery: %v", v)
	}
	if v := financeOK(t, f.s, "GET", f.root+"/meetings/"+f.meeting, nil, f.bobC); v["canTakeOver"] == true {
		t.Fatal("ordinary attendee was offered recovery")
	}
	var occurrence ConnectMeetingOccurrence
	if e := f.s.db.First(&occurrence, "id=?", f.occurrence).Error; e != nil {
		t.Fatal(e)
	}
	day := occurrence.StartAt.UTC().Format("2006-01-02")
	list := financeOK(t, f.s, "GET", f.root+"/meetings?from="+day+"&to="+day+"&timeZone=UTC", nil, f.peerC)
	recovered := false
	for _, row := range occurrencesOf(list) {
		if row["id"] == f.occurrence {
			recovered = row["canTakeOver"] == true && row["canJoin"] == false
		}
	}
	if !recovered {
		t.Fatalf("new room owner could not discover orphaned meeting without joining it: %v", list)
	}
	if st, b, _ := req(t, f.s, "POST", organizer, map[string]any{"userId": f.bob, "expectedVersion": m.Version}, f.bobC); st != 403 || errorCode(b) != "takeover_not_allowed" {
		t.Fatalf("participant takeover %d %v", st, b)
	}
	if st, b, _ := req(t, f.s, "POST", organizer, map[string]any{"userId": f.alice, "expectedVersion": m.Version - 1}, f.aliceC); st != 409 {
		t.Fatalf("stale takeover %d %v", st, b)
	}
	out := financeOK(t, f.s, "POST", organizer, map[string]any{"userId": f.alice, "expectedVersion": m.Version}, f.aliceC)
	if out["organizerId"] != f.alice || num(out["version"]) != m.Version+1 || num(out["sequence"]) != m.Sequence+1 {
		t.Fatalf("takeover %v", out)
	}
	audit := connectAudits(t, f.s, f.cid, "connect_meeting_organizer_transferred")
	if len(audit) != 1 {
		t.Fatalf("takeover audit %v", audit)
	}
	// Alice now manages the series, and the occurrence has a host again.
	// The guest whose access ended while nobody could host stays ended (the
	// T037 rule: an ended guest session is final; a new link use is needed).
	financeOK(t, f.s, "PATCH", f.root+"/meetings/"+f.meeting, map[string]any{"title": "Renamed", "expectedVersion": m.Version + 1}, f.aliceC)
	if st, _, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, gC); st == 200 {
		t.Fatal("an ended guest session came back")
	}
	var after ConnectMeeting
	f.s.db.First(&after, "id=?", f.meeting)
	if ok, e := meetingOccurrenceHostAvailable(f.s.db, after, f.occurrence); e != nil || !ok {
		t.Fatalf("no host after the takeover: %v %v", ok, e)
	}
	if b := f.state(f.aliceC); b["hostId"] != f.alice || meOf(b)["role"] != "host" {
		t.Fatalf("new organizer hosts by default: %v", b)
	}
	// The new organizer hands the series on normally.
	var now ConnectMeeting
	f.s.db.First(&now, "id=?", f.meeting)
	financeOK(t, f.s, "POST", organizer, map[string]any{"userId": f.bob, "expectedVersion": now.Version}, f.aliceC)
}

// The company's leadership (founder, CEO, admin) may take over a meeting whose
// host is gone; other company roles may not.
func TestMeetingTakeoverByCompanyLeadership(t *testing.T) {
	f := newModerationFixture(t)
	f.letIn(f.peerC, f.ownerC)
	f.join(f.peerC)
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/leave", map[string]any{"transferTo": f.bob}, f.ownerC)
	var m ConnectMeeting
	f.s.db.First(&m, "id=?", f.meeting)
	detail, organizer := f.root+"/meetings/"+f.meeting, f.root+"/meetings/"+f.meeting+"/organizer"
	as := func(role string) {
		t.Helper()
		if e := f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, f.peer).Update("role", role).Error; e != nil {
			t.Fatal(e)
		}
	}
	for _, role := range []string{"head", "manager", "member", "viewer"} {
		as(role)
		if v := financeOK(t, f.s, "GET", detail, nil, f.peerC); v["canTakeOver"] == true {
			t.Errorf("%s is offered the takeover", role)
		}
		if meOf(f.state(f.peerC))["canClaimHost"] != false {
			t.Errorf("%s is offered the host role", role)
		}
		if st, b := f.moderate(f.peerC, "claim_host", nil); st != 403 {
			t.Errorf("%s claims the host role: %d %v", role, st, b)
		}
		if st, b, _ := req(t, f.s, "POST", organizer, map[string]any{"userId": f.peer, "expectedVersion": m.Version}, f.peerC); st != 403 {
			t.Errorf("%s takes the meeting over: %d %v", role, st, b)
		}
	}
	for _, role := range []string{"founder", "ceo", "admin"} {
		as(role)
		if v := financeOK(t, f.s, "GET", detail, nil, f.peerC); v["canTakeOver"] != true {
			t.Errorf("%s is not offered the takeover", role)
		}
		if meOf(f.state(f.peerC))["canClaimHost"] != true {
			t.Errorf("%s is not offered the host role", role)
		}
	}
	as("ceo")
	if b := f.must(f.peerC, "claim_host", nil); b["moderation"].(map[string]any)["hostId"] != f.peer {
		t.Fatalf("CEO claim %v", b)
	}
	as("founder")
	if out := financeOK(t, f.s, "POST", organizer, map[string]any{"userId": f.peer, "expectedVersion": m.Version}, f.peerC); out["organizerId"] != f.peer {
		t.Fatalf("founder takeover %v", out)
	}
}

// A moderator asks a member in the call to present. It is only an ask: a
// notice, no change of what the person may do, and not many in a row.
func TestMeetingRequestShare(t *testing.T) {
	f := newModerationFixture(t)
	if st, b := f.moderate(f.ownerC, "request_share", member(f.alice)); st != 422 || errorCode(b) != "share_not_in_call" {
		t.Fatalf("ask someone outside the call %d %v", st, b)
	}
	f.join(f.aliceC)
	f.join(f.bobC)
	if st, b := f.moderate(f.bobC, "request_share", member(f.alice)); st != 403 || errorCode(b) != "moderator_only" {
		t.Fatalf("participant asks %d %v", st, b)
	}
	if st, b := f.moderate(f.ownerC, "request_share", member(f.owner)); st != 422 {
		t.Fatalf("host asks themselves %d %v", st, b)
	}
	if st, b := f.moderate(f.ownerC, "request_share", guestTarget("mgst_nope")); st != 422 {
		t.Fatalf("host asks a guest %d %v", st, b)
	}
	if b := f.must(f.ownerC, "request_share", member(f.alice)); b["changed"] != true {
		t.Fatalf("ask %v", b)
	}
	notices := func(user string) int64 {
		var n int64
		f.s.db.Model(&ConnectMeetingModerationNotice{}).Where("user_id=? AND occurrence_id=? AND action=?", user, f.occurrence, "share_requested").Count(&n)
		return n
	}
	if notices(f.alice) != 1 || notices(f.bob) != 0 || len(connectAudits(t, f.s, f.cid, "connect_meeting_share_requested")) != 1 {
		t.Fatal("the ask did not reach exactly the person")
	}
	if st, b := f.moderate(f.ownerC, "request_share", member(f.alice)); st != 429 || errorCode(b) != "share_request_limited" || notices(f.alice) != 1 {
		t.Fatalf("second ask at once %d %v", st, b)
	}
	f.s.db.Model(&ConnectMeetingModerationNotice{}).Where("user_id=?", f.alice).Update("created_at", time.Now().UTC().Add(-time.Minute))
	f.must(f.ownerC, "stop_share", member(f.alice))
	if st, b := f.moderate(f.ownerC, "request_share", member(f.alice)); st != 409 || errorCode(b) != "share_not_allowed" {
		t.Fatalf("ask a person who may not share %d %v", st, b)
	}
	f.must(f.ownerC, "allow_share", member(f.alice))
	f.must(f.ownerC, "request_share", member(f.alice))
	// A co-host may ask the host too.
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	f.join(f.ownerC)
	f.must(f.bobC, "request_share", member(f.owner))
	if notices(f.owner) != 1 {
		t.Fatal("the host was not asked")
	}
}

// The realtime "moderation" frame reaches the affected member's socket.
func TestMeetingModerationRealtimeFrame(t *testing.T) {
	f := newModerationFixture(t)
	f.s.useRealtime(RealtimeOptions{PollInterval: 50 * time.Millisecond})
	server := httptest.NewServer(f.s)
	t.Cleanup(server.Close)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	alice, _, e := dialV2(t, ctx, server, f.cid, f.aliceC)
	if e != nil {
		t.Fatal(e)
	}
	bob, _, e := dialV2(t, ctx, server, f.cid, f.bobC)
	if e != nil {
		t.Fatal(e)
	}
	alice.waitFor(func(m map[string]any) bool { return m["type"] == "hello" }, 5*time.Second)
	time.Sleep(200 * time.Millisecond)
	f.must(f.ownerC, "mute", member(f.alice))
	frame := alice.waitFor(func(m map[string]any) bool { return m["type"] == "moderation" && m["action"] == "muted" }, 5*time.Second)
	if frame.body["meetingId"] != f.meeting || frame.body["occurrenceId"] != f.occurrence || frame.body["callId"] != f.call {
		t.Fatalf("frame %v", frame.body)
	}
	for _, raw := range frame.body {
		if s, ok := raw.(string); ok && (strings.Contains(s, f.owner) || strings.Contains(s, f.alice)) {
			t.Fatalf("frame names a person: %v", frame.body)
		}
	}
	f.must(f.ownerC, "request_unmute", member(f.alice))
	alice.waitFor(func(m map[string]any) bool { return m["type"] == "moderation" && m["action"] == "unmute_requested" }, 5*time.Second)
	time.Sleep(300 * time.Millisecond)
	for _, fr := range bob.snapshot() {
		if fr.body["type"] == "moderation" {
			t.Fatalf("bystander got %v", fr.body)
		}
	}
	// Each notice once per socket.
	n := 0
	for _, fr := range alice.snapshot() {
		if fr.body["type"] == "moderation" {
			n++
		}
	}
	if n != 2 {
		t.Fatalf("alice frames %d: %v", n, alice.raw())
	}
	// A socket opened later starts at Alice's current revision: notices
	// written before it connected are not replayed.
	again, _, e := dialV2(t, ctx, server, f.cid, f.aliceC)
	if e != nil {
		t.Fatal(e)
	}
	again.waitFor(func(m map[string]any) bool { return m["type"] == "hello" }, 5*time.Second)
	f.s.realtime.publishUser(f.cid, f.alice)
	time.Sleep(400 * time.Millisecond)
	for _, fr := range again.snapshot() {
		if fr.body["type"] == "moderation" {
			t.Fatalf("new socket replayed %v", fr.body)
		}
	}
	f.must(f.ownerC, "stop_video", member(f.alice))
	again.waitFor(func(m map[string]any) bool { return m["type"] == "moderation" && m["action"] == "video_stopped" }, 5*time.Second)
}

// Fix round 1: roles go only to people in the meeting, a removed host is
// absent, demotion restores the audio lock, repeats change nothing, no-ops
// write nothing, and retention prunes notices and settled provider work.
func TestMeetingModerationRolesIdempotenceAndRetention(t *testing.T) {
	f := newModerationFixture(t)
	var rows int64
	f.s.db.Model(&ConnectMeetingControl{}).Where("occurrence_id=?", f.occurrence).Count(&rows)
	if rows != 0 {
		t.Fatalf("controls before any action: %d", rows)
	}
	// A no-op action leaves no controls row behind.
	if b := f.must(f.ownerC, "lock", map[string]any{"locked": false}); b["changed"] != false {
		t.Fatalf("no-op lock %v", b)
	}
	f.s.db.Model(&ConnectMeetingControl{}).Where("occurrence_id=?", f.occurrence).Count(&rows)
	if rows != 0 {
		t.Fatalf("no-op wrote %d controls rows", rows)
	}
	// Removed people get no role until re-admitted.
	f.join(f.aliceC)
	f.must(f.ownerC, "remove", member(f.alice))
	for _, action := range []string{"promote_cohost", "transfer_host"} {
		if st, b := f.moderate(f.ownerC, action, member(f.alice)); st != 422 || errorCode(b) != "participant_removed" {
			t.Fatalf("%s on a removed person: %d %v", action, st, b)
		}
	}
	f.must(f.ownerC, "readmit", member(f.alice))
	// While the call runs, roles go only to people in it.
	for _, action := range []string{"promote_cohost", "transfer_host"} {
		if st, b := f.moderate(f.ownerC, action, member(f.alice)); st != 422 || errorCode(b) != "participant_not_present" {
			t.Fatalf("%s on a person not in the call: %d %v", action, st, b)
		}
	}
	// A token is not presence: only a connection is.
	f.token(f.aliceC)
	if st, b := f.moderate(f.ownerC, "promote_cohost", member(f.alice)); st != 422 || errorCode(b) != "participant_not_present" {
		t.Fatalf("promoted someone who only holds a token: %d %v", st, b)
	}
	f.join(f.aliceC)
	// Demotion puts a co-host back under the audio lock.
	f.join(f.bobC)
	f.must(f.ownerC, "mute_all", map[string]any{"allowUnmute": false})
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	var bob ConnectMeetingParticipant
	f.s.db.First(&bob, "occurrence_id=? AND principal_id=?", f.occurrence, f.bob)
	if bob.UnmuteAllowed || meOf(f.state(f.bobC))["canUnmute"] != true {
		t.Fatalf("a co-host may unmute by role, with no lasting exception: %+v", bob)
	}
	f.must(f.ownerC, "demote_cohost", member(f.bob))
	f.s.db.First(&bob, "occurrence_id=? AND principal_id=?", f.occurrence, f.bob)
	if bob.UnmuteAllowed || bob.Role != meetingRoleParticipant {
		t.Fatalf("demoted co-host escapes the audio lock: %+v", bob)
	}
	if st, b := f.moderate(f.bobC, "unmute_self", nil); st != 403 || errorCode(b) != "unmute_locked" {
		t.Fatalf("demoted co-host unmutes under the lock: %d %v", st, b)
	}
	// Demoted while unlocked: a lock set later holds them too.
	f.must(f.ownerC, "set_allow_unmute", map[string]any{"allowUnmute": true})
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	f.must(f.ownerC, "demote_cohost", member(f.bob))
	f.must(f.ownerC, "set_allow_unmute", map[string]any{"allowUnmute": false})
	if st, b := f.moderate(f.bobC, "unmute_self", nil); st != 403 || errorCode(b) != "unmute_locked" {
		t.Fatalf("former co-host escapes a later lock: %d %v", st, b)
	}
	// Turning away a guest who is not waiting changes nothing.
	token, _ := f.issue(nil)
	_, g := f.redeem(token, "Supplier Sam")
	gid := f.guestID(g)
	f.admit(gid)
	if st, b := f.moderate(f.ownerC, "deny_guest", guestTarget(gid)); st != 409 || errorCode(b) != "guest_already_admitted" {
		t.Fatalf("deny of an admitted guest reads as done: %d %v", st, b)
	}
	f.must(f.ownerC, "remove", guestTarget(gid))
	if b := f.must(f.ownerC, "deny_guest", guestTarget(gid)); b["changed"] != false {
		t.Fatalf("deny of a guest who is gone %v", b)
	}
	// A removed host is absent: a co-host may claim.
	f.must(f.ownerC, "transfer_host", member(f.alice))
	f.must(f.aliceC, "promote_cohost", member(f.bob))
	if st, b := f.moderate(f.bobC, "claim_host", nil); st != 409 || errorCode(b) != "host_present" {
		t.Fatalf("claim with host present %d %v", st, b)
	}
	f.s.db.Model(&ConnectMeetingParticipant{}).Where("occurrence_id=? AND principal_id=?", f.occurrence, f.alice).Update("removed", true)
	if b := f.state(f.bobC); b["hostAvailable"] != false || meOf(b)["canClaimHost"] != true {
		t.Fatalf("removed host still available %v", b)
	}
	if claimed := f.must(f.bobC, "claim_host", nil); claimed["moderation"].(map[string]any)["hostId"] != f.bob {
		t.Fatalf("claim of a removed host's place %v", claimed)
	}
	// End for all twice: the repeat changes nothing.
	f.must(f.bobC, "end_for_all", nil)
	if b := f.must(f.bobC, "end_for_all", nil); b["changed"] != false || b["moderation"].(map[string]any)["ended"] != true {
		t.Fatalf("repeated end for all %v", b)
	}
	if n := len(connectAudits(t, f.s, f.cid, "connect_meeting_ended_for_all")); n != 1 {
		t.Fatalf("end for all audits %d", n)
	}
	// Retention: old notices and settled provider work go; pending stays.
	now := time.Now().UTC()
	old := now.Add(-2 * meetingProviderOpRetention)
	f.s.db.Model(&ConnectMeetingModerationNotice{}).Where("company_id=?", f.cid).Update("created_at", old)
	f.s.db.Create(&ConnectMeetingProviderOp{CallID: "call_old", Identity: "m_done", CompanyID: f.cid, Operation: providerOpRemove, Revision: 1, Done: true, UpdatedAt: old})
	f.s.db.Create(&ConnectMeetingProviderOp{CallID: "call_old", Identity: "m_pending", CompanyID: f.cid, Operation: providerOpRemove, Revision: 1, Done: false, UpdatedAt: old})
	var notices int64
	f.s.db.Model(&ConnectMeetingModerationNotice{}).Where("company_id=?", f.cid).Count(&notices)
	if notices == 0 {
		t.Fatal("no notices to prune")
	}
	if _, e := f.s.pruneMeetingModeration(t.Context(), now); e != nil {
		t.Fatal(e)
	}
	f.s.db.Model(&ConnectMeetingModerationNotice{}).Where("company_id=?", f.cid).Count(&notices)
	var done, pending int64
	f.s.db.Model(&ConnectMeetingProviderOp{}).Where("identity=?", "m_done").Count(&done)
	f.s.db.Model(&ConnectMeetingProviderOp{}).Where("identity=?", "m_pending").Count(&pending)
	if notices != 0 || done != 0 || pending != 1 {
		t.Fatalf("after pruning: notices %d done %d pending %d", notices, done, pending)
	}
}

// T039.04: the LiveKit implementation sends RoomService requests with a
// short server token for the one room, maps sources, treats not_found as
// done and never echoes the provider's answer.
func TestLiveKitParticipantProviderRequests(t *testing.T) {
	f := newModerationFixture(t)
	s := f.s
	s.callParticipants = nil
	type seen struct {
		path   string
		body   map[string]any
		claims liveKitClaims
	}
	var mu sync.Mutex
	var got []seen
	var answer atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body := map[string]any{}
		_ = json.NewDecoder(r.Body).Decode(&body)
		claims, e := parseCallToken(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "), testLiveKitSecret, testLiveKitKey)
		if e != nil {
			http.Error(w, "bad token", 401)
			return
		}
		mu.Lock()
		got = append(got, seen{r.URL.Path, body, claims})
		mu.Unlock()
		switch answer.Load() {
		case 404:
			w.WriteHeader(404)
			_, _ = w.Write([]byte(`{"code":"not_found","msg":"participant not found"}`))
		case 500:
			http.Error(w, "secret echo "+r.Header.Get("Authorization"), 500)
		default:
			_, _ = w.Write([]byte(`{}`))
		}
	}))
	t.Cleanup(provider.Close)
	configureTestLiveKit(s, provider.URL)
	// A real call row (PostgreSQL enforces its company and room keys).
	var call CommunicationCall
	if e := s.db.First(&call, "id=?", f.call).Error; e != nil {
		t.Fatal(e)
	}
	p := s.participantProvider()
	if _, ok := p.(liveKitParticipantProvider); !ok {
		t.Fatalf("configured server uses %T", p)
	}
	if e := p.UpdateParticipantPermissions(t.Context(), call.ID, "m_abc", providerPermissions([]string{"camera", "screen_share"})); e != nil {
		t.Fatal(e)
	}
	if e := p.RemoveParticipant(t.Context(), call.ID, "m_abc"); e != nil {
		t.Fatal(e)
	}
	answer.Store(404)
	if e := p.RemoveParticipant(t.Context(), call.ID, "m_gone"); e != nil {
		t.Fatalf("not_found is done: %v", e)
	}
	answer.Store(500)
	e := p.UpdateParticipantPermissions(t.Context(), call.ID, "m_abc", providerPermissions(nil))
	if e == nil || strings.Contains(e.Error(), "secret") || strings.Contains(e.Error(), "Bearer") {
		t.Fatalf("provider failure %v", e)
	}
	mu.Lock()
	defer mu.Unlock()
	update := got[0]
	permission, _ := update.body["permission"].(map[string]any)
	sources, _ := permission["canPublishSources"].([]any)
	if update.path != "/twirp/livekit.RoomService/UpdateParticipant" || update.body["room"] != call.Room || update.body["identity"] != "m_abc" ||
		len(sources) != 2 || sources[0] != "CAMERA" || sources[1] != "SCREEN_SHARE" || permission["canPublish"] != true || permission["canPublishData"] != false || permission["canSubscribe"] != true {
		t.Fatalf("update request %+v", update)
	}
	if update.claims.Video["roomAdmin"] != true || update.claims.Video["room"] != call.Room || update.claims.Expires-update.claims.NotBefore > 120 {
		t.Fatalf("server token %+v", update.claims)
	}
	if got[1].path != "/twirp/livekit.RoomService/RemoveParticipant" || got[1].body["identity"] != "m_abc" {
		t.Fatalf("remove request %+v", got[1])
	}
	empty, _ := got[3].body["permission"].(map[string]any)
	if empty["canPublish"] != false {
		t.Fatalf("no sources still publishes: %+v", got[3])
	}
	// Without credentials there is no provider (and no job runs).
	s.opts.LiveKitURL, s.opts.LiveKitAPIKey, s.opts.LiveKitAPISecret = "", "", ""
	if s.participantProvider() != nil {
		t.Fatal("unconfigured server has a provider")
	}
}

// T039.04: provider operations are retried until applied and the latest
// wanted state wins.
func TestMeetingProviderOpsRetryAndLatestWins(t *testing.T) {
	s, _ := testServer(t)
	fake := &fakeParticipantProvider{}
	s.callParticipants = fake
	now := time.Now().UTC()
	if e := enqueueProviderOp(s.db, "c", "call_1", "m_one", providerOpUpdate, []string{"camera"}, now); e != nil {
		t.Fatal(e)
	}
	fake.fail.Store(true)
	if _, e := s.RunMeetingProviderOps(t.Context()); e == nil {
		t.Fatal("failure not reported")
	}
	var op ConnectMeetingProviderOp
	s.db.First(&op, "identity=?", "m_one")
	if op.Done || op.LastError == "" || op.LeaseUntil == nil || !op.LeaseUntil.After(time.Now().UTC()) {
		t.Fatalf("failed op %+v", op)
	}
	// A newer wanted state replaces it and is due at once.
	if e := enqueueProviderOp(s.db, "c", "call_1", "m_one", providerOpUpdate, []string{"microphone", "camera"}, now); e != nil {
		t.Fatal(e)
	}
	fake.fail.Store(false)
	if n, e := s.RunMeetingProviderOps(t.Context()); e != nil || n != 1 {
		t.Fatalf("run %d %v", n, e)
	}
	if last := fake.last("m_one"); !slices.Equal(last.sources, []string{"microphone", "camera"}) || fake.count() != 1 {
		t.Fatalf("applied %+v (%d calls)", last, fake.count())
	}
	if n, _ := s.RunMeetingProviderOps(t.Context()); n != 0 {
		t.Fatalf("done op ran again: %d", n)
	}
	// A mute queued while an apply is in flight is not marked done by that
	// apply, and is applied on the very next tick (the lease is released,
	// not left to expire).
	if e := enqueueProviderOp(s.db, "c", "call_1", "m_two", providerOpUpdate, []string{"microphone", "camera"}, now); e != nil {
		t.Fatal(e)
	}
	fake.during = func(identity string) {
		if identity == "m_two" {
			fake.during = nil
			if e := s.db.Transaction(func(tx *gorm.DB) error {
				return enqueueProviderOp(tx, "c", "call_1", "m_two", providerOpUpdate, []string{"camera"}, now)
			}); e != nil {
				t.Error(e)
			}
		}
	}
	if _, e := s.RunMeetingProviderOps(t.Context()); e != nil {
		t.Fatal(e)
	}
	var two ConnectMeetingProviderOp
	s.db.First(&two, "identity=?", "m_two")
	if two.Revision != 2 || two.Done || two.LeaseToken != "" || two.LeaseUntil != nil {
		t.Fatalf("in-flight revision %+v", two)
	}
	if n, e := s.RunMeetingProviderOps(t.Context()); e != nil || n != 1 {
		t.Fatalf("next tick %d %v", n, e)
	}
	if last := fake.last("m_two"); !slices.Equal(last.sources, []string{"camera"}) {
		t.Fatalf("mute not applied on the next tick: %+v", last)
	}
	s.db.First(&two, "identity=?", "m_two")
	if !two.Done || two.Revision != 2 {
		t.Fatalf("muted revision %+v", two)
	}
	// Operations claimed but not reached (the worker's time ran out) are due
	// again at once, with no attempt counted.
	for _, identity := range []string{"m_a", "m_b"} {
		if e := enqueueProviderOp(s.db, "c", "call_2", identity, providerOpUpdate, nil, now); e != nil {
			t.Fatal(e)
		}
	}
	short, cancel := context.WithCancel(t.Context())
	fake.during = func(string) { cancel() }
	_, _ = s.RunMeetingProviderOps(short)
	fake.during = nil
	var left ConnectMeetingProviderOp
	s.db.First(&left, "identity=?", "m_b")
	if left.Done || left.LeaseToken != "" || left.LeaseUntil != nil || left.Attempts != 0 {
		t.Fatalf("unreached operation %+v", left)
	}
	if n, e := s.RunMeetingProviderOps(t.Context()); e != nil || n != 1 || fake.last("m_b").op != "update" {
		t.Fatalf("unreached operation on the next tick: %d %v", n, e)
	}
	// A newer revision also clears the retry backoff of a failed one.
	fake.fail.Store(true)
	_ = enqueueProviderOp(s.db, "c", "call_1", "m_two", providerOpRemove, nil, now)
	_, _ = s.RunMeetingProviderOps(t.Context())
	fake.fail.Store(false)
	_ = enqueueProviderOp(s.db, "c", "call_1", "m_two", providerOpRemove, nil, now)
	if n, e := s.RunMeetingProviderOps(t.Context()); e != nil || n != 1 {
		t.Fatalf("backoff kept the newer revision waiting: %d %v", n, e)
	}
}

// Migration 94 (written as 92 on the T039 branch) is mirrored byte for byte
// for Encore and declares every column the GORM models write. The meeting
// lock is T038's (one lock state): the controls have no locked column.
func TestMigration94MirrorsAndCoversModels(t *testing.T) {
	up, e := os.ReadFile("../migrations/94_connect_meeting_moderation.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"94_connect_meeting_moderation.up.sql", "94_connect_meeting_moderation.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	s, _ := testServer(t)
	for _, model := range []any{&ConnectMeetingControl{}, &ConnectMeetingParticipant{}, &ConnectMeetingModerationNotice{}, &ConnectMeetingNoticeCounter{}, &ConnectMeetingProviderOp{}} {
		statement := &gorm.Statement{DB: s.db}
		if e := statement.Parse(model); e != nil {
			t.Fatal(e)
		}
		if !bytes.Contains(up, []byte("CREATE TABLE "+statement.Schema.Table+" (")) {
			t.Fatalf("table %s missing", statement.Schema.Table)
		}
		for _, field := range statement.Schema.Fields {
			if field.DBName == "listener" { // Migration 129 adds it (TestMigration129MirrorsAndCoversModels).
				continue
			}
			if field.DBName != "" && !bytes.Contains(up, []byte("\n "+field.DBName+" ")) {
				t.Errorf("%s.%s is not created by migration 94", statement.Schema.Table, field.DBName)
			}
		}
	}
	if !bytes.Contains(up, []byte("ALTER TABLE connect_meeting_lobbies ADD COLUMN bound_at timestamptz;")) || bytes.Contains(up, []byte("\n locked ")) {
		t.Error("migration 94 must add connect_meeting_lobbies.bound_at and keep the lock in the lobby")
	}
	down, _ := os.ReadFile("../migrations/94_connect_meeting_moderation.down.sql")
	if !bytes.Contains(down, []byte("ALTER TABLE connect_meeting_lobbies DROP COLUMN bound_at;")) {
		t.Error("down does not drop connect_meeting_lobbies.bound_at")
	}
	for _, table := range []string{"connect_meeting_controls", "connect_meeting_participants", "connect_meeting_moderation_notices", "connect_meeting_notice_counters", "connect_meeting_provider_ops"} {
		if !bytes.Contains(down, []byte("DROP TABLE "+table+";")) {
			t.Errorf("down does not drop %s", table)
		}
	}
}

// A database failure while finding the guest's call fails the request and
// rolls the change back: the guest's state never moves without the provider
// operation that goes with it.
func TestMeetingGuestMediaFailsClosedOnDatabaseError(t *testing.T) {
	f := newModerationFixture(t)
	gC, gid, _, _ := f.admittedWithGrant("Supplier Sam")
	f.must(f.ownerC, "mute", guestTarget(gid))
	var muted, armed atomic.Bool
	if e := f.s.db.Callback().Query().Before("gorm:query").Register("t039:fail_call", func(tx *gorm.DB) {
		if !armed.Load() {
			return
		}
		if _, ok := tx.Statement.Dest.(*CommunicationCall); ok && muted.Load() {
			_ = tx.AddError(errors.New("database down"))
		}
	}); e != nil {
		t.Fatal(e)
	}
	// Fail only the call lookup that follows the participant's write.
	if e := f.s.db.Callback().Update().After("gorm:update").Register("t039:saved", func(tx *gorm.DB) {
		if _, ok := tx.Statement.Dest.(*ConnectMeetingParticipant); ok && armed.Load() {
			muted.Store(true)
		}
	}); e != nil {
		t.Fatal(e)
	}
	armed.Store(true)
	st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/media", map[string]any{"action": "unmute"}, gC)
	armed.Store(false)
	if st != 500 || !muted.Load() {
		t.Fatalf("database failure answered %d %v (saved %v)", st, b, muted.Load())
	}
	var p ConnectMeetingParticipant
	f.s.db.First(&p, "occurrence_id=? AND principal_id=?", f.occurrence, gid)
	if !p.AudioMuted {
		t.Fatalf("change kept without its provider operation: %+v", p)
	}
}
