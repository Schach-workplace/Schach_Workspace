package platform

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T018.01: the revocation matrix. Each row applies one transition to an
// actor that holds every kind of credential and live subscription the
// platform issues (session cookie, v2 socket, v1 room stream, signed replay
// cursor, call grant, push registration, device), then probes every surface.
// A surface is "allow" when it still returns the private content or accepts
// the write, and "deny" otherwise. Every deny of a live surface also records
// how long after the committed transition it took effect.
//
// Guest principals (T037, meeting guests) have their own rows in
// TestRevocationMatrixGuest below; external shared-channel guests are T052.

// matrixLiveKit is a fake LiveKit RoomService that records every provider
// operation with its arrival time. Real LiveKit eviction is lab-only.
type matrixLiveKit struct {
	server *httptest.Server
	mu     sync.Mutex
	ops    []matrixProviderCall
	// occupied makes ListParticipants report one participant, so the
	// occupancy worker never ends the call during a timing run.
	occupied atomic.Bool
	// fail answers every operation with a 500 that echoes the request's
	// bearer token (the redaction test checks it goes nowhere).
	fail    atomic.Bool
	bearers []string
	// transports counts proxied call-transport requests (/rtc). The fake
	// answers them with a body cut short, so the reverse proxy reaches its
	// own error logging (the redaction test checks that path).
	transports atomic.Int64
}

type matrixProviderCall struct {
	op, room, identity string
	at                 time.Time
}

func newMatrixLiveKit(t *testing.T) *matrixLiveKit {
	t.Helper()
	f := &matrixLiveKit{}
	f.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/rtc" {
			f.transports.Add(1)
			w.Header().Set("Content-Length", "4096")
			w.WriteHeader(200)
			_, _ = w.Write([]byte("partial"))
			if flusher, ok := w.(http.Flusher); ok {
				flusher.Flush()
			}
			if conn, _, e := http.NewResponseController(w).Hijack(); e == nil {
				_ = conn.Close()
			}
			return
		}
		op := strings.TrimPrefix(r.URL.Path, "/twirp/livekit.RoomService/")
		if op == r.URL.Path || !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
			http.Error(w, "unexpected provider call", 400)
			return
		}
		body := map[string]string{}
		_ = json.NewDecoder(r.Body).Decode(&body)
		f.mu.Lock()
		f.bearers = append(f.bearers, strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
		f.mu.Unlock()
		if f.fail.Load() {
			http.Error(w, "provider refused "+r.Header.Get("Authorization"), 500)
			return
		}
		f.mu.Lock()
		f.ops = append(f.ops, matrixProviderCall{op: op, room: body["room"], identity: body["identity"], at: time.Now()})
		f.mu.Unlock()
		if op == "ListParticipants" {
			if f.occupied.Load() {
				_, _ = w.Write([]byte(`{"participants":[{"identity":"present"}]}`))
				return
			}
			_, _ = w.Write([]byte(`{"participants":[]}`))
			return
		}
		_, _ = w.Write([]byte(`{}`))
	}))
	t.Cleanup(f.server.Close)
	return f
}

// T039 helpers.
func (f *matrixFixture) moderationPath() string {
	return "/api/companies/" + f.cid + "/meetings/" + f.meeting + "/occurrences/" + f.meetingOccurrence + "/moderation"
}

func meOfMatrix(b map[string]any) map[string]any {
	if m, ok := b["moderation"].(map[string]any); ok {
		if me, ok := m["me"].(map[string]any); ok {
			return me
		}
	}
	return map[string]any{}
}

// matrixNewMembership lists the transitions after which the actor holds a
// new room membership (a new epoch): a co-host role granted under the old
// one is gone (T039). Observed: removal and re-add, and the three rejoins.
var matrixNewMembership = map[string]bool{
	"room_epoch":       true,
	"invite_rejoin":    true,
	"public_rejoin":    true,
	"from_join_rejoin": true,
}

// removedAt reports when the provider first received RemoveParticipant for identity.
func (f *matrixLiveKit) removedAt(identity string) (time.Time, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, op := range f.ops {
		if op.op == "RemoveParticipant" && op.identity == identity {
			return op.at, true
		}
	}
	return time.Time{}, false
}

// matrixPush records the events the provider was asked to push, per device.
type matrixPush struct {
	mu   sync.Mutex
	sent map[string][]PushHint
}

func (p *matrixPush) Send(_ context.Context, d CommunicationDevice, hint PushHint) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.sent == nil {
		p.sent = map[string][]PushHint{}
	}
	p.sent[d.ID] = append(p.sent[d.ID], hint)
	return nil
}

func (p *matrixPush) hints(device string) []PushHint {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]PushHint(nil), p.sent[device]...)
}

type matrixFixture struct {
	t                           *testing.T
	s                           *Server
	server                      *httptest.Server
	lk                          *matrixLiveKit
	push                        *matrixPush
	role                        string
	cid, otherCID               string
	owner, actor, peer, eve     string
	ownerC, actorC, peerC, eveC *http.Cookie
	posterC                     *http.Cookie
	room, dm, target            string
	word, secretID, mediaID     string
	media                       []byte
	call, grantID, identity     string
	token                       string
	claims                      liveKitClaims
	device, pushDevice          string
	eveDevice                   string
	cursor                      string
	meeting, meetingOccurrence  string
	absentMeeting               string // T039: its organizer can no longer host
	meetingGuest                string
	breakouts                   matrixBreakouts // T042
	v2, v1                      *v2Client
	afterSeq                    int64
	blocked                     bool
	transitioned                time.Time
	latency                     map[string]time.Duration
}

// matrixToken signs claims again, for another provider identity when given.
func matrixToken(t *testing.T, claims liveKitClaims, subject string) string {
	t.Helper()
	if subject != "" {
		claims.Subject = subject
	}
	token, e := signCallToken(claims, testLiveKitSecret)
	if e != nil {
		t.Fatal(e)
	}
	return token
}

// matrixBreakouts is the T042 meeting with open rooms the actor is in.
type matrixBreakouts struct {
	base, occurrence, room string
	generation             int64
	claims                 liveKitClaims
}

// openMatrixBreakouts gives the poster a third meeting with a running call,
// the actor its co-host, and opens one breakout room with the actor in it.
func (f *matrixFixture) openMatrixBreakouts() {
	f.t.Helper()
	root := "/api/companies/" + f.cid
	m := financeOK(f.t, f.s, "POST", root+"/meetings", map[string]any{"conversationId": f.target, "retryKey": "matrix-breakouts", "title": "Matrix workshop", "kind": "one_time",
		"timeZone": "UTC", "localStart": time.Now().UTC().Add(4 * time.Hour).Format(wallTimeLayout), "durationMinutes": 30, "inviteeIds": []string{f.actor}}, f.posterC)
	id := m["id"].(string)
	x := &f.breakouts
	x.occurrence = asList(m["occurrences"])[0].(map[string]any)["id"].(string)
	x.base = root + "/meetings/" + id + "/occurrences/" + x.occurrence + "/breakouts"
	financeOK(f.t, f.s, "POST", strings.TrimSuffix(x.base, "breakouts")+"moderation", map[string]any{"action": "promote_cohost", "targetKind": "member", "targetId": f.actor}, f.posterC)
	// Its call starts hours early, so the row is written directly.
	poster := f.owner
	if f.target == f.dm {
		poster = f.peer
	}
	call := CommunicationCall{ID: newID("call"), CompanyID: f.cid, ConversationID: f.target, CreatedBy: poster, RetryKey: "matrix-breakouts", Kind: "audio", Room: newID("room"), State: "active", Version: 1, CreatedAt: nowString()}
	if e := f.s.db.Create(&call).Error; e != nil {
		f.t.Fatal(e)
	}
	if e := f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", x.occurrence).Update("call_id", call.ID).Error; e != nil {
		f.t.Fatal(e)
	}
	financeOK(f.t, f.s, "POST", x.base, map[string]any{"expectedVersion": 0, "rooms": []map[string]any{{"name": "Matrix room", "people": []map[string]any{{"kind": "member", "id": f.actor}}}}}, f.posterC)
	financeOK(f.t, f.s, "POST", x.base+"/open", map[string]any{"expectedVersion": 1}, f.posterC)
	me := financeOK(f.t, f.s, "GET", x.base, nil, f.actorC)["me"].(map[string]any)
	x.room, x.generation = me["roomId"].(string), num(me["generation"])
	token := financeOK(f.t, f.s, "POST", x.base+"/token", map[string]any{"deviceId": f.device, "roomId": x.room, "generation": x.generation}, f.actorC)["token"].(string)
	claims, e := parseCallToken(token, testLiveKitSecret, testLiveKitKey)
	if e != nil {
		f.t.Fatal(e)
	}
	x.claims = claims
}

const matrixWord = "zirconledger"

// newMatrixFixture builds company A (owner, actor with role, peer) and
// company B (the owner and Eve). The target is a private group, or the
// actor/peer DM when dm is set. Before any transition the actor holds a
// session, a push-enabled device, a call grant, a replay cursor, a v2
// subscription and a v1 stream for the target, and an undelivered push.
func newMatrixFixture(t *testing.T, role string, dm bool, realtime ...RealtimeOptions) *matrixFixture {
	t.Helper()
	options := RealtimeOptions{PollInterval: 50 * time.Millisecond, RevalidateInterval: 100 * time.Millisecond, Heartbeat: 5 * time.Second}
	if len(realtime) > 0 {
		options = realtime[0]
	}
	s, _ := testServer(t)
	f := &matrixFixture{t: t, s: s, role: role, latency: map[string]time.Duration{}}
	f.ownerC = login(t, s, "founder@example.com")
	f.cid = firstCompany(t, s, f.ownerC)
	f.owner = me(t, s, f.ownerC)
	f.lk = newMatrixLiveKit(t)
	configureTestLiveKit(s, f.lk.server.URL)
	files, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	s.opts.MediaStore, s.opts.MediaScanner = files, cleanTestScanner{}
	f.push = &matrixPush{}
	s.opts.PushSender = f.push
	s.useRealtime(options)
	f.actor = addPerson(t, s, f.ownerC, f.cid, "actor@example.com", role)
	f.peer = addPerson(t, s, f.ownerC, f.cid, "peer@example.com", "member")
	f.actorC, f.peerC = login(t, s, "actor@example.com"), login(t, s, "peer@example.com")
	st, other, w := req(t, s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	f.otherCID = other["id"].(string)
	f.eve = addPerson(t, s, f.ownerC, f.otherCID, "eve@example.com", "member")
	f.eveC = login(t, s, "eve@example.com")
	f.room = newConversation(t, s, f.ownerC, f.cid, []string{f.owner, f.actor, f.peer}, "group")
	f.dm = newConversation(t, s, f.peerC, f.cid, []string{f.peer, f.actor}, "dm")
	f.target, f.posterC = f.room, f.ownerC
	if dm {
		f.target, f.posterC = f.dm, f.peerC
	}
	root := "/api/companies/" + f.cid
	f.device = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Matrix actor", "pushProvider": "fcm", "pushToken": "matrix-actor-push"}, f.actorC)["id"].(string)
	f.pushDevice = f.device
	f.eveDevice = financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Matrix eve", "pushProvider": "fcm", "pushToken": "matrix-eve-push"}, f.eveC)["id"].(string)
	f.word = matrixWord
	f.media = []byte("matrix private attachment bytes")
	f.mediaID = uploadCleanTestMedia(t, s, f.posterC, f.cid, f.target, "plan.txt", f.media)
	msg := financeOK(t, s, "POST", root+"/conversations/"+f.target+"/messages", map[string]any{"clientMessageId": "matrix-secret", "body": "Quarterly " + f.word, "mediaIds": []string{f.mediaID}}, f.posterC)["message"].(map[string]any)
	f.secretID = msg["id"].(string)
	// The other participants read the secret, so seen-by holds positions
	// that a later membership interval must not reveal (clamped to 0).
	head := f.conversationHead()
	for _, reader := range []*http.Cookie{f.ownerC, f.peerC} {
		if reader == f.ownerC && dm {
			continue
		}
		financeOK(t, s, "POST", root+"/conversations/"+f.target+"/read", map[string]any{"sequence": head}, reader)
	}
	f.call = financeOK(t, s, "POST", root+"/conversations/"+f.target+"/calls", map[string]any{"kind": "audio", "retryKey": "matrix"}, f.posterC)["id"].(string)
	token := financeOK(t, s, "POST", root+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.device}, f.actorC)["token"].(string)
	claims, e := parseCallToken(token, testLiveKitSecret, testLiveKitKey)
	if e != nil {
		t.Fatal(e)
	}
	f.claims, f.identity, f.token = claims, claims.Subject, token
	var grant CommunicationCallGrant
	if e := s.db.First(&grant, "call_id=? AND user_id=? AND active=?", f.call, f.actor, true).Error; e != nil {
		t.Fatal(e)
	}
	f.grantID = grant.ID
	// T036: the poster's meeting in the target, with the actor invited.
	meeting := financeOK(t, s, "POST", root+"/meetings", map[string]any{"conversationId": f.target, "retryKey": "matrix-meeting", "title": "Matrix review", "kind": "one_time",
		"timeZone": "UTC", "localStart": time.Now().UTC().Add(2 * time.Hour).Format(wallTimeLayout), "durationMinutes": 30, "inviteeIds": []string{f.actor}}, f.posterC)
	f.meeting = meeting["id"].(string)
	f.meetingOccurrence = asList(meeting["occurrences"])[0].(map[string]any)["id"].(string)
	// T037: a guest waiting in that meeting's lobby (redemption opens only
	// near the start, so the row is written directly from an issued link).
	link := financeOK(t, s, "POST", root+"/meetings/"+f.meeting+"/guest-links", map[string]any{"occurrenceId": f.meetingOccurrence}, f.posterC)["link"].(map[string]any)["id"].(string)
	f.meetingGuest = newID("mgst")
	if e := s.db.Create(&ConnectMeetingGuest{ID: f.meetingGuest, CompanyID: f.cid, MeetingID: f.meeting, OccurrenceID: f.meetingOccurrence, ConversationID: f.target, LinkID: link, DisplayName: "Matrix Guest", SessionHash: meetingGuestHash(guestSessionPrefix, newID("raw")), State: guestWaiting, Version: 1, CreatedAt: time.Now().UTC()}).Error; e != nil {
		t.Fatal(e)
	}
	// T039: the organizer makes the actor a co-host of that occurrence.
	financeOK(t, s, "POST", root+"/meetings/"+f.meeting+"/occurrences/"+f.meetingOccurrence+"/moderation", map[string]any{"action": "promote_cohost", "targetKind": "member", "targetId": f.actor}, f.posterC)
	// T039: a second meeting whose organizer can no longer host (a suspended
	// person who never was in the room), the actor a co-host of it: the
	// organizer-absent takeover case.
	absent := financeOK(t, s, "POST", root+"/meetings", map[string]any{"conversationId": f.target, "retryKey": "matrix-absent", "title": "Matrix handover", "kind": "one_time",
		"timeZone": "UTC", "localStart": time.Now().UTC().Add(3 * time.Hour).Format(wallTimeLayout), "durationMinutes": 30, "inviteeIds": []string{f.actor}}, f.posterC)
	f.absentMeeting = absent["id"].(string)
	absentOccurrence := asList(absent["occurrences"])[0].(map[string]any)["id"].(string)
	financeOK(t, s, "POST", root+"/meetings/"+f.absentMeeting+"/occurrences/"+absentOccurrence+"/moderation", map[string]any{"action": "promote_cohost", "targetKind": "member", "targetId": f.actor}, f.posterC)
	gone := addPerson(t, s, f.ownerC, f.cid, "gone-organizer@example.com", "member")
	if e := s.db.Model(&User{}).Where("id=?", gone).Update("suspended", true).Error; e != nil {
		t.Fatal(e)
	}
	if e := s.db.Model(&ConnectMeeting{}).Where("id=?", f.absentMeeting).Update("organizer_id", gone).Error; e != nil {
		t.Fatal(e)
	}
	f.openMatrixBreakouts()
	st, _, cursor, _ := syncPage(s, f.actorC, f.cid, f.target, "")
	if st != 200 || cursor == "" {
		t.Fatalf("replay cursor %d %q", st, cursor)
	}
	f.cursor = cursor
	// The secret message's pushes are queued (inbox rows exist) but not sent.
	if _, e := s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	f.server = httptest.NewServer(s)
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = s.DrainRealtime(ctx)
		f.server.Close()
	})
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	f.v2 = mustDialV2(t, ctx, f.server, f.cid, f.actorC)
	f.v2.send(map[string]any{"type": "subscribe", "inbox": true, "rooms": []map[string]any{{"id": f.target}}})
	f.v2.waitFor(isRoomType("ready", f.target), 3*time.Second)
	v1, response, e := dialTestSocket(t, ctx, f.server, "ws"+strings.TrimPrefix(f.server.URL, "http")+root+"/conversations/"+f.target+"/stream", f.actorC)
	if e != nil {
		t.Fatalf("dial v1 stream: %v %v", e, response)
	}
	f.v1 = v1
	f.v1.waitFor(func(m map[string]any) bool { return m["kind"] == "ready" }, 3*time.Second)
	return f
}

func (f *matrixFixture) conversationVersion(id string) int64 {
	var c Conversation
	if e := f.s.db.First(&c, "company_id=? AND id=?", f.cid, id).Error; e != nil {
		f.t.Fatal(e)
	}
	return c.Version
}

func (f *matrixFixture) conversationHead() int64 {
	var c Conversation
	if e := f.s.db.First(&c, "company_id=? AND id=?", f.cid, f.target).Error; e != nil {
		f.t.Fatal(e)
	}
	return c.NextSequence
}

// historyFloor is the actor's first visible sequence in the target now.
func (f *matrixFixture) historyFloor() int64 {
	var m ConversationMember
	if e := f.s.db.Where("company_id=? AND conversation_id=? AND user_id=?", f.cid, f.target, f.actor).First(&m).Error; e != nil {
		return 0
	}
	return m.HistoryFromSequence
}

func (f *matrixFixture) setRoomMember(active bool) {
	f.t.Helper()
	financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/members", map[string]any{"expectedVersion": f.conversationVersion(f.target), "userId": f.actor, "role": "member", "active": active}, f.ownerC)
}

func (f *matrixFixture) setArchived(archived bool) {
	f.t.Helper()
	financeOK(f.t, f.s, "PATCH", "/api/companies/"+f.cid+"/conversations/"+f.target, map[string]any{"expectedVersion": f.conversationVersion(f.target), "archived": archived}, f.ownerC)
}

func (f *matrixFixture) changeRole() {
	f.t.Helper()
	next := "viewer"
	if f.role == "admin" {
		next = "member"
	}
	financeOK(f.t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+f.actor, map[string]any{"role": next}, f.ownerC)
}

// postAfter makes the poster send one message after the transition and
// records its event sequence (-1 when the room no longer accepts it), so the
// socket probes can tell a delivered hint from an unrelated frame.
func (f *matrixFixture) postAfter() {
	f.afterSeq = -1
	st, b, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/messages", map[string]any{"clientMessageId": "matrix-after", "body": "After the change"}, f.posterC)
	if st != 200 {
		return
	}
	id := b["message"].(map[string]any)["id"].(string)
	var event CommunicationEvent
	if e := f.s.db.Where("company_id=? AND conversation_id=? AND message_id=?", f.cid, f.target, id).Order("sequence").First(&event).Error; e != nil {
		f.t.Fatal(e)
	}
	f.afterSeq = event.Sequence
}

// Probe outcomes. A live socket has a third outcome, silent: neither the
// post-transition hint nor an eviction arrived. Silent never satisfies a deny
// (the subscription may still be open behind a delivery filter) and never
// satisfies an allow when a new event was posted.
const (
	probeAllow  = "allow"
	probeDeny   = "deny"
	probeSilent = "silent"
)

func verdict(allowed bool) string {
	if allowed {
		return probeAllow
	}
	return probeDeny
}

// statusVerdict is verdict for an HTTP probe whose deny must be a real
// refusal (401, 403, 404 or 409): any other status (a 500, a validation
// error) is reported as itself, never counted as a deny (T039).
func statusVerdict(status int, allowed bool) string {
	if allowed {
		return probeAllow
	}
	if in(fmt.Sprint(status), "401", "403", "404", "409") {
		return probeDeny
	}
	return fmt.Sprintf("status %d", status)
}

// probeSocket reports whether c, opened before the transition, still delivers
// the post-transition event (allow), was evicted by a revoked frame or a close
// with no hint (deny; its delay from the committed transition is recorded
// under name), or did neither (silent).
//
// T020: after a rejoin the gateway may give the same socket a fresh inbox
// subscription at the new room epoch (a "ready" frame for the room after the
// revocation). Hints on that new subscription are the rejoined member's
// legitimate delivery, not the old subscription surviving, so they are not
// counted.
func (f *matrixFixture) probeSocket(name string, c *v2Client, hint func(map[string]any) bool, revoked func(map[string]any) bool) string {
	wait := 2500 * time.Millisecond
	if f.afterSeq < 0 {
		wait = 1500 * time.Millisecond
	}
	scan := func() (hinted bool, ended time.Time) {
		resubscribed := false
		for _, frame := range c.snapshot() {
			if frame.at.After(f.transitioned) && revoked(frame.body) && ended.IsZero() {
				ended = frame.at
				continue
			}
			if !ended.IsZero() && frame.body["type"] == "ready" && frame.body["conversationId"] == f.target {
				resubscribed = true
			}
			if f.afterSeq >= 0 && hint(frame.body) && !resubscribed {
				hinted = true
			}
		}
		return hinted, ended
	}
	deadline := time.Now().Add(wait)
	for {
		hinted, ended := scan()
		closed := false
		select {
		case <-c.closed:
			closed = true
		default:
		}
		if closed && ended.IsZero() {
			ended = time.Now()
		}
		if hinted {
			return probeAllow
		}
		if !ended.IsZero() {
			f.latency[name] = ended.Sub(f.transitioned)
			// A hint must not follow the revocation either.
			time.Sleep(150 * time.Millisecond)
			if again, _ := scan(); again {
				return probeAllow
			}
			return probeDeny
		}
		if time.Now().After(deadline) {
			// No revocation and no delivery. Without a new event to deliver
			// (the room refused the post) an unevicted subscription is still
			// open, which is the allowed state; with one, the hint went
			// missing on a socket that was never evicted.
			if f.afterSeq < 0 {
				return probeAllow
			}
			return probeSilent
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// assertPushAuthorized fails the test when a delivered push names an event
// the actor cannot read now: a dead session, another company, a room the
// actor left, or a message before the actor's history floor.
func (f *matrixFixture) assertPushAuthorized(hint PushHint) {
	f.t.Helper()
	var device CommunicationDevice
	var session SessionRecord
	var user User
	if f.s.db.First(&device, "id=?", f.pushDevice).Error != nil ||
		f.s.db.First(&session, "token_hash=?", device.SessionHash).Error != nil ||
		f.s.db.First(&user, "id=?", f.actor).Error != nil || !validCurrentSession(session, user) {
		f.t.Errorf("push %s delivered to a device without a valid session", hint.EventID)
		return
	}
	var event CommunicationEvent
	if e := f.s.db.First(&event, "id=?", hint.EventID).Error; e != nil || event.CompanyID != f.cid || hint.CompanyID != f.cid {
		f.t.Errorf("push %s names another company or no event: %v", hint.EventID, e)
		return
	}
	scope, e := conversationAccess(f.s.db, f.actor, f.cid, event.ConversationID)
	if e != nil {
		f.t.Errorf("push %s for a room the actor cannot read: %v", hint.EventID, e)
		return
	}
	if event.MessageSequence > 0 && event.MessageSequence < scope.HistoryFromSequence {
		f.t.Errorf("push %s for a message before the actor's history floor", hint.EventID)
	}
}

func matrixMessagesContain(b map[string]any, id string) bool {
	rows, _ := b["messages"].([]any)
	for _, row := range rows {
		if m, ok := row.(map[string]any); ok && m["id"] == id {
			return true
		}
	}
	return false
}

// matrixSearchHits reports whether a T023 search page lists the message.
func matrixSearchHits(b map[string]any, id string) bool {
	return matrixMessagesContain(map[string]any{"messages": b["results"]}, id)
}

type matrixSurface struct {
	name  string
	probe func(f *matrixFixture) string
}

// The order matters: live surfaces first (they observe the transition), then
// stale credentials, then fresh reads, then writes (which create state).
var matrixSurfaces = []matrixSurface{
	{"v2_socket", func(f *matrixFixture) string {
		return f.probeSocket("v2_socket", f.v2,
			func(m map[string]any) bool {
				return m["type"] == "hint" && m["conversationId"] == f.target && m["eventSequence"] == float64(f.afterSeq)
			},
			func(m map[string]any) bool {
				return m["type"] == "revoked" && (m["conversationId"] == nil || m["conversationId"] == f.target)
			})
	}},
	{"v1_stream", func(f *matrixFixture) string {
		return f.probeSocket("v1_stream", f.v1,
			func(m map[string]any) bool {
				return m["kind"] == "changed" && m["eventSequence"] == float64(f.afterSeq)
			},
			func(m map[string]any) bool { return m["kind"] == "refetch_required" })
	}},
	// Push: the actor's push device (registered under the original session)
	// had undelivered pushes queued before the transition; the worker then
	// runs. "allow" means a push for the target room reached that device.
	// Pushes are collapsed per room to the newest event, so the probe also
	// checks the invariant that matters in every row: each delivered push
	// names an event the actor could read at send time, under a valid session.
	{"push", func(f *matrixFixture) string {
		if _, e := f.s.RunCommunicationOutbox(f.t.Context(), 100); e != nil {
			f.t.Fatal(e)
		}
		if _, e := f.s.RunCommunicationPush(f.t.Context(), time.Now()); e != nil {
			f.t.Fatal(e)
		}
		delivered := false
		for _, hint := range f.push.hints(f.pushDevice) {
			f.assertPushAuthorized(hint)
			if hint.ConversationID == f.target {
				delivered = true
			}
		}
		return verdict(delivered)
	}},
	// T026: opening a notification for the secret message. The deep link
	// re-authorizes the room, the history window and the inbox row's company
	// access and room epochs, so it is allowed only while the notification
	// is still addressed to the actor's current access.
	{"notify_open", func(f *matrixFixture) string {
		var event CommunicationEvent
		if e := f.s.db.Where("company_id=? AND message_id=? AND kind=?", f.cid, f.secretID, "message_created").First(&event).Error; e != nil {
			f.t.Fatal(e)
		}
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/communication/notifications/"+event.ID+"/target", nil, f.actorC)
		return verdict(st == 200 && b["messageId"] == f.secretID)
	}},
	// T036: the meeting's reminder, made due after the transition and run
	// through the reminder worker, the outbox and the push worker. "allow"
	// means a reminder push for the target's meeting reached the actor's
	// push device.
	{"meeting_reminder", func(f *matrixFixture) string {
		if e := f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.meetingOccurrence).Updates(map[string]any{"reminder_at": time.Now().UTC().Add(-time.Second), "reminder_lease_token": "", "reminder_lease_until": nil}).Error; e != nil {
			f.t.Fatal(e)
		}
		if _, e := f.s.RunMeetingReminders(f.t.Context(), time.Now()); e != nil {
			f.t.Fatal(e)
		}
		if _, e := f.s.RunCommunicationOutbox(f.t.Context(), 100); e != nil {
			f.t.Fatal(e)
		}
		if _, e := f.s.RunCommunicationPush(f.t.Context(), time.Now()); e != nil {
			f.t.Fatal(e)
		}
		for _, hint := range f.push.hints(f.pushDevice) {
			var reminder ConnectMeetingReminder
			if f.s.db.First(&reminder, "event_id=?", hint.EventID).Error == nil && reminder.MeetingID == f.meeting {
				f.assertPushAuthorized(hint)
				return probeAllow
			}
		}
		return probeDeny
	}},
	{"call_grant", func(f *matrixFixture) string {
		started := time.Now()
		if e := f.s.authorizeCallGrant(f.t.Context(), f.claims, f.cid, f.call, false); e == nil {
			return probeAllow
		}
		// Denied: RTC eviction must follow. The grant is deactivated (in the
		// revoking transaction or by the sweep) and RemoveParticipant issued.
		if _, e := f.s.RunCallRevocations(f.t.Context()); e != nil {
			f.t.Errorf("call revocation sweep: %v", e)
		}
		var grant CommunicationCallGrant
		if e := f.s.db.First(&grant, "id=?", f.grantID).Error; e != nil || grant.Active {
			f.t.Errorf("denied grant still active: %v %v", grant.Active, e)
		}
		if _, e := f.s.RunCallCleanup(f.t.Context()); e != nil {
			f.t.Errorf("call cleanup: %v", e)
		}
		if at, ok := f.lk.removedAt(f.identity); !ok {
			f.t.Errorf("RemoveParticipant not issued for the denied grant")
		} else {
			f.latency["rtc_eviction_pipeline"] = at.Sub(started)
		}
		return probeDeny
	}},
	{"rest_read", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/messages", nil, f.actorC)
		return verdict(st == 200 && matrixMessagesContain(b, f.secretID))
	}},
	{"replay_cursor", func(f *matrixFixture) string {
		st, _, _, _ := syncPage(f.s, f.actorC, f.cid, f.target, f.cursor)
		return verdict(st == 200)
	}},
	{"search", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/communication/search?q="+url.QueryEscape(f.word), nil, f.actorC)
		return verdict(st == 200 && matrixMessagesContain(b, f.secretID))
	}},
	// T023: the paginated message search, with a room filter variant that
	// must agree (a hidden room answers 404, never results).
	{"search_v2", func(f *matrixFixture) string {
		base := "/api/companies/" + f.cid + "/connect/v2/search/messages?q=" + url.QueryEscape(f.word)
		st, b, _ := req(f.t, f.s, "GET", base, nil, f.actorC)
		found := st == 200 && matrixSearchHits(b, f.secretID)
		st, b, _ = req(f.t, f.s, "GET", base+"&hasFile=true&room="+f.target, nil, f.actorC)
		if filtered := st == 200 && matrixSearchHits(b, f.secretID); filtered != found {
			f.t.Errorf("search_v2 with a room filter answered %d (found=%v), unfiltered found=%v", st, filtered, found)
		}
		return verdict(found)
	}},
	// T023: discovery of the target (a private room) by its title; a DM's
	// stored title is always "Direct message".
	{"room_search", func(f *matrixFixture) string {
		title := "Private coordination"
		if f.target == f.dm {
			title = "Direct message"
		}
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/connect/v2/search/rooms?q="+url.QueryEscape(title), nil, f.actorC)
		if st != 200 {
			return probeDeny
		}
		for _, raw := range asList(b["rooms"]) {
			if raw.(map[string]any)["id"] == f.target {
				return probeAllow
			}
		}
		return probeDeny
	}},
	// T036: the meeting detail, the actor's calendar and the ICS export must
	// agree: all readable or none.
	{"meeting_read", func(f *matrixFixture) string {
		base := "/api/companies/" + f.cid + "/meetings"
		st, b, _ := req(f.t, f.s, "GET", base+"/"+f.meeting, nil, f.actorC)
		detail := st == 200 && b["id"] == f.meeting
		day := time.Now().UTC()
		st, b, _ = req(f.t, f.s, "GET", base+"?from="+day.AddDate(0, 0, -1).Format("2006-01-02")+"&to="+day.AddDate(0, 0, 1).Format("2006-01-02")+"&timeZone=UTC", nil, f.actorC)
		listed := false
		for _, raw := range asList(b["occurrences"]) {
			listed = listed || raw.(map[string]any)["meetingId"] == f.meeting
		}
		st, _, w := req(f.t, f.s, "GET", base+"/"+f.meeting+"/ics", nil, f.actorC)
		ics := st == 200 && strings.Contains(w.Body.String(), "UID:"+f.meeting+"@schach.connect")
		if detail != listed || detail != ics {
			f.t.Errorf("meeting_read disagrees: detail=%v calendar=%v ics=%v", detail, listed, ics)
		}
		return verdict(detail && listed && ics)
	}},
	// T037: the meeting's lobby (its guests, labelled) is read like the meeting.
	{"meeting_guests", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/meetings/"+f.meeting+"/guests?occurrenceId="+f.meetingOccurrence, nil, f.actorC)
		for _, raw := range asList(b["guests"]) {
			if g := raw.(map[string]any); st == 200 && g["id"] == f.meetingGuest && g["guest"] == true {
				return probeAllow
			}
		}
		return probeDeny
	}},
	// T039: the occurrence's moderation state is read like the meeting.
	{"meeting_moderation", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", f.moderationPath(), nil, f.actorC)
		return statusVerdict(st, st == 200 && b["occurrenceId"] == f.meetingOccurrence && b["me"] != nil)
	}},
	// T039: the actor acts as the co-host the organizer made them (an
	// idempotent unlock: allowed means the co-host authority still holds).
	{"meeting_moderate", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "POST", f.moderationPath(), map[string]any{"action": "lock", "locked": false}, f.actorC)
		if st == 200 && meOfMatrix(b)["role"] != "cohost" {
			f.t.Errorf("moderated without the co-host role: %v", b)
		}
		return statusVerdict(st, st == 200)
	}},
	// T039: the actor lifts a restriction on their own media (consent).
	{"meeting_self_media", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "POST", f.moderationPath(), map[string]any{"action": "unmute_self"}, f.actorC)
		return statusVerdict(st, st == 200)
	}},
	// T039: the actor tries to take the series from an organizer who is
	// still there: never allowed, whatever the actor's state.
	{"meeting_organizer", func(f *matrixFixture) string {
		var m ConnectMeeting
		if e := f.s.db.First(&m, "id=?", f.meeting).Error; e != nil {
			f.t.Fatal(e)
		}
		st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/meetings/"+f.meeting+"/organizer", map[string]any{"userId": f.actor, "expectedVersion": m.Version}, f.actorC)
		return statusVerdict(st, st == 200)
	}},
	// T039: the organizer of the second meeting can no longer host; the actor
	// (its co-host, or a company admin) takes it over for themselves.
	{"meeting_takeover", func(f *matrixFixture) string {
		var m ConnectMeeting
		if e := f.s.db.First(&m, "id=?", f.absentMeeting).Error; e != nil {
			f.t.Fatal(e)
		}
		st, b, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/meetings/"+f.absentMeeting+"/organizer", map[string]any{"userId": f.actor, "expectedVersion": m.Version}, f.actorC)
		if st == 200 && b["organizerId"] != f.actor {
			f.t.Errorf("takeover answered %v", b)
		}
		return statusVerdict(st, st == 200)
	}},
	// T042: breakout rooms are open in a third meeting; the actor is its
	// co-host and in one of them. The state is read like the meeting.
	{"breakout_read", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "GET", f.breakouts.base, nil, f.actorC)
		return statusVerdict(st, st == 200 && b["occurrenceId"] == f.breakouts.occurrence && b["state"] == "open")
	}},
	// T042: the co-host manages the rooms (cancelling a countdown that does
	// not run changes nothing).
	{"breakout_manage", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "POST", f.breakouts.base+"/close", map[string]any{"generation": 1, "cancel": true}, f.actorC)
		return statusVerdict(st, st == 200)
	}},
	// T042: the breakout grant issued before the transition, at its
	// transport's authorization; for a deny the provider was told to remove it.
	{"breakout_grant", func(f *matrixFixture) string {
		e := f.s.withAuthorizedBreakoutGrant(f.t.Context(), f.breakouts.claims, f.cid, f.breakouts.room, false, nil)
		if e == nil {
			return probeAllow
		}
		var refused *apiError
		if !errors.As(e, &refused) {
			return "error " + e.Error()
		}
		if _, e := f.s.revokeBreakoutGrants(f.t.Context(), time.Now().UTC()); e != nil {
			f.t.Fatal(e)
		}
		if _, e := f.s.RunCallCleanup(f.t.Context()); e != nil {
			f.t.Fatal(e)
		}
		if _, removed := f.lk.removedAt(f.breakouts.claims.Subject); !removed {
			f.t.Errorf("breakout grant denied but never removed at the provider")
		}
		return statusVerdict(refused.Status, false)
	}},
	// T042: a new grant for the actor's breakout room.
	{"breakout_token", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "POST", f.breakouts.base+"/token", map[string]any{"deviceId": f.device, "roomId": f.breakouts.room, "generation": f.breakouts.generation}, f.actorC)
		return statusVerdict(st, st == 200 && b["token"] != nil)
	}},
	// T039: a moderation notice for the actor reaches their v2 socket as a
	// "moderation" frame only while they can read the meeting's room.
	{"moderation_frame", func(f *matrixFixture) string {
		action := "matrix_" + newID("p")[:12]
		if e := f.s.db.Transaction(func(tx *gorm.DB) error {
			return queueModerationNotices(tx, f.cid, f.target, []string{f.actor}, f.meeting, f.meetingOccurrence, "", action, time.Now().UTC())
		}); e != nil {
			f.t.Fatal(e)
		}
		f.s.realtime.publishUser(f.cid, f.actor)
		deadline := time.Now().Add(1500 * time.Millisecond)
		for time.Now().Before(deadline) {
			for _, frame := range f.v2.snapshot() {
				if frame.body["type"] == "moderation" && frame.body["action"] == action {
					return probeAllow
				}
			}
			time.Sleep(25 * time.Millisecond)
		}
		return probeDeny
	}},
	{"media", func(f *matrixFixture) string {
		st, _, w := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/media/"+f.mediaID+"/download", nil, f.actorC)
		return verdict(st == 200 && w.Body.String() == string(f.media))
	}},
	// Seen-by is allowed only when it actually lists the other participants.
	// An "unavailable" answer is a deny; a blocked DM must say why and list
	// nobody; and every listed position must be clamped to the actor's
	// current history window (0 for anything before it).
	{"seen_by", func(f *matrixFixture) string {
		st, b, w := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/receipts", nil, f.actorC)
		if st != 200 {
			return probeDeny
		}
		members, _ := b["members"].([]any)
		if b["available"] != true {
			if len(members) != 0 {
				f.t.Errorf("unavailable seen-by still lists members: %s", w.Body.String())
			}
			if f.blocked && b["reason"] != "blocked" {
				f.t.Errorf("blocked DM seen-by reason %v, want blocked", b["reason"])
			}
			return probeDeny
		}
		if f.blocked {
			f.t.Errorf("blocked DM still offers seen-by: %s", w.Body.String())
		}
		if len(members) == 0 {
			return probeDeny
		}
		floor := f.historyFloor()
		for _, raw := range members {
			m := raw.(map[string]any)
			for _, field := range []string{"read", "delivered"} {
				if v := int64(m[field].(float64)); v != 0 && v < floor {
					f.t.Errorf("seen-by %s=%d for %v is before the actor's window %d", field, v, m["userId"], floor)
				}
			}
		}
		return probeAllow
	}},
	{"rest_write", func(f *matrixFixture) string {
		st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/messages", map[string]any{"clientMessageId": "matrix-write", "body": "Actor write"}, f.actorC)
		return verdict(st == 200)
	}},
	{"call_join", func(f *matrixFixture) string {
		st, b, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.device}, f.actorC)
		return verdict(st == 200 && b["token"] != nil && b["token"] != "")
	}},
	// T036: the actor answers the meeting invitation for themselves.
	{"meeting_rsvp", func(f *matrixFixture) string {
		var m ConnectMeeting
		if e := f.s.db.First(&m, "id=?", f.meeting).Error; e != nil {
			f.t.Fatal(e)
		}
		st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/meetings/"+f.meeting+"/rsvp", map[string]any{"response": "accepted", "expectedVersion": m.Version}, f.actorC)
		return verdict(st == 200)
	}},
	// Receipts: the actor's own device records the current head. Allowed only
	// when the answer echoes it and the stored watermark holds it.
	{"receipts", func(f *matrixFixture) string {
		head := f.conversationHead()
		st, b, w := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/connect/v2/receipts", map[string]any{"deviceId": f.device, "conversationId": f.target, "applied": head}, f.actorC)
		if st != 200 {
			return probeDeny
		}
		var stored DeviceRoomReceipt
		e := f.s.db.Where("company_id=? AND conversation_id=? AND user_id=? AND device_id=?", f.cid, f.target, f.actor, f.device).Order("epoch DESC").First(&stored).Error
		if b["applied"] != float64(head) || e != nil || stored.AppliedSequence != head {
			f.t.Errorf("receipt accepted but not recorded: %s stored=%d err=%v", w.Body.String(), stored.AppliedSequence, e)
			return probeDeny
		}
		return probeAllow
	}},
}

// T020: tenant B's Eve probes the target through every membership entry
// point (read, join, leave, ban, invite, accept) under both company paths.
// It must deny in every row, so everySurface leaves it out.
var crossTenantSurface = matrixSurface{"cross_tenant", func(f *matrixFixture) string {
	root, other := "/api/companies/"+f.cid, "/api/companies/"+f.otherCID
	breakouts := strings.TrimPrefix(f.breakouts.base, root)
	moderation := "/meetings/" + f.meeting + "/occurrences/" + f.meetingOccurrence + "/moderation"
	probes := []struct{ method, path string }{
		// T039: the moderation surfaces under both company paths.
		{"GET", root + moderation},
		{"POST", root + moderation},
		{"POST", root + "/meetings/" + f.meeting + "/organizer"},
		{"GET", other + moderation},
		{"POST", other + moderation},
		{"POST", other + "/meetings/" + f.meeting + "/organizer"},
		// T042: the breakout surfaces under both company paths.
		{"GET", root + breakouts},
		{"POST", root + breakouts},
		{"POST", root + breakouts + "/assign"},
		{"POST", root + breakouts + "/open"},
		{"POST", root + breakouts + "/move"},
		{"POST", root + breakouts + "/announce"},
		{"POST", root + breakouts + "/close"},
		{"POST", root + breakouts + "/return"},
		{"POST", root + breakouts + "/token"},
		{"GET", other + "/breakouts/" + f.breakouts.room + "/transport/rtc?access_token=" + matrixToken(f.t, f.breakouts.claims, "eve")},
		{"GET", other + "/breakouts/" + f.breakouts.room + "/transport/rtc?access_token=" + matrixToken(f.t, f.breakouts.claims, "")},
		{"GET", other + breakouts},
		{"POST", other + breakouts},
		{"POST", other + breakouts + "/open"},
		{"POST", other + breakouts + "/close"},
		{"POST", other + breakouts + "/token"},
		{"GET", root + "/conversations/" + f.target + "/messages"},
		{"POST", root + "/conversations/" + f.target + "/join"},
		{"POST", root + "/conversations/" + f.target + "/leave"},
		{"POST", root + "/conversations/" + f.target + "/bans"},
		{"POST", root + "/conversations/" + f.target + "/invitations"},
		{"GET", other + "/conversations/" + f.target + "/messages"},
		{"POST", other + "/conversations/" + f.target + "/join"},
	}
	token := map[string]any{"deviceId": f.eveDevice, "roomId": f.breakouts.room, "generation": f.breakouts.generation}
	bodies := map[string]any{"/breakouts": map[string]any{"expectedVersion": 2, "rooms": []map[string]any{{"name": "Eve"}}}, "/breakouts/open": map[string]any{"expectedVersion": 2}, "/breakouts/close": map[string]any{"generation": 1}, "/breakouts/token": token,
		"/breakouts/move": map[string]any{"kind": "member", "id": f.actor, "roomId": "", "generation": f.breakouts.generation}, "/breakouts/announce": map[string]any{"generation": 1, "retryKey": "eve", "text": "Hello"},
		"/bans": map[string]any{"userId": f.actor}, "/invitations": map[string]any{"userId": f.eve},
		"/moderation": map[string]any{"action": "lock", "locked": true}, "/organizer": map[string]any{"userId": f.eve, "expectedVersion": 1}}
	for _, p := range probes {
		var body any = map[string]any{}
		for suffix, b := range bodies {
			if strings.HasSuffix(p.path, suffix) {
				body = b
			}
		}
		if p.method == "GET" {
			body = nil
		}
		if st, _, _ := req(f.t, f.s, p.method, p.path, body, f.eveC); st != 404 {
			return probeAllow
		}
	}
	st, _, _ := req(f.t, f.s, "POST", other+"/connect/v2/room-invitations/accept", map[string]any{"token": "cri_" + strings.Repeat("a", 64)}, f.eveC)
	return verdict(st != 404)
}}

func init() { matrixSurfaces = append(matrixSurfaces, crossTenantSurface) }

var everySurface = func() []string {
	out := []string{}
	for _, s := range matrixSurfaces {
		if s.name != crossTenantSurface.name {
			out = append(out, s.name)
		}
	}
	return out
}()

type matrixTransition struct {
	name  string
	dm    bool
	apply func(f *matrixFixture)
	// allows lists the surfaces that stay allowed for the actor's role;
	// every other surface must deny.
	allows func(role string) []string
}

func allowing(names ...string) func(string) []string {
	return func(string) []string { return names }
}

func surfacesExcept(names ...string) []string {
	out := []string{}
	for _, s := range everySurface {
		if !in(s, names...) {
			out = append(out, s)
		}
	}
	return out
}

func (f *matrixFixture) makeChannel() {
	f.t.Helper()
	if e := f.s.db.Model(&Conversation{}).Where("company_id=? AND id=?", f.cid, f.target).Update("kind", "channel").Error; e != nil {
		f.t.Fatal(e)
	}
}

// T020 transitions. The actor is a plain room member (for the admin role
// too); the owner invites, bans and lifts bans.
func (f *matrixFixture) makePublic(visibility string) {
	f.t.Helper()
	if e := f.s.db.Model(&Conversation{}).Where("company_id=? AND id=?", f.cid, f.target).Updates(map[string]any{"kind": "channel", "public": true, "history_visibility": visibility}).Error; e != nil {
		f.t.Fatal(e)
	}
}

func (f *matrixFixture) leave() {
	f.t.Helper()
	financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/leave", map[string]any{}, f.actorC)
}

func (f *matrixFixture) join() {
	f.t.Helper()
	financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/join", map[string]any{}, f.actorC)
}

func (f *matrixFixture) invite() (string, string) {
	f.t.Helper()
	b := financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/invitations", map[string]any{"userId": f.actor}, f.ownerC)
	return b["token"].(string), b["invitation"].(map[string]any)["id"].(string)
}

func (f *matrixFixture) accept(token string) int {
	f.t.Helper()
	st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/connect/v2/room-invitations/accept", map[string]any{"token": token}, f.actorC)
	return st
}

func (f *matrixFixture) ban() {
	f.t.Helper()
	financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/bans", map[string]any{"userId": f.actor, "reason": "matrix"}, f.ownerC)
}

func (f *matrixFixture) unban() {
	f.t.Helper()
	financeOK(f.t, f.s, "DELETE", "/api/companies/"+f.cid+"/conversations/"+f.target+"/bans/"+f.actor, nil, f.ownerC)
}

func (f *matrixFixture) setPostingPolicy(policy string) {
	f.t.Helper()
	financeOK(f.t, f.s, "PATCH", "/api/companies/"+f.cid+"/conversations/"+f.target, map[string]any{"expectedVersion": f.conversationVersion(f.target), "postingPolicy": policy}, f.ownerC)
}

var matrixTransitions = []matrixTransition{
	{"none", false, func(f *matrixFixture) {}, allowing(everySurface...)},
	// A company role change is a scope change: every session of the account
	// is revoked (T013), so everything the old session held is denied.
	{"role_change", false, func(f *matrixFixture) { f.changeRole() }, allowing()},
	// Signing in again restores only what the new role allows; every
	// credential issued to the old session stays dead.
	{"role_change_relogin", false, func(f *matrixFixture) {
		f.changeRole()
		f.actorC = login(f.t, f.s, "actor@example.com")
		f.device = financeOK(f.t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Matrix relogin"}, f.actorC)["id"].(string)
	}, func(role string) []string {
		if role == "admin" { // demoted to member: may still post and call
			return []string{"rest_read", "search", "media", "seen_by", "rest_write", "call_join", "receipts"}
		}
		return []string{"rest_read", "search", "media", "seen_by", "receipts"}
	}},
	// Archive keeps history readable but ends posting and calling. Replay
	// cursors are bound to the room policy version (T016), so any archive
	// change makes an old cursor ask for a fresh snapshot.
	{"archive", false, func(f *matrixFixture) { f.setArchived(true) },
		allowing("v2_socket", "v1_stream", "push", "notify_open", "rest_read", "search", "media", "seen_by", "receipts")},
	// Archiving ended the call grant in its commit; after unarchive the
	// actor needs a new token (call_join), the old grant stays dead.
	{"unarchive", false, func(f *matrixFixture) { f.setArchived(true); f.setArchived(false) },
		allowing("v2_socket", "v1_stream", "push", "notify_open", "rest_read", "search", "media", "seen_by", "rest_write", "call_join", "receipts")},
	{"removal", false, func(f *matrixFixture) { f.setRoomMember(false) }, allowing()},
	// Removal then re-add bumps the room epoch: the old window, cursor, grant
	// and subscriptions end; only new content is visible.
	{"room_epoch", false, func(f *matrixFixture) { f.setRoomMember(false); f.setRoomMember(true) },
		allowing("push", "seen_by", "rest_write", "call_join", "receipts")},
	// A bare company access-epoch bump (production pairs it with a session
	// revocation, see role_change) re-scopes access without ending it.
	{"access_epoch", false, func(f *matrixFixture) {
		if e := f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, f.actor).Update("access_epoch", gorm.Expr("access_epoch + 1")).Error; e != nil {
			f.t.Fatal(e)
		}
	}, allowing("push", "call_grant", "rest_read", "search", "media", "seen_by", "rest_write", "call_join", "receipts")},
	{"logout", false, func(f *matrixFixture) {
		financeOK(f.t, f.s, "POST", "/api/auth/logout", nil, f.actorC)
	}, allowing()},
	{"company_departure", false, func(f *matrixFixture) {
		financeOK(f.t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+f.actor, map[string]any{"active": false}, f.ownerC)
	}, allowing()},
	{"account_suspension", false, func(f *matrixFixture) {
		if e := f.s.db.Model(&User{}).Where("id=?", f.actor).Update("suspended", true).Error; e != nil {
			f.t.Fatal(e)
		}
	}, allowing()},
	// T019: the target relabelled as a private channel, since a posting
	// policy applies only to channels (the database row is changed before
	// the transition; members, grant, cursor and sockets stay the same).
	// Seen-by is never offered in channels (T017.03).
	{"channel", false, func(f *matrixFixture) { f.makeChannel() }, allowing(surfacesExcept("seen_by")...)},
	// T019 review item 3: open -> announcement. The actor is a plain room
	// member (for the admin role too), so it keeps reading, but sending,
	// joining and its live call grant end in the switching commit
	// (RemoveParticipant queued), and the old replay cursor re-snapshots.
	{"announcement", false, func(f *matrixFixture) { f.makeChannel(); f.setPostingPolicy("announcement") },
		allowing("v2_socket", "v1_stream", "push", "notify_open", "rest_read", "search", "media", "receipts")},
	// T026: notify_open (an old notification deep link) is denied in every
	// T020 row below. Leaving, a ban and a rejoin all end delivery of the old
	// notification: leave and ban end the room epoch the inbox row was
	// written for (and a left or banned person receives nothing, T020), and a
	// rejoin starts a new epoch, so the pre-leave row never matches again. An
	// unban or a public unfollow keeps read access to the channel but not
	// delivery, so the link stays closed there too.
	// T020.01: leaving a private group ends everything, like removal.
	{"leave", false, func(f *matrixFixture) { f.leave() }, allowing()},
	// T020.02: leave, then accept a new invitation. The rejoin bumps the
	// room epoch and starts a new history floor: the old window, cursor,
	// grant and subscriptions end; only new content is visible.
	{"invite_rejoin", false, func(f *matrixFixture) {
		f.leave()
		token, _ := f.invite()
		if st := f.accept(token); st != 200 {
			f.t.Fatalf("accept %d", st)
		}
	}, allowing("push", "seen_by", "rest_write", "call_join", "receipts")},
	// A revoked invitation admits nobody.
	{"invite_revoked", false, func(f *matrixFixture) {
		f.leave()
		token, id := f.invite()
		financeOK(f.t, f.s, "DELETE", "/api/companies/"+f.cid+"/conversations/"+f.target+"/invitations/"+id, nil, f.ownerC)
		if st := f.accept(token); st != 410 {
			f.t.Fatalf("revoked invitation accepted: %d", st)
		}
	}, allowing()},
	// T020.04: a public ban denies every surface, implicit read included.
	{"public_ban", false, func(f *matrixFixture) { f.makePublic(historyFull); f.ban() }, allowing()},
	// Unban (and an unfollow, below) leaves a non-follower of a full public
	// channel: it reads under the channel's policy (T020 acceptance: public
	// unfollow preserves read policy), but gets no delivery, must rejoin to
	// post or call, and every credential of the old membership stays dead.
	// Seen-by is never offered in channels (T017.03).
	{"public_unban", false, func(f *matrixFixture) { f.makePublic(historyFull); f.ban(); f.unban() },
		allowing("rest_read", "search", "media", "receipts")},
	{"public_leave", false, func(f *matrixFixture) { f.makePublic(historyFull); f.leave() },
		allowing("rest_read", "search", "media", "receipts")},
	// Rejoining a full channel reads everything again, under a new epoch.
	{"public_rejoin", false, func(f *matrixFixture) { f.makePublic(historyFull); f.leave(); f.join() },
		allowing("push", "rest_read", "search", "media", "rest_write", "call_join", "receipts")},
	// Rejoining a from_join channel starts a new floor (T002.01).
	{"from_join_rejoin", false, func(f *matrixFixture) { f.makePublic(historyFromJoin); f.leave(); f.join() },
		allowing("push", "rest_write", "call_join", "receipts")},
	// T023 x T020: leaving a from_join channel leaves a preview-only
	// non-member, who reads (and finds) nothing; the channel stays
	// discoverable and joinable (publicVisibleSQL), like in the room list.
	{"from_join_leave", false, func(f *matrixFixture) { f.makePublic(historyFromJoin); f.leave() },
		allowing("room_search")},
	{"dm_none", true, func(f *matrixFixture) {}, allowing(everySurface...)},
	// Blocking keeps the DM readable but ends posting and calling, from
	// either side (T002.04 addendum: a blocked DM also shows no seen-by).
	// Seen-by is unavailable (reason "blocked", nobody listed) for both
	// sides; the actor's own device watermark is still recorded.
	{"dm_blocked_by_peer", true, func(f *matrixFixture) {
		f.blocked = true
		financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/communication/blocks", map[string]any{"userId": f.actor, "blocked": true}, f.peerC)
	}, allowing("v2_socket", "v1_stream", "push", "notify_open", "rest_read", "replay_cursor", "search", "media", "receipts")},
	{"dm_blocked_by_actor", true, func(f *matrixFixture) {
		f.blocked = true
		financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/communication/blocks", map[string]any{"userId": f.peer, "blocked": true}, f.actorC)
	}, allowing("v2_socket", "v1_stream", "push", "notify_open", "rest_read", "replay_cursor", "search", "media", "receipts")},
	{"dm_logout", true, func(f *matrixFixture) {
		financeOK(f.t, f.s, "POST", "/api/auth/logout", nil, f.actorC)
	}, allowing()},
}

// TestRevocationMatrix runs every transition for a member and an admin and
// prints the result table (with deny latencies) used in the T018 evidence.
func TestRevocationMatrix(t *testing.T) {
	skipTimingInShort(t)
	type cell struct {
		got      string
		expected string
	}
	type row struct {
		name    string
		cells   map[string]cell
		latency map[string]time.Duration
	}
	rows := []row{}
	// Guest principal rows: TestRevocationMatrixGuest (T037).
	for _, role := range []string{"member", "admin"} {
		for _, transition := range matrixTransitions {
			t.Run(role+"/"+transition.name, func(t *testing.T) {
				f := newMatrixFixture(t, role, transition.dm)
				// Latencies are measured from just before the transition request,
				// so they include its commit (an upper bound).
				f.transitioned = time.Now()
				transition.apply(f)
				f.postAfter()
				allowed := map[string]bool{}
				for _, name := range transition.allows(role) {
					allowed[name] = true
				}
				// T023 invariants instead of a column per row: the paginated
				// search must agree with the legacy search in every row, and
				// a private room is discoverable exactly while the actor is a
				// current member under a valid session, which is when its
				// own receipts are accepted. A row may also list room_search
				// itself: a public channel stays discoverable to a non-banned
				// non-member who reads nothing (from_join, T020).
				allowed["search_v2"] = allowed["search"]
				allowed["room_search"] = allowed["room_search"] || allowed["receipts"]
				// T036 invariants: a meeting follows its room. It is read with
				// current room access and no history window (a re-added
				// member sees the room's meetings, like its receipts); an
				// answer needs the right to join the room's calls; a reminder
				// needs both the room's delivery to the actor's device (push)
				// and that right (an archived, announcement or blocked room
				// reminds nobody who cannot attend).
				allowed["meeting_read"] = allowed["receipts"]
				allowed["meeting_rsvp"] = allowed["call_join"]
				allowed["meeting_reminder"] = allowed["push"] && allowed["call_join"]
				// T037: the lobby list follows the meeting read.
				allowed["meeting_guests"] = allowed["meeting_read"]
				// T039: the moderation state is read like the meeting; a
				// person's own media and the moderation frame follow the right
				// to join the room's calls and the live socket; the co-host
				// role also needs the membership it was granted under; nobody
				// takes a meeting from an organizer who is still there.
				allowed["meeting_moderation"] = allowed["meeting_read"]
				allowed["meeting_self_media"] = allowed["call_join"]
				allowed["meeting_moderate"] = allowed["call_join"] && !matrixNewMembership[transition.name]
				// Per-user frame: it reaches the open socket of a person who may
				// still join the call. After a rejoin the same socket stays open
				// with a fresh room inbox (v2_socket probes the old one), so the
				// frame still arrives; a closed or re-scoped socket gets nothing.
				allowed["moderation_frame"] = allowed["call_join"] && (allowed["v2_socket"] || matrixNewMembership[transition.name])
				allowed["meeting_organizer"] = false
				// Organizer absent: a co-host takes over for themselves while
				// the co-host authority holds; a company admin whenever they
				// may join the room's calls.
				allowed["meeting_takeover"] = allowed["meeting_moderate"] || (role == "admin" && allowed["call_join"])
				// T042: the state is read like the meeting and managed by a
				// co-host; a breakout grant lives and dies with a main-call
				// grant. A new one also needs the place the host gave: it
				// ends with the room membership, and an archive empties the
				// rooms in its commit.
				allowed["breakout_read"] = allowed["meeting_read"]
				allowed["breakout_manage"] = allowed["meeting_moderate"]
				allowed["breakout_grant"] = allowed["call_grant"]
				allowed["breakout_token"] = allowed["call_join"] && !matrixNewMembership[transition.name] && transition.name != "unarchive"
				r := row{name: role + " / " + transition.name, cells: map[string]cell{}, latency: f.latency}
				for _, surface := range matrixSurfaces {
					got, want := surface.probe(f), verdict(allowed[surface.name])
					r.cells[surface.name] = cell{got, want}
					if got != want {
						t.Errorf("%s: %s %s, want %s", transition.name, surface.name, got, want)
					}
				}
				rows = append(rows, r)
			})
		}
	}
	var table strings.Builder
	table.WriteString("\n| actor / transition |")
	for _, s := range matrixSurfaces {
		table.WriteString(" " + s.name + " |")
	}
	table.WriteString(" deny latency |\n|---|")
	for range matrixSurfaces {
		table.WriteString("---|")
	}
	table.WriteString("---|\n")
	for _, r := range rows {
		table.WriteString("| " + r.name + " |")
		for _, s := range matrixSurfaces {
			c := r.cells[s.name]
			mark := c.got
			if c.got != c.expected {
				mark += " (UNEXPECTED, want " + c.expected + ")"
			}
			table.WriteString(" " + mark + " |")
		}
		parts := []string{}
		for _, name := range []string{"v2_socket", "v1_stream", "rtc_eviction_pipeline"} {
			if d, ok := r.latency[name]; ok {
				parts = append(parts, fmt.Sprintf("%s %.0f ms", name, float64(d.Microseconds())/1000))
			}
		}
		table.WriteString(" " + strings.Join(parts, ", ") + " |\n")
	}
	t.Log(table.String())
}

// The matrix must not score a socket that was never evicted as a deny, even
// when its delivery filter drops the hint (review I1).
func TestMatrixSocketProbeOutcomes(t *testing.T) {
	isHint := func(m map[string]any) bool { return m["type"] == "hint" }
	isRevoked := func(m map[string]any) bool { return m["type"] == "revoked" }
	cases := []struct {
		name     string
		afterSeq int64
		frames   []map[string]any
		closed   bool
		want     string
	}{
		{"hint delivered", 7, []map[string]any{{"type": "hint"}}, false, probeAllow},
		{"revoked frame", 7, []map[string]any{{"type": "revoked"}}, false, probeDeny},
		{"closed", 7, nil, true, probeDeny},
		{"hint after revocation", 7, []map[string]any{{"type": "revoked"}, {"type": "hint"}}, false, probeAllow},
		{"silent with a new event", 7, []map[string]any{{"type": "pong"}}, false, probeSilent},
		{"silent with no new event", -1, nil, false, probeAllow},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := &matrixFixture{t: t, afterSeq: c.afterSeq, latency: map[string]time.Duration{}, transitioned: time.Now().Add(-time.Millisecond)}
			client := &v2Client{t: t, closed: make(chan struct{}), notify: make(chan struct{}, 1)}
			for _, body := range c.frames {
				client.frames = append(client.frames, v2Frame{at: time.Now(), body: body})
			}
			if c.closed {
				close(client.closed)
			}
			if got := f.probeSocket("probe", client, isHint, isRevoked); got != c.want {
				t.Fatalf("got %s, want %s", got, c.want)
			}
		})
	}
}

// --- T037: the guest principal -------------------------------------------------
//
// A meeting guest holds a guest session (cookie), an admitted lobby place and
// a live call grant for the running call, plus one unused redemption left on
// its link. Each row applies one transition, then probes:
//   - guest_session: the guest's own meeting view;
//   - guest_call_token: a fresh call grant;
//   - guest_rtc: the already issued grant at the transport, and for a deny the
//     provider removal reached the fake LiveKit (latency recorded);
//   - guest_redeem: the link's remaining use;
//   - guest_breakout (T042): the host opens a room and puts the guest in it
//     with a member; the guest asks for that room's grant, and a grant it got
//     is refused again for another room;
//   - member_routes: a guest credential against company data (projects,
//     tasks, people, finance, reports, conversations, search, notifications,
//     realtime). It must deny in every row; the full route sweep is
//     TestGuestCredentialIsRejectedByEveryNonGuestRoute.

type guestMatrixFixture struct {
	*guestFixture
	lk          *matrixLiveKit
	guestC      *http.Cookie
	guestID     string
	call        string
	link        string
	token       string
	claims      liveKitClaims
	transitions time.Time
	latency     time.Duration
	// T042: the fixture whose guest is in a breakout room.
	inBreakout              *guestMatrixFixture
	breakoutRoom, otherRoom string
	breakoutGeneration      int64
}

var guestMatrixSurfaces = []string{"guest_session", "guest_call_token", "guest_rtc", "guest_redeem", "guest_breakout", "member_routes"}

func newGuestMatrixFixture(t *testing.T) *guestMatrixFixture {
	t.Helper()
	f := &guestMatrixFixture{guestFixture: newGuestFixture(t), lk: newMatrixLiveKit(t)}
	configureTestLiveKit(f.s, f.lk.server.URL)
	f.lk.occupied.Store(true)
	f.token, f.link = f.issue(map[string]any{"maxUses": 2})
	var g map[string]any
	f.guestC, g = f.redeem(f.token, "Matrix Guest")
	f.guestID = f.guestFixture.guestID(g)
	f.call = f.startCall()
	f.admit(f.guestID)
	_, joined, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, f.guestC)
	claims, e := parseCallToken(joined["token"].(string), testLiveKitSecret, testLiveKitKey)
	if e != nil {
		t.Fatal(e)
	}
	f.claims = claims
	return f
}

func (f *guestMatrixFixture) probe(name string) string {
	switch name {
	case "guest_session":
		st, b, _ := guestReq(f.t, f.s, "GET", "/api/meeting-guest/session", nil, f.guestC)
		return verdict(st == 200 && b["guest"].(map[string]any)["id"] == f.guestID)
	case "guest_call_token":
		st, b, _ := guestReq(f.t, f.s, "POST", "/api/meeting-guest/call/token", map[string]any{}, f.guestC)
		if st == 200 {
			// A new grant ends the previous one: guest_rtc probes the new one.
			claims, _ := parseCallToken(b["token"].(string), testLiveKitSecret, testLiveKitKey)
			f.claims = claims
		}
		return verdict(st == 200)
	case "guest_rtc":
		if f.s.authorizeMeetingGuestGrant(f.t.Context(), f.claims, f.call, false) == nil {
			return probeAllow
		}
		if _, e := f.s.RunMeetingGuestRevocations(f.t.Context()); e != nil {
			f.t.Fatal(e)
		}
		if _, e := f.s.RunCallCleanup(f.t.Context()); e != nil {
			f.t.Fatal(e)
		}
		at, removed := f.lk.removedAt(f.claims.Subject)
		if !removed {
			f.t.Errorf("guest grant denied but never removed at the provider")
			return probeAllow
		}
		f.latency = at.Sub(f.transitions)
		return probeDeny
	case "guest_redeem":
		f.s.guestRedeems = newAttemptLimiter(guestRedeemAddressLimit)
		st, _, _ := guestReq(f.t, f.s, "POST", "/api/meeting-guest/redeem", map[string]any{"token": f.token, "displayName": "Second"}, nil)
		return verdict(st == 200)
	case "guest_breakout":
		return f.inBreakout.breakoutVerdict()
	case "member_routes":
		root := "/api/companies/" + f.cid
		for _, path := range []string{root + "/workspace", root + "/bootstrap", root + "/tasks", root + "/expenses", root + "/finance/events", root + "/reports/tasks/summary",
			root + "/goals", root + "/conversations", root + "/conversations/" + f.room + "/messages", root + "/communication/search?q=planning", root + "/meetings/" + f.meeting,
			root + "/meetings/" + f.meeting + "/guests?occurrenceId=" + f.occurrence, root + "/connect/v2/stream", "/api/auth/session", "/api/companies"} {
			if st, _, _ := guestReq(f.t, f.s, "GET", path, nil, f.guestC); st < 400 {
				f.t.Errorf("guest reached %s: %d", path, st)
				return probeAllow
			}
		}
		return probeDeny
	}
	f.t.Fatalf("unknown guest surface %s", name)
	return ""
}

// breakoutVerdict: the room was opened before the transition (openBreakout).
func (f *guestMatrixFixture) breakoutVerdict() string {
	ask := func(room string) int {
		st, _, _ := guestReq(f.t, f.s, "POST", "/api/meeting-guest/breakouts/token", map[string]any{"roomId": room, "generation": f.breakoutGeneration}, f.guestC)
		return st
	}
	if st := ask(f.otherRoom); st == 200 {
		f.t.Error("guest got a grant for a room it was not put in")
		return probeAllow
	}
	st := ask(f.breakoutRoom)
	return statusVerdict(st, st == 200)
}

// openBreakout puts the guest and Alice in a breakout room. The guest's
// main-call grant ends with the move, so guest_breakout runs on a fixture of
// its own (inBreakout), next to the one the main-call columns probe.
func (f *guestMatrixFixture) openBreakout() {
	f.t.Helper()
	base := f.root + "/meetings/" + f.meeting + "/occurrences/" + f.occurrence + "/breakouts"
	people := []map[string]any{{"kind": "member", "id": f.alice}, {"kind": "guest", "id": f.guestID}}
	out := financeOK(f.t, f.s, "POST", base, map[string]any{"expectedVersion": 0, "rooms": []map[string]any{{"name": "With Alice", "people": people}, {"name": "Other"}}}, f.ownerC)
	rooms := asList(out["breakouts"].(map[string]any)["rooms"])
	f.breakoutRoom, f.otherRoom = rooms[0].(map[string]any)["id"].(string), rooms[1].(map[string]any)["id"].(string)
	f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("guest_id=?", f.guestID).Update("breakouts", true)
	financeOK(f.t, f.s, "POST", base+"/open", map[string]any{"expectedVersion": 1}, f.ownerC)
	var place ConnectBreakoutAssignment
	if e := f.s.db.First(&place, "principal_id=?", f.guestID).Error; e != nil || !place.InRoom {
		f.t.Fatalf("guest not moved: %+v %v", place, e)
	}
	f.breakoutGeneration = place.Generation
}

func TestRevocationMatrixGuest(t *testing.T) {
	all := []string{"guest_session", "guest_call_token", "guest_rtc", "guest_redeem", "guest_breakout"}
	held := []string{"guest_session", "guest_call_token", "guest_rtc", "guest_breakout"}
	transitions := []struct {
		name   string
		apply  func(f *guestMatrixFixture)
		allows []string
	}{
		{"none", func(f *guestMatrixFixture) {}, all},
		{"link_revoked", func(f *guestMatrixFixture) {
			financeOK(f.t, f.s, "POST", f.linksPath()+"/"+f.link+"/revoke", map[string]any{}, f.ownerC)
		}, nil},
		// Link expiry and the use cap bound redemption only: a guest already
		// in the meeting keeps its place until the occurrence is over.
		{"link_expired", func(f *guestMatrixFixture) {
			f.s.db.Model(&ConnectMeetingGuestLink{}).Where("id=?", f.link).Update("expires_at", time.Now().UTC().Add(-time.Second))
		}, held},
		{"cap_reached", func(f *guestMatrixFixture) {
			f.s.db.Model(&ConnectMeetingGuestLink{}).Where("id=?", f.link).Update("use_count", gorm.Expr("max_uses"))
		}, held},
		{"meeting_cancelled", func(f *guestMatrixFixture) {
			financeOK(f.t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/cancel", map[string]any{"expectedVersion": 1}, f.ownerC)
		}, nil},
		{"occurrence_cancelled", func(f *guestMatrixFixture) {
			financeOK(f.t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/cancel", map[string]any{"expectedVersion": 1, "occurrenceId": f.occurrence}, f.ownerC)
		}, nil},
		{"occurrence_ended", func(f *guestMatrixFixture) {
			f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Updates(map[string]any{"start_at": time.Now().UTC().Add(-3 * time.Hour), "end_at": time.Now().UTC().Add(-meetingGuestOverrun - time.Second)})
		}, nil},
		{"host_removed_from_room", func(f *guestMatrixFixture) {
			f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.room, f.owner).Updates(map[string]any{"active": false, "left_at": nowString()})
		}, nil},
		{"host_company_departure", func(f *guestMatrixFixture) {
			f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, f.owner).Update("active", false)
		}, nil},
		{"host_suspended", func(f *guestMatrixFixture) {
			f.s.db.Model(&User{}).Where("id=?", f.owner).Update("suspended", true)
		}, nil},
		{"guest_removed", func(f *guestMatrixFixture) {
			financeOK(f.t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/guests/"+f.guestID+"/remove", map[string]any{}, f.ownerC)
		}, []string{"guest_redeem"}},
		{"guest_left", func(f *guestMatrixFixture) {
			guestReq(f.t, f.s, "POST", "/api/meeting-guest/leave", map[string]any{}, f.guestC)
		}, []string{"guest_redeem"}},
		{"call_ended", func(f *guestMatrixFixture) {
			f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Update("state", "ended")
		}, []string{"guest_session", "guest_redeem"}},
		// Every member left the call: after guestAloneWindow the presence job
		// ends the joined guest's media; the guest waits in the lobby and
		// cannot rejoin until a member is back.
		{"members_left_call", func(f *guestMatrixFixture) {
			f.s.db.Model(&ConnectMeetingGuestGrant{}).Where("guest_id=? AND active=?", f.guestID, true).Update("joined_at", time.Now().UTC())
			f.lk.occupied.Store(false)
			now := time.Now().UTC()
			if _, e := f.s.RunMeetingGuestPresence(f.t.Context(), now); e != nil {
				f.t.Fatal(e)
			}
			evicted := 1
			if f.breakoutRoom != "" {
				evicted = 0 // T042: this guest has no main-call grant.
			}
			if n, e := f.s.RunMeetingGuestPresence(f.t.Context(), now.Add(guestAloneWindow+guestPresenceInterval)); e != nil || n != evicted {
				f.t.Fatalf("presence job: %d %v", n, e)
			}
		}, []string{"guest_session", "guest_redeem"}},
	}
	var table strings.Builder
	table.WriteString("\n| guest / transition | " + strings.Join(guestMatrixSurfaces, " | ") + " | rtc removal |\n|---|")
	for range guestMatrixSurfaces {
		table.WriteString("---|")
	}
	table.WriteString("---|\n")
	for _, tr := range transitions {
		t.Run(tr.name, func(t *testing.T) {
			f := newGuestMatrixFixture(t)
			f.transitions = time.Now()
			tr.apply(f)
			// T042: the same transition with the guest in a breakout room.
			b := newGuestMatrixFixture(t)
			b.openBreakout()
			b.transitions = time.Now()
			tr.apply(b)
			f.inBreakout = b
			table.WriteString("| guest / " + tr.name + " |")
			for _, name := range guestMatrixSurfaces {
				got, want := f.probe(name), verdict(in(name, tr.allows...))
				mark := got
				if got != want {
					t.Errorf("%s: %s %s, want %s", tr.name, name, got, want)
					mark += " (UNEXPECTED, want " + want + ")"
				}
				table.WriteString(" " + mark + " |")
			}
			if f.latency > 0 {
				table.WriteString(fmt.Sprintf(" %.0f ms |\n", float64(f.latency.Microseconds())/1000))
			} else {
				table.WriteString(" |\n")
			}
		})
	}
	t.Log(table.String())
}
