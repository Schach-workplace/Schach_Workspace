package platform

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T040: meeting chat, hand raise, reactions and polls.

type liveFixture struct {
	*guestFixture
	base   string
	guestC *http.Cookie
	guest  string
}

// newLiveFixture: the T037 guest fixture (a meeting starting in 5 minutes,
// so live now, organized by the owner in a group of owner, Alice, Bob and
// Peer) plus one admitted guest. Peer is not invited, so the host admits
// them from the lobby (T038): all four members take part.
func newLiveFixture(t *testing.T) *liveFixture {
	t.Helper()
	f := &liveFixture{guestFixture: newGuestFixture(t)}
	f.base = f.root + "/meetings/" + f.meeting + "/occurrences/" + f.occurrence
	token, _ := f.issue(map[string]any{"maxUses": 5})
	var g map[string]any
	f.guestC, g = f.redeem(token, "Sam Supplier")
	f.guest = f.guestID(g)
	f.admit(f.guest)
	if st, b := f.join(f.peerC); st != 200 || you(b)["state"] != "waiting" {
		t.Fatalf("peer asks to enter: %d %v", st, b)
	}
	if st, b := f.decide(f.entryOf(f.peer).ID, "admit", f.ownerC); st != 200 {
		t.Fatalf("admit peer: %d %v", st, b)
	}
	return f
}

func (f *liveFixture) live(c *http.Cookie) map[string]any {
	f.t.Helper()
	return financeOK(f.t, f.s, "GET", f.base+"/live", nil, c)
}

func (f *liveFixture) guestLive() (int, map[string]any) {
	f.t.Helper()
	st, b, _ := guestReq(f.t, f.s, "GET", "/api/meeting-guest/live", nil, f.guestC)
	return st, b
}

func (f *liveFixture) say(c *http.Cookie, id, body string) (int, map[string]any) {
	f.t.Helper()
	st, b, _ := req(f.t, f.s, "POST", f.base+"/chat", map[string]any{"clientMessageId": id, "body": body}, c)
	return st, b
}

func (f *liveFixture) guestSay(c *http.Cookie, id, body string) (int, map[string]any) {
	f.t.Helper()
	st, b, _ := guestReq(f.t, f.s, "POST", "/api/meeting-guest/chat", map[string]any{"clientMessageId": id, "body": body}, c)
	return st, b
}

// endOccurrence moves the occurrence into the past (by ago past its end).
func (f *liveFixture) endOccurrence(ago time.Duration) {
	f.t.Helper()
	now := time.Now().UTC()
	if e := f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", f.occurrence).Updates(map[string]any{"start_at": now.Add(-ago - time.Hour), "end_at": now.Add(-ago)}).Error; e != nil {
		f.t.Fatal(e)
	}
}

func chatBodies(b map[string]any) []string {
	out := []string{}
	for _, raw := range asList(b["chat"]) {
		out = append(out, raw.(map[string]any)["body"].(string))
	}
	return out
}

func auditCount(t *testing.T, s *Server, cid, action string) int64 {
	t.Helper()
	var n int64
	s.db.Model(&Activity{}).Where("company_id=? AND action=?", cid, action).Count(&n)
	return n
}

// T040.01 / QA-040-01: chat is scoped to the occurrence and visible to its
// admitted attendees, guests included, while they are admitted.
func TestMeetingChatScopedToOccurrence(t *testing.T) {
	f := newLiveFixture(t)
	if st, b := f.say(f.aliceC, "a1", "Agenda first"); st != 200 || b["message"].(map[string]any)["mine"] != true {
		t.Fatalf("member chat %d %v", st, b)
	}
	// Idempotent per author and client ID; a different body is a conflict.
	if st, _ := f.say(f.aliceC, "a1", "Agenda first"); st != 200 {
		t.Fatalf("retry %d", st)
	}
	if st, _ := f.say(f.aliceC, "a1", "Something else"); st != 409 {
		t.Fatalf("retry with another body %d", st)
	}
	if st, b := f.guestSay(f.guestC, "g1", "Hello from outside"); st != 200 || b["message"].(map[string]any)["guest"] != true {
		t.Fatalf("guest chat %d %v", st, b)
	}
	// Members see both lines in order, the guest labelled, and member ids.
	b := f.live(f.bobC)
	if got := strings.Join(chatBodies(b), "|"); got != "Agenda first|Hello from outside" {
		t.Fatalf("member view %q", got)
	}
	lines := asList(b["chat"])
	if lines[0].(map[string]any)["authorId"] != f.alice || lines[1].(map[string]any)["guest"] != true || lines[1].(map[string]any)["authorName"] != "Sam Supplier" {
		t.Fatalf("member view authors %v", lines)
	}
	if b["live"] != true || b["admitted"] != true || b["retentionDays"] != float64(keepForeverDays) {
		t.Fatalf("member view state %v", b)
	}
	// The guest sees the same chat without member user ids.
	st, g := f.guestLive()
	if st != 200 || strings.Join(chatBodies(g), "|") != "Agenda first|Hello from outside" {
		t.Fatalf("guest view %d %v", st, g)
	}
	if first := asList(g["chat"])[0].(map[string]any); first["authorId"] != nil || first["authorName"] == "" {
		t.Fatalf("guest view leaks a member id: %v", first)
	}
	// The cursor returns only newer lines.
	cursor := int64(b["chatCursor"].(float64))
	f.say(f.ownerC, "o1", "Next item")
	if got := chatBodies(financeOK(t, f.s, "GET", f.base+"/live?chatAfter="+itoa(cursor), nil, f.bobC)); len(got) != 1 || got[0] != "Next item" {
		t.Fatalf("cursor page %v", got)
	}
	// A waiting guest reads and writes nothing.
	token, _ := f.issue(nil)
	waitingC, _ := f.redeem(token, "Waiting Wendy")
	if st, b, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/live", nil, waitingC); st != 403 || errorCode(b) != "guest_not_admitted" {
		t.Fatalf("waiting guest read %d %v", st, b)
	}
	if st, _ := f.guestSay(waitingC, "w1", "Let me in"); st != 403 {
		t.Fatalf("waiting guest write %d", st)
	}
	// Another occurrence of another meeting has its own (empty) chat.
	other := f.create(f.ownerC, map[string]any{"localStart": wallIn(5*time.Minute, "UTC"), "durationMinutes": 30})
	otherBase := f.root + "/meetings/" + other["id"].(string) + "/occurrences/" + occurrencesOf(other)[0]["id"].(string)
	if got := chatBodies(financeOK(t, f.s, "GET", otherBase+"/live", nil, f.aliceC)); len(got) != 0 {
		t.Fatalf("chat leaked across occurrences %v", got)
	}
	// A path mixing a meeting with another meeting's occurrence is 404.
	if st, _, _ := req(t, f.s, "GET", f.root+"/meetings/"+other["id"].(string)+"/occurrences/"+f.occurrence+"/live", nil, f.aliceC); st != 404 {
		t.Fatalf("mixed path %d", st)
	}
	// A company member outside the room gets a uniform 404.
	outsider := addPerson(t, f.s, f.ownerC, f.cid, "outsider@example.com", "member")
	_ = outsider
	outsiderC := login(t, f.s, "outsider@example.com")
	if st, _, _ := req(t, f.s, "GET", f.base+"/live", nil, outsiderC); st != 404 {
		t.Fatalf("non-member read %d", st)
	}
	if st, _ := f.say(outsiderC, "x1", "hi"); st != 404 {
		t.Fatalf("non-member write %d", st)
	}
	// Validation: empty and over-long bodies.
	if st, _ := f.say(f.aliceC, "a2", "   "); st != 400 && st != 422 {
		t.Fatalf("empty body %d", st)
	}
	if st, _ := f.say(f.aliceC, "a3", strings.Repeat("x", 2001)); st != 400 && st != 422 {
		t.Fatalf("long body %d", st)
	}
}

func itoa(v int64) string { return strconv.FormatInt(v, 10) }

// QA-040-02: a guest loses read access when it leaves, is removed, or the
// meeting ends plus the 15 minute grace; nothing is written after the end.
func TestMeetingChatGuestLosesAccess(t *testing.T) {
	f := newLiveFixture(t)
	f.guestSay(f.guestC, "g1", "First")
	// Within the grace after the scheduled end the guest still reads.
	f.endOccurrence(meetingGuestOverrun - time.Minute)
	if st, _ := f.guestLive(); st != 200 {
		t.Fatalf("guest inside the grace %d", st)
	}
	// Past it: the guest has nothing, members can no longer write.
	f.endOccurrence(meetingGuestOverrun + time.Second)
	if st, b := f.guestLive(); st != 401 || errorCode(b) != "guest_session_ended" {
		t.Fatalf("guest after the grace %d %v", st, b)
	}
	if st, _ := f.guestSay(f.guestC, "g2", "Still here?"); st != 401 {
		t.Fatalf("guest write after the grace %d", st)
	}
	if st, b := f.say(f.aliceC, "a1", "Too late"); st != 409 || errorCode(b) != "meeting_not_live" {
		t.Fatalf("member write after the end %d %v", st, b)
	}
}

func TestMeetingChatLeftOrRemovedGuestReadsNothing(t *testing.T) {
	for _, end := range []string{"leave", "remove"} {
		t.Run(end, func(t *testing.T) {
			g := newLiveFixture(t)
			g.guestSay(g.guestC, "g1", "Bye")
			if end == "leave" {
				guestReq(t, g.s, "POST", "/api/meeting-guest/leave", map[string]any{}, g.guestC)
			} else {
				financeOK(t, g.s, "POST", g.root+"/meetings/"+g.meeting+"/guests/"+g.guest+"/remove", map[string]any{}, g.ownerC)
			}
			if st, _ := g.guestLive(); st != 401 {
				t.Fatalf("%s guest read %d", end, st)
			}
			if st, _ := g.guestSay(g.guestC, "g2", "Back?"); st != 401 {
				t.Fatalf("%s guest write %d", end, st)
			}
		})
	}
}

// Room members keep post-meeting read access by the room's history policy.
func TestMeetingChatPostMeetingHistoryPolicy(t *testing.T) {
	f := newLiveFixture(t)
	financeOK(t, f.s, "POST", f.root+"/conversations/"+f.room+"/messages", map[string]any{"clientMessageId": "before", "body": "Room message before the meeting"}, f.ownerC)
	f.say(f.aliceC, "a1", "Decision: ship")
	f.guestSay(f.guestC, "g1", "Thanks")
	f.endOccurrence(time.Hour)
	b := f.live(f.bobC)
	if b["live"] != false || b["state"] != "ended" || strings.Join(chatBodies(b), "|") != "Decision: ship|Thanks" {
		t.Fatalf("post-meeting member view %v", b)
	}
	if len(asList(b["hands"])) != 0 || len(asList(b["reactions"])) != 0 {
		t.Fatalf("live state after the end %v", b)
	}
	// Peer is removed and re-added after the meeting: its new window starts
	// after the room's last message and after the meeting, so the meeting
	// chat is outside it.
	f.member(f.room, f.peer, "member", false)
	time.Sleep(5 * time.Millisecond)
	f.member(f.room, f.peer, "member", true)
	if got := chatBodies(f.live(f.peerC)); len(got) != 0 {
		t.Fatalf("rejoined member reads chat before its window: %v", got)
	}
	// A member removed from the room reads nothing (404).
	f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.room, f.bob).Updates(map[string]any{"active": false, "left_at": nowString()})
	if st, _, _ := req(t, f.s, "GET", f.base+"/live", nil, f.bobC); st != 404 {
		t.Fatalf("removed member read %d", st)
	}
}

// Retention follows the room retention (meetingChatRetention).
func TestMeetingChatRetention(t *testing.T) {
	f := newLiveFixture(t)
	f.say(f.aliceC, "old", "Old line")
	f.say(f.aliceC, "new", "New line")
	poll := financeOK(t, f.s, "POST", f.base+"/polls", map[string]any{"retryKey": "p1", "question": "Lunch?", "options": []string{"Yes", "No"}}, f.ownerC)["poll"].(map[string]any)
	var c Conversation
	f.s.db.First(&c, "id=?", f.room)
	past := time.Now().UTC().Add(-meetingRetentionOf(t, f.s, c) - time.Hour)
	f.s.db.Model(&ConnectMeetingChatMessage{}).Where("client_message_id=?", "old").Update("created_at", past)
	f.s.db.Model(&ConnectMeetingPoll{}).Where("id=?", poll["id"]).Update("created_at", past)
	n, e := f.s.RunRetention(t.Context(), time.Now())
	if e != nil || n != 2 {
		t.Fatalf("retention %d %v", n, e)
	}
	var old ConnectMeetingChatMessage
	f.s.db.First(&old, "client_message_id=?", "old")
	if old.Body != "" || !old.ContentPurged {
		t.Fatalf("old line kept %+v", old)
	}
	if got := chatBodies(f.live(f.bobC)); len(got) != 1 || got[0] != "New line" {
		t.Fatalf("after retention %v", got)
	}
	if polls := asList(f.live(f.bobC)["polls"]); len(polls) != 0 {
		t.Fatalf("purged poll shown %v", polls)
	}
	if n, _ := f.s.RunRetention(t.Context(), time.Now()); n != 0 {
		t.Fatalf("second run purged %d", n)
	}
	if meetingRetentionOf(t, f.s, c) != keepForeverDays*24*time.Hour {
		t.Fatal("meeting retention must follow the room retention")
	}
}

func handNames(b map[string]any) []string {
	out := []string{}
	for _, raw := range asList(b["hands"]) {
		out = append(out, raw.(map[string]any)["name"].(string))
	}
	return out
}

// T040.02: the hand queue is ordered by the server's raise time, raising is
// idempotent, everyone lowers their own hand, the host lowers anyone's or
// all, and every change is audited once.
func TestMeetingHandQueue(t *testing.T) {
	f := newLiveFixture(t)
	raise := func(c *http.Cookie) map[string]any {
		return financeOK(t, f.s, "POST", f.base+"/hands/raise", map[string]any{}, c)
	}
	raise(f.aliceC)
	time.Sleep(5 * time.Millisecond)
	if st, _, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/hands/raise", map[string]any{}, f.guestC); st != 200 {
		t.Fatalf("guest raise %d", st)
	}
	time.Sleep(5 * time.Millisecond)
	b := raise(f.bobC)
	// Alice raising again keeps her first place (idempotent, no new audit).
	raise(f.aliceC)
	b = f.live(f.ownerC)
	hands := asList(b["hands"])
	if len(hands) != 3 || hands[0].(map[string]any)["userId"] != f.alice || hands[1].(map[string]any)["guest"] != true || hands[2].(map[string]any)["userId"] != f.bob {
		t.Fatalf("queue %v", hands)
	}
	if hands[0].(map[string]any)["position"] != float64(1) || hands[2].(map[string]any)["position"] != float64(3) {
		t.Fatalf("positions %v", hands)
	}
	if n := auditCount(t, f.s, f.cid, "connect_meeting_hand_raised"); n != 3 {
		t.Fatalf("raise audits %d", n)
	}
	// The guest's view names everyone but carries no member keys or ids.
	_, g := f.guestLive()
	for _, raw := range asList(g["hands"]) {
		h := raw.(map[string]any)
		if h["userId"] != nil || (h["mine"] != true && h["participantKey"] != nil) {
			t.Fatalf("guest hand view leaks %v", h)
		}
	}
	// A participant cannot lower someone else's hand.
	if st, b, _ := req(t, f.s, "POST", f.base+"/hands/lower", map[string]any{"participantKey": "m:" + f.alice}, f.bobC); st != 403 || errorCode(b) != "meeting_host_only" {
		t.Fatalf("lower other %d %v", st, b)
	}
	if st, _, _ := req(t, f.s, "POST", f.base+"/hands/lower", map[string]any{"all": true}, f.bobC); st != 403 {
		t.Fatalf("lower all by attendee %d", st)
	}
	if st, _, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/hands/lower", map[string]any{"participantKey": "m:" + f.alice}, f.guestC); st != 403 {
		t.Fatalf("guest lowers a member %d", st)
	}
	// Bob lowers his own (twice: idempotent, one audit).
	financeOK(t, f.s, "POST", f.base+"/hands/lower", map[string]any{}, f.bobC)
	financeOK(t, f.s, "POST", f.base+"/hands/lower", map[string]any{}, f.bobC)
	if n := auditCount(t, f.s, f.cid, "connect_meeting_hand_lowered"); n != 1 {
		t.Fatalf("lower audits %d", n)
	}
	// The host lowers Alice's hand by key, then all.
	b = financeOK(t, f.s, "POST", f.base+"/hands/lower", map[string]any{"participantKey": "m:" + f.alice}, f.ownerC)
	if names := handNames(b); len(names) != 1 {
		t.Fatalf("after host lowered Alice %v", names)
	}
	raise(f.bobC)
	b = financeOK(t, f.s, "POST", f.base+"/hands/lower", map[string]any{"all": true}, f.ownerC)
	if len(asList(b["hands"])) != 0 || auditCount(t, f.s, f.cid, "connect_meeting_hands_lowered_all") != 1 {
		t.Fatalf("lower all %v", b)
	}
	// Lowering all again changes nothing and audits nothing.
	financeOK(t, f.s, "POST", f.base+"/hands/lower", map[string]any{"all": true}, f.ownerC)
	if auditCount(t, f.s, f.cid, "connect_meeting_hands_lowered_all") != 1 {
		t.Fatal("idempotent lower-all audited again")
	}
	// A re-raise goes to the back of the queue with a new server time.
	raise(f.aliceC)
	var h ConnectMeetingHand
	f.s.db.First(&h, "occurrence_id=? AND participant_key=?", f.occurrence, "m:"+f.alice)
	if !h.Raised || h.RaisedAt == nil || time.Since(*h.RaisedAt) > time.Minute || h.Version < 3 {
		t.Fatalf("re-raise %+v", h)
	}
	// After the meeting nobody raises a hand.
	f.endOccurrence(time.Hour)
	if st, _, _ := req(t, f.s, "POST", f.base+"/hands/raise", map[string]any{}, f.bobC); st != 409 {
		t.Fatalf("raise after the end %d", st)
	}
}

// T040.03: reactions are a fixed allowlist, rate limited per person and
// occurrence (429), delivered in realtime and never stored.
func TestMeetingReactionsAreEphemeralAndRateLimited(t *testing.T) {
	f := newLiveFixture(t)
	if st, _, _ := req(t, f.s, "POST", f.base+"/reactions", map[string]any{"emoji": "💩"}, f.aliceC); st != 400 && st != 422 {
		t.Fatalf("emoji outside the allowlist %d", st)
	}
	for i := 0; i < meetingReactionLimit; i++ {
		if st, _, w := req(t, f.s, "POST", f.base+"/reactions", map[string]any{"emoji": "👏"}, f.aliceC); st != 202 {
			t.Fatalf("reaction %d: %d %s", i, st, w.Body.String())
		}
	}
	if st, b, _ := req(t, f.s, "POST", f.base+"/reactions", map[string]any{"emoji": "👏"}, f.aliceC); st != 429 || errorCode(b) != "reaction_rate_limited" {
		t.Fatalf("reaction over the limit %d %v", st, b)
	}
	// The limit is per person: Bob and the guest still react.
	if st, _, _ := req(t, f.s, "POST", f.base+"/reactions", map[string]any{"emoji": "🎉"}, f.bobC); st != 202 {
		t.Fatalf("bob %d", st)
	}
	if st, _, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/reactions", map[string]any{"emoji": "❤️"}, f.guestC); st != 202 {
		t.Fatalf("guest reaction %d", st)
	}
	// Polling clients read the buffer with a cursor.
	b := f.live(f.ownerC)
	reactions := asList(b["reactions"])
	if len(reactions) != meetingReactionLimit+2 {
		t.Fatalf("buffered reactions %d", len(reactions))
	}
	last := reactions[len(reactions)-1].(map[string]any)
	if last["emoji"] != "❤️" || last["guest"] != true || last["name"] != "Sam Supplier" {
		t.Fatalf("guest reaction view %v", last)
	}
	cursor := int64(b["reactionCursor"].(float64))
	if got := asList(financeOK(t, f.s, "GET", f.base+"/live?reactionAfter="+itoa(cursor), nil, f.ownerC)["reactions"]); len(got) != 0 {
		t.Fatalf("cursor replays reactions %v", got)
	}
	// The window slides: after it, Alice may react again.
	f.s.meetingReactions.mu.Lock()
	for k, list := range f.s.meetingReactions.sent {
		for i := range list {
			list[i] = list[i].Add(-meetingReactionWindow)
		}
		f.s.meetingReactions.sent[k] = list
	}
	f.s.meetingReactions.mu.Unlock()
	if st, _, _ := req(t, f.s, "POST", f.base+"/reactions", map[string]any{"emoji": "👍"}, f.aliceC); st != 202 {
		t.Fatalf("after the window %d", st)
	}
	// Never stored: no row anywhere carries a reaction.
	for _, model := range []any{&ConnectMeetingChatMessage{}, &ConnectMeetingHand{}, &ConnectMeetingPoll{}, &ConnectMeetingPollVoter{}} {
		var n int64
		f.s.db.Model(model).Count(&n)
		if n != 0 {
			t.Fatalf("%T has %d rows after reactions only", model, n)
		}
	}
	var audited int64
	f.s.db.Model(&Activity{}).Where("action LIKE ? OR detail LIKE ? OR detail LIKE ?", "%reaction%", "%👏%", "%🎉%").Count(&audited)
	if audited != 0 {
		t.Fatalf("%d audit rows mention a reaction", audited)
	}
	// After the meeting: no reactions.
	f.endOccurrence(time.Hour)
	if st, _, _ := req(t, f.s, "POST", f.base+"/reactions", map[string]any{"emoji": "👍"}, f.bobC); st != 409 {
		t.Fatalf("reaction after the end %d", st)
	}
}

// Reactions and live changes reach the room's member sockets as ephemeral
// meeting_live frames; a member of another room gets nothing.
func TestMeetingLiveRealtimeFrames(t *testing.T) {
	f := newLiveFixture(t)
	f.s.useRealtime(RealtimeOptions{PollInterval: 50 * time.Millisecond, RevalidateInterval: 100 * time.Millisecond, Heartbeat: 5 * time.Second})
	server := httptest.NewServer(f.s)
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = f.s.DrainRealtime(ctx)
		server.Close()
	})
	outsider := addPerson(t, f.s, f.ownerC, f.cid, "outsider@example.com", "member")
	_ = outsider
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	bob := mustDialV2(t, ctx, server, f.cid, f.bobC)
	other := mustDialV2(t, ctx, server, f.cid, login(t, f.s, "outsider@example.com"))
	for _, c := range []*v2Client{bob, other} {
		c.send(map[string]any{"type": "subscribe", "inbox": true})
		c.waitFor(func(m map[string]any) bool { return m["type"] == "subscribed" && m["inbox"] == true }, 3*time.Second)
	}
	if st, _, _ := req(t, f.s, "POST", f.base+"/reactions", map[string]any{"emoji": "🎉"}, f.aliceC); st != 202 {
		t.Fatalf("reaction %d", st)
	}
	frame := bob.waitFor(func(m map[string]any) bool { return m["type"] == "meeting_live" && m["event"] == "reaction" }, 3*time.Second).body
	reaction := frame["reaction"].(map[string]any)
	if frame["conversationId"] != f.room || frame["occurrenceId"] != f.occurrence || reaction["emoji"] != "🎉" || reaction["userId"] != f.alice {
		t.Fatalf("reaction frame %v", frame)
	}
	f.say(f.aliceC, "a1", "Secret plan")
	chat := bob.waitFor(func(m map[string]any) bool { return m["type"] == "meeting_live" && m["event"] == "chat" }, 3*time.Second)
	if strings.Contains(chat.raw, "Secret plan") {
		t.Fatalf("chat frame carries content: %s", chat.raw)
	}
	time.Sleep(200 * time.Millisecond)
	for _, fr := range other.snapshot() {
		if fr.body["type"] == "meeting_live" {
			t.Fatalf("non-member got %v", fr.body)
		}
	}
}

// T040.04: meeting polls reuse the poll rules with a fixed audience (the
// occurrence's admitted attendees at creation) and post-meeting read access
// for that audience only.
func TestMeetingPollFixedAudience(t *testing.T) {
	f := newLiveFixture(t)
	// Only the host creates polls; options follow the shared poll rule.
	if st, b, _ := req(t, f.s, "POST", f.base+"/polls", map[string]any{"retryKey": "p", "question": "Lunch?", "options": []string{"Yes", "No"}}, f.aliceC); st != 403 || errorCode(b) != "meeting_host_only" {
		t.Fatalf("attendee creates poll %d %v", st, b)
	}
	if st, _, _ := req(t, f.s, "POST", f.base+"/polls", map[string]any{"retryKey": "p", "question": "Lunch?", "options": []string{"Yes"}}, f.ownerC); st != 400 && st != 422 {
		t.Fatalf("one option %d", st)
	}
	poll := financeOK(t, f.s, "POST", f.base+"/polls", map[string]any{"retryKey": "p1", "question": "Lunch?", "options": []string{"Pizza", "Salad"}}, f.ownerC)["poll"].(map[string]any)
	id := poll["id"].(string)
	// owner, Alice, Bob, Peer and the admitted guest.
	if poll["audience"] != float64(5) || poll["state"] != "open" || poll["myChoice"] != float64(-1) {
		t.Fatalf("poll %v", poll)
	}
	// Retrying the creation returns the same poll.
	if again := financeOK(t, f.s, "POST", f.base+"/polls", map[string]any{"retryKey": "p1", "question": "Lunch?", "options": []string{"Pizza", "Salad"}}, f.ownerC)["poll"].(map[string]any); again["id"] != id {
		t.Fatalf("retry made a new poll %v", again)
	}
	// A guest admitted after the poll was created is outside its audience.
	token, _ := f.issue(nil)
	lateC, late := f.redeem(token, "Late Larry")
	f.admit(f.guestID(late))
	if st, _, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/polls/"+id+"/vote", map[string]any{"choice": 0}, lateC); st != 404 {
		t.Fatalf("late guest votes %d", st)
	}
	if st, b, _ := guestReq(t, f.s, "GET", "/api/meeting-guest/live", nil, lateC); st != 200 || len(asList(b["polls"])) != 0 {
		t.Fatalf("late guest sees the poll %d %v", st, b)
	}
	// Votes: the guest and Alice; Alice changes her vote; a bad choice fails.
	if st, b, _ := guestReq(t, f.s, "POST", "/api/meeting-guest/polls/"+id+"/vote", map[string]any{"choice": 1}, f.guestC); st != 200 || b["poll"].(map[string]any)["myChoice"] != float64(1) {
		t.Fatalf("guest vote %d %v", st, b)
	}
	financeOK(t, f.s, "POST", f.base+"/polls/"+id+"/vote", map[string]any{"choice": 0}, f.aliceC)
	got := financeOK(t, f.s, "POST", f.base+"/polls/"+id+"/vote", map[string]any{"choice": 1}, f.aliceC)["poll"].(map[string]any)
	if got["votes"] != float64(2) || asList(got["counts"])[1] != float64(2) {
		t.Fatalf("tally %v", got)
	}
	if st, _, _ := req(t, f.s, "POST", f.base+"/polls/"+id+"/vote", map[string]any{"choice": 5}, f.bobC); st != 400 && st != 422 {
		t.Fatalf("bad choice %d", st)
	}
	if n := auditCount(t, f.s, f.cid, "connect_meeting_poll_voted"); n != 3 {
		t.Fatalf("vote audits %d", n)
	}
	// The vote audit never says what was chosen.
	var a Activity
	f.s.db.Where("company_id=? AND action=?", f.cid, "connect_meeting_poll_voted").First(&a)
	if strings.Contains(a.Detail, "choice") {
		t.Fatalf("vote audit reveals the choice: %s", a.Detail)
	}
	// The host sees the tally (it is in the audience); closing stops votes.
	financeOK(t, f.s, "POST", f.base+"/polls/"+id+"/close", map[string]any{}, f.ownerC)
	if st, b, _ := req(t, f.s, "POST", f.base+"/polls/"+id+"/vote", map[string]any{"choice": 0}, f.bobC); st != 409 || errorCode(b) != "poll_closed" {
		t.Fatalf("vote on a closed poll %d %v", st, b)
	}
	// After the meeting: the audience reads; a member added later does not;
	// guests read nothing at all.
	newcomer := addPerson(t, f.s, f.ownerC, f.cid, "newcomer@example.com", "member")
	var c Conversation
	f.s.db.First(&c, "id=?", f.room)
	f.s.db.Create(&ConversationMember{CompanyID: f.cid, ConversationID: f.room, UserID: newcomer, Role: "member", Active: true, HistoryFromSequence: 1, Epoch: 1})
	f.endOccurrence(time.Hour)
	if polls := asList(f.live(f.aliceC)["polls"]); len(polls) != 1 || polls[0].(map[string]any)["myChoice"] != float64(1) {
		t.Fatalf("audience after the meeting %v", polls)
	}
	if polls := asList(f.live(login(t, f.s, "newcomer@example.com"))["polls"]); len(polls) != 0 {
		t.Fatalf("newcomer sees the poll %v", polls)
	}
	if st, _ := f.guestLive(); st != 401 {
		t.Fatalf("guest after the meeting %d", st)
	}
}

// Migration 92 is mirrored byte for byte for Encore and declares every
// column the GORM models write; on PostgreSQL it runs down, up, down, up.
func TestMigration92MirrorsAndCoversModels(t *testing.T) {
	up, e := os.ReadFile("../migrations/92_connect_meeting_live.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	down, e := os.ReadFile("../migrations/92_connect_meeting_live.down.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"92_connect_meeting_live.up.sql", "92_connect_meeting_live.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	s, _ := testServer(t)
	for _, model := range []any{&ConnectMeetingChatMessage{}, &ConnectMeetingHand{}, &ConnectMeetingPoll{}, &ConnectMeetingPollVoter{}} {
		statement := &gorm.Statement{DB: s.db}
		if e := statement.Parse(model); e != nil {
			t.Fatal(e)
		}
		if !bytes.Contains(up, []byte("CREATE TABLE "+statement.Schema.Table+" (")) {
			t.Fatalf("table %s missing", statement.Schema.Table)
		}
		for _, field := range statement.Schema.Fields {
			if field.DBName != "" && !bytes.Contains(up, []byte("\n "+field.DBName+" ")) {
				t.Errorf("%s.%s is not created by migration 92", statement.Schema.Table, field.DBName)
			}
		}
	}
	if s.db.Dialector.Name() != "postgres" {
		return
	}
	for i, script := range []string{string(down), string(up), string(down), string(up)} {
		if e := s.db.Exec(script).Error; e != nil {
			t.Fatalf("migration 92 step %d: %v", i, e)
		}
	}
}

// The meeting reaction allowlist is the shared registry's.
func TestMeetingReactionsMatchSharedRegistry(t *testing.T) {
	raw, err := os.ReadFile("../../shared/communication/meetingLive.ts")
	if err != nil {
		t.Fatal(err)
	}
	start := bytes.Index(raw, []byte("MEETING_REACTIONS = ["))
	end := bytes.Index(raw[start:], []byte("] as const"))
	if start < 0 || end < 0 {
		t.Fatal("MEETING_REACTIONS not found")
	}
	block := string(raw[start : start+end])
	shared := []string{}
	for _, part := range strings.Split(block, "emoji: \"")[1:] {
		shared = append(shared, part[:strings.Index(part, "\"")])
	}
	if strings.Join(shared, ",") != strings.Join(meetingReactionEmoji, ",") {
		t.Fatalf("meeting reaction drift\nshared: %v\ngo:     %v", shared, meetingReactionEmoji)
	}
}

// meetingRetentionOf is the meeting chat retention of room c (T051 policy).
func meetingRetentionOf(t *testing.T, s *Server, c Conversation) time.Duration {
	t.Helper()
	d, e := s.meetingChatRetention(s.db, c)
	if e != nil {
		t.Fatal(e)
	}
	return d
}
