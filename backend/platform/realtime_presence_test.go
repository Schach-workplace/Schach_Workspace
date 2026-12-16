package platform

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// Connect 2.0 T025: presence and typing over the v2 gateway.

func presenceOptions(o *RealtimeOptions) {
	o.PresenceGrace = 400 * time.Millisecond
	o.PresenceInterval = 50 * time.Millisecond
	o.PresenceSweep = 50 * time.Millisecond
	o.AuthorityInterval = 100 * time.Millisecond
}

// trySend writes a frame and ignores a closed socket (revocation rows).
func (c *v2Client) trySend(frame map[string]any) {
	b, _ := json.Marshal(frame)
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	_ = c.ws.Write(ctx, websocket.MessageText, b)
}

// presenceEntries lists the presence entries for user in frames from index
// from on, in arrival order.
func (c *v2Client) presenceEntries(user string, from int) []map[string]any {
	out := []map[string]any{}
	frames := c.snapshot()
	for i := from; i < len(frames); i++ {
		f := frames[i].body
		if f["type"] != "presence" {
			continue
		}
		list, _ := f["users"].([]any)
		for _, raw := range list {
			if entry, _ := raw.(map[string]any); entry["userId"] == user {
				out = append(out, entry)
			}
		}
	}
	return out
}

// latestPresence is the newest status announced for user ("" if none).
func (c *v2Client) latestPresence(user string) map[string]any {
	list := c.presenceEntries(user, 0)
	if len(list) == 0 {
		return nil
	}
	return list[len(list)-1]
}

func (c *v2Client) waitPresence(user, status string, timeout time.Duration) map[string]any {
	c.t.Helper()
	deadline := time.Now().Add(timeout)
	for {
		if latest := c.latestPresence(user); latest != nil && latest["status"] == status {
			return latest
		}
		if time.Now().After(deadline) {
			c.t.Fatalf("presence of %s did not become %s within %s; frames %v", user, status, timeout, c.raw())
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func (c *v2Client) waitSnapshot(from int, timeout time.Duration) map[string]any {
	c.t.Helper()
	deadline := time.Now().Add(timeout)
	for {
		frames := c.snapshot()
		for i := from; i < len(frames); i++ {
			if frames[i].body["type"] == "presence" && frames[i].body["snapshot"] == true {
				return frames[i].body
			}
		}
		if time.Now().After(deadline) {
			c.t.Fatalf("no presence snapshot within %s; frames %v", timeout, c.raw())
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func snapshotUsers(frame map[string]any) map[string]map[string]any {
	out := map[string]map[string]any{}
	list, _ := frame["users"].([]any)
	for _, raw := range list {
		entry := raw.(map[string]any)
		out[entry["userId"].(string)] = entry
	}
	return out
}

func isTyping(room, user, state string) func(map[string]any) bool {
	return func(f map[string]any) bool {
		return f["type"] == "typing" && f["conversationId"] == room && f["userId"] == user && f["state"] == state
	}
}

func (c *v2Client) count(match func(map[string]any) bool, from int) int {
	n := 0
	frames := c.snapshot()
	for i := from; i < len(frames); i++ {
		if match(frames[i].body) {
			n++
		}
	}
	return n
}

// seenWithin reports whether a frame from index from on matches within timeout.
func (c *v2Client) seenWithin(match func(map[string]any) bool, from int, timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	for {
		if c.count(match, from) > 0 {
			return true
		}
		if time.Now().After(deadline) {
			return false
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestPresenceAggregatePrecedence(t *testing.T) {
	active := presenceDevice{Activity: presenceActive}
	idle := presenceDevice{Activity: presenceIdle}
	background := presenceDevice{Activity: presenceBackground}
	cases := []struct {
		name    string
		devices []presenceDevice
		want    string
	}{
		{"no device", nil, presenceOffline},
		{"one active", []presenceDevice{active}, presenceOnline},
		{"idle only", []presenceDevice{idle}, presenceAway},
		{"background only", []presenceDevice{background}, presenceAway},
		{"any active wins over idle and background", []presenceDevice{idle, background, active}, presenceOnline},
		{"dnd on one device", []presenceDevice{active, {Activity: presenceIdle, DND: true}}, presenceDND},
		{"in call outranks dnd", []presenceDevice{{Activity: presenceActive, DND: true}, {Activity: presenceBackground, InCall: true}}, presenceInCall},
	}
	for _, c := range cases {
		if got := aggregatePresence(c.devices); got != c.want {
			t.Errorf("%s: %s, want %s", c.name, got, c.want)
		}
	}
}

func TestTokenBucketRefillsAtRate(t *testing.T) {
	var b tokenBucket
	start := time.Unix(1000, 0)
	allowed := 0
	for i := 0; i < 20; i++ {
		if b.allow(start, 2, 5) {
			allowed++
		}
	}
	if allowed != 5 {
		t.Fatalf("burst allowed %d, want 5", allowed)
	}
	if b.allow(start.Add(400*time.Millisecond), 2, 5) {
		t.Fatal("refilled before one token accrued")
	}
	if !b.allow(start.Add(600*time.Millisecond), 2, 5) {
		t.Fatal("not refilled after one token accrued")
	}
}

// QA-025-01 (two devices, then offline): the status follows the most present
// device, a brief reconnect does not flap, and offline arrives after grace.
func TestPresenceMultiDeviceConvergesWithGrace(t *testing.T) {
	f := realtimeFixture(t, presenceOptions)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	watcher := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	watcher.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid2}})
	if got := snapshotUsers(watcher.waitSnapshot(0, 3*time.Second))[f.uid2]; got["status"] != presenceOffline || got["lastSeenAt"] != nil {
		t.Fatalf("initial %v", got)
	}
	a := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	// A socket that never reports counts as active (older v2 builds).
	watcher.waitPresence(f.uid2, presenceOnline, 2*time.Second)
	b := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	b.send(map[string]any{"type": "presence", "activity": "background"})
	a.send(map[string]any{"type": "presence", "activity": "idle"})
	watcher.waitPresence(f.uid2, presenceAway, 2*time.Second)
	b.send(map[string]any{"type": "presence", "activity": "active"})
	watcher.waitPresence(f.uid2, presenceOnline, 2*time.Second)
	b.send(map[string]any{"type": "presence", "activity": "active", "dnd": true})
	watcher.waitPresence(f.uid2, presenceDND, 2*time.Second)
	a.send(map[string]any{"type": "presence", "activity": "idle", "inCall": true})
	watcher.waitPresence(f.uid2, presenceInCall, 2*time.Second)
	a.send(map[string]any{"type": "presence", "activity": "idle"})
	b.send(map[string]any{"type": "presence", "activity": "active"})
	watcher.waitPresence(f.uid2, presenceOnline, 2*time.Second)
	// A brief reconnect of the only device stays online.
	a.ws.Close(websocket.StatusNormalClosure, "")
	b.ws.Close(websocket.StatusNormalClosure, "")
	closed := time.Now()
	from := len(watcher.snapshot())
	again := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	time.Sleep(700 * time.Millisecond)
	for _, entry := range watcher.presenceEntries(f.uid2, from) {
		if entry["status"] == presenceOffline {
			t.Fatalf("presence flapped to offline on a brief reconnect: %v", watcher.raw())
		}
	}
	// Going offline for good: online during grace, offline after it.
	again.ws.Close(websocket.StatusNormalClosure, "")
	closed = time.Now()
	time.Sleep(200 * time.Millisecond)
	if watcher.latestPresence(f.uid2)["status"] != presenceOnline {
		t.Fatalf("offline before the grace window ended: %v", watcher.latestPresence(f.uid2))
	}
	offline := watcher.waitPresence(f.uid2, presenceOffline, 3*time.Second)
	if elapsed := time.Since(closed); elapsed < 350*time.Millisecond {
		t.Fatalf("offline after %s, before the 400 ms grace", elapsed)
	}
	if offline["lastSeenAt"] != nil {
		t.Fatalf("last seen shown without opt-in: %v", offline)
	}
	t.Logf("offline %s after the last device closed (grace 400 ms, sweep 50 ms)", time.Since(closed).Round(time.Millisecond))
}

// A device on another replica that stops being refreshed expires (replica
// crash), and stale presence is never kept beyond PresenceDeviceTTL.
func TestPresenceRemoteDeviceExpiresWithoutRefresh(t *testing.T) {
	f := realtimeFixture(t, presenceOptions)
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	watcher := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	watcher.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid2}})
	watcher.waitSnapshot(0, 3*time.Second)
	g := f.s.realtime
	g.receiveEphemeral(map[string]string{"c": f.cid, "k": "p", "u": f.uid2, "d": "other:1", "a": "active", "x": "300", "o": "other"})
	watcher.waitPresence(f.uid2, presenceOnline, 2*time.Second)
	began := time.Now()
	watcher.waitPresence(f.uid2, presenceOffline, 2*time.Second)
	if time.Since(began) < 200*time.Millisecond {
		t.Fatal("remote device expired before its TTL")
	}
	// Our own entries coming back from the broker are ignored, and so is
	// another company's device for the same person.
	g.receiveEphemeral(map[string]string{"c": f.cid, "k": "p", "u": f.uid2, "d": "x:1", "a": "active", "x": "5000", "o": g.replicaID})
	g.receiveEphemeral(map[string]string{"c": "another-company", "k": "p", "u": f.uid2, "d": "x:2", "a": "active", "x": "5000", "o": "other"})
	time.Sleep(300 * time.Millisecond)
	if watcher.latestPresence(f.uid2)["status"] != presenceOffline {
		t.Fatalf("own or cross-company entry changed presence: %v", watcher.raw())
	}
}

// QA-025-02 (presence): another tenant gets no answer, blocked people are
// left out both ways, a departed person becomes unknown, and the roster is
// bounded.
func TestPresenceVisibilityIsTenantScopedAndRespectsBlocks(t *testing.T) {
	f := realtimeFixture(t, presenceOptions)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	st, other, w := req(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b-presence", "timezone": "UTC", "color": "#6366F1"}, f.oc.c)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	cidB := other["id"].(string)
	addPerson(t, f.s, f.oc.c, cidB, "eve-presence@example.com", "member")
	eveC := login(t, f.s, "eve-presence@example.com")

	ownerA := mustDialV2(t, ctx, f.server, f.cid, f.oc.c)
	eve := mustDialV2(t, ctx, f.server, cidB, eveC)
	eve.send(map[string]any{"type": "presence_subscribe", "users": []string{f.owner, f.uid, "missing-user"}})
	users := snapshotUsers(eve.waitSnapshot(0, 3*time.Second))
	if len(users) != 1 || users[f.owner] == nil {
		t.Fatalf("eve sees %v, want only the owner (a member of both companies)", users)
	}
	// The owner is online in company A only: that is invisible from B.
	if users[f.owner]["status"] != presenceOffline {
		t.Fatalf("activity in another company leaked: %v", users[f.owner])
	}
	ownerB := mustDialV2(t, ctx, f.server, cidB, f.oc.c)
	eve.waitPresence(f.owner, presenceOnline, 2*time.Second)
	for _, raw := range eve.raw() {
		if strings.Contains(raw, f.uid) {
			t.Fatalf("company A member on company B's socket: %s", raw)
		}
	}
	_ = ownerB

	// Blocks hide presence in both directions.
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/communication/blocks", map[string]any{"userId": f.uid2, "blocked": true}, f.mc.c)
	member := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	member.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid2, f.owner}})
	if got := snapshotUsers(member.waitSnapshot(0, 3*time.Second)); got[f.uid2] != nil || got[f.owner] == nil {
		t.Fatalf("blocker's roster %v", got)
	}
	second := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	second.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid}})
	if got := snapshotUsers(second.waitSnapshot(0, 3*time.Second)); len(got) != 0 {
		t.Fatalf("blocked person sees the blocker: %v", got)
	}

	// The owner watches the second member, who then leaves the company.
	ownerA.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid2}})
	ownerA.waitSnapshot(0, 3*time.Second)
	ownerA.waitPresence(f.uid2, presenceOnline, 2*time.Second)
	financeOK(t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+f.uid2, map[string]any{"active": false}, f.oc.c)
	ownerA.waitPresence(f.uid2, presenceUnknown, 3*time.Second)

	// The roster is bounded.
	many := make([]string, 201)
	for i := range many {
		many[i] = fmt.Sprintf("user-%d", i)
	}
	ownerA.send(map[string]any{"type": "presence_subscribe", "users": many})
	ownerA.waitFor(func(m map[string]any) bool { return m["type"] == "error" && m["code"] == "too_many_presence_users" }, 3*time.Second)
}

// T025.04: last seen is opt-in, reciprocal and stored only while shared.
func TestPresenceLastSeenIsOptInAndReciprocal(t *testing.T) {
	f := realtimeFixture(t, presenceOptions)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	path := "/api/companies/" + f.cid + "/connect/v2/presence/preference"
	if b := financeOK(t, f.s, "GET", path, nil, f.mc2.c); b["shareLastSeen"] != false {
		t.Fatalf("default %v", b)
	}
	if st, _, _ := req(t, f.s, "PATCH", path, map[string]any{}, f.mc2.c); st != 422 {
		t.Fatalf("empty choice %d", st)
	}
	financeOK(t, f.s, "PATCH", path, map[string]any{"shareLastSeen": true}, f.mc2.c)
	// The second member is online once and leaves.
	device := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	device.ws.Close(websocket.StatusNormalClosure, "")
	waitUntil(t, 3*time.Second, func() bool {
		var row CommunicationPresenceSetting
		return f.s.db.Where("company_id=? AND user_id=?", f.cid, f.uid2).First(&row).Error == nil && row.LastSeenAt != nil
	})

	time.Sleep(600 * time.Millisecond) // past the grace window
	watcher := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	watcher.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid2}})
	got := snapshotUsers(watcher.waitSnapshot(0, 3*time.Second))[f.uid2]
	if got["status"] != presenceOffline || got["lastSeenAt"] != nil {
		t.Fatalf("a watcher who does not share sees last seen: %v", got)
	}
	// Reciprocal: once the watcher shares too, the time appears (minutes only).
	financeOK(t, f.s, "PATCH", path, map[string]any{"shareLastSeen": true}, f.mc.c)
	var seen string
	waitUntil(t, 3*time.Second, func() bool {
		latest := watcher.latestPresence(f.uid2)
		seen, _ = latest["lastSeenAt"].(string)
		return seen != ""
	})
	at, e := time.Parse(time.RFC3339, seen)
	if e != nil || at.Second() != 0 || time.Since(at) > 2*time.Minute {
		t.Fatalf("last seen %q is not a recent minute", seen)
	}
	// Opting out hides and erases it.
	financeOK(t, f.s, "PATCH", path, map[string]any{"shareLastSeen": false}, f.mc2.c)
	waitUntil(t, 3*time.Second, func() bool {
		latest := watcher.latestPresence(f.uid2)
		return latest["status"] == presenceOffline && latest["lastSeenAt"] == nil
	})
	var row CommunicationPresenceSetting
	if e := f.s.db.Where("company_id=? AND user_id=?", f.cid, f.uid2).First(&row).Error; e != nil || row.ShareLastSeen || row.LastSeenAt != nil {
		t.Fatalf("opt-out kept data: %+v %v", row, e)
	}
	// A disconnect while not sharing stores nothing.
	again := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	again.ws.Close(websocket.StatusNormalClosure, "")
	time.Sleep(300 * time.Millisecond)
	if e := f.s.db.Where("company_id=? AND user_id=?", f.cid, f.uid2).First(&row).Error; e != nil || row.LastSeenAt != nil {
		t.Fatalf("last seen stored without consent: %+v", row)
	}
}

// QA-025-01 (typing): members see it, the sender's devices and non-members do
// not, starts are forwarded at most once per gap, and stop, a posted
// message and a closed socket each end it.
func TestTypingReachesCurrentMembersOnlyAndEnds(t *testing.T) {
	f := realtimeFixture(t, presenceOptions)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	room := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "group")
	subscribe := func(c *v2Client) {
		c.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	}
	sender := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	senderOther := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	owner := mustDialV2(t, ctx, f.server, f.cid, f.oc.c)
	outsider := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	for _, c := range []*v2Client{sender, senderOther, owner} {
		subscribe(c)
		c.waitFor(isRoomType("ready", room), 3*time.Second)
	}
	subscribe(outsider)
	outsider.waitFor(isRoomType("revoked", room), 3*time.Second)

	for i := 0; i < 10; i++ {
		sender.send(map[string]any{"type": "typing", "conversationId": room, "state": "start"})
	}
	start := owner.waitFor(isTyping(room, f.uid, "start"), 2*time.Second)
	if start.body["ttlMs"] != float64(6000) {
		t.Fatalf("typing TTL %v", start.body)
	}
	keys := []string{}
	for k := range start.body {
		keys = append(keys, k)
	}
	if len(keys) != 6 {
		t.Fatalf("typing frame carries more than IDs and state: %s", start.raw)
	}
	time.Sleep(300 * time.Millisecond)
	if n := owner.count(isTyping(room, f.uid, "start"), 0); n != 1 {
		t.Fatalf("10 starts within the gap forwarded %d times", n)
	}
	for _, c := range []*v2Client{senderOther, outsider} {
		if c.count(isType("typing"), 0) != 0 {
			t.Fatalf("typing reached the sender's own device or a non-member: %v", c.raw())
		}
	}
	// A non-member cannot emit typing.
	outsider.send(map[string]any{"type": "typing", "conversationId": room, "state": "start"})
	time.Sleep(200 * time.Millisecond)
	if owner.count(isTyping(room, f.uid2, "start"), 0) != 0 {
		t.Fatal("a non-member's typing was delivered")
	}

	sender.send(map[string]any{"type": "typing", "conversationId": room, "state": "stop"})
	owner.waitFor(isTyping(room, f.uid, "stop"), 2*time.Second)

	time.Sleep(600 * time.Millisecond) // the socket's burst was spent above
	from := len(owner.snapshot())
	sender.send(map[string]any{"type": "typing", "conversationId": room, "state": "start"})
	if !owner.seenWithin(isTyping(room, f.uid, "start"), from, 2*time.Second) {
		t.Fatal("start after stop not delivered")
	}
	from = len(owner.snapshot())
	sendMessage(t, f.s, f.mc.c, f.cid, room, "typing-sent", "Done typing")
	if !owner.seenWithin(isTyping(room, f.uid, "stop"), from, 2*time.Second) {
		t.Fatalf("posting did not end typing: %v", owner.raw())
	}

	time.Sleep(2100 * time.Millisecond) // past the start gap
	from = len(owner.snapshot())
	senderOther.send(map[string]any{"type": "typing", "conversationId": room, "state": "start"})
	if !owner.seenWithin(isTyping(room, f.uid, "start"), from, 2*time.Second) {
		t.Fatal("start from the second device not delivered")
	}
	from = len(owner.snapshot())
	senderOther.ws.Close(websocket.StatusNormalClosure, "")
	if !owner.seenWithin(isTyping(room, f.uid, "stop"), from, 2*time.Second) {
		t.Fatalf("closing the socket did not end typing: %v", owner.raw())
	}
	for _, raw := range owner.raw() {
		if strings.Contains(raw, "Done typing") {
			t.Fatalf("content on the wire: %s", raw)
		}
	}
}

// Server-side expiry: a member who subscribes while someone types gets the
// indicator with its remaining time, and nothing once it expired.
func TestTypingServerExpiryAndSnapshotOnSubscribe(t *testing.T) {
	f := realtimeFixture(t, func(o *RealtimeOptions) {
		presenceOptions(o)
		o.TypingTTL = 600 * time.Millisecond
	})
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	room := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "group")
	sender := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	sender.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	sender.waitFor(isRoomType("ready", room), 3*time.Second)
	sender.send(map[string]any{"type": "typing", "conversationId": room, "state": "start"})
	waitUntil(t, 2*time.Second, func() bool { return f.s.RealtimeStats().TypingAccepted == 1 })
	late := mustDialV2(t, ctx, f.server, f.cid, f.oc.c)
	late.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	snap := late.waitFor(isTyping(room, f.uid, "start"), 2*time.Second)
	if ttl := snap.body["ttlMs"].(float64); ttl <= 0 || ttl > 600 {
		t.Fatalf("remaining TTL %v", ttl)
	}
	time.Sleep(800 * time.Millisecond)
	expired := mustDialV2(t, ctx, f.server, f.cid, f.oc.c)
	expired.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	expired.waitFor(isRoomType("ready", room), 3*time.Second)
	time.Sleep(200 * time.Millisecond)
	if expired.count(isType("typing"), 0) != 0 {
		t.Fatalf("expired indicator delivered: %v", expired.raw())
	}
	f.s.realtime.mu.Lock()
	left := len(f.s.realtime.typing)
	f.s.realtime.mu.Unlock()
	if left != 0 {
		t.Fatalf("server kept %d expired typing rooms", left)
	}
}

// QA-025-02 (typing flood): a flood is throttled without a backlog, the
// sender is told once, and large rooms get no typing at all.
func TestTypingFloodIsThrottledAndLargeRoomsSuppressed(t *testing.T) {
	f := realtimeFixture(t, func(o *RealtimeOptions) {
		presenceOptions(o)
		o.TypingMaxRoomMembers = 2
	})
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	small := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "group")
	large := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid, f.uid2}, "group")
	sender := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	owner := mustDialV2(t, ctx, f.server, f.cid, f.oc.c)
	for _, c := range []*v2Client{sender, owner} {
		c.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": small}, {"id": large}}})
		c.waitFor(isRoomType("ready", large), 3*time.Second)
	}
	durable := func() (n int64) {
		var events, outbox int64
		f.s.db.Model(&CommunicationEvent{}).Count(&events)
		f.s.db.Model(&CommunicationOutbox{}).Count(&outbox)
		return events + outbox
	}
	before := durable()
	sender.send(map[string]any{"type": "typing", "conversationId": large, "state": "start"})
	waitUntil(t, 2*time.Second, func() bool { return f.s.RealtimeStats().TypingSuppressed == 1 })
	begin := time.Now()
	for i := 0; i < 500; i++ {
		sender.send(map[string]any{"type": "typing", "conversationId": small, "state": "start"})
		sender.send(map[string]any{"type": "presence", "activity": "active"})
	}
	t.Logf("500 typing + 500 presence frames sent in %s", time.Since(begin).Round(time.Millisecond))
	time.Sleep(500 * time.Millisecond)
	stats := f.s.RealtimeStats()
	if n := owner.count(isType("typing"), 0); n < 1 || n > 2 {
		t.Fatalf("flood delivered %d typing frames", n)
	}
	if owner.count(func(m map[string]any) bool { return m["type"] == "typing" && m["conversationId"] == large }, 0) != 0 {
		t.Fatal("typing delivered in a room above the cap")
	}
	if stats.TypingThrottled < 400 || stats.PresenceThrottled < 400 || stats.QueueDepthMax > 16 {
		t.Fatalf("flood not bounded: %+v", stats)
	}
	// Ephemeral: nothing reached the event log or the outbox.
	if after := durable(); after != before {
		t.Fatalf("typing and presence wrote %d durable rows", after-before)
	}
	if n := sender.count(func(m map[string]any) bool { return m["type"] == "error" && m["code"] == "rate_limited" }, 0); n != 1 {
		t.Fatalf("rate_limited notices %d, want 1", n)
	}
	t.Logf("flood: typingAccepted=%d typingThrottled=%d presenceThrottled=%d queueDepthMax=%d", stats.TypingAccepted, stats.TypingThrottled, stats.PresenceThrottled, stats.QueueDepthMax)
}

// Presence and typing reach a socket on another replica through the broker
// (the in-test RESP server, and a real Redis when TEST_REDIS_ADDR is set).
func TestPresenceAndTypingAcrossReplicas(t *testing.T) {
	t.Run("fake_redis", func(t *testing.T) { crossReplicaEphemeral(t, startFakeRedis(t).addr) })
	t.Run("redis", func(t *testing.T) {
		address := os.Getenv("TEST_REDIS_ADDR")
		if address == "" {
			t.Skip("needs TEST_REDIS_ADDR")
		}
		crossReplicaEphemeral(t, address)
	})
}

func crossReplicaEphemeral(t *testing.T, address string) {
	stream := newID("t025-stream")
	options := func(o *RealtimeOptions) {
		presenceOptions(o)
		o.Broker, o.RedisAddr, o.RedisStream = realtimeBrokerRedis, address, stream
		o.PresenceRefresh = 200 * time.Millisecond
		o.PresenceGrace = 1500 * time.Millisecond
	}
	f := realtimeFixture(t, options)
	replica, e := New(f.s.db, Options{AllowedOrigins: []string{"http://localhost:5173"}})
	if e != nil {
		t.Fatal(e)
	}
	o := RealtimeOptions{PollInterval: 50 * time.Millisecond, RevalidateInterval: 100 * time.Millisecond}
	options(&o)
	replica.useRealtime(o)
	second := httptest.NewServer(replica)
	defer second.Close()
	defer replica.DrainRealtime(context.Background())
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	room := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "group")
	// The owner watches and listens on replica B; the member works on A.
	onB := mustDialV2(t, ctx, second, f.cid, f.oc.c)
	onB.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	onB.waitFor(isRoomType("ready", room), 3*time.Second)
	onB.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid}})
	onB.waitSnapshot(0, 3*time.Second)
	waitUntil(t, 3*time.Second, func() bool { return replica.realtime.broker.consuming() })
	begin := time.Now()
	onA := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	onB.waitPresence(f.uid, presenceOnline, 3*time.Second)
	t.Logf("cross-replica presence online: %s", time.Since(begin).Round(time.Millisecond))
	waitUntil(t, 3*time.Second, func() bool { return f.s.realtime.broker.consuming() })
	onA.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	onA.waitFor(isRoomType("ready", room), 3*time.Second)
	begin = time.Now()
	onA.send(map[string]any{"type": "typing", "conversationId": room, "state": "start"})
	onB.waitFor(isTyping(room, f.uid, "start"), 3*time.Second)
	t.Logf("cross-replica typing start: %s", time.Since(begin).Round(time.Millisecond))
	onA.send(map[string]any{"type": "presence", "activity": "idle"})
	onB.waitPresence(f.uid, presenceAway, 3*time.Second)
	// Posting on replica A ends the indicator on replica B.
	sendMessage(t, f.s, f.mc.c, f.cid, room, "cross-typing", "Sent")
	onB.waitFor(isTyping(room, f.uid, "stop"), 3*time.Second)
	// Disconnect: online/away through grace, then offline on B.
	onA.ws.Close(websocket.StatusNormalClosure, "")
	closed := time.Now()
	onB.waitPresence(f.uid, presenceOffline, 3*time.Second)
	if elapsed := time.Since(closed); elapsed < 1400*time.Millisecond {
		t.Fatalf("remote offline after %s, before grace", elapsed)
	}
	t.Logf("cross-replica offline after grace: %s", time.Since(closed).Round(time.Millisecond))
	// A revoked socket (logout) has no grace on any replica.
	again := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	onB.waitPresence(f.uid, presenceOnline, 3*time.Second)
	revoked := time.Now()
	financeOK(t, f.s, "POST", "/api/auth/logout", nil, f.mc.c)
	again.waitClosed(3 * time.Second)
	onB.waitPresence(f.uid, presenceOffline, 3*time.Second)
	if elapsed := time.Since(revoked); elapsed >= 1400*time.Millisecond {
		t.Fatalf("revoked device held for %s on the other replica", elapsed)
	}
	t.Logf("cross-replica offline after logout: %s", time.Since(revoked).Round(time.Millisecond))
	if a := f.s.RealtimeStats(); a.BrokerPublished == 0 {
		t.Fatalf("broker unused: %+v", a)
	}
}

// presenceRevocationTransitions mirror the T018 matrix for the ephemeral
// surfaces. "actor" is the person losing access; cross_tenant probes Eve's
// company-B socket instead.
type presenceRow struct {
	name  string
	apply func(f *presenceMatrix)
	want  map[string]string
}

type presenceMatrix struct {
	t                   *testing.T
	s                   *Server
	server              *httptest.Server
	cid, cidB, room     string
	owner, actor, peer  string
	eve                 string
	ownerC, actorC      *http.Cookie
	peerC, eveC         *http.Cookie
	actorSock, peerSock *v2Client
	eveSock, probe      *v2Client
	probeUser           string
}

func newPresenceMatrix(t *testing.T) *presenceMatrix {
	t.Helper()
	s, _ := testServer(t)
	f := &presenceMatrix{t: t, s: s}
	f.ownerC = login(t, s, "founder@example.com")
	f.cid = firstCompany(t, s, f.ownerC)
	f.owner = me(t, s, f.ownerC)
	options := RealtimeOptions{PollInterval: 50 * time.Millisecond, RevalidateInterval: 100 * time.Millisecond, Heartbeat: 5 * time.Second}
	presenceOptions(&options)
	s.useRealtime(options)
	f.actor = addPerson(t, s, f.ownerC, f.cid, "actor@example.com", "member")
	f.peer = addPerson(t, s, f.ownerC, f.cid, "peer@example.com", "member")
	f.actorC, f.peerC = login(t, s, "actor@example.com"), login(t, s, "peer@example.com")
	st, other, w := req(t, s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.ownerC)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	f.cidB = other["id"].(string)
	f.eve = addPerson(t, s, f.ownerC, f.cidB, "eve@example.com", "member")
	f.eveC = login(t, s, "eve@example.com")
	f.room = newConversation(t, s, f.ownerC, f.cid, []string{f.owner, f.actor, f.peer}, "group")
	f.server = httptest.NewServer(s)
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = s.DrainRealtime(ctx)
		f.server.Close()
	})
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	f.actorSock = mustDialV2(t, ctx, f.server, f.cid, f.actorC)
	f.peerSock = mustDialV2(t, ctx, f.server, f.cid, f.peerC)
	f.eveSock = mustDialV2(t, ctx, f.server, f.cidB, f.eveC)
	for _, c := range []*v2Client{f.actorSock, f.peerSock} {
		c.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": f.room}}})
		c.waitFor(isRoomType("ready", f.room), 3*time.Second)
	}
	f.actorSock.send(map[string]any{"type": "presence_subscribe", "users": []string{f.peer}})
	f.actorSock.waitSnapshot(0, 3*time.Second)
	f.peerSock.send(map[string]any{"type": "presence_subscribe", "users": []string{f.actor}})
	f.peerSock.waitSnapshot(0, 3*time.Second)
	// Eve tries the company-A room and roster from her company-B socket.
	f.eveSock.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": f.room}}})
	f.eveSock.waitFor(isRoomType("revoked", f.room), 3*time.Second)
	f.eveSock.send(map[string]any{"type": "presence_subscribe", "users": []string{f.peer}})
	f.eveSock.waitSnapshot(0, 3*time.Second)
	f.probe, f.probeUser = f.actorSock, f.actor
	return f
}

func (f *presenceMatrix) setRoomMember(active bool) {
	var c Conversation
	if e := f.s.db.First(&c, "company_id=? AND id=?", f.cid, f.room).Error; e != nil {
		f.t.Fatal(e)
	}
	financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": c.Version, "userId": f.actor, "role": "member", "active": active}, f.ownerC)
}

var presenceSurfaces = []string{"typing_receive", "typing_emit", "presence_receive", "presence_visible"}

func (f *presenceMatrix) probeSurface(name string) string {
	window := 1200 * time.Millisecond
	switch name {
	case "typing_receive":
		from := len(f.probe.snapshot())
		f.peerSock.send(map[string]any{"type": "typing", "conversationId": f.room, "state": "start"})
		return verdict(f.probe.seenWithin(isTyping(f.room, f.peer, "start"), from, window))
	case "typing_emit":
		from := len(f.peerSock.snapshot())
		f.probe.trySend(map[string]any{"type": "typing", "conversationId": f.room, "state": "start"})
		return verdict(f.peerSock.seenWithin(isTyping(f.room, f.probeUser, "start"), from, window))
	case "presence_receive":
		from := len(f.probe.snapshot())
		f.peerSock.send(map[string]any{"type": "presence", "activity": "idle"})
		return verdict(f.probe.seenWithin(func(m map[string]any) bool {
			if m["type"] != "presence" {
				return false
			}
			for _, raw := range m["users"].([]any) {
				if e := raw.(map[string]any); e["userId"] == f.peer && e["status"] == presenceAway {
					return true
				}
			}
			return false
		}, from, window))
	case "presence_visible":
		from := len(f.peerSock.snapshot())
		f.peerSock.send(map[string]any{"type": "presence_subscribe", "users": []string{f.probeUser}})
		return verdict(snapshotUsers(f.peerSock.waitSnapshot(from, 3*time.Second))[f.probeUser] != nil)
	}
	f.t.Fatalf("unknown surface %s", name)
	return ""
}

func expect(typingReceive, typingEmit, presenceReceive, presenceVisible bool) map[string]string {
	return map[string]string{"typing_receive": verdict(typingReceive), "typing_emit": verdict(typingEmit), "presence_receive": verdict(presenceReceive), "presence_visible": verdict(presenceVisible)}
}

var presenceRows = []presenceRow{
	{"none", func(f *presenceMatrix) {}, expect(true, true, true, true)},
	// Leaving a room ends typing there; the person is still a coworker.
	{"removal", func(f *presenceMatrix) { f.setRoomMember(false) }, expect(false, false, true, true)},
	{"room_epoch", func(f *presenceMatrix) { f.setRoomMember(false); f.setRoomMember(true) }, expect(false, false, true, true)},
	// A dead socket receives and emits nothing; the person shows offline.
	{"logout", func(f *presenceMatrix) { financeOK(f.t, f.s, "POST", "/api/auth/logout", nil, f.actorC) }, expect(false, false, false, true)},
	{"access_epoch", func(f *presenceMatrix) {
		if e := f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, f.actor).Update("access_epoch", 99).Error; e != nil {
			f.t.Fatal(e)
		}
	}, expect(false, false, false, true)},
	{"account_suspension", func(f *presenceMatrix) {
		if e := f.s.db.Model(&User{}).Where("id=?", f.actor).Update("suspended", true).Error; e != nil {
			f.t.Fatal(e)
		}
	}, expect(false, false, false, true)},
	// A former coworker is no longer visible at all.
	{"company_departure", func(f *presenceMatrix) {
		financeOK(f.t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+f.actor, map[string]any{"active": false}, f.ownerC)
	}, expect(false, false, false, false)},
	// A block hides presence both ways; group typing follows group posting.
	{"blocked_by_peer", func(f *presenceMatrix) {
		financeOK(f.t, f.s, "POST", "/api/companies/"+f.cid+"/communication/blocks", map[string]any{"userId": f.actor, "blocked": true}, f.peerC)
	}, expect(true, true, false, false)},
	// Another tenant's socket gets nothing and can send nothing.
	{"cross_tenant", func(f *presenceMatrix) { f.probe, f.probeUser = f.eveSock, f.eve }, expect(false, false, false, false)},
}

// TestPresenceTypingRevocationMatrix is the T018-style table for T025.
func TestPresenceTypingRevocationMatrix(t *testing.T) {
	var table strings.Builder
	table.WriteString("\n| transition | " + strings.Join(presenceSurfaces, " | ") + " |\n|---|---|---|---|---|\n")
	for _, row := range presenceRows {
		t.Run(row.name, func(t *testing.T) {
			f := newPresenceMatrix(t)
			row.apply(f)
			time.Sleep(600 * time.Millisecond) // authority (100 ms) and revalidation (100 ms) passes
			cells := []string{}
			for _, surface := range presenceSurfaces {
				got := f.probeSurface(surface)
				mark := got
				if got != row.want[surface] {
					mark += " (UNEXPECTED, want " + row.want[surface] + ")"
					t.Errorf("%s: %s %s, want %s", row.name, surface, got, row.want[surface])
				}
				cells = append(cells, mark)
			}
			table.WriteString("| " + row.name + " | " + strings.Join(cells, " | ") + " |\n")
		})
	}
	t.Log(table.String())
}
