package platform

import (
	"context"
	"encoding/json"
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
// Guest principals do not exist yet: guest rows move to T037 (meeting guests)
// and T052 (external shared channels), as in the T002.04 addendum.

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
}

type matrixProviderCall struct {
	op, room, identity string
	at                 time.Time
}

func newMatrixLiveKit(t *testing.T) *matrixLiveKit {
	t.Helper()
	f := &matrixLiveKit{}
	f.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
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
	v2, v1                      *v2Client
	afterSeq                    int64
	transitioned                time.Time
	latency                     map[string]time.Duration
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

// probeSocket reports whether c, opened before the transition, still delivers
// the post-transition event. A revoked frame or a close is a deny; its delay
// from the committed transition is recorded under name.
func (f *matrixFixture) probeSocket(name string, c *v2Client, hint func(map[string]any) bool, revoked func(map[string]any) bool) bool {
	wait := 2500 * time.Millisecond
	if f.afterSeq < 0 {
		wait = 1500 * time.Millisecond
	}
	deadline := time.Now().Add(wait)
	for {
		hinted, ended := false, time.Time{}
		for _, frame := range c.snapshot() {
			if f.afterSeq >= 0 && hint(frame.body) {
				hinted = true
			}
			if frame.at.After(f.transitioned) && revoked(frame.body) && ended.IsZero() {
				ended = frame.at
			}
		}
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
			return true
		}
		if !ended.IsZero() {
			f.latency[name] = ended.Sub(f.transitioned)
			// A hint must not follow the revocation either.
			time.Sleep(150 * time.Millisecond)
			for _, frame := range c.snapshot() {
				if f.afterSeq >= 0 && hint(frame.body) {
					return true
				}
			}
			return false
		}
		if time.Now().After(deadline) {
			// Silent: no revocation and no delivery. Without a new event the
			// subscription is still open (allow); with one, nothing arrived.
			return f.afterSeq < 0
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

type matrixSurface struct {
	name  string
	probe func(f *matrixFixture) bool
}

// The order matters: live surfaces first (they observe the transition), then
// stale credentials, then fresh reads, then writes (which create state).
var matrixSurfaces = []matrixSurface{
	{"v2_socket", func(f *matrixFixture) bool {
		return f.probeSocket("v2_socket", f.v2,
			func(m map[string]any) bool {
				return m["type"] == "hint" && m["conversationId"] == f.target && m["eventSequence"] == float64(f.afterSeq)
			},
			func(m map[string]any) bool {
				return m["type"] == "revoked" && (m["conversationId"] == nil || m["conversationId"] == f.target)
			})
	}},
	{"v1_stream", func(f *matrixFixture) bool {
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
	{"push", func(f *matrixFixture) bool {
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
		return delivered
	}},
	{"call_grant", func(f *matrixFixture) bool {
		started := time.Now()
		if e := f.s.authorizeCallGrant(f.t.Context(), f.claims, f.cid, f.call, false); e == nil {
			return true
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
		return false
	}},
	{"rest_read", func(f *matrixFixture) bool {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/messages", nil, f.actorC)
		return st == 200 && matrixMessagesContain(b, f.secretID)
	}},
	{"replay_cursor", func(f *matrixFixture) bool {
		st, _, _, _ := syncPage(f.s, f.actorC, f.cid, f.target, f.cursor)
		return st == 200
	}},
	{"search", func(f *matrixFixture) bool {
		st, b, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/communication/search?q="+url.QueryEscape(f.word), nil, f.actorC)
		return st == 200 && matrixMessagesContain(b, f.secretID)
	}},
	{"media", func(f *matrixFixture) bool {
		st, _, w := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/media/"+f.mediaID+"/download", nil, f.actorC)
		return st == 200 && w.Body.String() == string(f.media)
	}},
	{"seen_by", func(f *matrixFixture) bool {
		st, _, _ := req(f.t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.target+"/receipts", nil, f.actorC)
		return st == 200
	}},
	{"rest_write", func(f *matrixFixture) bool {
		st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.target+"/messages", map[string]any{"clientMessageId": "matrix-write", "body": "Actor write"}, f.actorC)
		return st == 200
	}},
	{"call_join", func(f *matrixFixture) bool {
		st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.device}, f.actorC)
		return st == 200
	}},
	{"receipts", func(f *matrixFixture) bool {
		st, _, _ := req(f.t, f.s, "POST", "/api/companies/"+f.cid+"/connect/v2/receipts", map[string]any{"deviceId": f.device, "conversationId": f.target, "applied": 1}, f.actorC)
		return st == 200
	}},
}

var everySurface = func() []string {
	out := []string{}
	for _, s := range matrixSurfaces {
		out = append(out, s.name)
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
		allowing("v2_socket", "v1_stream", "push", "rest_read", "search", "media", "seen_by", "receipts")},
	// Archiving ended the call grant in its commit; after unarchive the
	// actor needs a new token (call_join), the old grant stays dead.
	{"unarchive", false, func(f *matrixFixture) { f.setArchived(true); f.setArchived(false) },
		allowing("v2_socket", "v1_stream", "push", "rest_read", "search", "media", "seen_by", "rest_write", "call_join", "receipts")},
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
	{"dm_none", true, func(f *matrixFixture) {}, allowing(everySurface...)},
	// Blocking keeps the DM readable but ends posting and calling, from
	// either side (T002.04 addendum: a blocked DM also shows no seen-by).
	{"dm_blocked_by_peer", true, func(f *matrixFixture) {
		financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/communication/blocks", map[string]any{"userId": f.actor, "blocked": true}, f.peerC)
	}, allowing("v2_socket", "v1_stream", "push", "rest_read", "replay_cursor", "search", "media", "seen_by", "receipts")},
	{"dm_blocked_by_actor", true, func(f *matrixFixture) {
		financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/communication/blocks", map[string]any{"userId": f.peer, "blocked": true}, f.actorC)
	}, allowing("v2_socket", "v1_stream", "push", "rest_read", "replay_cursor", "search", "media", "seen_by", "receipts")},
	{"dm_logout", true, func(f *matrixFixture) {
		financeOK(f.t, f.s, "POST", "/api/auth/logout", nil, f.actorC)
	}, allowing()},
}

// TestRevocationMatrix runs every transition for a member and an admin and
// prints the result table (with deny latencies) used in the T018 evidence.
func TestRevocationMatrix(t *testing.T) {
	type cell struct {
		allowed  bool
		expected bool
	}
	type row struct {
		name    string
		cells   map[string]cell
		latency map[string]time.Duration
	}
	rows := []row{}
	t.Run("guest", func(t *testing.T) {
		t.Skip("guest principals do not exist yet; guest rows move to T037 (meeting guests) and T052 (external shared channels)")
	})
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
				r := row{name: role + " / " + transition.name, cells: map[string]cell{}, latency: f.latency}
				for _, surface := range matrixSurfaces {
					got := surface.probe(f)
					r.cells[surface.name] = cell{got, allowed[surface.name]}
					if got != allowed[surface.name] {
						t.Errorf("%s: %s allowed=%v, want %v", transition.name, surface.name, got, allowed[surface.name])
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
			mark := "deny"
			if c.allowed {
				mark = "allow"
			}
			if c.allowed != c.expected {
				mark += " (UNEXPECTED)"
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
