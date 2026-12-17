package platform

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T052 integration, round 2: the operator approval as a server-wide kill
// switch, notice threads, history narrowing, invitation limits and the
// retention of ended guests' personal data.

// Security review 1: without CONNECT_EXTERNAL_CHANNELS_APPROVED the pilot is
// off everywhere: live grants end as feature_off (socket included), guest
// routes answer 404 and admins cannot invite or list.
func TestExternalApprovalIsAServerWideKillSwitch(t *testing.T) {
	f := newExternalFixture(t)
	guestC, id := f.join("Vera Vendor", nil)
	pending, _ := f.invite("Pending Person", nil)
	f.server = httptest.NewServer(f.s)
	defer f.server.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	socket := f.dial(ctx, guestC)

	f.s.opts.ExternalChannelsApproved = false
	socket.waitClosed(5 * time.Second)
	for _, p := range []string{"/api/external/session", "/api/external/messages"} {
		if st, _, _ := req(t, f.s, "GET", p, nil, guestC); st != 404 {
			t.Errorf("guest at %s without approval: %d", p, st)
		}
	}
	if st, _, _ := req(t, f.s, "POST", "/api/external/invitation", map[string]any{"token": pending}, nil); st != 404 {
		t.Errorf("invitation without approval: %d", st)
	}
	if st, _, _ := req(t, f.s, "POST", f.guestsPath(), map[string]any{"name": "N", "organization": "O"}, f.adminC); st != 404 {
		t.Errorf("invite without approval: %d", st)
	}
	if st, _, _ := req(t, f.s, "GET", f.guestsPath(), nil, f.adminC); st != 404 {
		t.Errorf("guest list without approval: %d", st)
	}
	if b := financeOK(t, f.s, "GET", f.root+"/connect/v2/features", nil, f.ownerC); b["features"].(map[string]any)["externalChannels"] != false {
		t.Errorf("features without approval: %v", b)
	}
	if _, e := f.s.RunExternalGuestSweep(t.Context(), time.Now().UTC()); e != nil {
		t.Fatal(e)
	}
	var live int64
	f.s.db.Model(&ConnectExternalGuest{}).Where("state IN ?", []string{externalInvited, externalActive}).Count(&live)
	if g := f.row(id); g.State != externalEnded || g.EndReason != "feature_off" || live != 0 {
		t.Fatalf("grant without approval: %+v, %d live", g, live)
	}
	// Approval back: what ended stays ended.
	f.s.opts.ExternalChannelsApproved = true
	if st, _, _ := req(t, f.s, "GET", "/api/external/session", nil, guestC); st != 401 {
		t.Fatalf("an ended guest came back: %d", st)
	}
}

// Security review 2: replies, at any depth, in the thread of a server
// notice (a voice room's notes thread) are hidden from guests, in the list
// and the socket; a guest cannot reply into such a thread.
func TestExternalGuestsDoNotReadNoticeThreads(t *testing.T) {
	f := newExternalFixture(t)
	guestC, _ := f.join("Vera Vendor", nil)
	var notice Message
	if e := f.s.db.Transaction(func(tx *gorm.DB) error {
		a, e := conversationAccess(tx, f.owner, f.cid, f.channel)
		if e != nil {
			return e
		}
		if notice, e = postRoomMessage(tx, a, "voice-room:test", `Voice room "Standup": notes and links for this room go in this thread.`); e != nil {
			return e
		}
		return markNotice(tx, f.cid, notice.ID, noticeVoiceRoom)
	}); e != nil {
		t.Fatal(e)
	}
	post := func(key, body, parent string) string {
		return financeOK(t, f.s, "POST", f.root+"/conversations/"+f.channel+"/messages", map[string]any{"clientMessageId": key, "body": body, "replyToId": parent, "mentionIds": []string{}, "mediaIds": []string{}}, f.memberC)["message"].(map[string]any)["id"].(string)
	}
	reply := post("r1", "Internal notes link", notice.ID)
	post("r2", "Nested internal note", reply)
	visible := post("v1", "Open words", "")
	post("v2", "Reply to open words", visible)

	seen := externalGuestMessages(t, f.s, guestC)
	if seen["Internal notes link"] != nil || seen["Nested internal note"] != nil {
		t.Fatalf("guest reads a notice thread: %v", seen)
	}
	if seen["Open words"] == nil || seen["Reply to open words"] == nil {
		t.Fatalf("guest misses ordinary replies: %v", seen)
	}
	// A small page is filled past hidden rows (the newest three are hidden).
	for _, key := range []string{"r4", "r5", "r6"} {
		post(key, "Hidden note "+key, reply)
	}
	if page := asList(financeOK(t, f.s, "GET", "/api/external/messages?limit=2", nil, guestC)["messages"]); len(page) != 2 {
		t.Fatalf("page of 2: %v", page)
	}
	if st, _, _ := req(t, f.s, "POST", "/api/external/messages", map[string]any{"clientMessageId": "g1", "body": "x", "replyToId": reply}, guestC); st != 404 {
		t.Fatalf("guest replied into a notice thread: %d", st)
	}
	var c Conversation
	f.s.db.First(&c, "id=?", f.channel)
	k := &externalSocket{conversation: f.channel, after: c.NextEvent, changed: make(chan struct{}, 1), ended: make(chan struct{})}
	post("r3", "Another internal note", reply)
	f.s.db.First(&c, "id=?", f.channel)
	f.s.hintExternalSockets(t.Context(), f.channel, c.NextEvent, []*externalSocket{k})
	select {
	case <-k.changed:
		t.Fatal("a reply in a notice thread woke the guest's socket")
	default:
	}
}

// Security review 3: full history granted at acceptance narrows to the
// acceptance point when the channel stops showing earlier history.
func TestExternalFullHistoryNarrowsWithTheChannel(t *testing.T) {
	f := newExternalFixture(t)
	room := financeOK(t, f.s, "POST", f.root+"/conversations", map[string]any{"title": "Open", "kind": "channel", "public": true, "participantIds": []string{f.admin, f.member}}, f.ownerC)
	if r, ok := room["conversation"].(map[string]any); ok {
		room = r
	}
	f.channel = room["id"].(string)
	sendMessage(t, f.s, f.ownerC, f.cid, f.channel, "old", "Internal history")
	guestC, _ := f.join("Vera Vendor", map[string]any{"history": "full"})
	sendMessage(t, f.s, f.ownerC, f.cid, f.channel, "after", "After acceptance")
	if seen := externalGuestMessages(t, f.s, guestC); seen["Internal history"] == nil {
		t.Fatalf("full history not granted: %v", seen)
	}
	var c Conversation
	f.s.db.First(&c, "id=?", f.channel)
	financeOK(t, f.s, "PATCH", f.root+"/conversations/"+f.channel, map[string]any{"expectedVersion": c.Version, "historyVisibility": "from_join"}, f.ownerC)
	seen := externalGuestMessages(t, f.s, guestC)
	if seen["Internal history"] != nil {
		t.Fatal("history from before acceptance stays readable after the channel narrowed")
	}
	if seen["After acceptance"] == nil {
		t.Fatalf("messages after acceptance lost: %v", seen)
	}
}

// Security review 4: invitations are limited per admin and per channel.
func TestExternalInvitationsAreRateLimited(t *testing.T) {
	f := newExternalFixture(t)
	for i := 0; i < externalInviteCreateLimit; i++ {
		financeOK(t, f.s, "POST", f.guestsPath(), map[string]any{"name": "Person", "organization": "Org"}, f.adminC)
		// Keep the channel under its guest cap: only the rate limit counts.
		f.s.db.Model(&ConnectExternalGuest{}).Where("state=?", externalInvited).Updates(map[string]any{"state": externalEnded, "ended_at": time.Now().UTC(), "end_reason": "revoked"})
	}
	if st, b, _ := req(t, f.s, "POST", f.guestsPath(), map[string]any{"name": "Person", "organization": "Org"}, f.adminC); st != 429 {
		t.Fatalf("admin past the limit: %d %v", st, b)
	}
	// Another admin on the same channel is held by the channel's limit...
	if st, _, _ := req(t, f.s, "POST", f.guestsPath(), map[string]any{"name": "Person", "organization": "Org"}, f.ownerC); st != 429 {
		t.Fatalf("channel past the limit: %d", st)
	}
	// ...and the first admin on another channel by their own.
	if st, _, _ := req(t, f.s, "POST", f.root+"/conversations/"+f.other+"/external-guests", map[string]any{"name": "Person", "organization": "Org"}, f.adminC); st != 429 {
		t.Fatalf("admin past the limit elsewhere: %d", st)
	}
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.other+"/external-guests", map[string]any{"name": "Person", "organization": "Org"}, f.ownerC)
}

// Product owner, 2026-12-17: an ended guest's name and organization go 90
// days after the end unless a hold covers them; the row stays ("Former
// guest" on their messages) and the connect: audit rows keep who it was.
func TestEndedExternalGuestDataIsAnonymizedAfter90Days(t *testing.T) {
	f := newExternalFixture(t)
	oldC, old := f.join("Olga Old", nil)
	f.send(oldC, "o1", "Old guest words", nil)
	_, recent := f.join("Rita Recent", nil)
	_, held := f.join("Hilda Held", nil)
	for _, id := range []string{old, recent, held} {
		f.revoke(id)
	}
	ended := func(id string, days int) {
		f.s.db.Model(&ConnectExternalGuest{}).Where("id=?", id).Update("ended_at", time.Now().UTC().AddDate(0, 0, -days))
	}
	ended(old, 91)
	ended(recent, 89)
	ended(held, 91)
	hold := holdOn(t, f.s, f.cid, f.channel, "external_guests", held)
	if _, e := runRetentionKinds(t, f.s, time.Now(), "external_guests"); e != nil {
		t.Fatal(e)
	}
	if g := f.row(old); g.DisplayName != "" || g.Organization != "" || g.State != externalEnded {
		t.Fatalf("91 days after the end: %+v", g)
	}
	if g := f.row(recent); g.DisplayName != "Rita Recent" {
		t.Fatalf("89 days after the end: %+v", g)
	}
	if g := f.row(held); g.DisplayName != "Hilda Held" {
		t.Fatalf("under a hold: %+v", g)
	}
	// The messages still resolve, without the name.
	_, _, w := req(t, f.s, "GET", f.root+"/conversations/"+f.channel+"/messages", nil, f.ownerC)
	if strings.Contains(w.Body.String(), "Olga Old") || !strings.Contains(w.Body.String(), formerGuestName) {
		t.Fatalf("message label after anonymizing: %s", w.Body.String())
	}
	// Who had access stays in the audit.
	for _, action := range []string{"connect_external_guest_invited", "connect_external_guest_ended"} {
		found := false
		for _, row := range connectAudits(t, f.s, f.cid, action) {
			if after, _ := row["after"].(map[string]any); after != nil && after["name"] == "Olga Old" && after["organization"] == "Vendor Ltd" {
				found = true
			}
		}
		if !found {
			t.Errorf("%s no longer names the guest", action)
		}
	}
	releaseHold(t, f.s, hold)
	if _, e := runRetentionKinds(t, f.s, time.Now(), "external_guests"); e != nil {
		t.Fatal(e)
	}
	if g := f.row(held); g.DisplayName != "" {
		t.Fatal("a released hold kept the name")
	}
}

var _ = context.Background
