package platform

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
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
	if got := snapshotUsers(watcher.waitSnapshot(0, 3*time.Second))[f.uid2]; got["status"] != presenceOffline || got["lastSeenAt"] == nil {
		t.Fatalf("initial, without the time of the sign-in: %v", got)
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
	if offline["lastSeenAt"] == nil {
		t.Fatalf("last seen missing after disconnect: %v", offline)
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

// QA-025-02 (presence): another tenant gets no answer, a blocked person looks
// exactly like an offline person without last seen (both ways, so the block is
// not revealed), unblocking and reactivation are picked up by revalidation, a
// departed person becomes unknown, and the roster is bounded.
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

	// Blocks: both people share last seen and are online, yet each sees the
	// other exactly like an offline person who does not share it.
	preference := "/api/companies/" + f.cid + "/connect/v2/presence/preference"
	financeOK(t, f.s, "PATCH", preference, map[string]any{"shareLastSeen": true}, f.mc.c)
	financeOK(t, f.s, "PATCH", preference, map[string]any{"shareLastSeen": true}, f.mc2.c)
	second := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/communication/blocks", map[string]any{"userId": f.uid2, "blocked": true}, f.mc.c)
	member := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	member.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid2, f.owner}})
	offlineOnly := func(user string) map[string]any { return map[string]any{"userId": user, "status": presenceOffline} }
	if got := snapshotUsers(member.waitSnapshot(0, 3*time.Second)); fmt.Sprint(got[f.uid2]) != fmt.Sprint(offlineOnly(f.uid2)) || got[f.owner]["status"] != presenceOnline {
		t.Fatalf("blocker's roster %v", got)
	}
	second.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid}})
	if got := snapshotUsers(second.waitSnapshot(0, 3*time.Second)); len(got) != 1 || fmt.Sprint(got[f.uid]) != fmt.Sprint(offlineOnly(f.uid)) {
		t.Fatalf("blocked person's view of the online blocker: %v", got)
	}
	// A blocked person's changes are never sent.
	from := len(member.snapshot())
	second.send(map[string]any{"type": "presence", "activity": "idle"})
	time.Sleep(400 * time.Millisecond)
	if n := len(member.presenceEntries(f.uid2, from)); n != 0 {
		t.Fatalf("a blocked person's change reached the blocker: %v", member.raw())
	}
	// Unblocking is picked up by revalidation, without a new subscription.
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/communication/blocks", map[string]any{"userId": f.uid2, "blocked": false}, f.mc.c)
	member.waitPresence(f.uid2, presenceAway, 3*time.Second)
	second.waitPresence(f.uid, presenceOnline, 3*time.Second)

	// The owner watches the second member, who then leaves the company.
	ownerA.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid2}})
	ownerA.waitSnapshot(0, 3*time.Second)
	ownerA.waitPresence(f.uid2, presenceAway, 2*time.Second)
	financeOK(t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+f.uid2, map[string]any{"active": false}, f.oc.c)
	ownerA.waitPresence(f.uid2, presenceUnknown, 3*time.Second)
	// Reactivation is picked up by revalidation too (the old socket was
	// closed by the departure, so the person is offline now).
	financeOK(t, f.s, "PATCH", "/api/companies/"+f.cid+"/people/"+f.uid2, map[string]any{"active": true}, f.oc.c)
	ownerA.waitPresence(f.uid2, presenceOffline, 3*time.Second)

	// The roster is bounded.
	many := make([]string, 201)
	for i := range many {
		many[i] = fmt.Sprintf("user-%d", i)
	}
	ownerA.send(map[string]any{"type": "presence_subscribe", "users": many})
	ownerA.waitFor(func(m map[string]any) bool { return m["type"] == "error" && m["code"] == "too_many_presence_users" }, 3*time.Second)
}

// Last seen is enabled for new and existing members, regardless of legacy
// preferences or attempts by an older client to disable it.
func TestPresenceLastSeenIsAlwaysEnabled(t *testing.T) {
	f := realtimeFixture(t, presenceOptions)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	path := "/api/companies/" + f.cid + "/connect/v2/presence/preference"
	if b := financeOK(t, f.s, "GET", path, nil, f.mc2.c); b["shareLastSeen"] != true {
		t.Fatalf("default %v", b)
	}
	if e := f.s.db.Exec("INSERT INTO communication_presence_settings (company_id, user_id, share_last_seen, updated_at) VALUES (?, ?, ?, ?)", f.cid, f.uid2, false, nowString()).Error; e != nil {
		t.Fatal(e)
	}
	if b := financeOK(t, f.s, "GET", path, nil, f.mc2.c); b["shareLastSeen"] != true {
		t.Fatalf("legacy opt-out %v", b)
	}
	if st, _, _ := req(t, f.s, "PATCH", path, map[string]any{}, f.mc2.c); st != 422 {
		t.Fatalf("empty choice %d", st)
	}
	if b := financeOK(t, f.s, "PATCH", path, map[string]any{"shareLastSeen": false}, f.mc2.c); b["shareLastSeen"] != true {
		t.Fatalf("legacy disable attempt %v", b)
	}
	// The second member is online once and leaves.
	device := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	device.ws.Close(websocket.StatusNormalClosure, "")
	waitUntil(t, 3*time.Second, func() bool {
		var row CommunicationPresenceSetting
		return f.s.db.Where("company_id=? AND user_id=?", f.cid, f.uid2).First(&row).Error == nil && row.ShareLastSeen && row.LastSeenAt != nil
	})

	time.Sleep(600 * time.Millisecond) // past the grace window
	watcher := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	watcher.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid2}})
	got := snapshotUsers(watcher.waitSnapshot(0, 3*time.Second))[f.uid2]
	seen, _ := got["lastSeenAt"].(string)
	if got["status"] != presenceOffline || seen == "" {
		t.Fatalf("last seen not visible by default: %v", got)
	}
	at, e := time.Parse(time.RFC3339, seen)
	if e != nil || at.Second() != 0 || time.Since(at) > 2*time.Minute {
		t.Fatalf("last seen %q is not a recent minute", seen)
	}
	// Neither an old client nor a legacy broker preference event may erase it.
	for _, member := range []*http.Cookie{f.mc.c, f.mc2.c} {
		if b := financeOK(t, f.s, "PATCH", path, map[string]any{"shareLastSeen": false}, member); b["shareLastSeen"] != true {
			t.Fatalf("legacy disable attempt %v", b)
		}
	}
	f.s.realtime.receiveEphemeral(map[string]string{"c": f.cid, "k": "s", "u": f.uid2, "s": "0", "o": "old-replica"})
	var row CommunicationPresenceSetting
	if e := f.s.db.Where("company_id=? AND user_id=?", f.cid, f.uid2).First(&row).Error; e != nil || !row.ShareLastSeen || row.LastSeenAt == nil {
		t.Fatalf("disable attempt changed data: %+v %v", row, e)
	}
	// Subsequent disconnects continue to report last seen.
	again := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	watcher.waitPresence(f.uid2, presenceOnline, 2*time.Second)
	again.ws.Close(websocket.StatusNormalClosure, "")
	if offline := watcher.waitPresence(f.uid2, presenceOffline, 3*time.Second); offline["lastSeenAt"] == nil {
		t.Fatalf("last seen missing after legacy disable attempt: %v", offline)
	}
}

// Everybody sees when a person was last there, also while their app is still
// open in the background or set to "Do not disturb".
func TestPresenceLastSeenIsTheTimeOfTheLastUse(t *testing.T) {
	f := realtimeFixture(t, presenceOptions)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	stored := func() string {
		var row CommunicationPresenceSetting
		if f.s.db.Where("company_id=? AND user_id=?", f.cid, f.uid2).First(&row).Error != nil || row.LastSeenAt == nil {
			return ""
		}
		return *row.LastSeenAt
	}
	// Never on a live connection: the sign-in counts.
	watcher := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	watcher.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid2}})
	if got := snapshotUsers(watcher.waitSnapshot(0, 3*time.Second))[f.uid2]; got["status"] != presenceOffline || got["lastSeenAt"] == nil {
		t.Fatalf("the sign-in is not the first last seen: %v", got)
	}

	device := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	if got := watcher.waitPresence(f.uid2, presenceOnline, 3*time.Second); got["lastSeenAt"] != nil {
		t.Fatalf("a person who is here has a last seen: %v", got)
	}
	waitUntil(t, 3*time.Second, func() bool { return stored() != "" })
	old := "2026-01-01T00:00:00Z"
	if e := f.s.db.Exec("UPDATE communication_presence_settings SET last_seen_at=? WHERE company_id=? AND user_id=?", old, f.cid, f.uid2).Error; e != nil {
		t.Fatal(e)
	}
	recent := func(got map[string]any) {
		t.Helper()
		seen, _ := got["lastSeenAt"].(string)
		if at, e := time.Parse(time.RFC3339, seen); e != nil || time.Since(at) > 2*time.Minute {
			t.Fatalf("not the time of the last use: %v", got)
		}
	}
	device.send(map[string]any{"type": "presence", "activity": presenceBackground})
	recent(watcher.waitPresence(f.uid2, presenceAway, 3*time.Second))
	waitUntil(t, 3*time.Second, func() bool { return stored() != old })

	// "Do not disturb" does not hide it. While the person is here it is only the status.
	device.send(map[string]any{"type": "presence", "activity": presenceActive, "dnd": true})
	if got := watcher.waitPresence(f.uid2, presenceDND, 3*time.Second); got["lastSeenAt"] != nil {
		t.Fatalf("a person who is here has a last seen: %v", got)
	}
	device.send(map[string]any{"type": "presence", "activity": presenceBackground, "dnd": true})
	waitUntil(t, 3*time.Second, func() bool { return watcher.latestPresence(f.uid2)["lastSeenAt"] != nil })
	recent(watcher.waitPresence(f.uid2, presenceDND, 3*time.Second))

	// Closing an app that was in the background is not a visit.
	if e := f.s.db.Exec("UPDATE communication_presence_settings SET last_seen_at=? WHERE company_id=? AND user_id=?", old, f.cid, f.uid2).Error; e != nil {
		t.Fatal(e)
	}
	device.ws.Close(websocket.StatusNormalClosure, "")
	recent(watcher.waitPresence(f.uid2, presenceOffline, 3*time.Second))
	if got := stored(); got != old {
		t.Fatalf("the close of a background app was stored as a visit: %s", got)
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
	// The server ends the expired indicator with a stop of its own.
	late.waitFor(isTyping(room, f.uid, "stop"), 2*time.Second)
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
		// A short cold-start warm-up (during it, offline is reported as
		// unknown; see TestPresenceColdStartAsksPeersAndNeverReportsFalseOffline).
		o.PresenceWarmup = 200 * time.Millisecond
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
		// The peer learns the probe's true status: an entry that matches the
		// gateway's own aggregate (a blocked person is masked as offline).
		from := len(f.peerSock.snapshot())
		f.peerSock.send(map[string]any{"type": "presence_subscribe", "users": []string{f.probeUser}})
		entry := snapshotUsers(f.peerSock.waitSnapshot(from, 3*time.Second))[f.probeUser]
		g := f.s.realtime
		g.mu.Lock()
		truth := g.userStatusLocked(userKey{f.cid, f.probeUser}, time.Now())
		g.mu.Unlock()
		return verdict(entry != nil && entry["status"] == truth)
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
	// A block masks presence both ways (the blocked person looks offline);
	// group typing follows group posting.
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

// Review fix 1: roster requests above the rate limit are not lost. Switching
// quickly through direct messages sends one roster per screen; the burst is
// applied at once and the latest request after the throttle (latest wins).
func TestPresenceThrottledRosterAppliesTheLatestRequest(t *testing.T) {
	f := realtimeFixture(t, presenceOptions)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	peer := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	_ = peer
	watcher := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	targets := []string{f.uid2, f.owner}
	for i := 0; i < 8; i++ {
		watcher.send(map[string]any{"type": "presence_subscribe", "users": []string{targets[i%2]}})
	}
	snapshots := func() []map[string]any {
		out := []map[string]any{}
		for _, frame := range watcher.snapshot() {
			if frame.body["type"] == "presence" && frame.body["snapshot"] == true {
				out = append(out, frame.body)
			}
		}
		return out
	}
	// Five within the burst, then the eighth (the owner) when a token frees up.
	waitUntil(t, 4*time.Second, func() bool { return len(snapshots()) == 6 })
	last := snapshotUsers(snapshots()[5])
	if len(last) != 1 || last[f.owner] == nil {
		t.Fatalf("the latest roster was not applied: %v", watcher.raw())
	}
	time.Sleep(2500 * time.Millisecond)
	if n := len(snapshots()); n != 6 {
		t.Fatalf("%d roster snapshots, want 6 (stale requests applied)", n)
	}
	if n := f.s.RealtimeStats().PresenceThrottled; n != 3 {
		t.Fatalf("throttled roster requests %d, want 3", n)
	}
	if watcher.count(func(m map[string]any) bool { return m["type"] == "error" }, 0) != 0 {
		t.Fatalf("a deferred roster produced an error: %v", watcher.raw())
	}
}

// Review fix 3: ephemeral frames never take the last quarter of a socket's
// queue and are evicted before a durable frame would overflow it, so they can
// cause neither refetch_required nor a slow-consumer close.
func TestEphemeralFramesNeverOverflowTheSocketQueue(t *testing.T) {
	g := newRealtimeGateway(nil, RealtimeOptions{QueueLimit: 16})
	c := &gatewayConn{notify: make(chan struct{}, 1)}
	for i := 0; i < 100; i++ {
		g.enqueue(c, gatewayFrame{room: "r", data: []byte(`{"type":"typing"}`), ephemeral: true})
	}
	if len(c.queue) != 12 {
		t.Fatalf("ephemeral frames fill %d of 16, want 12", len(c.queue))
	}
	for i := 0; i < 16; i++ {
		if !g.enqueue(c, gatewayFrame{room: "r", data: []byte(`{"type":"hint"}`)}) {
			t.Fatalf("durable frame %d refused", i)
		}
	}
	for _, f := range c.queue {
		if f.ephemeral || string(f.data) != `{"type":"hint"}` {
			t.Fatalf("queue %q, want 16 hints", f.data)
		}
	}
	stats := (&Server{realtime: g}).RealtimeStats()
	if len(c.queue) != 16 || stats.Overflows != 0 || c.closing {
		t.Fatalf("queue %d overflows %d closing %v", len(c.queue), stats.Overflows, c.closing)
	}
	if stats.HintsQueued != 16 || stats.TypingQueued != 12 || stats.EphemeralDropped != 100 {
		t.Fatalf("counters %+v", stats)
	}
	// A durable overflow still collapses to one refetch_required, as before.
	g.enqueue(c, gatewayFrame{room: "r", data: []byte(`{"type":"hint"}`)})
	if len(c.queue) != 1 || string(c.queue[0].data) != string(frameRefetchAll) {
		t.Fatalf("durable overflow %v", c.queue)
	}
}

// Review fix 3 (end to end): while a socket's writer is stuck, a flood of
// presence and typing frames to it does not displace the room's hints, and
// nothing is refetched or disconnected.
func TestEphemeralFloodKeepsHintsFlowingWithoutRefetch(t *testing.T) {
	f := realtimeFixture(t, func(o *RealtimeOptions) {
		presenceOptions(o)
		o.QueueLimit = 32
	})
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	room := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "group")
	reader := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	reader.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	reader.waitFor(isRoomType("ready", room), 3*time.Second)
	g := f.s.realtime
	var conn *gatewayConn
	var gen uint64
	g.mu.Lock()
	for _, c := range g.conns {
		if c.userID == f.uid {
			conn, gen = c, c.subs[room].gen
		}
	}
	g.mu.Unlock()
	release := make(chan struct{})
	g.setBeforeWrite(func() { <-release })
	before := f.s.RealtimeStats()
	stop := make(chan struct{})
	flooded := make(chan int)
	go func() {
		n := 0
		for {
			select {
			case <-stop:
				flooded <- n
				return
			default:
			}
			g.enqueue(conn, gatewayFrame{data: realtimeFrame(map[string]any{"type": "presence", "users": []any{}}), ephemeral: true})
			g.enqueue(conn, gatewayFrame{room: room, gen: gen, data: typingFrame(room, f.owner, typingStart, time.Second), ephemeral: true})
			n += 2
			time.Sleep(50 * time.Microsecond)
		}
	}()
	for i := 0; i < 5; i++ {
		sendMessage(t, f.s, f.oc.c, f.cid, room, fmt.Sprintf("flood-%d", i), "Still delivered")
	}
	waitUntil(t, 5*time.Second, func() bool { return f.s.RealtimeStats().HintsQueued >= before.HintsQueued+5 })
	close(stop)
	n := <-flooded
	g.setBeforeWrite(func() {})
	close(release)
	waitUntil(t, 5*time.Second, func() bool { return len(reader.hints(room)) >= 5 })
	after := f.s.RealtimeStats()
	if after.Overflows != before.Overflows || after.SlowDisconnects != before.SlowDisconnects {
		t.Fatalf("ephemeral flood overflowed: %+v", after)
	}
	if reader.count(isType("refetch_required"), 0) != 0 {
		t.Fatalf("refetch_required during an ephemeral flood: %v", reader.raw())
	}
	select {
	case <-reader.closed:
		t.Fatal("socket closed during an ephemeral flood")
	default:
	}
	t.Logf("flood of %d ephemeral frames: %d dropped, 5 hints delivered, overflows 0", n, after.EphemeralDropped-before.EphemeralDropped)
}

// Review fix 3 (broker): presence and typing entries wait in their own
// bounded queue behind room wake-ups, so a flood neither drops nor delays a
// wake-up for another replica.
func TestBrokerEphemeralFloodDoesNotDisplaceWakeups(t *testing.T) {
	address, stream := startFakeRedis(t).addr, newID("t025-flood")
	options := func(o *RealtimeOptions) {
		presenceOptions(o)
		o.Broker, o.RedisAddr, o.RedisStream = realtimeBrokerRedis, address, stream
	}
	f := realtimeFixture(t, options)
	replica := secondReplica(t, f.s, options)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	room := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "group")
	onA := mustDialV2(t, ctx, f.server, f.cid, f.oc.c)
	_ = onA
	onB := mustDialV2(t, ctx, replica.server, f.cid, f.mc.c)
	onB.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	onB.waitFor(isRoomType("ready", room), 3*time.Second)
	waitUntil(t, 3*time.Second, func() bool { return f.s.realtime.broker.consuming() && replica.s.realtime.broker.consuming() })
	a := f.s.realtime
	for i := 0; i < 20000; i++ {
		a.broker.publishEphemeral("k", "z", "c", f.cid, "u", f.owner, "o", a.replicaID)
	}
	begin := time.Now()
	sendMessage(t, f.s, f.oc.c, f.cid, room, "behind-flood", "Wake-up first")
	// Well under the 5 s safety sweep: the wake-up came through the broker.
	deadline := time.Now().Add(2 * time.Second)
	for len(onB.hints(room)) == 0 {
		if time.Now().After(deadline) {
			t.Fatalf("no broker wake-up behind the flood: A %+v B %+v frames %v", f.s.RealtimeStats(), replica.s.RealtimeStats(), onB.raw())
		}
		time.Sleep(10 * time.Millisecond)
	}
	latency := time.Since(begin)
	stats := f.s.RealtimeStats()
	if stats.BrokerPublishDropped != 0 {
		t.Fatalf("a wake-up was dropped during an ephemeral flood: %+v", stats)
	}
	t.Logf("wake-up behind 20000 ephemeral entries: %s; ephemeral dropped %d, wake-ups dropped 0", latency.Round(time.Millisecond), stats.EphemeralDropped)
}

type replicaServer struct {
	s      *Server
	server *httptest.Server
}

// secondReplica starts another gateway on the same database.
func secondReplica(t *testing.T, s *Server, tune func(*RealtimeOptions)) replicaServer {
	t.Helper()
	replica, e := New(s.db, Options{AllowedOrigins: []string{"http://localhost:5173"}})
	if e != nil {
		t.Fatal(e)
	}
	o := RealtimeOptions{PollInterval: 50 * time.Millisecond, RevalidateInterval: 100 * time.Millisecond, Heartbeat: 5 * time.Second}
	tune(&o)
	replica.useRealtime(o)
	server := httptest.NewServer(replica)
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = replica.DrainRealtime(ctx)
		server.Close()
	})
	return replicaServer{replica, server}
}

// streamFields lists the field maps of a fake Redis stream.
func (f *fakeRedis) streamFields(stream string) []map[string]string {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := []map[string]string{}
	for _, entry := range f.streams[stream] {
		fields := map[string]string{}
		for i := 0; i+1 < len(entry.fields); i += 2 {
			fields[entry.fields[i]] = entry.fields[i+1]
		}
		out = append(out, fields)
	}
	return out
}

// Review fix 3 and last-seen review: the periodic refresh is one heartbeat
// entry per replica (not one per socket), and every disconnect carries last seen.
func TestPresenceHeartbeatIsOneEntryPerReplicaAndLastSeenAlwaysShared(t *testing.T) {
	fake := startFakeRedis(t)
	stream := newID("t025-heartbeat")
	f := realtimeFixture(t, func(o *RealtimeOptions) {
		presenceOptions(o)
		o.Broker, o.RedisAddr, o.RedisStream = realtimeBrokerRedis, fake.addr, stream
		o.PresenceRefresh = 300 * time.Millisecond
	})
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	a1 := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	a2 := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	a3 := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	g := f.s.realtime
	mine := func(kind string) []map[string]string {
		out := []map[string]string{}
		for _, fields := range fake.streamFields(ephemeralStream(stream)) {
			if fields["o"] == g.replicaID && fields["k"] == kind {
				out = append(out, fields)
			}
		}
		return out
	}
	full := func() int {
		n := 0
		for _, h := range mine("h") {
			if len(strings.Split(h["v"], "\n")) == 3 {
				n++
			}
		}
		return n
	}
	waitUntil(t, 5*time.Second, func() bool { return full() >= 3 })
	if n := len(mine("p")); n != 3 {
		t.Fatalf("%d per-device entries for 3 connects, want 3 (refreshes must be heartbeats)", n)
	}
	for _, line := range strings.Split(mine("h")[len(mine("h"))-1]["v"], "\n") {
		if parts := strings.Split(line, "\t"); len(parts) != 7 || parts[0] != f.cid {
			t.Fatalf("heartbeat record %q", line)
		}
	}
	// Every disconnect reports last seen to peer replicas.
	a1.ws.Close(websocket.StatusNormalClosure, "")
	a3.ws.Close(websocket.StatusNormalClosure, "")
	waitUntil(t, 3*time.Second, func() bool {
		n := 0
		for _, p := range mine("p") {
			if p["g"] == "1" {
				n++
			}
		}
		return n == 2
	})
	for _, p := range mine("p") {
		if p["g"] != "1" {
			continue
		}
		if p["l"] == "" {
			t.Fatalf("last seen missing from disconnect: %v", p)
		}
	}
	g.mu.Lock()
	kept := g.presence[userKey{f.cid, f.uid}]
	g.mu.Unlock()
	if kept == nil || kept.lastSeen.IsZero() {
		t.Fatal("last seen missing from memory")
	}
	_ = a2
}

// Review: a replica that starts consuming asks its peers for their devices
// and, until they answer, reports people without a known device as unknown,
// never offline.
func TestPresenceColdStartAsksPeersAndNeverReportsFalseOffline(t *testing.T) {
	t.Run("fake_redis", func(t *testing.T) { coldStartPresence(t, startFakeRedis(t).addr) })
	t.Run("redis", func(t *testing.T) {
		address := os.Getenv("TEST_REDIS_ADDR")
		if address == "" {
			t.Skip("needs TEST_REDIS_ADDR")
		}
		coldStartPresence(t, address)
	})
}

func coldStartPresence(t *testing.T, address string) {
	stream := newID("t025-cold")
	options := func(o *RealtimeOptions) {
		presenceOptions(o)
		o.Broker, o.RedisAddr, o.RedisStream = realtimeBrokerRedis, address, stream
		// No periodic refresh within the test: only the peer request helps.
		o.PresenceRefresh = time.Minute
		o.PresenceWarmup = time.Second
	}
	f := realtimeFixture(t, options)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	onA := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	_ = onA
	waitUntil(t, 3*time.Second, func() bool { return f.s.realtime.broker.consuming() })
	time.Sleep(300 * time.Millisecond)
	// Replica B starts after A published its device: B never saw that entry.
	begin := time.Now()
	replica := secondReplica(t, f.s, options)
	watcher := mustDialV2(t, ctx, replica.server, f.cid, f.oc.c)
	watcher.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid}})
	watcher.waitPresence(f.uid, presenceOnline, 5*time.Second)
	for _, entry := range watcher.presenceEntries(f.uid, 0) {
		if entry["status"] == presenceOffline {
			t.Fatalf("an online person on another replica was reported offline during the cold start: %v", watcher.raw())
		}
	}
	t.Logf("cold start: remote device known %s after the replica started (refresh period 1 min)", time.Since(begin).Round(time.Millisecond))
	// A person with no device anywhere becomes offline once the warm-up ends.
	watcher.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid, f.uid2}})
	watcher.waitPresence(f.uid2, presenceOffline, 4*time.Second)
}

// Review: typing authorization is cached per subscription generation and runs
// before the room limiter, so a member who may not post (viewer) neither
// drains the room's budget nor forces a read per frame; the start gap is per
// person across devices; closing a room that the inbox still follows ends the
// indicator.
func TestTypingDenialsAreCachedAndGapIsPerPerson(t *testing.T) {
	f := realtimeFixture(t, presenceOptions)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	room := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "group")
	var conv Conversation
	if e := f.s.db.First(&conv, "company_id=? AND id=?", f.cid, room).Error; e != nil {
		t.Fatal(e)
	}
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+room+"/members", map[string]any{"expectedVersion": conv.Version, "userId": f.uid2, "role": "viewer", "active": true}, f.oc.c)
	owner := mustDialV2(t, ctx, f.server, f.cid, f.oc.c)
	viewer := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	first := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	second := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	for _, c := range []*v2Client{owner, viewer, second} {
		c.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
		c.waitFor(isRoomType("ready", room), 3*time.Second)
	}
	first.send(map[string]any{"type": "subscribe", "inbox": true, "rooms": []map[string]any{{"id": room}}})
	first.waitFor(isRoomType("ready", room), 3*time.Second)
	g := f.s.realtime
	reads := g.stats.typingAuthReads.Load()
	for i := 0; i < 10; i++ {
		viewer.send(map[string]any{"type": "typing", "conversationId": room, "state": "start"})
	}
	waitUntil(t, 3*time.Second, func() bool { return f.s.RealtimeStats().TypingDenied >= 10 })
	if n := g.stats.typingAuthReads.Load() - reads; n != 1 {
		t.Fatalf("10 denied starts made %d authorization reads, want 1 (cached)", n)
	}
	// The room's budget is intact: the member's starts go through.
	// The first device's start is delivered before the second device sends,
	// so the first device owns the indicator (checked by the unsubscribe below).
	first.send(map[string]any{"type": "typing", "conversationId": room, "state": "start"})
	owner.waitFor(isTyping(room, f.uid, "start"), 2*time.Second)
	second.send(map[string]any{"type": "typing", "conversationId": room, "state": "start"})
	time.Sleep(300 * time.Millisecond)
	if n := owner.count(isTyping(room, f.uid, "start"), 0); n != 1 {
		t.Fatalf("two devices within the gap forwarded %d starts, want 1", n)
	}
	if owner.count(isTyping(room, f.uid2, "start"), 0) != 0 {
		t.Fatal("a viewer's typing was delivered")
	}
	// Closing the room on the first device (still followed by its inbox)
	// ends its indicator.
	from := len(owner.snapshot())
	first.send(map[string]any{"type": "unsubscribe", "rooms": []map[string]any{{"id": room}}})
	if !owner.seenWithin(isTyping(room, f.uid, "stop"), from, 2*time.Second) {
		t.Fatalf("unsubscribing an inbox room did not end typing: %v", owner.raw())
	}
}

// Fix round 2 (N1): ephemeral entries have their own stream, bounded by
// count (every XADD trims it to about realtimeEphemeralMaxLen), by entry size
// (a heartbeat holds at most presenceHeartbeatChunk devices) and by age (an
// XTRIM MINID of two minutes at most every realtimeEphemeralTrimEvery). The
// wake-up stream receives none of them.
func TestBrokerEphemeralStreamIsBoundedByCountSizeAndAge(t *testing.T) {
	limit, e := strconv.Atoi(realtimeEphemeralMaxLen)
	if e != nil {
		t.Fatal(e)
	}
	// Entry size: a full heartbeat chunk with the longest IDs the schema allows.
	record := heartbeatRecord(strings.Repeat("c", 80), strings.Repeat("u", 80), "18446744073709551615", presenceDevice{Activity: "active", DND: true, InCall: true}, time.Minute)
	entryBytes := presenceHeartbeatChunk * (len(record) + 1)
	worst := entryBytes * limit
	t.Logf("ephemeral stream: at most ~%d entries of at most %d bytes = %.1f MB worst case", limit, entryBytes, float64(worst)/(1<<20))
	if entryBytes > 32<<10 || worst > 64<<20 {
		t.Fatalf("heartbeat entry %d bytes, worst case %d bytes", entryBytes, worst)
	}
	publish := func(t *testing.T, address, stream string, n int) *realtimeGateway {
		t.Helper()
		g := newRealtimeGateway(nil, RealtimeOptions{Broker: realtimeBrokerRedis, RedisAddr: address, RedisStream: stream})
		t.Cleanup(func() {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			g.broker.close(ctx)
		})
		for i := 0; i < n; i++ {
			g.broker.publishEphemeral("k", "t", "o", "other", "c", "c1", "r", "r1", "u", "u1", "s", "start", "l", "6000")
			if i%500 == 499 || i == n-1 {
				waitUntil(t, 10*time.Second, func() bool { return len(g.broker.ephemeral) == 0 && !g.broker.publishing.Load() })
			}
		}
		if dropped := g.stats.ephemeralDropped.Load(); dropped != 0 {
			t.Fatalf("%d ephemeral entries dropped before reaching the broker", dropped)
		}
		if published := g.broker.published.Load(); published != int64(n) {
			t.Fatalf("published %d of %d", published, n)
		}
		return g
	}
	t.Run("fake_redis", func(t *testing.T) {
		fake := startFakeRedis(t)
		stream := newID("t025-bound")
		before := time.Now()
		publish(t, fake.addr, stream, limit+1500)
		after := time.Now()
		if n := fake.entries(ephemeralStream(stream)); n != limit {
			t.Fatalf("ephemeral stream holds %d entries after %d publishes, want %d", n, limit+1500, limit)
		}
		if n := fake.entries(stream); n != 0 {
			t.Fatalf("%d ephemeral entries reached the wake-up stream", n)
		}
		fake.mu.Lock()
		trims := append([][]string(nil), fake.trims...)
		fake.mu.Unlock()
		// One age trim for a burst shorter than realtimeEphemeralTrimEvery.
		if len(trims) != 1 || len(trims[0]) != 4 || trims[0][0] != ephemeralStream(stream) || trims[0][1] != "MINID" || trims[0][2] != "~" {
			t.Fatalf("age trims %v", trims)
		}
		ms, e := strconv.ParseInt(strings.TrimSuffix(trims[0][3], "-0"), 10, 64)
		if e != nil || ms < before.Add(-realtimeEphemeralMaxAge).UnixMilli() || ms > after.Add(-realtimeEphemeralMaxAge).UnixMilli() {
			t.Fatalf("age trim MINID %q, want now-%s", trims[0][3], realtimeEphemeralMaxAge)
		}
	})
	t.Run("redis", func(t *testing.T) {
		address := os.Getenv("TEST_REDIS_ADDR")
		if address == "" {
			t.Skip("needs TEST_REDIS_ADDR")
		}
		stream := newID("t025-bound")
		publish(t, address, stream, limit+3000)
		c, e := dialRESP(t.Context(), address, "", "", 0, 2*time.Second)
		if e != nil {
			t.Fatal(e)
		}
		defer c.close()
		defer func() { _, _ = c.do(2*time.Second, "DEL", stream, ephemeralStream(stream)) }()
		v, e := c.do(2*time.Second, "XLEN", ephemeralStream(stream))
		n, _ := v.(int64)
		// MAXLEN ~ trims whole stream nodes (100 entries by default).
		if e != nil || n < int64(limit) || n > int64(limit)+200 {
			t.Fatalf("ephemeral stream XLEN %v (%v) after %d publishes, want about %d", v, e, limit+3000, limit)
		}
		if v, e := c.do(2*time.Second, "XLEN", stream); e != nil || v != int64(0) {
			t.Fatalf("wake-up stream XLEN %v (%v), want 0", v, e)
		}
		// Redis accepts the age trim as the broker sends it.
		if _, e := c.do(2*time.Second, ephemeralTrimArgs(stream, time.Now())...); e != nil {
			t.Fatalf("XTRIM MINID refused: %v", e)
		}
		t.Logf("redis: ephemeral stream %d entries after %d publishes", n, limit+3000)
	})
}

// Fix round 2 (N3): when the last socket leaves, the run loop and the broker
// consumer stop, so other replicas' devices are no longer known. The next
// socket's snapshot reports a remote person as unknown (no entry) until the
// new consumer has asked its peers, never as offline. The peers' answer is
// announced when it arrives, not only when the warm-up ends: the cached
// status from before the stop (online, for a device that expired while no
// sweep ran) must not hide it.
func TestPresenceRemoteStateIsUnknownAfterTheConsumerRestarts(t *testing.T) {
	address, stream := startFakeRedis(t).addr, newID("t025-restart")
	options := func(o *RealtimeOptions) {
		presenceOptions(o)
		o.Broker, o.RedisAddr, o.RedisStream = realtimeBrokerRedis, address, stream
		// No periodic refresh, and remote devices expire quickly: only the
		// peer request after the restart makes the person known again.
		o.PresenceRefresh = time.Minute
		o.PresenceDeviceTTL = time.Second
		// The first consumer's warm-up ends while A's device is still held,
		// so B stops with that device cached as online.
		o.PresenceWarmup = 500 * time.Millisecond
	}
	f := realtimeFixture(t, options)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	_ = mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	waitUntil(t, 3*time.Second, func() bool { return f.s.realtime.broker.consuming() })
	replica := secondReplica(t, f.s, options)
	b := replica.s.realtime
	first := mustDialV2(t, ctx, replica.server, f.cid, f.oc.c)
	first.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid}})
	first.waitPresence(f.uid, presenceOnline, 5*time.Second)
	waitUntil(t, 3*time.Second, func() bool {
		b.mu.Lock()
		defer b.mu.Unlock()
		return b.presenceRemoteKnown
	})
	// The last socket on B leaves: B stops consuming and forgets that it knew.
	first.ws.Close(websocket.StatusNormalClosure, "")
	waitUntil(t, 3*time.Second, func() bool {
		b.mu.Lock()
		defer b.mu.Unlock()
		return !b.running && !b.presenceRemoteKnown
	})
	// Meanwhile A's device entry on B expires (TTL 1 s, no refresh) while no
	// sweep runs on B, so B's cached status for the person is still online.
	time.Sleep(1500 * time.Millisecond)
	// The next consumer's warm-up outlasts the device TTL: an answer held back
	// until the warm-up ends would have expired by then (offline before
	// online). B's run loop is stopped, and the warm-up is read under b.mu.
	b.mu.Lock()
	b.cfg.PresenceWarmup = 3 * time.Second
	b.mu.Unlock()
	second := mustDialV2(t, ctx, replica.server, f.cid, f.oc.c)
	second.send(map[string]any{"type": "presence_subscribe", "users": []string{f.uid}})
	second.waitPresence(f.uid, presenceOnline, 5*time.Second)
	for _, entry := range second.presenceEntries(f.uid, 0) {
		if entry["status"] == presenceOffline {
			t.Fatalf("an online person on another replica was reported offline after the consumer restarted: %v", second.raw())
		}
		if entry["status"] == presenceOnline {
			break
		}
	}
}
