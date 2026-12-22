package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"gorm.io/gorm"
)

// T042: breakout rooms. The call provider is a fake that keeps people per
// room, passes a marker someone publishes to the others in the same room and,
// like LiveKit in its resume window, keeps a participant whose signalling
// dropped until it is told to remove them. Real media isolation is lab-only.

type fakeCallRooms struct {
	server *httptest.Server
	mu     sync.Mutex
	rooms  map[string]map[string]*[]string // room -> identity -> markers heard
	conns  map[string]*websocket.Conn
	ops    []string
	fail   atomic.Bool
}

func newFakeCallRooms(t *testing.T) *fakeCallRooms {
	t.Helper()
	f := &fakeCallRooms{rooms: map[string]map[string]*[]string{}, conns: map[string]*websocket.Conn{}}
	f.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/rtc" {
			claims, e := parseCallToken(r.URL.Query().Get("access_token"), testLiveKitSecret, testLiveKitKey)
			if e != nil {
				http.Error(w, "bad token", 401)
				return
			}
			ws, e := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
			if e != nil {
				return
			}
			room, _ := claims.Video["room"].(string)
			f.put(room, claims.Subject, ws)
			for {
				_, marker, e := ws.Read(context.Background())
				if e != nil {
					return
				}
				f.mu.Lock()
				for identity, heard := range f.rooms[room] {
					if _, in := f.rooms[room][claims.Subject]; in && identity != claims.Subject {
						*heard = append(*heard, string(marker))
					}
				}
				f.mu.Unlock()
			}
		}
		if r.URL.Path == "/rtc/validate" {
			_, _ = w.Write([]byte(`{}`))
			return
		}
		if f.fail.Load() {
			http.Error(w, "down", 503)
			return
		}
		var body struct{ Room, Identity string }
		_ = json.NewDecoder(r.Body).Decode(&body)
		op := strings.TrimPrefix(r.URL.Path, "/twirp/livekit.RoomService/")
		f.mu.Lock()
		defer f.mu.Unlock()
		f.ops = append(f.ops, op+" "+body.Room+" "+body.Identity)
		switch op {
		case "ListParticipants":
			list := []map[string]any{}
			for identity := range f.rooms[body.Room] {
				list = append(list, map[string]any{"identity": identity})
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"participants": list})
			return
		case "RemoveParticipant":
			f.removeLocked(body.Room, body.Identity)
		case "DeleteRoom":
			for identity := range f.rooms[body.Room] {
				f.removeLocked(body.Room, identity)
			}
		}
		_, _ = w.Write([]byte(`{}`))
	}))
	t.Cleanup(f.server.Close)
	return f
}

func (f *fakeCallRooms) put(room, identity string, ws *websocket.Conn) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.rooms[room] == nil {
		f.rooms[room] = map[string]*[]string{}
	}
	f.rooms[room][identity] = &[]string{}
	f.conns[identity] = ws
}

func (f *fakeCallRooms) removeLocked(room, identity string) {
	delete(f.rooms[room], identity)
	if ws := f.conns[identity]; ws != nil {
		delete(f.conns, identity)
		go func() { _ = ws.CloseNow() }()
	}
}

// drop is the provider giving up on a participant who vanished.
func (f *fakeCallRooms) drop(identity string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for room := range f.rooms {
		f.removeLocked(room, identity)
	}
}

func (f *fakeCallRooms) roomsOf(identity string) []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := []string{}
	for room, people := range f.rooms {
		if people[identity] != nil {
			out = append(out, room)
		}
	}
	return out
}

func (f *fakeCallRooms) heard(identity, marker string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, people := range f.rooms {
		if heard := people[identity]; heard != nil {
			for _, m := range *heard {
				if m == marker {
					return true
				}
			}
		}
	}
	return false
}

type breakoutFixture struct {
	*moderationFixture
	rooms  *fakeCallRooms
	server *httptest.Server
}

// breakoutMedia is one person's live connection to one provider room.
type breakoutMedia struct {
	f      *breakoutFixture
	claims liveKitClaims
	ws     *websocket.Conn
	closed chan struct{}
}

func newBreakoutFixture(t *testing.T) *breakoutFixture {
	t.Helper()
	f := &breakoutFixture{moderationFixture: newModerationFixture(t), rooms: newFakeCallRooms(t)}
	configureTestLiveKit(f.s, f.rooms.server.URL)
	f.server = httptest.NewServer(f.s)
	t.Cleanup(f.server.Close)
	// T038 (integration): Peer is not invited, so the lobby admits them.
	f.letIn(f.peerC, f.ownerC)
	return f
}

func (f *breakoutFixture) base() string {
	return f.root + "/meetings/" + f.meeting + "/occurrences/" + f.occurrence + "/breakouts"
}

func (f *breakoutFixture) post(c *http.Cookie, action string, body map[string]any) (int, map[string]any) {
	f.t.Helper()
	path := f.base()
	if action != "" {
		path += "/" + action
	}
	st, b, _ := req(f.t, f.s, "POST", path, body, c)
	return st, b
}

func (f *breakoutFixture) ok(c *http.Cookie, action string, body map[string]any) map[string]any {
	f.t.Helper()
	st, b := f.post(c, action, body)
	if st != 200 {
		f.t.Fatalf("breakouts %s: %d %v", action, st, b)
	}
	return b
}

func (f *breakoutFixture) refused(c *http.Cookie, action string, body map[string]any, status int, code string) {
	f.t.Helper()
	if st, b := f.post(c, action, body); st != status || errorCode(b) != code {
		f.t.Fatalf("breakouts %s: %d %v, want %d %s", action, st, b, status, code)
	}
}

func (f *breakoutFixture) view(c *http.Cookie) map[string]any {
	f.t.Helper()
	return financeOK(f.t, f.s, "GET", f.base(), nil, c)
}

func (f *breakoutFixture) deviceOf(c *http.Cookie) string {
	f.t.Helper()
	if f.devices[c] == "" {
		f.devices[c] = financeOK(f.t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Breakouts"}, c)["id"].(string)
	}
	return f.devices[c]
}

// mainToken asks for a main-room grant; follows is the new client's field.
func (f *breakoutFixture) mainToken(c *http.Cookie, follows bool) (int, map[string]any) {
	f.t.Helper()
	body := map[string]any{"deviceId": f.deviceOf(c)}
	if follows {
		body["breakouts"] = true
	}
	st, b, _ := req(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/token", body, c)
	return st, b
}

func (f *breakoutFixture) place(c *http.Cookie) (place, room string, generation int64) {
	f.t.Helper()
	me := f.view(c)["me"].(map[string]any)
	return me["place"].(string), me["roomId"].(string), num(me["generation"])
}

// roomToken asks for a grant for the room the person is in.
func (f *breakoutFixture) roomToken(c *http.Cookie) (int, map[string]any) {
	f.t.Helper()
	_, room, generation := f.place(c)
	return f.post(c, "token", map[string]any{"deviceId": f.deviceOf(c), "roomId": room, "generation": generation})
}

// connect opens the token's call transport through the server's own gateway.
func (f *breakoutFixture) connect(b map[string]any) *breakoutMedia {
	f.t.Helper()
	m, status := f.dial(b)
	if m == nil {
		f.t.Fatalf("transport refused: %d", status)
	}
	return m
}

func (f *breakoutFixture) dial(b map[string]any) (*breakoutMedia, int) {
	f.t.Helper()
	token, _ := b["token"].(string)
	claims, e := parseCallToken(token, testLiveKitSecret, testLiveKitKey)
	if e != nil {
		f.t.Fatalf("no token in %v", b)
	}
	at, _ := url.Parse(b["url"].(string))
	ctx, cancel := context.WithTimeout(f.t.Context(), 10*time.Second)
	defer cancel()
	ws, response, e := websocket.Dial(ctx, "ws"+strings.TrimPrefix(f.server.URL, "http")+at.Path+"/rtc?access_token="+url.QueryEscape(token), &websocket.DialOptions{HTTPHeader: http.Header{"Origin": {f.server.URL}}})
	if e != nil {
		if response == nil {
			f.t.Fatal(e)
		}
		return nil, response.StatusCode
	}
	m := &breakoutMedia{f: f, claims: claims, ws: ws, closed: make(chan struct{})}
	go func() {
		_, _, _ = ws.Read(context.Background())
		close(m.closed)
	}()
	f.t.Cleanup(func() { _ = ws.CloseNow() })
	f.eventually("joined the room", func() bool { return len(f.rooms.roomsOf(claims.Subject)) == 1 })
	return m, 101
}

func (f *breakoutFixture) eventually(what string, ok func() bool) {
	f.t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			f.t.Fatalf("never: %s", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func (f *breakoutFixture) jobs(now time.Time) {
	f.t.Helper()
	if _, e := f.s.RunMeetingBreakouts(f.t.Context(), now); e != nil {
		f.t.Fatal(e)
	}
	if _, e := f.s.RunCallCleanup(f.t.Context()); e != nil && !f.rooms.fail.Load() {
		f.t.Fatal(e)
	}
}

// marker publishes a marker and reports who of the others heard it.
func (m *breakoutMedia) marker(text string, others ...*breakoutMedia) []bool {
	m.f.t.Helper()
	if e := m.ws.Write(m.f.t.Context(), websocket.MessageText, []byte(text)); e != nil {
		return make([]bool, len(others))
	}
	time.Sleep(150 * time.Millisecond)
	out := []bool{}
	for _, other := range others {
		out = append(out, m.f.rooms.heard(other.claims.Subject, text))
	}
	return out
}

func (f *breakoutFixture) assertOnePlace() {
	f.t.Helper()
	var both int64
	if e := f.s.db.Raw(`SELECT (SELECT count(*) FROM connect_breakout_grants b JOIN communication_call_grants m ON m.user_id=b.principal_id AND m.call_id=b.call_id WHERE b.active=? AND m.active=?)
 + (SELECT count(*) FROM connect_breakout_grants b JOIN connect_meeting_guest_grants m ON m.guest_id=b.principal_id AND m.call_id=b.call_id WHERE b.active=? AND m.active=?)
 + (SELECT count(*) FROM (SELECT principal_id FROM connect_breakout_grants WHERE active=? GROUP BY occurrence_id,principal_id HAVING count(*)>1) d)`, true, true, true, true, true).Scan(&both).Error; e != nil {
		f.t.Fatal(e)
	}
	if both != 0 {
		f.t.Fatalf("%d people hold grants in two rooms", both)
	}
}

// plan makes rooms "A" and "B" with these members and returns their ids.
func (f *breakoutFixture) plan(a, b []map[string]any) (string, string) {
	f.t.Helper()
	version := num(f.view(f.ownerC)["version"])
	if a == nil {
		a = []map[string]any{}
	}
	if b == nil {
		b = []map[string]any{}
	}
	out := f.ok(f.ownerC, "", map[string]any{"expectedVersion": version, "rooms": []map[string]any{{"name": "A", "people": a}, {"name": "B", "people": b}}})
	rooms := asList(out["breakouts"].(map[string]any)["rooms"])
	if len(rooms) != 2 {
		f.t.Fatalf("rooms %v", rooms)
	}
	return rooms[0].(map[string]any)["id"].(string), rooms[1].(map[string]any)["id"].(string)
}

func (f *breakoutFixture) open() map[string]any {
	f.t.Helper()
	return f.ok(f.ownerC, "open", map[string]any{"expectedVersion": num(f.view(f.ownerC)["version"])})
}

func inRoom(id string) map[string]any      { return map[string]any{"kind": "member", "id": id} }
func guestInRoom(id string) map[string]any { return map[string]any{"kind": "guest", "id": id} }

func (f *breakoutFixture) joinMain(c *http.Cookie) *breakoutMedia {
	f.t.Helper()
	st, b := f.mainToken(c, true)
	if st != 200 {
		f.t.Fatalf("main token %d %v", st, b)
	}
	return f.connect(b)
}

func (f *breakoutFixture) joinRoom(c *http.Cookie) *breakoutMedia {
	f.t.Helper()
	st, b := f.roomToken(c)
	if st != 200 {
		f.t.Fatalf("breakout token %d %v", st, b)
	}
	return f.connect(b)
}

// E021 / QA-042-01: assign A and B, move, isolated markers, unauthorized
// grant, notice, close, everyone back in the main room.
func TestBreakoutRoomsIsolateAndReturn(t *testing.T) {
	f := newBreakoutFixture(t)
	owner, alice, bob, peer := f.joinMain(f.ownerC), f.joinMain(f.aliceC), f.joinMain(f.bobC), f.joinMain(f.peerC)
	if got := owner.marker("all", alice, bob, peer); !got[0] || !got[1] || !got[2] {
		t.Fatalf("main room %v", got)
	}
	a, b := f.plan([]map[string]any{inRoom(f.alice), inRoom(f.peer)}, []map[string]any{inRoom(f.bob)})
	if place, _, _ := f.place(f.aliceC); place != "main" {
		t.Fatal("planning moved someone")
	}
	opened := f.open()
	if len(asList(opened["stayed"])) != 0 {
		t.Fatalf("stayed %v", opened["stayed"])
	}
	// From the commit on: no new main grant, the old one refused at the
	// transport, and no breakout grant until the provider let go of them.
	if st, body := f.mainToken(f.aliceC, true); st != 409 || errorCode(body) != "breakout_assigned" {
		t.Fatalf("main grant while in a room: %d %v", st, body)
	}
	if e := f.s.authorizeCallGrant(t.Context(), alice.claims, f.cid, f.call, false); e == nil {
		t.Fatal("old main grant still authorized")
	}
	if st, body := f.roomToken(f.aliceC); st != 409 || errorCode(body) != "breakout_moving" {
		t.Fatalf("grant before the old room let go: %d %v", st, body)
	}
	f.jobs(time.Now())
	select {
	case <-alice.closed:
	case <-time.After(5 * time.Second):
		t.Fatal("old transport stayed open")
	}
	alice2, bob2, peer2 := f.joinRoom(f.aliceC), f.joinRoom(f.bobC), f.joinRoom(f.peerC)
	f.assertOnePlace()
	if alice2.claims.Video["room"] != peer2.claims.Video["room"] || alice2.claims.Video["room"] == bob2.claims.Video["room"] || alice2.claims.Video["room"] == owner.claims.Video["room"] {
		t.Fatal("rooms are not separate provider rooms")
	}
	if got := alice2.marker("room-a", peer2, bob2, owner); !got[0] || got[1] || got[2] {
		t.Fatalf("marker of room A heard by [peer bob owner] %v", got)
	}
	if got := owner.marker("main", alice2, bob2, peer2); got[0] || got[1] || got[2] {
		t.Fatalf("main marker crossed rooms %v", got)
	}
	// The unassigned owner, and Bob for room A, get no grant (QA-042-02).
	_, _, bobGeneration := f.place(f.bobC)
	f.refused(f.ownerC, "token", map[string]any{"deviceId": f.deviceOf(f.ownerC), "roomId": a, "generation": 0}, 403, "breakout_not_assigned")
	f.refused(f.bobC, "token", map[string]any{"deviceId": f.deviceOf(f.bobC), "roomId": a, "generation": bobGeneration}, 403, "breakout_not_assigned")
	// Bob's grant opens neither room A's transport nor the main call's.
	for _, path := range []string{"/api/companies/" + f.cid + "/breakouts/" + a + "/transport", "/api/companies/" + f.cid + "/calls/" + f.call + "/transport", "/api/meeting-guest/breakouts/" + b + "/transport"} {
		token, _ := signCallToken(bob2.claims, testLiveKitSecret)
		if m, status := f.dial(map[string]any{"token": token, "url": "ws://x" + path}); m != nil || (status != 404 && status != 403) {
			t.Fatalf("grant for room B on %s: %d", path, status)
		}
	}
	// Roster: the host sees everyone where they are.
	for _, raw := range asList(f.view(f.ownerC)["people"]) {
		p := raw.(map[string]any)
		want := map[string]string{f.alice: a, f.peer: a, f.bob: b}[p["id"].(string)]
		if p["roomId"] != want || p["inRoom"] != (want != "") || p["inCall"] != true {
			t.Fatalf("roster %v, want room %q", p, want)
		}
	}
	// A participant sees their own room only.
	if v := f.view(f.aliceC); len(asList(v["rooms"])) != 1 || len(asList(v["people"])) != 0 || v["canManage"] != false {
		t.Fatalf("participant view %v", v)
	}
	closed := f.ok(f.ownerC, "close", map[string]any{"generation": 1})
	if closed["changed"] != true || closed["breakouts"].(map[string]any)["state"] != "closed" {
		t.Fatalf("close %v", closed)
	}
	if st, body := f.mainToken(f.aliceC, true); st != 409 || errorCode(body) != "breakout_moving" {
		t.Fatalf("main grant before the breakout let go: %d %v", st, body)
	}
	f.jobs(time.Now())
	back := []*breakoutMedia{f.joinMain(f.aliceC), f.joinMain(f.bobC), f.joinMain(f.peerC)}
	if got := owner.marker("again", back...); !got[0] || !got[1] || !got[2] {
		t.Fatalf("not everyone returned to main %v", got)
	}
	f.assertOnePlace()
	for _, old := range []*breakoutMedia{alice2, bob2, peer2} {
		if rooms := f.rooms.roomsOf(old.claims.Subject); len(rooms) != 0 {
			t.Fatalf("still in a breakout room: %v", rooms)
		}
	}
	// Closing again changes nothing and is not audited twice.
	if again := f.ok(f.ownerC, "close", map[string]any{"generation": 1}); again["changed"] != false {
		t.Fatal("second close changed something")
	}
	for action, want := range map[string]int{"breakouts_planned": 1, "breakouts_opened": 1, "breakouts_closed": 1, "breakout_joined": 3} {
		if n := len(connectAudits(t, f.s, f.cid, "connect_meeting_"+action)); n != want {
			t.Fatalf("%s audited %d times, want %d", action, n, want)
		}
	}
}

// T042.01/.02: a move or a reopening starts a new generation; grants, tokens
// and requests of the old one are refused.
func TestBreakoutGenerationsFenceOldPlaces(t *testing.T) {
	f := newBreakoutFixture(t)
	f.joinMain(f.ownerC)
	f.joinMain(f.aliceC)
	a, b := f.plan([]map[string]any{inRoom(f.alice)}, []map[string]any{inRoom(f.bob)})
	f.open()
	f.jobs(time.Now())
	inA := f.joinRoom(f.aliceC)
	token, _ := signCallToken(inA.claims, testLiveKitSecret)
	_, _, seen := f.place(f.aliceC)
	move := map[string]any{"kind": "member", "id": f.alice, "roomId": b, "generation": seen}
	if out := f.ok(f.ownerC, "move", move); out["changed"] != true {
		t.Fatalf("move %v", out)
	}
	oldTransport := map[string]any{"token": token, "url": "ws://x/api/companies/" + f.cid + "/breakouts/" + a + "/transport"}
	if m, status := f.dial(oldTransport); m != nil || status != 404 {
		t.Fatalf("old grant after the move: %d", status)
	}
	f.refused(f.ownerC, "move", move, 409, "breakout_stale")
	f.refused(f.aliceC, "token", map[string]any{"deviceId": f.deviceOf(f.aliceC), "roomId": a, "generation": seen}, 403, "breakout_not_assigned")
	f.refused(f.aliceC, "token", map[string]any{"deviceId": f.deviceOf(f.aliceC), "roomId": b, "generation": seen}, 409, "breakout_stale")
	// Room to room waits for the provider as well.
	if st, body := f.roomToken(f.aliceC); st != 409 || errorCode(body) != "breakout_moving" {
		t.Fatalf("grant for B while in A: %d %v", st, body)
	}
	f.jobs(time.Now())
	inB := f.joinRoom(f.aliceC)
	f.assertOnePlace()
	if rooms := f.rooms.roomsOf(inA.claims.Subject); len(rooms) != 0 {
		t.Fatalf("still in A: %v", rooms)
	}
	// Reopening: a new provider room, and nothing of the first opening fits.
	f.ok(f.ownerC, "close", map[string]any{"generation": 1})
	f.refused(f.aliceC, "token", map[string]any{"deviceId": f.deviceOf(f.aliceC), "roomId": b, "generation": seen + 1}, 409, "breakouts_closed")
	if reopened := f.open(); num(reopened["breakouts"].(map[string]any)["generation"]) != 2 {
		t.Fatalf("reopened %v", reopened)
	}
	f.refused(f.ownerC, "close", map[string]any{"generation": 1}, 409, "breakout_stale")
	f.refused(f.ownerC, "announce", map[string]any{"generation": 1, "retryKey": "x", "text": "late"}, 409, "breakout_stale")
	f.jobs(time.Now())
	again := f.joinRoom(f.aliceC)
	if again.claims.Video["room"] == inB.claims.Video["room"] {
		t.Fatal("a reopening reused the provider room")
	}
	// Even a grant row forced back to life is refused: its generations are old.
	f.s.db.Model(&ConnectBreakoutGrant{}).Where("identity=?", again.claims.Subject).Update("active", false)
	if e := f.s.db.Model(&ConnectBreakoutGrant{}).Where("identity=?", inB.claims.Subject).Update("active", true).Error; e != nil {
		t.Fatal(e)
	}
	if e := f.s.withAuthorizedBreakoutGrant(t.Context(), inB.claims, f.cid, b, false, nil); e == nil {
		t.Fatal("grant of an old generation authorized")
	}
}

// T042.02: only the host and co-hosts act; outsiders see nothing; nobody
// moves the host; removed and waiting people get into no room.
func TestBreakoutAuthorityAndDenials(t *testing.T) {
	f := newBreakoutFixture(t)
	f.joinMain(f.ownerC)
	f.joinMain(f.aliceC)
	a, _ := f.plan([]map[string]any{inRoom(f.alice)}, nil)
	actions := map[string]map[string]any{
		"":         {"expectedVersion": 1, "rooms": []map[string]any{{"name": "X"}}},
		"assign":   {"expectedVersion": 1, "assignments": []map[string]any{}},
		"open":     {"expectedVersion": 1},
		"move":     {"kind": "member", "id": f.bob, "roomId": a, "generation": 0},
		"announce": {"generation": 0, "retryKey": "k", "text": "hi"},
		"close":    {"generation": 0},
	}
	for action, body := range actions {
		f.refused(f.bobC, action, body, 403, "moderator_only")
	}
	eve := addPerson(t, f.s, f.ownerC, f.cid, "eve-breakout@example.com", "member")
	eveC := login(t, f.s, "eve-breakout@example.com")
	actions["return"], actions["token"] = map[string]any{"generation": 0}, map[string]any{"deviceId": "x", "roomId": a, "generation": 0}
	for action, body := range actions {
		f.refused(eveC, action, body, 404, "not_found")
	}
	if st, _, _ := req(t, f.s, "GET", f.base(), nil, eveC); st != 404 {
		t.Fatalf("outsider view %d", st)
	}
	if st, _, _ := req(t, f.s, "GET", f.root+"/calls/"+f.call+"/breakouts", nil, eveC); st != 404 {
		t.Fatalf("outsider call view %d", st)
	}
	version := num(f.view(f.ownerC)["version"])
	// People who are not in the room, or wait in the lobby, go nowhere.
	guestToken, _ := f.issue(nil)
	_, g := f.redeem(guestToken, "Waiting Wim")
	for _, p := range []map[string]any{inRoom(eve), guestInRoom(f.guestID(g)), inRoom("usr_unknown")} {
		p["roomId"] = a
		f.refused(f.ownerC, "assign", map[string]any{"expectedVersion": version, "assignments": []map[string]any{p}}, 404, "participant_not_found")
	}
	f.refused(f.ownerC, "assign", map[string]any{"expectedVersion": version + 5, "assignments": []map[string]any{}}, 409, "version_conflict")
	f.open()
	f.refused(f.ownerC, "assign", map[string]any{"expectedVersion": version + 1, "assignments": []map[string]any{}}, 409, "breakouts_open")
	// A co-host manages, but not the host.
	f.joinMain(f.bobC)
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	f.refused(f.bobC, "move", map[string]any{"kind": "member", "id": f.owner, "roomId": a, "generation": 0}, 403, "target_is_host")
	f.ok(f.bobC, "move", map[string]any{"kind": "member", "id": f.peer, "roomId": a, "generation": 0})
	// The host removes Alice while she is in a room: out in the same commit.
	f.jobs(time.Now())
	inA := f.joinRoom(f.aliceC)
	f.must(f.ownerC, "remove", member(f.alice))
	if e := f.s.withAuthorizedBreakoutGrant(t.Context(), inA.claims, f.cid, a, false, nil); e == nil {
		t.Fatal("removed person keeps the breakout grant")
	}
	f.refused(f.aliceC, "token", map[string]any{"deviceId": f.deviceOf(f.aliceC), "roomId": a, "generation": 3}, 403, "breakout_not_assigned")
	f.refused(f.ownerC, "move", map[string]any{"kind": "member", "id": f.alice, "roomId": a, "generation": 3}, 404, "participant_not_found")
	f.jobs(time.Now())
	if rooms := f.rooms.roomsOf(inA.claims.Subject); len(rooms) != 0 {
		t.Fatalf("removed person still in %v", rooms)
	}
	// Leaving the conversation ends a breakout grant in the same commit.
	inPeer := f.joinRoom(f.peerC)
	if e := f.s.db.Transaction(func(tx *gorm.DB) error { return revokeRoomCallGrantsLocked(tx, f.cid, f.room, f.peer) }); e != nil {
		t.Fatal(e)
	}
	if e := f.s.withAuthorizedBreakoutGrant(t.Context(), inPeer.claims, f.cid, a, false, nil); e == nil {
		t.Fatal("breakout grant outlives the room membership")
	}
	// A host's mistakes: names, sizes, foreign rooms.
	f.refused(f.ownerC, "move", map[string]any{"kind": "member", "id": f.bob, "roomId": "brk_other", "generation": 0}, 404, "breakout_room_not_found")
	f.ok(f.ownerC, "close", map[string]any{"generation": 1})
	f.refused(f.ownerC, "", map[string]any{"expectedVersion": 1, "rooms": []map[string]any{{"name": "Same"}, {"name": "same"}}}, 422, "validation")
	f.refused(f.ownerC, "", map[string]any{"expectedVersion": 1, "rooms": []map[string]any{}}, 422, "validation")
}

// Guests go only where the host assigns them, never to a room without a
// member, and lose everything when they are removed.
func TestBreakoutGuests(t *testing.T) {
	f := newBreakoutFixture(t)
	f.joinMain(f.ownerC)
	f.joinMain(f.aliceC)
	token, _ := f.issue(nil)
	guestC, g := f.redeem(token, "Supplier Sam")
	sam := f.guestID(g)
	f.admit(sam)
	guestPost := func(path string, body map[string]any) (int, map[string]any) {
		st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/"+path, body, guestC)
		return st, b
	}
	session := func() map[string]any {
		_, b, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/session", nil, guestC)
		v, _ := b["breakout"].(map[string]any)
		return v
	}
	st, body := guestPost("call/token", map[string]any{"breakouts": true})
	if v := session(); st != 200 || v["open"] != false || v["place"] != "main" {
		t.Fatalf("guest main token %d %v", st, body)
	}
	main := f.connect(body)
	a, b := f.plan([]map[string]any{guestInRoom(sam)}, []map[string]any{inRoom(f.alice)})
	f.refused(f.ownerC, "open", map[string]any{"expectedVersion": 1}, 422, "breakout_guest_alone")
	f.ok(f.ownerC, "assign", map[string]any{"expectedVersion": 1, "assignments": []map[string]any{{"kind": "guest", "id": sam, "roomId": b}}})
	f.open()
	if e := f.s.authorizeMeetingGuestGrant(t.Context(), main.claims, f.call, false); e == nil {
		t.Fatal("guest's main grant survives the move")
	}
	if st, body := guestPost("call/token", map[string]any{"breakouts": true}); st != 409 || errorCode(body) != "breakout_assigned" {
		t.Fatalf("guest main token while assigned %d %v", st, body)
	}
	v := session()
	if v["place"] != "room" || v["roomId"] != b || v["roomName"] != "B" {
		t.Fatalf("guest view %v", v)
	}
	if st, body := guestPost("breakouts/token", map[string]any{"roomId": a, "generation": v["generation"]}); st != 403 || errorCode(body) != "breakout_not_assigned" {
		t.Fatalf("guest in another room %d %v", st, body)
	}
	f.jobs(time.Now())
	if st, body := guestPost("breakouts/token", map[string]any{"roomId": b, "generation": v["generation"]}); st != 409 || errorCode(body) != "meeting_host_absent" {
		t.Fatalf("guest before any member %d %v", st, body)
	}
	alice := f.joinRoom(f.aliceC)
	st, body = guestPost("breakouts/token", map[string]any{"roomId": b, "generation": v["generation"]})
	if st != 200 {
		t.Fatalf("guest breakout token %d %v", st, body)
	}
	inB := f.connect(body)
	if got := alice.marker("hello", inB); !got[0] {
		t.Fatal("guest does not hear its room")
	}
	if inB.claims.Metadata != guestCallMetadata || !strings.HasPrefix(inB.claims.Subject, guestIdentityPrefix) || alice.claims.Metadata != "" {
		t.Fatalf("identities %v %v", inB.claims, alice.claims)
	}
	f.assertOnePlace()
	// No self return, and no member route, for a guest.
	if st, _, _ := guestReq(t, f.s, "POST", f.base()+"/return", map[string]any{"generation": v["generation"]}, guestC); st != 401 {
		t.Fatalf("guest return %d", st)
	}
	// Alice leaves her room; the guest is alone and goes back to main.
	_, _, generation := f.place(f.aliceC)
	f.ok(f.aliceC, "return", map[string]any{"generation": generation})
	now := time.Now()
	f.jobs(now)
	f.jobs(now.Add(breakoutPresenceInterval))
	if session()["place"] != "room" {
		t.Fatal("guest moved too early")
	}
	f.jobs(now.Add(breakoutPresenceInterval + guestAloneWindow))
	if v := session(); v["place"] != "main" {
		t.Fatalf("guest left alone stays in the room: %v", v)
	}
	if n := len(connectAudits(t, f.s, f.cid, "connect_meeting_breakout_returned")); n != 2 {
		t.Fatalf("returns audited %d times", n)
	}
	// Removal from the meeting ends a guest's room as well.
	var row ConnectBreakoutAssignment
	_, _, generation = f.place(f.aliceC)
	f.ok(f.ownerC, "move", map[string]any{"kind": "member", "id": f.alice, "roomId": b, "generation": generation})
	f.s.db.First(&row, "principal_id=?", sam)
	f.ok(f.ownerC, "move", map[string]any{"kind": "guest", "id": sam, "roomId": b, "generation": row.Generation})
	f.must(f.ownerC, "remove", guestTarget(sam))
	var after ConnectBreakoutAssignment
	f.s.db.First(&after, "principal_id=?", sam)
	if after.InRoom || after.RoomID != "" {
		t.Fatalf("removed guest keeps a place %+v", after)
	}
	if st, _ := guestPost("breakouts/token", map[string]any{"roomId": b, "generation": after.Generation}); st != 401 {
		t.Fatalf("removed guest token %d", st)
	}
}

// Older apps never say they can follow a move: they stay in the main room.
func TestBreakoutOlderClientsStayInMain(t *testing.T) {
	f := newBreakoutFixture(t)
	f.joinMain(f.ownerC)
	st, body := f.mainToken(f.aliceC, false)
	if st != 200 {
		t.Fatalf("older token %d %v", st, body)
	}
	old := f.connect(body)
	a, _ := f.plan([]map[string]any{inRoom(f.alice), inRoom(f.bob)}, nil)
	opened := f.open()
	stayed := asList(opened["stayed"])
	if len(stayed) != 1 || stayed[0].(map[string]any)["id"] != f.alice || stayed[0].(map[string]any)["reason"] != "unsupported_client" {
		t.Fatalf("stayed %v", stayed)
	}
	f.jobs(time.Now())
	if e := f.s.authorizeCallGrant(t.Context(), old.claims, f.cid, f.call, false); e != nil {
		t.Fatalf("older client lost the main room: %v", e)
	}
	var row ConnectBreakoutAssignment
	f.s.db.First(&row, "principal_id=?", f.alice)
	f.refused(f.ownerC, "move", map[string]any{"kind": "member", "id": f.alice, "roomId": a, "generation": row.Generation}, 409, "breakout_unsupported")
	// Bob was not in the call yet. His new phone goes to the room; when he
	// joins from an old app instead, he is in the main room and only there.
	if st, body := f.mainToken(f.bobC, true); st != 409 || errorCode(body) != "breakout_assigned" {
		t.Fatalf("assigned joiner %d %v", st, body)
	}
	inA := f.joinRoom(f.bobC)
	if st, body := f.mainToken(f.bobC, false); st != 409 || errorCode(body) != "breakout_moving" {
		t.Fatalf("older app during the move %d %v", st, body)
	}
	if e := f.s.withAuthorizedBreakoutGrant(t.Context(), inA.claims, f.cid, a, false, nil); e == nil {
		t.Fatal("the pending answer did not commit the move")
	}
	f.jobs(time.Now())
	if st, body := f.mainToken(f.bobC, false); st != 200 {
		t.Fatalf("older app in main %d %v", st, body)
	}
	f.assertOnePlace()
}

// T042.03: one announcement for every room, a countdown on the server clock.
func TestBreakoutAnnouncementsAndCountdown(t *testing.T) {
	f := newBreakoutFixture(t)
	f.joinMain(f.ownerC)
	f.joinMain(f.aliceC)
	f.joinMain(f.peerC)
	f.plan([]map[string]any{inRoom(f.alice)}, []map[string]any{inRoom(f.bob)})
	f.open()
	say := map[string]any{"generation": 1, "retryKey": "a1", "text": "Five minutes left ✨"}
	if out := f.ok(f.ownerC, "announce", say); out["changed"] != true {
		t.Fatalf("announce %v", out)
	}
	if out := f.ok(f.ownerC, "announce", say); out["changed"] != false {
		t.Fatal("a retry announced twice")
	}
	for _, c := range []*http.Cookie{f.aliceC, f.bobC, f.peerC, f.ownerC} {
		list := asList(f.view(c)["announcements"])
		if len(list) != 1 || list[0].(map[string]any)["text"] != say["text"] || list[0].(map[string]any)["authorName"] == "" {
			t.Fatalf("announcements %v", list)
		}
	}
	notices := func(user, action string) int64 {
		var n int64
		f.s.db.Model(&ConnectMeetingModerationNotice{}).Where("user_id=? AND action=?", user, action).Count(&n)
		return n
	}
	for _, user := range []string{f.alice, f.bob, f.peer} {
		if notices(user, "breakout_announcement") != 1 {
			t.Fatalf("announcement frame for %s: %d", user, notices(user, "breakout_announcement"))
		}
	}
	f.refused(f.ownerC, "announce", map[string]any{"generation": 1, "retryKey": "a2", "text": strings.Repeat("x", 501)}, 422, "validation")
	f.refused(f.ownerC, "announce", map[string]any{"generation": 1, "retryKey": "a2", "text": "bidi ‮ trick"}, 422, "validation")
	// Countdown: set, cancel, set again; the server ends it.
	f.refused(f.ownerC, "close", map[string]any{"generation": 1, "afterSeconds": 99999}, 422, "validation")
	out := f.ok(f.ownerC, "close", map[string]any{"generation": 1, "afterSeconds": 60})["breakouts"].(map[string]any)
	at, e1 := time.Parse(time.RFC3339Nano, out["closesAt"].(string))
	server, e2 := time.Parse(time.RFC3339Nano, out["serverTime"].(string))
	if e1 != nil || e2 != nil || out["state"] != "open" || at.Sub(server) > time.Minute || at.Sub(server) < 59*time.Second {
		t.Fatalf("countdown %v", out)
	}
	f.jobs(time.Now())
	if f.view(f.aliceC)["me"].(map[string]any)["place"] != "room" {
		t.Fatal("closed before the countdown ended")
	}
	if out := f.ok(f.ownerC, "close", map[string]any{"generation": 1, "cancel": true}); out["breakouts"].(map[string]any)["closesAt"] != nil {
		t.Fatalf("cancel %v", out)
	}
	f.jobs(time.Now().Add(2 * time.Minute))
	if f.view(f.aliceC)["state"] != "open" {
		t.Fatal("a cancelled countdown closed the rooms")
	}
	f.ok(f.ownerC, "close", map[string]any{"generation": 1, "afterSeconds": 60})
	f.s.db.Model(&ConnectBreakoutSet{}).Where("occurrence_id=?", f.occurrence).Update("closes_at", time.Now().UTC().Add(-time.Second))
	// Past the deadline nobody gets in, even before the job ran...
	if v := f.view(f.aliceC); v["state"] != "closed" || v["me"].(map[string]any)["place"] != "main" {
		t.Fatalf("view past the deadline %v", v)
	}
	_, _, generation := f.place(f.aliceC)
	f.refused(f.aliceC, "token", map[string]any{"deviceId": f.deviceOf(f.aliceC), "roomId": "x", "generation": generation}, 409, "breakouts_closed")
	// ...and the job closes for everyone, once.
	for i, want := range []int{1, 0} {
		if n, e := f.s.closeDueBreakouts(t.Context(), time.Now().UTC()); e != nil || n != want {
			t.Fatalf("run %d closed %d (%v)", i, n, e)
		}
	}
	if notices(f.alice, "breakout_closed") != 1 || notices(f.bob, "breakout_closed") != 1 {
		t.Fatal("people in rooms were not told")
	}
	closed := connectAudits(t, f.s, f.cid, "connect_meeting_breakouts_closed")
	if len(closed) != 1 || closed[0]["after"].(map[string]any)["reason"] != "timer" {
		t.Fatalf("close audit %v", closed)
	}
	// A timed opening closes the same way.
	f.refused(f.ownerC, "open", map[string]any{"expectedVersion": num(f.view(f.ownerC)["version"]), "durationSeconds": 5}, 422, "validation")
	timed := f.ok(f.ownerC, "open", map[string]any{"expectedVersion": num(f.view(f.ownerC)["version"]), "durationSeconds": 600})
	if timed["breakouts"].(map[string]any)["closesAt"] == nil || len(asList(timed["breakouts"].(map[string]any)["announcements"])) != 0 {
		t.Fatalf("timed opening %v", timed)
	}
	f.jobs(time.Now().Add(10*time.Minute + time.Second))
	if v := f.view(f.ownerC); v["state"] != "closed" || v["closeReason"] != "timer" {
		t.Fatalf("after the timed opening %v", v)
	}
}

// T042.04: every way an opening ends puts everyone back in the main room,
// with or without the host, and the job can repeat any of it.
func TestBreakoutCloseIsDurable(t *testing.T) {
	for _, c := range []struct {
		name, reason string
		end          func(f *breakoutFixture)
	}{
		{"call_end", "meeting_ended", func(f *breakoutFixture) {
			var call CommunicationCall
			f.s.db.First(&call, "id=?", f.call)
			financeOK(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/end", map[string]any{"expectedVersion": call.Version}, f.ownerC)
		}},
		{"end_for_all", "meeting_ended", func(f *breakoutFixture) { f.must(f.ownerC, "end_for_all", nil) }},
		{"cancelled", "meeting_cancelled", func(f *breakoutFixture) {
			financeOK(f.t, f.s, "POST", f.root+"/meetings/"+f.meeting+"/cancel", map[string]any{"expectedVersion": 1}, f.ownerC)
		}},
		{"call_row_ended_elsewhere", "call_ended", func(f *breakoutFixture) {
			f.s.db.Model(&CommunicationCall{}).Where("id=?", f.call).Update("state", "ended")
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newBreakoutFixture(t)
			f.joinMain(f.ownerC)
			f.joinMain(f.aliceC)
			a, _ := f.plan([]map[string]any{inRoom(f.alice)}, nil)
			f.open()
			f.jobs(time.Now())
			inA := f.joinRoom(f.aliceC)
			c.end(f)
			if e := f.s.withAuthorizedBreakoutGrant(t.Context(), inA.claims, f.cid, a, false, nil); e == nil {
				t.Fatal("grant outlives the meeting")
			}
			f.jobs(time.Now())
			f.jobs(time.Now())
			if v := f.view(f.aliceC); v["state"] != "closed" || v["closeReason"] != c.reason || v["me"].(map[string]any)["place"] != "main" {
				t.Fatalf("view %v", v)
			}
			if rooms := f.rooms.roomsOf(inA.claims.Subject); len(rooms) != 0 {
				t.Fatalf("still in %v", rooms)
			}
			if n := len(connectAudits(t, f.s, f.cid, "connect_meeting_breakouts_closed")); n != 1 {
				t.Fatalf("closed %d times", n)
			}
		})
	}
}

// T042.04: the host crashes; a person drops; the provider is down. The job
// brings everyone back, and nothing is inferred from an outage.
func TestBreakoutCrashedHostAndDisconnects(t *testing.T) {
	f := newBreakoutFixture(t)
	owner := f.joinMain(f.ownerC)
	f.joinMain(f.aliceC)
	f.joinMain(f.bobC)
	f.plan([]map[string]any{inRoom(f.alice)}, []map[string]any{inRoom(f.bob)})
	f.open()
	f.jobs(time.Now())
	alice, bob := f.joinRoom(f.aliceC), f.joinRoom(f.bobC)
	// Alice drops and comes back to her room (a reconnect needs no wait).
	_ = alice.ws.CloseNow()
	alice = f.joinRoom(f.aliceC)
	f.assertOnePlace()
	// The host's app crashes; the rooms stay open for a while.
	f.rooms.drop(owner.claims.Subject)
	<-owner.closed
	now := time.Now()
	f.jobs(now.Add(breakoutHostAbsentWindow - time.Minute))
	if f.view(f.aliceC)["state"] != "open" {
		t.Fatal("closed too early")
	}
	// The host comes back: the clock starts over.
	f.joinMain(f.ownerC)
	f.s.db.Model(&ConnectMeetingParticipant{}).Where("principal_id=?", f.owner).Update("in_call_at", now.UTC().Add(4*time.Minute))
	f.jobs(now.Add(breakoutHostAbsentWindow + 2*time.Minute))
	if f.view(f.aliceC)["state"] != "open" {
		t.Fatal("closed although the host is back")
	}
	// Gone for good. The provider is down as well: that does not matter.
	f.rooms.fail.Store(true)
	if _, e := f.s.RunMeetingBreakouts(t.Context(), now.Add(breakoutHostAbsentWindow+5*time.Minute)); e != nil {
		t.Fatal(e)
	}
	if v := f.view(f.aliceC); v["state"] != "closed" || v["closeReason"] != "host_absent" {
		t.Fatalf("crashed host %v", v)
	}
	// Nobody is let into the main room while they may still be in a room.
	f.jobs(now)
	if st, body := f.mainToken(f.aliceC, true); st != 409 || errorCode(body) != "breakout_moving" {
		t.Fatalf("main grant during the outage: %d %v", st, body)
	}
	f.rooms.fail.Store(false)
	f.s.db.Model(&CommunicationCallJob{}).Where("done=?", false).Update("lease_until", nil)
	f.jobs(now)
	for _, m := range []*breakoutMedia{alice, bob} {
		if rooms := f.rooms.roomsOf(m.claims.Subject); len(rooms) != 0 {
			t.Fatalf("still in %v", rooms)
		}
	}
	f.joinMain(f.aliceC)
	f.joinMain(f.bobC)
	f.assertOnePlace()
}

// Everyone in breakout rooms leaves the main room empty; that is not the end
// of the call. Nobody anywhere is.
func TestBreakoutRoomsKeepTheCallAlive(t *testing.T) {
	f := newBreakoutFixture(t)
	owner, alice := f.joinMain(f.ownerC), f.joinMain(f.aliceC)
	a, _ := f.plan([]map[string]any{inRoom(f.alice), inRoom(f.owner)}, nil)
	f.open()
	f.jobs(time.Now())
	if len(f.rooms.roomsOf(owner.claims.Subject))+len(f.rooms.roomsOf(alice.claims.Subject)) != 0 {
		t.Fatal("main room is not empty")
	}
	inA := f.joinRoom(f.aliceC)
	now := time.Now()
	for i := 0; i < 4; i++ {
		now = now.Add(callOccupancyInterval + defaultCallEmptyGrace)
		if n, e := f.s.RunCallOccupancy(t.Context(), now); e != nil || n != 0 {
			t.Fatalf("call ended while people are in rooms: %d %v", n, e)
		}
	}
	f.rooms.drop(inA.claims.Subject)
	ended := 0
	// T028/T041 (integration): a meeting's call waits meetingCallEmptyGrace.
	for i := 0; i < 6 && ended == 0; i++ {
		now = now.Add(callOccupancyInterval + defaultCallEmptyGrace)
		n, e := f.s.RunCallOccupancy(t.Context(), now)
		if e != nil {
			t.Fatal(e)
		}
		ended += n
	}
	if v := f.view(f.ownerC); ended != 1 || v["state"] != "closed" || v["closeReason"] != "call_ended" {
		t.Fatalf("ended %d, view %v", ended, v)
	}
	if e := f.s.withAuthorizedBreakoutGrant(t.Context(), inA.claims, f.cid, a, false, nil); e == nil {
		t.Fatal("grant survives the call")
	}
}

// Someone who only ever joined a breakout room still answered the call.
func TestBreakoutJoinAnswersTheCall(t *testing.T) {
	f := newBreakoutFixture(t)
	f.joinMain(f.ownerC)
	f.plan([]map[string]any{inRoom(f.alice)}, nil)
	f.open()
	if n, e := f.s.RunMissedCalls(t.Context(), time.Now().Add(time.Hour)); e != nil || n != 0 {
		t.Fatalf("missed while breakout rooms are open: %d %v", n, e)
	}
}

// T039 in a breakout room: a mute reaches the person where they are.
func TestBreakoutModerationFollowsThePerson(t *testing.T) {
	f := newBreakoutFixture(t)
	f.joinMain(f.ownerC)
	f.joinMain(f.aliceC)
	a, _ := f.plan([]map[string]any{inRoom(f.alice)}, nil)
	f.open()
	f.jobs(time.Now())
	inA := f.joinRoom(f.aliceC)
	f.must(f.ownerC, "mute", member(f.alice))
	f.runProvider()
	if op := f.provider.last(inA.claims.Subject); op.op != "update" || op.call != a || strings.Contains(strings.Join(op.sources, ","), "microphone") {
		t.Fatalf("provider operation %+v", op)
	}
	room, e := (liveKitParticipantProvider{f.s}).room(t.Context(), a)
	if e != nil || room != inA.claims.Video["room"] {
		t.Fatalf("provider room %q %v", room, e)
	}
	st, body := f.roomToken(f.aliceC)
	claims, _ := parseCallToken(body["token"].(string), testLiveKitSecret, testLiveKitKey)
	if st != 200 || strings.Contains(strings.Join(sourcesOf(claims), ","), "microphone") {
		t.Fatalf("muted person's new grant %d %v", st, sourcesOf(claims))
	}
}

// Moves, returns, closes and joins at the same time never leave anyone with
// grants in two rooms (serialized by the room row lock on PostgreSQL).
func TestBreakoutConcurrentMovesKeepOnePlace(t *testing.T) {
	f := newBreakoutFixture(t)
	a, b := f.plan([]map[string]any{inRoom(f.alice)}, []map[string]any{inRoom(f.bob)})
	f.deviceOf(f.aliceC)
	f.open()
	var wait sync.WaitGroup
	allowed := map[int]bool{200: true, 403: true, 409: true}
	var bad atomic.Int64
	run := func(c *http.Cookie, method, path string, body map[string]any) {
		defer wait.Done()
		if st, _, w := req(t, f.s, method, path, body, c); !allowed[st] {
			bad.Add(1)
			t.Errorf("%s: %d %s", path, st, w.Body.String())
		}
	}
	for round := 0; round < 6; round++ {
		_, room, generation := f.place(f.aliceC)
		target := a
		if room == a {
			target = b
		}
		wait.Add(5)
		go run(f.ownerC, "POST", f.base()+"/move", map[string]any{"kind": "member", "id": f.alice, "roomId": target, "generation": generation})
		go run(f.aliceC, "POST", f.base()+"/token", map[string]any{"deviceId": f.devices[f.aliceC], "roomId": room, "generation": generation})
		go run(f.aliceC, "POST", f.root+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.devices[f.aliceC], "breakouts": true})
		go run(f.aliceC, "POST", f.root+"/calls/"+f.call+"/token", map[string]any{"deviceId": f.devices[f.aliceC]})
		go run(f.aliceC, "POST", f.base()+"/return", map[string]any{"generation": generation})
		wait.Wait()
		f.assertOnePlace()
		place, _, _ := f.place(f.aliceC)
		held, e := breakoutHoldsPrincipal(f.s.db, f.cid, f.call, f.alice)
		if e != nil || held != (place == "room") {
			t.Fatalf("round %d: place %s, held %v (%v)", round, place, held, e)
		}
	}
	if bad.Load() != 0 {
		t.FailNow()
	}
}

// transport asks the token's transport whether it may connect and returns the
// status and error code (200: yes).
func (f *breakoutFixture) transport(b map[string]any) (int, string) {
	f.t.Helper()
	at, _ := url.Parse(b["url"].(string))
	st, body, _ := req(f.t, f.s, "GET", at.Path+"/rtc/validate?access_token="+url.QueryEscape(b["token"].(string)), nil, nil)
	return st, errorCode(body)
}

func mayPublish(b map[string]any, source string) bool {
	claims, e := parseCallToken(b["token"].(string), testLiveKitSecret, testLiveKitKey)
	return e == nil && strings.Contains(","+strings.Join(sourcesOf(claims), ",")+",", ","+source+",")
}

// T039 fix round 2 in breakout rooms: a token from before a restriction is
// refused at the connect, and a mute follows the person from the main room
// through every room and back, until they lift it themselves.
func TestBreakoutMuteSurvivesMovesAndOldTokens(t *testing.T) {
	f := newBreakoutFixture(t)
	f.joinMain(f.ownerC)
	f.joinMain(f.aliceC)
	f.must(f.ownerC, "mute", member(f.alice))
	a, b := f.plan([]map[string]any{inRoom(f.alice)}, nil)
	f.open()
	f.jobs(time.Now())
	st, muted := f.roomToken(f.aliceC)
	if st != 200 || mayPublish(muted, "microphone") || !mayPublish(muted, "camera") {
		t.Fatalf("muted in main, token for the room: %d %v", st, muted["meeting"])
	}
	if sources := asList(muted["meeting"].(map[string]any)["publishSources"]); len(sources) != 3 || muted["meeting"].(map[string]any)["occurrenceId"] != f.occurrence {
		t.Fatalf("token answer %v", muted["meeting"])
	}
	inA := f.connect(muted)
	f.runProvider()
	// T039 final (integration): the token already carries what Alice may
	// publish, so the connect queues nothing; whatever is queued for the room
	// never allows the microphone.
	if op := f.provider.last(inA.claims.Subject); op.call != "" && (op.call != a || strings.Contains(strings.Join(op.sources, ","), "microphone")) {
		t.Fatalf("permissions sent at the connect %+v", op)
	}
	// Alice unmutes herself, gets a token, and is muted before she uses it.
	f.must(f.ownerC, "request_unmute", member(f.alice))
	f.must(f.aliceC, "unmute_self", nil)
	_, old := f.roomToken(f.aliceC)
	if !mayPublish(old, "microphone") {
		t.Fatal("unmuted person cannot publish")
	}
	if st, code := f.transport(old); st != 200 {
		t.Fatalf("good token refused: %d %s", st, code)
	}
	f.must(f.ownerC, "mute", member(f.alice))
	// Integration defect: a mute of someone who is only in a breakout room
	// (no main-room identity) must still reach their breakout connection.
	// (The fresh token ended inA's grant; the mute goes to the live one.)
	f.runProvider()
	oldClaims, _ := parseCallToken(old["token"].(string), testLiveKitSecret, testLiveKitKey)
	if op := f.provider.last(oldClaims.Subject); op.call != a || strings.Contains(strings.Join(op.sources, ","), "microphone") {
		t.Fatalf("mute in a breakout room not sent to the provider: %+v", op)
	}
	if st, code := f.transport(old); st != 403 || code != "call_token_outdated" {
		t.Fatalf("token from before the mute: %d %s", st, code)
	}
	if m, status := f.dial(old); m != nil || status != 403 {
		t.Fatalf("token from before the mute connected: %d", status)
	}
	_, _, generation := f.place(f.aliceC)
	f.ok(f.ownerC, "move", map[string]any{"kind": "member", "id": f.alice, "roomId": b, "generation": generation})
	if st, _ := f.transport(old); st != 404 {
		t.Fatalf("token of the old room after the move: %d", st)
	}
	f.jobs(time.Now())
	st, inB := f.roomToken(f.aliceC)
	if st != 200 || mayPublish(inB, "microphone") {
		t.Fatalf("mute lost between rooms: %d", st)
	}
	f.connect(inB)
	_, _, generation = f.place(f.aliceC)
	f.ok(f.aliceC, "return", map[string]any{"generation": generation})
	f.jobs(time.Now())
	st, main := f.mainToken(f.aliceC, true)
	if st != 200 || mayPublish(main, "microphone") {
		t.Fatalf("mute lost on the way back: %d", st)
	}

	// The same for a guest.
	token, _ := f.issue(nil)
	guestC, g := f.redeem(token, "Supplier Sam")
	sam := f.guestID(g)
	f.admit(sam)
	f.joinMain(f.bobC)
	f.ok(f.ownerC, "move", map[string]any{"kind": "member", "id": f.bob, "roomId": a, "generation": 0})
	f.jobs(time.Now())
	f.joinRoom(f.bobC)
	f.ok(f.ownerC, "move", map[string]any{"kind": "guest", "id": sam, "roomId": a, "generation": 0})
	ask := func() map[string]any {
		st, body, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/breakouts/token", map[string]any{"roomId": a, "generation": 1}, guestC)
		if st != 200 {
			t.Fatalf("guest token %d %v", st, body)
		}
		return body
	}
	before := ask()
	f.must(f.ownerC, "mute", guestTarget(sam))
	if st, code := f.transport(before); st != 403 || code != "call_token_outdated" {
		t.Fatalf("guest token from before the mute: %d %s", st, code)
	}
	fresh := ask()
	want := []any{"camera", "screen_share", "screen_share_audio"}
	if st, code := f.transport(fresh); st != 200 || mayPublish(fresh, "microphone") ||
		!mayPublish(fresh, "camera") || !mayPublish(fresh, "screen_share") || !mayPublish(fresh, "screen_share_audio") ||
		!slices.Equal(asList(fresh["publishSources"]), want) {
		t.Fatalf("guest's fresh token: %d %s %v", st, code, fresh["publishSources"])
	}
}

// T039 presence: a host inside a breakout room is in the meeting and keeps
// the role; one who is really away for two minutes can be replaced, also by a
// co-host who is in a breakout room.
func TestBreakoutHostPresenceAndTakeover(t *testing.T) {
	f := newBreakoutFixture(t)
	f.joinMain(f.ownerC)
	f.joinMain(f.bobC)
	f.must(f.ownerC, "promote_cohost", member(f.bob))
	// T039 final (integration): away counts from the later of the call's
	// start, its binding and the scheduled start.
	f.boundAgo(time.Hour)
	f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Update("start_at", time.Now().UTC().Add(-time.Hour))
	f.plan([]map[string]any{inRoom(f.owner)}, []map[string]any{inRoom(f.bob)})
	f.open()
	f.jobs(time.Now())
	f.joinRoom(f.bobC)
	// Last seen in the main room three minutes ago; now in a breakout room.
	f.seen(3*time.Minute, f.owner)
	host := f.joinRoom(f.ownerC)
	seenAt := func() time.Time {
		var p ConnectMeetingParticipant
		f.s.db.First(&p, "occurrence_id=? AND principal_id=?", f.occurrence, f.owner)
		return *p.InCallAt
	}
	first := seenAt()
	if b := f.state(f.bobC); b["hostAvailable"] != true || meOf(b)["canClaimHost"] != false || moderationParticipantOf(b, f.owner)["inCall"] != true {
		t.Fatalf("host in a breakout room counts as away: %v", b)
	}
	if st, b := f.moderate(f.bobC, "claim_host", nil); st != 409 || errorCode(b) != "host_present" {
		t.Fatalf("claim from a host in a breakout room: %d %v", st, b)
	}
	// The open socket keeps the presence fresh, as in the main room.
	for deadline := time.Now().Add(25 * time.Second); !seenAt().After(first); time.Sleep(200 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("presence not renewed in a breakout room")
		}
	}
	// The host's connection is gone; after two minutes Bob takes over.
	f.rooms.drop(host.claims.Subject)
	<-host.closed
	f.seen(90*time.Second, f.owner)
	if st, b := f.moderate(f.bobC, "claim_host", nil); st != 409 || errorCode(b) != "host_present" {
		t.Fatalf("early claim: %d %v", st, b)
	}
	f.seen(3*time.Minute, f.owner)
	if b := f.must(f.bobC, "claim_host", nil); meOf(b)["role"] != "host" {
		t.Fatalf("takeover from a breakout room %v", b)
	}
	// The new host runs the rooms; the old one is a participant.
	f.refused(f.ownerC, "close", map[string]any{"generation": 1}, 403, "moderator_only")
	if out := f.ok(f.bobC, "close", map[string]any{"generation": 1}); out["changed"] != true {
		t.Fatalf("new host closes %v", out)
	}
}

// A breakout set belongs to one meeting, so a full meeting (50 people, the
// product owner's limit of 2026-12-17) moves freely: no seat is asked for.
func TestBreakoutMovesNeverNeedASeat(t *testing.T) {
	f := newBreakoutFixture(t)
	f.joinMain(f.ownerC)
	f.joinMain(f.aliceC)
	f.joinMain(f.bobC)
	people := []map[string]any{inRoom(f.alice), inRoom(f.bob), inRoom(f.peer)}
	for i := len(people) + 1; i < 50; i++ {
		id := addPerson(t, f.s, f.ownerC, f.cid, fmt.Sprintf("seat-%d@example.com", i), "member")
		var room Conversation
		f.s.db.First(&room, "id=?", f.room)
		financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": room.Version, "userId": id, "role": "member", "active": true}, f.ownerC)
		now := time.Now().UTC()
		if e := f.s.db.Create(&ConnectMeetingParticipant{OccurrenceID: f.occurrence, PrincipalID: id, CompanyID: f.cid, MeetingID: f.meeting, ConversationID: f.room, PrincipalKind: principalMember, Role: meetingRoleParticipant, CallID: f.call, JoinedAt: &now, InCallAt: &now, Version: 1, UpdatedAt: now}).Error; e != nil {
			t.Fatal(e)
		}
		people = append(people, inRoom(id))
	}
	_, b := f.plan(people, nil)
	if stayed := asList(f.open()["stayed"]); len(people) != 49 || len(stayed) != 0 {
		t.Fatalf("%d people planned, stayed %v", len(people), stayed)
	}
	inside := func(room string) (n int64) {
		f.s.db.Model(&ConnectBreakoutAssignment{}).Where("room_id=? AND in_room=?", room, true).Count(&n)
		return n
	}
	f.jobs(time.Now())
	f.joinRoom(f.aliceC)
	// The host joins them, and everyone but the host goes to the other room.
	for i, p := range people {
		f.ok(f.ownerC, "move", map[string]any{"kind": "member", "id": p["id"], "roomId": b, "generation": 2})
		if n := inside(b); n != int64(i+1) {
			t.Fatalf("%d in the room after %d moves", n, i+1)
		}
	}
	f.ok(f.ownerC, "move", map[string]any{"kind": "member", "id": f.owner, "roomId": b, "generation": 0})
	f.jobs(time.Now())
	for _, c := range []*http.Cookie{f.ownerC, f.aliceC, f.bobC, f.peerC} {
		f.joinRoom(c)
	}
	f.ok(f.ownerC, "close", map[string]any{"generation": 1})
	f.jobs(time.Now())
	for _, c := range []*http.Cookie{f.ownerC, f.aliceC, f.bobC, f.peerC} {
		f.joinMain(c)
	}
	f.assertOnePlace()
}

// The models and migration 97 agree, and the Encore mirror is the same.
func TestMigration97MirrorsAndCoversModels(t *testing.T) {
	up, e := os.ReadFile("../migrations/97_connect_breakouts.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	down, _ := os.ReadFile("../migrations/97_connect_breakouts.down.sql")
	for _, name := range []string{"97_connect_breakouts.up.sql", "97_connect_breakouts.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	s, _ := testServer(t)
	for _, model := range []any{&ConnectBreakoutSet{}, &ConnectBreakoutRoom{}, &ConnectBreakoutAssignment{}, &ConnectBreakoutGrant{}, &ConnectBreakoutAnnouncement{}} {
		statement := &gorm.Statement{DB: s.db}
		if e := statement.Parse(model); e != nil {
			t.Fatal(e)
		}
		start := bytes.Index(up, []byte("CREATE TABLE "+statement.Schema.Table+" ("))
		if start < 0 {
			t.Fatalf("table %s missing", statement.Schema.Table)
		}
		table := up[start : start+bytes.Index(up[start:], []byte(");"))]
		for _, field := range statement.Schema.Fields {
			if field.DBName != "" && !bytes.Contains(table, []byte("\n "+field.DBName+" ")) {
				t.Errorf("%s.%s is not created by migration 97", statement.Schema.Table, field.DBName)
			}
		}
		for _, check := range statement.Schema.ParseCheckConstraints() {
			if !bytes.Contains(table, []byte("CONSTRAINT "+check.Name+" CHECK ("+check.Constraint+")")) {
				t.Errorf("check %s differs from migration 97", check.Name)
			}
		}
		for _, index := range statement.Schema.ParseIndexes() {
			if !bytes.Contains(up, []byte("INDEX "+index.Name+" ON "+statement.Schema.Table)) {
				t.Errorf("index %s is not created by migration 97", index.Name)
			}
		}
		if !bytes.Contains(down, []byte("DROP TABLE "+statement.Schema.Table+";")) {
			t.Errorf("down does not drop %s", statement.Schema.Table)
		}
	}
	for _, table := range []string{"communication_call_grants", "connect_meeting_guest_grants"} {
		if !bytes.Contains(up, []byte("ALTER TABLE "+table+" ADD COLUMN breakouts boolean NOT NULL DEFAULT false;")) || !bytes.Contains(down, []byte("ALTER TABLE "+table+" DROP COLUMN breakouts;")) {
			t.Errorf("%s.breakouts", table)
		}
	}
}
