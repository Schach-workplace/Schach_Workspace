package platform

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// Connect 2.0 T015: v2 company/device realtime gateway.

// v2Client is a test WebSocket client for the v2 gateway. Frames are read in
// the background and kept in arrival order with their receive time.
type v2Client struct {
	t      *testing.T
	ws     *websocket.Conn
	mu     sync.Mutex
	frames []v2Frame
	notify chan struct{}
	closed chan struct{}
	status websocket.StatusCode
}
type v2Frame struct {
	at   time.Time
	body map[string]any
	raw  string
}

func v2URL(server *httptest.Server, cid string) string {
	return "ws" + strings.TrimPrefix(server.URL, "http") + "/api/companies/" + cid + "/connect/v2/stream"
}

func dialV2(t *testing.T, ctx context.Context, server *httptest.Server, cid string, cookie *http.Cookie) (*v2Client, *http.Response, error) {
	t.Helper()
	return dialTestSocket(t, ctx, server, v2URL(server, cid), cookie)
}

// dialTestSocket opens any Connect WebSocket (v2 gateway or v1 room stream)
// with the server's own origin and records its frames (T018 reuses it).
func dialTestSocket(t *testing.T, ctx context.Context, server *httptest.Server, address string, cookie *http.Cookie) (*v2Client, *http.Response, error) {
	t.Helper()
	headers := http.Header{"Origin": {server.URL}}
	if cookie != nil {
		headers.Set("Cookie", cookie.String())
	}
	ws, response, e := websocket.Dial(ctx, address, &websocket.DialOptions{HTTPHeader: headers})
	if e != nil {
		return nil, response, e
	}
	c := &v2Client{t: t, ws: ws, notify: make(chan struct{}, 1), closed: make(chan struct{})}
	go func() {
		defer close(c.closed)
		for {
			_, b, e := ws.Read(context.Background())
			if e != nil {
				c.mu.Lock()
				c.status = websocket.CloseStatus(e)
				c.mu.Unlock()
				return
			}
			body := map[string]any{}
			_ = json.Unmarshal(b, &body)
			c.mu.Lock()
			c.frames = append(c.frames, v2Frame{at: time.Now(), body: body, raw: string(b)})
			c.mu.Unlock()
			select {
			case c.notify <- struct{}{}:
			default:
			}
		}
	}()
	t.Cleanup(func() { ws.CloseNow() })
	return c, response, nil
}

func mustDialV2(t *testing.T, ctx context.Context, server *httptest.Server, cid string, cookie *http.Cookie) *v2Client {
	t.Helper()
	c, response, e := dialV2(t, ctx, server, cid, cookie)
	if e != nil {
		t.Fatalf("dial v2: %v %v", e, response)
	}
	c.waitFor(func(f map[string]any) bool { return f["type"] == "hello" }, 5*time.Second)
	return c
}

func (c *v2Client) send(frame map[string]any) {
	c.t.Helper()
	b, _ := json.Marshal(frame)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if e := c.ws.Write(ctx, websocket.MessageText, b); e != nil {
		c.t.Fatalf("send %s: %v", b, e)
	}
}

func (c *v2Client) snapshot() []v2Frame {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]v2Frame(nil), c.frames...)
}

// waitFor returns the first frame matching match, failing after timeout.
func (c *v2Client) waitFor(match func(map[string]any) bool, timeout time.Duration) v2Frame {
	c.t.Helper()
	deadline := time.Now().Add(timeout)
	for {
		for _, f := range c.snapshot() {
			if match(f.body) {
				return f
			}
		}
		if time.Now().After(deadline) {
			c.t.Fatalf("frame not received within %s; got %v", timeout, c.raw())
		}
		select {
		case <-c.notify:
		case <-time.After(20 * time.Millisecond):
		}
	}
}

func (c *v2Client) raw() []string {
	out := []string{}
	for _, f := range c.snapshot() {
		out = append(out, f.raw)
	}
	return out
}

func (c *v2Client) hints(room string) []v2Frame {
	out := []v2Frame{}
	for _, f := range c.snapshot() {
		if f.body["type"] == "hint" && f.body["conversationId"] == room {
			out = append(out, f)
		}
	}
	return out
}

func (c *v2Client) waitClosed(timeout time.Duration) websocket.StatusCode {
	c.t.Helper()
	select {
	case <-c.closed:
	case <-time.After(timeout):
		c.t.Fatalf("socket not closed within %s; frames %v", timeout, c.raw())
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.status
}

func isType(kind string) func(map[string]any) bool {
	return func(f map[string]any) bool { return f["type"] == kind }
}
func isRoomType(kind, room string) func(map[string]any) bool {
	return func(f map[string]any) bool { return f["type"] == kind && f["conversationId"] == room }
}
func isHint(room string, sequence int64) func(map[string]any) bool {
	return func(f map[string]any) bool {
		return f["type"] == "hint" && f["conversationId"] == room && f["eventSequence"] == float64(sequence)
	}
}

// realtimeFixture is a company with an owner and two members and fast gateway
// timings so tests observe heartbeat, revalidation and polling quickly.
func realtimeFixture(t *testing.T, tune func(*RealtimeOptions)) (f struct {
	s                     *Server
	server                *httptest.Server
	cid, owner, uid, uid2 string
	oc, mc, mc2           *cookieJar
}) {
	t.Helper()
	s, c, cid, owner, uid, mc := conversationFixture(t)
	uid2 := addPerson(t, s, c, cid, "second@example.com", "member")
	options := RealtimeOptions{PollInterval: 50 * time.Millisecond, RevalidateInterval: 100 * time.Millisecond, Heartbeat: 5 * time.Second}
	if tune != nil {
		tune(&options)
	}
	s.useRealtime(options)
	f.s, f.cid, f.owner, f.uid, f.uid2 = s, cid, owner, uid, uid2
	f.oc, f.mc, f.mc2 = &cookieJar{c}, &cookieJar{mc}, &cookieJar{login(t, s, "second@example.com")}
	f.server = httptest.NewServer(s)
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = s.DrainRealtime(ctx)
		f.server.Close()
	})
	return f
}

type cookieJar struct{ c *http.Cookie }

// A hint names IDs and kinds only: no text, titles, names or caller details.
func assertIDOnlyHint(t *testing.T, f v2Frame) {
	t.Helper()
	keys := []string{}
	for k := range f.body {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	if strings.Join(keys, ",") != "conversationId,eventId,eventKind,eventSequence,type,v" {
		t.Fatalf("hint carries more than IDs and kinds: %s", f.raw)
	}
}

func TestRealtimeV2MultiplexesAuthorizedRoomsWithIDOnlyHints(t *testing.T) {
	f := realtimeFixture(t, nil)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	group := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "group")
	dm := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "dm")
	private := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid2}, "group")

	member := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	hello := member.waitFor(isType("hello"), time.Second).body
	if hello["v"] != float64(2) || hello["protocol"] != float64(2) || hello["schemaVersion"] != float64(communicationEventSchemaVersion) || hello["heartbeatMs"] == nil || hello["queueLimit"] == nil {
		t.Fatalf("hello %v", hello)
	}
	// One socket: the inbox (every member room) plus an explicit active room.
	member.send(map[string]any{"type": "subscribe", "inbox": true})
	member.waitFor(func(m map[string]any) bool { return m["type"] == "subscribed" && m["inbox"] == true }, 3*time.Second)
	member.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": group}, {"id": private}}})
	member.waitFor(isRoomType("ready", group), 3*time.Second)
	// A room the member cannot read is refused without revealing it.
	denied := member.waitFor(isRoomType("revoked", private), 3*time.Second)
	if len(denied.body) != 3 {
		t.Fatalf("denial leaks detail: %s", denied.raw)
	}

	sendMessage(t, f.s, f.oc.c, f.cid, group, "rt-group-1", "Confidential group text")
	sendMessage(t, f.s, f.oc.c, f.cid, dm, "rt-dm-1", "Confidential direct text")
	sendMessage(t, f.s, f.oc.c, f.cid, private, "rt-private-1", "Not for the member")
	g := member.waitFor(isHint(group, 1), 3*time.Second)
	d := member.waitFor(func(m map[string]any) bool { return m["type"] == "hint" && m["conversationId"] == dm }, 3*time.Second)
	assertIDOnlyHint(t, g)
	assertIDOnlyHint(t, d)
	if g.body["eventKind"] != "message_created" {
		t.Fatalf("kind %v", g.body)
	}
	time.Sleep(300 * time.Millisecond)
	for _, raw := range member.raw() {
		if strings.Contains(raw, "Confidential") || strings.Contains(raw, private) && !strings.Contains(raw, `"revoked"`) {
			t.Fatalf("content or unauthorized room on the wire: %s", raw)
		}
	}
	// Each committed event is hinted once per subscription.
	if n := len(member.hints(group)); n != 1 {
		t.Fatalf("group hints %d %v", n, member.raw())
	}
	// The v1 per-conversation stream keeps working for older builds.
	path := "ws" + strings.TrimPrefix(f.server.URL, "http") + "/api/companies/" + f.cid + "/conversations/" + group + "/stream"
	v1, _, e := websocket.Dial(ctx, path, &websocket.DialOptions{HTTPHeader: http.Header{"Cookie": {f.mc.c.String()}, "Origin": {f.server.URL}}})
	if e != nil {
		t.Fatal(e)
	}
	defer v1.CloseNow()
	_, ready, e := v1.Read(ctx)
	if e != nil || !strings.Contains(string(ready), `"kind":"ready"`) {
		t.Fatalf("v1 ready %s %v", ready, e)
	}
	sendMessage(t, f.s, f.oc.c, f.cid, group, "rt-group-2", "Second")
	_, changed, e := v1.Read(ctx)
	if e != nil || !strings.Contains(string(changed), `"kind":"changed"`) || strings.Contains(string(changed), `"v":2`) {
		t.Fatalf("v1 hint changed shape %s %v", changed, e)
	}
}

func TestRealtimeV2RejectsHostileRequestsAndCanBeDisabled(t *testing.T) {
	f := realtimeFixture(t, nil)
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	ws, response, e := websocket.Dial(ctx, v2URL(f.server, f.cid), &websocket.DialOptions{HTTPHeader: http.Header{"Cookie": {f.mc.c.String()}, "Origin": {"http://evil.invalid"}}})
	if e == nil {
		ws.CloseNow()
		t.Fatal("hostile origin accepted")
	}
	if response == nil || response.StatusCode != 403 {
		t.Fatalf("origin %v", response)
	}
	ws, response, e = websocket.Dial(ctx, v2URL(f.server, f.cid)+"?token=x", &websocket.DialOptions{HTTPHeader: http.Header{"Cookie": {f.mc.c.String()}, "Origin": {f.server.URL}}})
	if e == nil || response == nil || response.StatusCode != 422 {
		if ws != nil {
			ws.CloseNow()
		}
		t.Fatalf("URL token %v", response)
	}
	if _, response, e = dialV2(t, ctx, f.server, f.cid, nil); e == nil || response == nil || response.StatusCode != 401 {
		t.Fatalf("anonymous %v", response)
	}
	f.s.useRealtime(RealtimeOptions{Disabled: true})
	// Disabled v2 answers 404, which is the client's signal to use v1.
	if _, response, e = dialV2(t, ctx, f.server, f.cid, f.mc.c); e == nil || response == nil || response.StatusCode != 404 {
		t.Fatalf("disabled v2 %v", response)
	}
}

// QA-015-01: 150 mixed active/passive connections switching rooms receive
// timely authorized hints through bounded queues.
func TestRealtimeV2HintLatencyAndBoundedQueuesUnderLoad(t *testing.T) {
	f := realtimeFixture(t, nil)
	ctx, cancel := context.WithTimeout(t.Context(), 90*time.Second)
	defer cancel()
	rooms := []string{
		newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid, f.uid2}, "group"),
		newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid, f.uid2}, "group"),
		newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "group"),
	}
	type subscriber struct {
		c      *v2Client
		user   string
		active bool
	}
	subscribers := []subscriber{}
	for i := 0; i < 150; i++ {
		jar, user := f.mc, f.uid
		if i%3 == 1 {
			jar, user = f.mc2, f.uid2
		} else if i%3 == 2 {
			jar, user = f.oc, f.owner
		}
		c := mustDialV2(t, ctx, f.server, f.cid, jar.c)
		c.send(map[string]any{"type": "subscribe", "inbox": true})
		active := i%2 == 0
		if active {
			// Active clients open one room, then switch to another.
			c.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": rooms[0]}}})
			c.send(map[string]any{"type": "unsubscribe", "rooms": []map[string]any{{"id": rooms[0]}}})
			c.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": rooms[1]}}})
		}
		subscribers = append(subscribers, subscriber{c, user, active})
	}
	for _, sub := range subscribers {
		sub.c.waitFor(isType("subscribed"), 10*time.Second)
		if sub.active {
			sub.c.waitFor(isRoomType("ready", rooms[1]), 10*time.Second)
		}
	}
	sent := map[string]time.Time{}
	senders := []*cookieJar{f.oc, f.mc}
	const messages = 30
	for i := 0; i < messages; i++ {
		room := rooms[i%len(rooms)]
		begin := time.Now()
		sendMessage(t, f.s, senders[i%2].c, f.cid, room, fmt.Sprintf("load-%d", i), "Load message")
		sent[fmt.Sprintf("%s#%d", room, i/len(rooms)+1)] = begin
		time.Sleep(100 * time.Millisecond) // 10 messages per second
	}
	members := map[string]map[string]bool{rooms[0]: {f.owner: true, f.uid: true, f.uid2: true}, rooms[1]: {f.owner: true, f.uid: true, f.uid2: true}, rooms[2]: {f.owner: true, f.uid: true}}
	latencies := []time.Duration{}
	deadline := time.Now().Add(15 * time.Second)
	for _, sub := range subscribers {
		for key, begin := range sent {
			parts := strings.Split(key, "#")
			if !members[parts[0]][sub.user] {
				continue
			}
			var sequence int64
			fmt.Sscan(parts[1], &sequence)
			frame := sub.c.waitFor(isHint(parts[0], sequence), time.Until(deadline))
			latencies = append(latencies, frame.at.Sub(begin))
		}
		for _, room := range rooms {
			seen := map[float64]int{}
			for _, h := range sub.c.hints(room) {
				seen[h.body["eventSequence"].(float64)]++
				if !members[room][sub.user] {
					t.Fatalf("hint for a room the user is not in: %s", h.raw)
				}
			}
			for sequence, n := range seen {
				if n > 1 {
					t.Fatalf("event %v hinted %d times on one socket", sequence, n)
				}
			}
		}
	}
	sort.Slice(latencies, func(i, j int) bool { return latencies[i] < latencies[j] })
	p := func(q float64) time.Duration { return latencies[int(q*float64(len(latencies)-1))] }
	stats := f.s.RealtimeStats()
	t.Logf("QA-015-01 150 sockets, %d hints: p50 %s p95 %s p99 %s max %s; queue max %d/%d; dispatch passes %d", len(latencies), p(.5), p(.95), p(.99), latencies[len(latencies)-1], stats.QueueDepthMax, stats.QueueLimit, stats.DispatchPasses)
	if p(.95) > time.Second {
		t.Fatalf("hint p95 %s exceeds 1 s", p(.95))
	}
	if stats.QueueDepthMax > stats.QueueLimit || stats.Connections != 150 {
		t.Fatalf("stats %+v", stats)
	}
}

// T015.02: a slow consumer never grows memory. Its queue stays at the bound,
// collapses to one refetch_required, and repeated overflow disconnects it.
func TestRealtimeV2SlowConsumerQueueIsBounded(t *testing.T) {
	gate := make(chan struct{})
	f := realtimeFixture(t, func(o *RealtimeOptions) { o.QueueLimit = 4; o.MaxOverflows = 2 })
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	room := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "group")
	c := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	c.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	c.waitFor(isRoomType("ready", room), 3*time.Second)
	// The socket writer stalls, as it would on a slow network.
	f.s.realtime.setBeforeWrite(func() { <-gate })
	for i := 0; i < 10; i++ {
		sendMessage(t, f.s, f.oc.c, f.cid, room, fmt.Sprintf("slow-%d", i), "Slow")
	}
	waitUntil(t, 5*time.Second, func() bool { return f.s.RealtimeStats().Overflows >= 1 })
	if stats := f.s.RealtimeStats(); stats.QueueDepthMax > 4 {
		t.Fatalf("queue grew past its bound: %+v", stats)
	}
	close(gate)
	c.waitFor(func(m map[string]any) bool { return m["type"] == "refetch_required" && m["conversationId"] == nil }, 5*time.Second)
	// A second overflow inside the window disconnects the consumer.
	gate2 := make(chan struct{})
	f.s.realtime.setBeforeWrite(func() { <-gate2 })
	for i := 10; i < 22; i++ {
		sendMessage(t, f.s, f.oc.c, f.cid, room, fmt.Sprintf("slow-%d", i), "Slow")
	}
	waitUntil(t, 5*time.Second, func() bool { return f.s.RealtimeStats().SlowDisconnects >= 1 })
	close(gate2)
	if status := c.waitClosed(5 * time.Second); status != websocket.StatusTryAgainLater {
		t.Fatalf("slow consumer close %v", status)
	}
	if stats := f.s.RealtimeStats(); stats.QueueDepthMax > 4 {
		t.Fatalf("queue grew past its bound: %+v", stats)
	}
}

func TestRealtimeConnectionQueueBound(t *testing.T) {
	g := newRealtimeGateway(nil, RealtimeOptions{QueueLimit: 3, MaxOverflows: 3})
	c := &gatewayConn{notify: make(chan struct{}, 1)}
	for i := 0; i < 10; i++ {
		g.enqueue(c, gatewayFrame{room: "r", data: []byte(fmt.Sprintf(`{"n":%d}`, i))})
		if len(c.queue) > 3 {
			t.Fatalf("queue %d above bound", len(c.queue))
		}
	}
	if string(c.queue[0].data) != string(frameRefetchAll) {
		t.Fatalf("overflow did not collapse to refetch_required: %s", c.queue[0].data)
	}
	if !c.closing || c.closeCode != websocket.StatusTryAgainLater {
		t.Fatalf("three overflows must disconnect: closing=%v code=%v", c.closing, c.closeCode)
	}
}

// Revoked or cross-tenant subscribers receive nothing after revocation, and a
// hint queued before a removal is not written after it (delivery-time fence).
func TestRealtimeV2RevokedAndCrossTenantSubscribersReceiveNothing(t *testing.T) {
	f := realtimeFixture(t, nil)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	room := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid, f.uid2}, "group")
	member := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	member.send(map[string]any{"type": "subscribe", "inbox": true, "rooms": []map[string]any{{"id": room}}})
	member.waitFor(isRoomType("ready", room), 3*time.Second)
	sendMessage(t, f.s, f.oc.c, f.cid, room, "before-removal", "Before")
	member.waitFor(isHint(room, 1), 3*time.Second)

	// Removal: the subscription is revoked within the 2 s target and no later
	// event reaches the socket.
	removedAt := time.Now()
	st, _, _ := req(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+room+"/members", map[string]any{"expectedVersion": 1, "userId": f.uid, "role": "member", "active": false}, f.oc.c)
	if st != 200 {
		t.Fatal(st)
	}
	revoked := member.waitFor(isRoomType("revoked", room), 2*time.Second)
	t.Logf("revocation to revoked frame: %s", revoked.at.Sub(removedAt))
	for i := 0; i < 3; i++ {
		sendMessage(t, f.s, f.oc.c, f.cid, room, fmt.Sprintf("after-removal-%d", i), "After")
	}
	time.Sleep(500 * time.Millisecond)
	for _, h := range member.hints(room) {
		if h.at.After(revoked.at) || h.body["eventSequence"].(float64) > 1 {
			t.Fatalf("hint after revocation: %s", h.raw)
		}
	}
	// Resubscribing is refused while removed.
	member.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	time.Sleep(200 * time.Millisecond)
	if n := len(member.hints(room)); n != 1 {
		t.Fatalf("hints after refused resubscribe %d", n)
	}

	// Remove and re-add while the dispatcher is held: events from the removed
	// interval are outside the member's audience and never hinted, and the old
	// subscription is revoked because its epoch changed.
	second := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	second.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	second.waitFor(isRoomType("ready", room), 3*time.Second)
	f.s.realtime.passMu.Lock()
	st, _, _ = req(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+room+"/members", map[string]any{"expectedVersion": 2, "userId": f.uid2, "role": "member", "active": false}, f.oc.c)
	if st != 200 {
		f.s.realtime.passMu.Unlock()
		t.Fatal(st)
	}
	sendMessage(t, f.s, f.oc.c, f.cid, room, "while-removed", "Removed interval")
	st, _, w := req(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+room+"/members", map[string]any{"expectedVersion": 3, "userId": f.uid2, "role": "member", "active": true}, f.oc.c)
	f.s.realtime.passMu.Unlock()
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	second.waitFor(isRoomType("revoked", room), 3*time.Second)
	time.Sleep(300 * time.Millisecond)
	if hs := second.hints(room); len(hs) != 0 {
		t.Fatalf("removed-interval event hinted after rejoin: %v", second.raw())
	}

	// Cross-tenant: a second company's socket cannot subscribe to this
	// company's room, and a non-member cannot open this company's socket.
	status, other, _ := req(t, f.s, "POST", "/api/companies", map[string]any{"name": "Other tenant", "slug": "other-tenant", "timezone": "UTC", "color": "#6366F1"}, f.oc.c)
	if status != 200 {
		t.Fatal(status, other)
	}
	otherID := other["id"].(string)
	addPerson(t, f.s, f.oc.c, otherID, "outsider@example.com", "member")
	outsider := login(t, f.s, "outsider@example.com")
	if _, response, e := dialV2(t, ctx, f.server, f.cid, outsider); e == nil || response == nil || response.StatusCode != 404 {
		t.Fatalf("non-member opened the company socket: %v", response)
	}
	foreign := mustDialV2(t, ctx, f.server, otherID, f.oc.c)
	foreign.send(map[string]any{"type": "subscribe", "inbox": true, "rooms": []map[string]any{{"id": room}}})
	foreign.waitFor(isRoomType("revoked", room), 3*time.Second)
	sendMessage(t, f.s, f.oc.c, f.cid, room, "cross-tenant", "Tenant A only")
	time.Sleep(400 * time.Millisecond)
	for _, raw := range foreign.raw() {
		if strings.Contains(raw, `"hint"`) {
			t.Fatalf("cross-tenant hint: %s", raw)
		}
	}

	// Session revocation (logout) closes the socket as a policy violation.
	owner := mustDialV2(t, ctx, f.server, f.cid, f.oc.c)
	if st, _, _ := req(t, f.s, "POST", "/api/auth/logout", nil, f.oc.c); st != 200 && st != 204 {
		t.Fatal(st)
	}
	if status := owner.waitClosed(3 * time.Second); status != websocket.StatusPolicyViolation {
		t.Fatalf("logout close %v", status)
	}
}

// The writer drops a queued hint whose subscription was revoked after it was
// queued: the narrowest delivery-time fence before the socket write.
func TestRealtimeWriterDropsHintsQueuedBeforeRevocation(t *testing.T) {
	g := newRealtimeGateway(nil, RealtimeOptions{})
	c := &gatewayConn{notify: make(chan struct{}, 1), subs: map[string]*gatewaySub{"r": {gen: 7}}}
	if !g.frameCurrent(c, gatewayFrame{room: "r", gen: 7}) {
		t.Fatal("current frame dropped")
	}
	g.mu.Lock()
	delete(c.subs, "r")
	g.mu.Unlock()
	if g.frameCurrent(c, gatewayFrame{room: "r", gen: 7}) {
		t.Fatal("hint for a revoked subscription would be written")
	}
	if !g.frameCurrent(c, gatewayFrame{data: frameRefetchAll}) {
		t.Fatal("connection frames must always be written")
	}
}

// A reconnect with the last seen sequence resumes exactly once and in order,
// or signals a refetch when too much was missed.
func TestRealtimeV2ReconnectResumesOrSignalsRefetch(t *testing.T) {
	f := realtimeFixture(t, func(o *RealtimeOptions) { o.ResumeLimit = 5 })
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	room := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "group")
	c := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	c.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	c.waitFor(isRoomType("ready", room), 3*time.Second)
	sendMessage(t, f.s, f.oc.c, f.cid, room, "resume-0", "Zero")
	c.waitFor(isHint(room, 1), 3*time.Second)
	c.ws.Close(websocket.StatusNormalClosure, "")
	for i := 1; i <= 3; i++ {
		sendMessage(t, f.s, f.oc.c, f.cid, room, fmt.Sprintf("resume-%d", i), "Missed")
	}
	again := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	again.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room, "after": 1}}})
	again.waitFor(isHint(room, 4), 3*time.Second)
	time.Sleep(200 * time.Millisecond)
	got := []float64{}
	for _, h := range again.hints(room) {
		got = append(got, h.body["eventSequence"].(float64))
	}
	if fmt.Sprint(got) != "[2 3 4]" {
		t.Fatalf("resume replay %v", got)
	}
	ready := again.waitFor(isRoomType("ready", room), time.Second)
	if ready.body["eventSequence"] != float64(4) {
		t.Fatalf("ready high-water %v", ready.body)
	}
	again.ws.Close(websocket.StatusNormalClosure, "")
	for i := 4; i <= 10; i++ {
		sendMessage(t, f.s, f.oc.c, f.cid, room, fmt.Sprintf("resume-%d", i), "Too many")
	}
	third := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	third.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room, "after": 4}}})
	third.waitFor(isRoomType("refetch_required", room), 3*time.Second)
	time.Sleep(200 * time.Millisecond)
	if n := len(third.hints(room)); n != 0 {
		t.Fatalf("hints after a refetch signal %v", third.raw())
	}
	// A cursor from the future (or another room) is not trusted.
	fourth := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	fourth.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room, "after": 999}}})
	fourth.waitFor(isRoomType("refetch_required", room), 3*time.Second)
}

func TestRealtimeV2HeartbeatDetectsHalfOpenClients(t *testing.T) {
	f := realtimeFixture(t, func(o *RealtimeOptions) { o.Heartbeat = 100 * time.Millisecond })
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	c := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	if hello := c.waitFor(isType("hello"), time.Second); hello.body["heartbeatMs"] != float64(100) {
		t.Fatalf("hello %v", hello.body)
	}
	c.send(map[string]any{"type": "ping"})
	c.waitFor(isType("pong"), time.Second)
	c.waitFor(isType("ping"), time.Second)
	// Answering keeps the socket open past two intervals.
	stop := make(chan struct{})
	go func() {
		ticker := time.NewTicker(50 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
				b, _ := json.Marshal(map[string]any{"type": "pong"})
				_ = c.ws.Write(ctx, websocket.MessageText, b)
			}
		}
	}()
	time.Sleep(500 * time.Millisecond)
	select {
	case <-c.closed:
		t.Fatal("answering client was closed")
	default:
	}
	close(stop)
	// A silent (half-open) client is closed after two missed intervals.
	if status := c.waitClosed(2 * time.Second); status != websocket.StatusGoingAway {
		t.Fatalf("half-open close %v", status)
	}
}

// QA-015-02 (no broker): two gateway replicas share the database. A client on
// each replica receives hints for writes made through the other; killing one
// replica mid-send loses no committed message and the reconnect to the other
// replica replays each missed event once.
func TestRealtimeTwoReplicasAndGatewayKillReplayOnce(t *testing.T) {
	f := realtimeFixture(t, nil)
	ctx, cancel := context.WithTimeout(t.Context(), 40*time.Second)
	defer cancel()
	replica, e := New(f.s.db, Options{AllowedOrigins: []string{"http://localhost:5173"}})
	if e != nil {
		t.Fatal(e)
	}
	replica.useRealtime(RealtimeOptions{PollInterval: 50 * time.Millisecond, RevalidateInterval: 100 * time.Millisecond})
	second := httptest.NewServer(replica)
	defer second.Close()
	defer replica.DrainRealtime(context.Background())
	room := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid, f.uid2}, "group")
	onA := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	onB := mustDialV2(t, ctx, second, f.cid, f.mc2.c)
	for _, c := range []*v2Client{onA, onB} {
		c.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
		c.waitFor(isRoomType("ready", room), 3*time.Second)
	}
	// Writes through replica B reach the client on A and vice versa.
	req(t, replica, "POST", "/api/companies/"+f.cid+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": "via-b", "body": "Through B"}, f.oc.c)
	sendMessage(t, f.s, f.oc.c, f.cid, room, "via-a", "Through A")
	for _, c := range []*v2Client{onA, onB} {
		c.waitFor(isHint(room, 2), 3*time.Second)
	}
	// Kill replica A's gateway while sends continue.
	done := make(chan struct{})
	go func() {
		defer close(done)
		for i := 0; i < 12; i++ {
			req(t, replica, "POST", "/api/companies/"+f.cid+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": fmt.Sprintf("during-%d", i), "body": "During kill"}, f.oc.c)
			time.Sleep(25 * time.Millisecond)
		}
	}()
	time.Sleep(60 * time.Millisecond)
	drain, stop := context.WithTimeout(ctx, 3*time.Second)
	_ = f.s.DrainRealtime(drain)
	stop()
	if status := onA.waitClosed(3 * time.Second); status != websocket.StatusGoingAway {
		t.Fatalf("drained socket close %v", status)
	}
	last := int64(0)
	for _, h := range onA.hints(room) {
		last = max(last, int64(h.body["eventSequence"].(float64)))
	}
	<-done
	resumed := mustDialV2(t, ctx, second, f.cid, f.mc.c)
	resumed.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room, "after": last}}})
	resumed.waitFor(isHint(room, 14), 5*time.Second)
	time.Sleep(200 * time.Millisecond)
	seen := map[int64]int{}
	for _, h := range append(onA.hints(room), resumed.hints(room)...) {
		seen[int64(h.body["eventSequence"].(float64))]++
	}
	for sequence := int64(1); sequence <= 14; sequence++ {
		if seen[sequence] != 1 {
			t.Fatalf("event %d delivered %d times across the kill: %v", sequence, seen[sequence], seen)
		}
	}
	var committed int64
	f.s.db.Model(&Message{}).Where("conversation_id = ?", room).Count(&committed)
	if committed != 14 {
		t.Fatalf("committed messages %d", committed)
	}
}

// T015.04: drain on shutdown flushes queued frames, closes with Going Away so
// clients reconnect elsewhere, and refuses new sockets.
func TestRealtimeDrainFlushesAndRefusesNewSockets(t *testing.T) {
	f := realtimeFixture(t, nil)
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	room := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "group")
	c := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	c.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	c.waitFor(isRoomType("ready", room), 3*time.Second)
	if e := f.s.DrainRealtime(ctx); e != nil {
		t.Fatal(e)
	}
	if status := c.waitClosed(3 * time.Second); status != websocket.StatusGoingAway {
		t.Fatalf("drain close %v", status)
	}
	if _, response, e := dialV2(t, ctx, f.server, f.cid, f.mc.c); e == nil || response == nil || response.StatusCode != 503 {
		t.Fatalf("draining gateway accepted a socket: %v", response)
	}
	if stats := f.s.RealtimeStats(); stats.Connections != 0 || !stats.Draining {
		t.Fatalf("stats after drain %+v", stats)
	}
}

func waitUntil(t *testing.T, timeout time.Duration, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("condition not met within %s", timeout)
		}
		time.Sleep(10 * time.Millisecond)
	}
}
