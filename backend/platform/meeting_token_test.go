package platform

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// T039 fix round 2: a call token issued before a moderator restricted
// someone does not carry the lifted permission into the call, and the host
// role cannot be claimed from outside the meeting.

// gate sends a token to the member or guest transport and returns the status
// and error code; reached tells whether the provider was asked.
func (f *moderationFixture) gate(guest bool, jwt string) (status int, code string, reached bool) {
	f.t.Helper()
	path := f.root + "/calls/" + f.call + "/transport"
	if guest {
		path = "/api/meeting-guest/calls/" + f.call + "/transport"
	}
	before := f.lk.transports.Load()
	w := rawRequest(f.t, f.s, "GET", path+"/rtc?access_token="+jwt, nil, nil, nil)
	reached = f.lk.transports.Load() != before
	var body map[string]any
	if !reached {
		_ = json.Unmarshal(w.Body.Bytes(), &body)
	}
	return w.Code, errorCode(body), reached
}

func (f *moderationFixture) refusedThenRejoins(t *testing.T, name string, guest bool, old string, fresh func() (string, liveKitClaims), dropped string) {
	t.Helper()
	if st, code, reached := f.gate(guest, old); reached || st != 403 || code != "call_token_outdated" {
		t.Errorf("%s: the old token reached the provider=%v (%d %s)", name, reached, st, code)
	}
	jwt, claims := fresh()
	if slices.Contains(sourcesOf(claims), dropped) {
		t.Errorf("%s: the fresh token still grants %s", name, dropped)
	}
	if st, code, reached := f.gate(guest, jwt); !reached {
		t.Errorf("%s: the fresh token is refused: %d %s", name, st, code)
	}
}

func TestMeetingTokenIssuedBeforeARestrictionIsRefused(t *testing.T) {
	f := newModerationFixture(t)
	issue := func(c *http.Cookie) func() (string, liveKitClaims) {
		return func() (string, liveKitClaims) {
			st, claims, b := f.token(c)
			if st != 200 {
				t.Fatalf("token %d %v", st, b)
			}
			return b["token"].(string), claims
		}
	}
	for _, c := range []struct{ action, source string }{{"mute", "microphone"}, {"stop_video", "camera"}, {"stop_share", "screen_share"}} {
		old, _ := issue(f.aliceC)()
		f.must(f.ownerC, c.action, map[string]any{"targetKind": "member", "targetId": f.alice})
		f.refusedThenRejoins(t, "member "+c.action, false, old, issue(f.aliceC), c.source)
	}
	// Mute everyone reaches a person who has a token but is not connected.
	old, _ := issue(f.bobC)()
	f.must(f.ownerC, "mute_all", map[string]any{"allowUnmute": false})
	f.refusedThenRejoins(t, "member mute_all", false, old, issue(f.bobC), "microphone")

	f.must(f.ownerC, "set_allow_unmute", map[string]any{"allowUnmute": true})
	gC, gid, _, _ := f.admittedWithGrant("Supplier Sam")
	guest := func() (string, liveKitClaims) {
		st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, gC)
		if st != 200 {
			t.Fatalf("guest token %d %v", st, b)
		}
		claims, e := parseCallToken(b["token"].(string), testLiveKitSecret, testLiveKitKey)
		if e != nil {
			t.Fatal(e)
		}
		return b["token"].(string), claims
	}
	for _, c := range []struct{ action, source string }{{"mute", "microphone"}, {"stop_video", "camera"}} {
		old, _ := guest()
		f.must(f.ownerC, c.action, guestTarget(gid))
		f.refusedThenRejoins(t, "guest "+c.action, true, old, guest, c.source)
	}
	// Stopping a guest's screen share takes nothing from its token (guests
	// never share), so the token stays good.
	kept, _ := guest()
	f.must(f.ownerC, "stop_share", guestTarget(gid))
	if st, code, reached := f.gate(true, kept); !reached {
		t.Errorf("guest stop_share refused a token that never could share: %d %s", st, code)
	}
	// A token without a source list may publish everything: refused while
	// the person is restricted.
	_, claims := issue(f.aliceC)()
	delete(claims.Video, "canPublishSources")
	claims.Video["canPublish"] = true
	open, e := signCallToken(claims, testLiveKitSecret)
	if e != nil {
		t.Fatal(e)
	}
	if st, code, reached := f.gate(false, open); reached || code != "call_token_outdated" {
		t.Errorf("a token without a source list reached the provider=%v (%d %s)", reached, st, code)
	}
}

func TestMeetingClaimHostRefusesRemovedAndAbsentClaimers(t *testing.T) {
	f := newModerationFixture(t)
	f.s.db.Model(&Membership{}).Where("company_id=? AND user_id IN ?", f.cid, []string{f.alice, f.peer}).Update("role", "admin")
	f.token(f.aliceC)
	f.must(f.ownerC, "remove", map[string]any{"targetKind": "member", "targetId": f.alice})
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/leave", map[string]any{"transferTo": f.bob}, f.ownerC)
	if meOf(f.state(f.aliceC))["canClaimHost"] != false {
		t.Error("a removed admin is offered the host role")
	}
	if st, b := f.moderate(f.aliceC, "claim_host", nil); st != 403 || errorCode(b) != "meeting_removed" {
		t.Errorf("a removed admin claims the host role: %d %s", st, errorCode(b))
	}
	if meOf(f.state(f.peerC))["canClaimHost"] != false {
		t.Error("an admin outside the call is offered the host role")
	}
	if st, b := f.moderate(f.peerC, "claim_host", nil); st != 422 || errorCode(b) != "claimer_not_present" {
		t.Errorf("an admin outside the call claims the host role: %d %s", st, errorCode(b))
	}
}

// The real gateway against a provider that accepts the socket: a connect is
// recorded as presence and kept fresh, and a restricted person's permissions
// are queued again; a token from before the mute is refused on both paths.
func TestMeetingGatewayRecordsPresenceAndRequeuesPermissions(t *testing.T) {
	f := newModerationFixture(t)
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rtc" {
			_, _ = w.Write([]byte(`{}`))
			return
		}
		ws, e := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
		if e != nil {
			return
		}
		_, _, _ = ws.Read(r.Context())
		_ = ws.CloseNow()
	}))
	t.Cleanup(provider.Close)
	configureTestLiveKit(f.s, provider.URL)
	server := httptest.NewServer(f.s)
	t.Cleanup(server.Close)
	ctx, cancel := context.WithTimeout(t.Context(), 60*time.Second)
	defer cancel()
	connect := func(jwt string) (*websocket.Conn, int) {
		ws, response, e := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+f.root+"/calls/"+f.call+"/transport/rtc?access_token="+jwt, nil)
		if e != nil {
			if response == nil {
				t.Fatal(e)
			}
			return nil, response.StatusCode
		}
		return ws, 101
	}
	row := func() ConnectMeetingParticipant {
		var p ConnectMeetingParticipant
		f.s.db.First(&p, "occurrence_id=? AND principal_id=?", f.occurrence, f.alice)
		return p
	}
	_, _, issued := f.token(f.aliceC)
	if row().InCallAt != nil || moderationParticipantOf(f.state(f.ownerC), f.alice)["inCall"] != false {
		t.Fatal("a token alone counts as being in the call")
	}
	if meeting, _ := issued["meeting"].(map[string]any); meeting["occurrenceId"] != f.occurrence || meeting["meetingId"] != f.meeting {
		t.Fatalf("token answer %v", issued["meeting"])
	}
	f.must(f.ownerC, "mute", member(f.alice))
	f.runProvider() // "Not found" at the provider: settled before the connect.
	if _, st := connect(issued["token"].(string)); st != 403 {
		t.Fatalf("token from before the mute connected: %d", st)
	}
	validate, e := http.Get(server.URL + f.root + "/calls/" + f.call + "/transport/rtc/validate?access_token=" + issued["token"].(string))
	if e != nil {
		t.Fatal(e)
	}
	var refused map[string]any
	_ = json.NewDecoder(validate.Body).Decode(&refused)
	_ = validate.Body.Close()
	if validate.StatusCode != 403 || errorCode(refused) != "call_token_outdated" {
		t.Fatalf("validate %d %v", validate.StatusCode, refused)
	}
	_, claims, fresh := f.token(f.aliceC)
	if sources := sourcesOf(claims); slices.Contains(sources, "microphone") || !slices.Contains(sources, "camera") {
		t.Fatalf("fresh token after the mute %v", sources)
	}
	// Alice unmutes herself before connecting: the provider was asked while
	// she was not connected yet (settled as not found), so the connect asks
	// again (T043's requeueCallPermission) with what she may publish now.
	f.must(f.aliceC, "unmute_self", nil)
	f.runProvider()
	before := f.provider.count()
	ws, st := connect(fresh["token"].(string))
	if st != 101 {
		t.Fatalf("fresh token refused: %d", st)
	}
	defer func() { _ = ws.CloseNow() }()
	f.runProvider()
	if op := f.provider.last(claims.Subject); f.provider.count() <= before || op.op != "update" || !slices.Contains(op.sources, "microphone") || !slices.Contains(op.sources, "camera") {
		t.Fatalf("connected without the current permissions being sent again: %+v", op)
	}
	first := row().InCallAt
	if first == nil || moderationParticipantOf(f.state(f.ownerC), f.alice)["inCall"] != true {
		t.Fatal("connect not recorded")
	}
	// The open socket keeps the presence fresh.
	for deadline := time.Now().Add(25 * time.Second); !row().InCallAt.After(*first); time.Sleep(200 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("presence not renewed while connected")
		}
	}
}

// seen sets when people were last connected to the running call.
func (f *moderationFixture) seen(ago time.Duration, users ...string) {
	f.t.Helper()
	at := time.Now().UTC().Add(-ago)
	if e := f.s.db.Model(&ConnectMeetingParticipant{}).Where("occurrence_id=? AND principal_id IN ?", f.occurrence, users).Update("in_call_at", at).Error; e != nil {
		f.t.Fatal(e)
	}
}

// A host who is away from the running call for two minutes can be replaced:
// by a co-host in the call first, then by an admin in the call.
func TestMeetingClaimFromAnAwayHost(t *testing.T) {
	f := newModerationFixture(t)
	f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, f.peer).Update("role", "admin")
	f.join(f.ownerC)
	f.join(f.bobC)
	f.letIn(f.peerC, f.ownerC)
	f.join(f.peerC)
	f.join(f.aliceC)
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	f.must(f.ownerC, "mute_all", map[string]any{"allowUnmute": false})
	f.boundAgo(time.Hour)
	f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Update("start_at", time.Now().UTC().Add(-time.Hour))

	// Away for less than two minutes: nobody claims.
	f.seen(90*time.Second, f.owner)
	if b := f.state(f.bobC); b["hostAvailable"] != true || meOf(b)["canClaimHost"] != false {
		t.Fatalf("host away for 90 s is gone already: %v", b)
	}
	if st, b := f.moderate(f.bobC, "claim_host", nil); st != 409 || errorCode(b) != "host_present" {
		t.Fatalf("early claim %d %v", st, b)
	}
	f.seen(3*time.Minute, f.owner)
	if b := f.state(f.bobC); b["hostAvailable"] != false || meOf(b)["canClaimHost"] != true {
		t.Fatalf("away host still holds the meeting: %v", b)
	}
	// The co-host in the call goes first; a participant never.
	if st, b := f.moderate(f.peerC, "claim_host", nil); st != 409 || errorCode(b) != "cohost_present" {
		t.Fatalf("admin before the co-host %d %v", st, b)
	}
	if st, b := f.moderate(f.aliceC, "claim_host", nil); st != 403 || errorCode(b) != "claim_not_allowed" {
		t.Fatalf("participant claims %d %v", st, b)
	}
	// A co-host who is not connected does not hold it up and cannot claim.
	f.seen(time.Minute, f.bob)
	if st, b := f.moderate(f.bobC, "claim_host", nil); st != 422 || errorCode(b) != "claimer_not_present" {
		t.Fatalf("absent co-host claims %d %v", st, b)
	}
	claimed := f.must(f.peerC, "claim_host", nil)
	if claimed["moderation"].(map[string]any)["hostId"] != f.peer || meOf(claimed)["role"] != "host" {
		t.Fatalf("admin claim %v", claimed)
	}
	audit := connectAudits(t, f.s, f.cid, "connect_meeting_host_claimed")
	if len(audit) != 1 || !strings.Contains(fmt.Sprintf("%+v", audit[0]), "host_away") {
		t.Fatalf("claim audit %+v", audit)
	}
	// The old host comes back as an ordinary participant, under the lock.
	f.join(f.ownerC)
	if b := f.state(f.ownerC); meOf(b)["role"] != "participant" || meOf(b)["canModerate"] != false || meOf(b)["canUnmute"] != false || meOf(b)["audioMuted"] != true {
		t.Fatalf("returning host %v", meOf(b))
	}
	if st, b := f.moderate(f.ownerC, "claim_host", nil); st != 409 || errorCode(b) != "host_present" {
		t.Fatalf("old host takes it back from a present host %d %v", st, b)
	}
	// Guests keep their access while the host is merely away.
	var m ConnectMeeting
	f.s.db.First(&m, "id=?", f.meeting)
	f.seen(3*time.Minute, f.peer)
	if ok, e := meetingOccurrenceHostAvailable(f.s.db, m, f.occurrence); e != nil || !ok {
		t.Fatalf("guest access depends on the host's connection: %v %v", ok, e)
	}
}

// A host who never joined is away two minutes after the call started, and
// nobody is "away" while no call runs.
func TestMeetingClaimFromAHostWhoNeverJoined(t *testing.T) {
	f := newModerationFixture(t)
	f.join(f.bobC)
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	if st, b := f.moderate(f.bobC, "claim_host", nil); st != 409 || errorCode(b) != "host_present" {
		t.Fatalf("claim right after the start %d %v", st, b)
	}
	f.boundAgo(3 * time.Minute)
	f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Update("start_at", time.Now().UTC().Add(-3*time.Minute))
	f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Update("state", "ended")
	if st, b := f.moderate(f.bobC, "claim_host", nil); st != 409 || errorCode(b) != "host_present" {
		t.Fatalf("claim while no call runs %d %v", st, b)
	}
	f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Update("state", "active")
	if b := f.must(f.bobC, "claim_host", nil); b["moderation"].(map[string]any)["hostId"] != f.bob {
		t.Fatalf("claim from a host who never joined %v", b)
	}
}

// A co-host role that ended with a leave and rejoin of the room leaves no
// exception to the audio lock behind, even one asked for while co-host.
func TestMeetingLapsedCohostIsHeldByTheAudioLock(t *testing.T) {
	f := newModerationFixture(t)
	f.join(f.bobC)
	f.must(f.ownerC, "mute", member(f.bob))
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	f.must(f.ownerC, "request_unmute", member(f.bob))
	f.must(f.ownerC, "set_allow_unmute", map[string]any{"allowUnmute": false})
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/leave", map[string]any{}, f.bobC)
	var room Conversation
	f.s.db.First(&room, "id=?", f.room)
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": room.Version, "userId": f.bob, "role": "member", "active": true}, f.ownerC)
	if me := meOf(f.state(f.bobC)); me["role"] != "participant" || me["canUnmute"] != false {
		t.Fatalf("after the rejoin %v", me)
	}
	if st, b := f.moderate(f.bobC, "unmute_self", nil); st != 403 || errorCode(b) != "unmute_locked" {
		t.Fatalf("lapsed co-host unmutes under the lock %d %v", st, b)
	}
	f.join(f.bobC)
	var p ConnectMeetingParticipant
	f.s.db.First(&p, "occurrence_id=? AND principal_id=?", f.occurrence, f.bob)
	if p.UnmuteAllowed || p.Role != meetingRoleParticipant || p.RoleEpoch != 0 {
		t.Fatalf("lapsed role kept %+v", p)
	}
	// A moderator can still ask them to unmute, like anyone.
	f.must(f.ownerC, "request_unmute", member(f.bob))
	f.must(f.bobC, "unmute_self", nil)
}

// Fix round 3: someone removed from the occurrence is never its host or a
// co-host, also when they take the series over as organizer (which they may:
// that route manages the series, not this occurrence).
func TestMeetingRemovedOrganizerIsNotHost(t *testing.T) {
	f := newModerationFixture(t)
	f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, f.alice).Update("role", "admin")
	f.join(f.aliceC)
	f.join(f.bobC)
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	gC, gid, _, _ := f.admittedWithGrant("Supplier Sam")
	f.must(f.ownerC, "remove", member(f.alice))
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/leave", map[string]any{"transferTo": f.peer}, f.ownerC)
	var m ConnectMeeting
	f.s.db.First(&m, "id=?", f.meeting)
	taken := financeOK(t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/organizer", map[string]any{"userId": f.alice, "expectedVersion": m.Version}, f.aliceC)
	if taken["organizerId"] != f.alice {
		t.Fatalf("series takeover %v", taken)
	}
	view := f.state(f.aliceC)
	if me := meOf(view); me["role"] != "participant" || me["canModerate"] != false || me["canManageRoles"] != false || me["canEndForAll"] != false || me["canRecord"] != false || me["canClaimHost"] != false {
		t.Errorf("a removed organizer is offered host controls: %v", me)
	}
	if view["hostAvailable"] != false || moderationParticipantOf(view, f.alice)["role"] == "host" {
		t.Errorf("a removed organizer is shown as the host: %v", view)
	}
	for _, c := range []struct {
		action string
		extra  map[string]any
	}{
		{"end_for_all", nil}, {"lock", map[string]any{"locked": true}}, {"mute_all", map[string]any{"allowUnmute": false}}, {"set_allow_unmute", map[string]any{"allowUnmute": false}},
		{"mute", member(f.bob)}, {"request_unmute", member(f.bob)}, {"stop_video", member(f.bob)}, {"stop_share", member(f.bob)}, {"allow_share", member(f.bob)}, {"remove", member(f.bob)},
		{"promote_cohost", member(f.bob)}, {"demote_cohost", member(f.bob)}, {"transfer_host", member(f.bob)}, {"readmit", member(f.peer)},
		{"deny_guest", guestTarget(gid)}, {"admit_guest", guestTarget(gid)}, {"claim_host", nil}, {"unmute_self", nil}, {"start_video_self", nil},
	} {
		if st, b := f.moderate(f.aliceC, c.action, c.extra); st != 403 {
			t.Errorf("a removed organizer may %s: %d %v", c.action, st, errorCode(b))
		}
	}
	var o ConnectMeetingOccurrence
	f.s.db.First(&m, "id=?", f.meeting)
	f.s.db.First(&o, "id=?", f.occurrence)
	scope, e := conversationAccess(f.s.db, f.alice, f.cid, f.room)
	if e != nil {
		t.Fatal(e)
	}
	if may, e := meetingCanRecord(f.s.db, scope, CommunicationCall{ID: f.call, CompanyID: f.cid}); e != nil || may {
		t.Errorf("a removed organizer may record: %v %v", may, e)
	}
	// With nobody else to host, the occurrence has no host for its guests.
	if st, _, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, gC); st == 200 {
		t.Error("a removed organizer keeps the guests in")
	}
	// The co-host in the call takes over, may let them back in, and then they
	// are an ordinary participant.
	f.must(f.bobC, "claim_host", nil)
	f.must(f.bobC, "readmit", member(f.alice))
	if me := meOf(f.state(f.aliceC)); me["role"] != "participant" || me["removed"] != false {
		t.Errorf("re-admitted organizer %v", me)
	}
}

// Calls can start up to 15 minutes early: nobody takes the host role over
// before the meeting is due, only two minutes after the scheduled start.
func TestMeetingClaimWaitsForTheScheduledStart(t *testing.T) {
	f := newModerationFixture(t)
	f.join(f.bobC)
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	f.boundAgo(12 * time.Minute)
	starts := func(in time.Duration) {
		f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Update("start_at", time.Now().UTC().Add(in))
	}
	for _, in := range []time.Duration{3 * time.Minute, -time.Minute} {
		starts(in)
		f.join(f.bobC)
		if st, b := f.moderate(f.bobC, "claim_host", nil); st != 409 || errorCode(b) != "host_present" {
			t.Fatalf("claim with the start %v from now: %d %v", in, st, b)
		}
		if b := f.state(f.bobC); b["hostAvailable"] != true || meOf(b)["canClaimHost"] != false {
			t.Fatalf("offered with the start %v from now", in)
		}
	}
	starts(-3 * time.Minute)
	f.must(f.bobC, "claim_host", nil)
}

// The presence write follows the clock, not the number of checks: slow
// checks do not stretch it past the 30 s that count as in the call.
func TestMeetingPresenceHeartbeatFollowsTheClock(t *testing.T) {
	f := newModerationFixture(t)
	f.join(f.aliceC)
	f.seen(25*time.Second, f.alice)
	at := func() time.Time {
		var p ConnectMeetingParticipant
		f.s.db.First(&p, "occurrence_id=? AND principal_id=?", f.occurrence, f.alice)
		return *p.InCallAt
	}
	before, recent := at(), time.Now().Add(-callPresenceInterval/2)
	for range 30 {
		if last := f.s.meetingSeen(t.Context(), recent, f.cid, f.call, f.alice); !last.Equal(recent) {
			t.Fatal("written before the interval passed")
		}
	}
	if !at().Equal(before) {
		t.Fatal("presence moved before the interval passed")
	}
	due := time.Now().Add(-callPresenceInterval)
	if last := f.s.meetingSeen(t.Context(), due, f.cid, f.call, f.alice); !last.After(due) || !at().After(before) {
		t.Fatal("the first check after the interval did not write")
	}
	// A failed write is due again at the next check.
	gone, cancel := context.WithCancel(t.Context())
	cancel()
	if last := f.s.meetingSeen(gone, due, f.cid, f.call, f.alice); !last.Equal(due) {
		t.Fatal("a failed write counted as done")
	}
}
