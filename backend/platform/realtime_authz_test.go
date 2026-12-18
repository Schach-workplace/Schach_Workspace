package platform

import (
	"context"
	"testing"
	"time"

	"github.com/coder/websocket"
	"gorm.io/gorm"
)

// T015 fix 2: the delivery-time authorization matrix of the v2 gateway.
// Revalidation is slowed to an hour in these tests so every drop below is
// made by the dispatcher's delivery-time checks, not the periodic sweep.

func slowRevalidation(o *RealtimeOptions) {
	o.RevalidateInterval, o.AuthorityInterval = time.Hour, time.Hour
}

// noHintAfter fails if c received a hint for room with a sequence above max.
func noHintAfter(t *testing.T, c *v2Client, room string, max float64) {
	t.Helper()
	for _, h := range c.hints(room) {
		if h.body["eventSequence"].(float64) > max {
			t.Fatalf("hint delivered after access ended: %s", h.raw)
		}
	}
}

// A company access-epoch bump (role change, offboarding step) and a
// suspension without logout both end the socket at the next delivery: the
// hint is dropped and the socket closes as a policy violation.
func TestRealtimeDeliveryFenceAccessEpochBumpAndSuspension(t *testing.T) {
	f := realtimeFixture(t, slowRevalidation)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	room := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid, f.uid2}, "group")
	bumped := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	suspended := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	for _, c := range []*v2Client{bumped, suspended} {
		c.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
		c.waitFor(isRoomType("ready", room), 3*time.Second)
	}
	sendMessage(t, f.s, f.oc.c, f.cid, room, "fence-1", "Before")
	for _, c := range []*v2Client{bumped, suspended} {
		c.waitFor(isHint(room, 1), 3*time.Second)
	}
	// Both changes and the next message commit while the dispatcher is held,
	// so the message's captured audience already reflects them.
	f.s.realtime.passMu.Lock()
	if e := f.s.db.Model(&Membership{}).Where("company_id = ? AND user_id = ?", f.cid, f.uid).Update("access_epoch", gorm.Expr("access_epoch + 1")).Error; e != nil {
		f.s.realtime.passMu.Unlock()
		t.Fatal(e)
	}
	if e := f.s.db.Model(&User{}).Where("id = ?", f.uid2).Update("suspended", true).Error; e != nil {
		f.s.realtime.passMu.Unlock()
		t.Fatal(e)
	}
	sendMessage(t, f.s, f.oc.c, f.cid, room, "fence-2", "After")
	f.s.realtime.passMu.Unlock()
	for _, c := range []*v2Client{bumped, suspended} {
		if status := c.waitClosed(3 * time.Second); status != websocket.StatusPolicyViolation {
			t.Fatalf("close %v; frames %v", status, c.raw())
		}
		c.waitFor(func(f map[string]any) bool { return f["type"] == "revoked" && f["conversationId"] == nil }, time.Second)
		noHintAfter(t, c, room, 1)
	}
	// The suspended user cannot open a new socket; the bumped user can, under
	// the new epoch (a bump re-scopes access, it is not a ban).
	if _, response, e := dialV2(t, ctx, f.server, f.cid, f.mc2.c); e == nil || response == nil || response.StatusCode != 401 {
		t.Fatalf("suspended user reopened the socket: %v %v", e, response)
	}
	again := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	again.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	again.waitFor(isRoomType("ready", room), 3*time.Second)
	sendMessage(t, f.s, f.oc.c, f.cid, room, "fence-3", "Under the new epoch")
	again.waitFor(isHint(room, 3), 3*time.Second)
}

// History window: a rejoined member is never hinted for events before the
// rejoin point (the removed interval or earlier), and a window narrowed
// without an epoch change is still enforced per event at delivery.
func TestRealtimeHistoryWindowBoundaryOnRejoin(t *testing.T) {
	f := realtimeFixture(t, slowRevalidation)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	room := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid}, "group")
	sendMessage(t, f.s, f.oc.c, f.cid, room, "window-1", "Before removal")
	change := func(version int, active bool) {
		t.Helper()
		body := map[string]any{"expectedVersion": version, "userId": f.uid, "role": "member", "active": active}
		if st, _, w := req(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+room+"/members", body, f.oc.c); st != 200 {
			t.Fatal(st, w.Body.String())
		}
	}
	change(1, false)
	sendMessage(t, f.s, f.oc.c, f.cid, room, "window-2", "While removed")
	sendMessage(t, f.s, f.oc.c, f.cid, room, "window-3", "While removed")
	change(2, true)
	sendMessage(t, f.s, f.oc.c, f.cid, room, "window-4", "After rejoin")
	var cm ConversationMember
	if e := f.s.db.Where("conversation_id = ? AND user_id = ?", room, f.uid).First(&cm).Error; e != nil {
		t.Fatal(e)
	}
	var events []CommunicationEvent
	if e := f.s.db.Where("conversation_id = ?", room).Order("sequence").Find(&events).Error; e != nil {
		t.Fatal(e)
	}
	byID, visible := map[string]CommunicationEvent{}, int64(0)
	for _, ev := range events {
		byID[ev.ID] = ev
		if ev.MessageSequence == cm.HistoryFromSequence {
			visible = ev.Sequence
		}
	}
	if visible == 0 || cm.HistoryFromSequence < 2 {
		t.Fatalf("fixture: from %d events %+v", cm.HistoryFromSequence, events)
	}
	// A fresh subscription asking to replay everything from the start.
	c := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	c.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room, "after": 0}}})
	c.waitFor(isHint(room, visible), 3*time.Second)
	time.Sleep(300 * time.Millisecond)
	for _, h := range c.hints(room) {
		ev := byID[h.body["eventId"].(string)]
		if ev.MessageSequence != 0 && ev.MessageSequence < cm.HistoryFromSequence {
			t.Fatalf("hint before the visible-from point %d: %s", cm.HistoryFromSequence, h.raw)
		}
	}

	// Window narrowed in place (same epoch): the audience rows still match,
	// so only the per-event window check stands between the event and the hint.
	other := newConversation(t, f.s, f.oc.c, f.cid, []string{f.owner, f.uid2}, "group")
	for _, key := range []string{"narrow-1", "narrow-2", "narrow-3"} {
		sendMessage(t, f.s, f.oc.c, f.cid, other, key, "Narrowed")
	}
	if e := f.s.db.Model(&ConversationMember{}).Where("conversation_id = ? AND user_id = ?", other, f.uid2).Update("history_from_sequence", 3).Error; e != nil {
		t.Fatal(e)
	}
	events = nil
	if e := f.s.db.Where("conversation_id = ?", other).Order("sequence").Find(&events).Error; e != nil {
		t.Fatal(e)
	}
	third := int64(0)
	for _, ev := range events {
		byID[ev.ID] = ev
		if ev.MessageSequence == 3 {
			third = ev.Sequence
		}
	}
	second := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	second.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": other, "after": 0}}})
	second.waitFor(isHint(other, third), 3*time.Second)
	time.Sleep(300 * time.Millisecond)
	for _, h := range second.hints(other) {
		if ev := byID[h.body["eventId"].(string)]; ev.MessageSequence != 0 && ev.MessageSequence < 3 {
			t.Fatalf("hint outside the narrowed window: %s", h.raw)
		}
	}
}

// A public room is readable by every active member of its company, so a
// non-member may follow it, exactly like the HTTP API. Tenant isolation, the
// room turning private and the company access epoch still apply.
func TestRealtimePublicRoomNonMemberFollowsCompanyAccess(t *testing.T) {
	f := realtimeFixture(t, slowRevalidation)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	// Public rooms are channels (a schema constraint on PostgreSQL).
	st, created, w := req(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations", map[string]any{"title": "Company news", "kind": "channel", "public": true, "participantIds": []string{f.owner, f.uid}}, f.oc.c)
	if st != 200 {
		t.Fatalf("channel %d %s", st, w.Body.String())
	}
	room := created["id"].(string)
	setPublic := func(public bool) {
		t.Helper()
		if e := f.s.db.Model(&Conversation{}).Where("id = ?", room).Update("public", public).Error; e != nil {
			t.Fatal(e)
		}
	}
	setPublic(true)
	if st, _, _ := req(t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+room, nil, f.mc2.c); st != 200 {
		t.Fatalf("fixture: HTTP read of the public room %d", st)
	}
	viewer := mustDialV2(t, ctx, f.server, f.cid, f.mc2.c)
	viewer.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	viewer.waitFor(isRoomType("ready", room), 3*time.Second)
	sendMessage(t, f.s, f.oc.c, f.cid, room, "public-1", "Open to the company")
	viewer.waitFor(isHint(room, 1), 3*time.Second)

	// Another tenant cannot follow it, even with the room's ID.
	status, otherCompany, _ := req(t, f.s, "POST", "/api/companies", map[string]any{"name": "Other tenant", "slug": "other-public", "timezone": "UTC", "color": "#6366F1"}, f.oc.c)
	if status != 200 {
		t.Fatal(status, otherCompany)
	}
	foreign := mustDialV2(t, ctx, f.server, otherCompany["id"].(string), f.oc.c)
	foreign.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	foreign.waitFor(isRoomType("revoked", room), 3*time.Second)

	// Turning the room private revokes the non-member at the next delivery.
	setPublic(false)
	sendMessage(t, f.s, f.oc.c, f.cid, room, "public-2", "Now private")
	viewer.waitFor(isRoomType("revoked", room), 3*time.Second)
	time.Sleep(200 * time.Millisecond)
	noHintAfter(t, viewer, room, 1)
	if hs := foreign.hints(room); len(hs) != 0 {
		t.Fatalf("cross-tenant hint: %v", foreign.raw())
	}

	// Public again: the company access epoch still fences the non-member.
	setPublic(true)
	viewer.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	viewer.waitFor(func(m map[string]any) bool {
		return m["type"] == "ready" && m["conversationId"] == room && m["eventSequence"] == float64(2)
	}, 3*time.Second)
	f.s.realtime.passMu.Lock()
	if e := f.s.db.Model(&Membership{}).Where("company_id = ? AND user_id = ?", f.cid, f.uid2).Update("access_epoch", gorm.Expr("access_epoch + 1")).Error; e != nil {
		f.s.realtime.passMu.Unlock()
		t.Fatal(e)
	}
	sendMessage(t, f.s, f.oc.c, f.cid, room, "public-3", "After the epoch bump")
	f.s.realtime.passMu.Unlock()
	if status := viewer.waitClosed(3 * time.Second); status != websocket.StatusPolicyViolation {
		t.Fatalf("close %v", status)
	}
	noHintAfter(t, viewer, room, 2)
}

// T020 review: a non-member of a from_join channel may see that the channel
// exists and join it, but reads nothing, so it gets no live subscription and
// no v1 stream: a "ready" frame or refetch burst would reveal the room's
// activity before its window. After joining it subscribes normally.
func TestRealtimeFromJoinNonMemberGetsNoLiveSubscription(t *testing.T) {
	f := realtimeFixture(t, nil)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	room := financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations", map[string]any{"title": "Late news", "kind": "channel", "public": true, "historyVisibility": historyFromJoin, "participantIds": []string{f.owner}}, f.oc.c)["id"].(string)
	sendMessage(t, f.s, f.oc.c, f.cid, room, "before-1", "Before the window")
	sendMessage(t, f.s, f.oc.c, f.cid, room, "before-2", "Still before")
	outsider := mustDialV2(t, ctx, f.server, f.cid, f.mc.c)
	outsider.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room, "after": 0}}})
	outsider.waitFor(isRoomType("revoked", room), 3*time.Second)
	sendMessage(t, f.s, f.oc.c, f.cid, room, "before-3", "Activity the outsider must not see")
	time.Sleep(300 * time.Millisecond)
	for _, frame := range outsider.snapshot() {
		if frame.body["conversationId"] == room && frame.body["type"] != "revoked" {
			t.Fatalf("from_join non-member got room metadata: %s", frame.raw)
		}
	}
	if st, _, w := req(t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+room+"/stream", nil, f.mc.c); st != 403 {
		t.Fatalf("v1 stream for a from_join non-member: %d %s", st, w.Body.String())
	}
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+room+"/join", map[string]any{}, f.mc.c)
	outsider.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": room}}})
	outsider.waitFor(isRoomType("ready", room), 3*time.Second)
	sendMessage(t, f.s, f.oc.c, f.cid, room, "after", "Inside the window")
	outsider.waitFor(func(m map[string]any) bool { return m["type"] == "hint" && m["conversationId"] == room }, 3*time.Second)
}
