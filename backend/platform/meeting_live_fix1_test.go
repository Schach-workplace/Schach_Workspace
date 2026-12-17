package platform

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// T040 fix round 1: history windows fail closed, hands follow admission,
// frames follow the HTTP rule, retention reaches every room.

func (f *liveFixture) member(room, user, role string, active bool) {
	f.t.Helper()
	var c Conversation
	f.s.db.First(&c, "id=?", room)
	financeOK(f.t, f.s, "POST", f.root+"/conversations/"+room+"/members", map[string]any{"expectedVersion": c.Version, "userId": user, "role": role, "active": active}, f.ownerC)
}

// meetingIn creates a meeting starting in 5 minutes (so live) in room and
// returns its occurrence base path.
func (f *liveFixture) meetingIn(room string, invitees []string) string {
	f.t.Helper()
	m := f.create(f.ownerC, map[string]any{"conversationId": room, "inviteeIds": invitees, "localStart": wallIn(5*time.Minute, "UTC"), "durationMinutes": 30})
	return f.root + "/meetings/" + m["id"].(string) + "/occurrences/" + occurrencesOf(m)[0]["id"].(string)
}

func endAt(t *testing.T, s *Server, base string, ago time.Duration) {
	t.Helper()
	parts := strings.Split(base, "/")
	now := time.Now().UTC()
	if e := s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", parts[len(parts)-1]).Updates(map[string]any{"start_at": now.Add(-ago - time.Hour), "end_at": now.Add(-ago)}).Error; e != nil {
		t.Fatal(e)
	}
}

// QA-040-02 / review item 2: the post-meeting window is the CURRENT
// membership interval, by sequence and time, so an empty room, a rejoin and a
// from_join channel never show chat from before the reader joined. During
// the meeting a member who is not admitted (a viewer) reads nothing of it.
func TestMeetingChatHistoryWindowFailsClosed(t *testing.T) {
	f := newLiveFixture(t)
	// The fixture's group room has no messages at all.
	var c Conversation
	f.s.db.First(&c, "id=?", f.room)
	if c.NextSequence != 0 {
		t.Fatalf("the room is not empty: %d", c.NextSequence)
	}
	f.member(f.room, f.bob, "viewer", true)
	f.say(f.aliceC, "a1", "Before anyone left")
	f.guestSay(f.guestC, "g1", "Guest line")
	financeOK(t, f.s, "POST", f.base+"/hands/raise", map[string]any{}, f.aliceC)
	// A viewer during the meeting: no chat, hands or polls, and no writes.
	b := f.live(f.bobC)
	if b["admitted"] != false || len(asList(b["chat"])) != 0 || len(asList(b["hands"])) != 0 || len(asList(b["polls"])) != 0 || b["pollAfterMs"] != float64(meetingSlowPollMs) {
		t.Fatalf("viewer during the meeting %v", b)
	}
	if st, b := f.say(f.bobC, "b1", "hi"); st != 403 || errorCode(b) != "meeting_not_admitted" {
		t.Fatalf("viewer writes %d %v", st, b)
	}
	f.endOccurrence(time.Hour)
	// After it: the viewer's first membership with full history reads all.
	b = f.live(f.bobC)
	if strings.Join(chatBodies(b), "|") != "Before anyone left|Guest line" || b["pollAfterMs"] != float64(0) {
		t.Fatalf("viewer after the meeting %v", b)
	}
	// Peer is removed and re-added in the EMPTY room: its new interval starts
	// after the meeting, so it reads nothing (sequence floor 1 would show all).
	f.member(f.room, f.peer, "member", false)
	time.Sleep(5 * time.Millisecond)
	f.member(f.room, f.peer, "member", true)
	var row ConversationMember
	f.s.db.First(&row, "conversation_id=? AND user_id=?", f.room, f.peer)
	if row.HistoryFromSequence != 1 {
		t.Fatalf("expected the empty-room floor 1, got %d", row.HistoryFromSequence)
	}
	if got := chatBodies(f.live(f.peerC)); len(got) != 0 {
		t.Fatalf("rejoined member reads chat from before its rejoin: %v", got)
	}
	// An EMPTY public from_join channel: a later joiner and a rejoiner read
	// nothing from before they joined; the members who were there read all.
	ch := createRoom(t, f.s, f.ownerC, f.cid, map[string]any{"title": "Open floor", "kind": "channel", "public": true, "historyVisibility": "from_join", "participantIds": []string{f.owner, f.alice}})
	base := f.meetingIn(ch, []string{f.alice})
	financeOK(t, f.s, "POST", base+"/chat", map[string]any{"clientMessageId": "o1", "body": "Channel meeting line"}, f.ownerC)
	if st, b, _ := req(t, f.s, "GET", base+"/live", nil, f.peerC); st != 404 {
		t.Fatalf("non-member of a from_join channel %d %v", st, b)
	}
	endAt(t, f.s, base, time.Hour)
	time.Sleep(5 * time.Millisecond)
	financeOK(t, f.s, "POST", f.root+"/conversations/"+ch+"/join", map[string]any{}, f.peerC)
	if got := chatBodies(financeOK(t, f.s, "GET", base+"/live", nil, f.peerC)); len(got) != 0 {
		t.Fatalf("later joiner of an empty from_join channel reads %v", got)
	}
	if got := chatBodies(financeOK(t, f.s, "GET", base+"/live", nil, f.aliceC)); len(got) != 1 {
		t.Fatalf("from_join member who was there %v", got)
	}
	financeOK(t, f.s, "POST", f.root+"/conversations/"+ch+"/leave", map[string]any{}, f.aliceC)
	time.Sleep(5 * time.Millisecond)
	financeOK(t, f.s, "POST", f.root+"/conversations/"+ch+"/join", map[string]any{}, f.aliceC)
	if got := chatBodies(financeOK(t, f.s, "GET", base+"/live", nil, f.aliceC)); len(got) != 0 {
		t.Fatalf("rejoiner of a from_join channel reads %v", got)
	}
	if got := chatBodies(financeOK(t, f.s, "GET", base+"/live", nil, f.ownerC)); len(got) != 1 {
		t.Fatalf("channel owner %v", got)
	}
}

// Before the meeting the view asks clients to poll slowly.
func TestMeetingLiveUpcomingPollsSlowly(t *testing.T) {
	f := newLiveFixture(t)
	other := f.create(f.ownerC, map[string]any{"localStart": wallIn(3*time.Hour, "UTC"), "durationMinutes": 30})
	b := financeOK(t, f.s, "GET", f.root+"/meetings/"+other["id"].(string)+"/occurrences/"+occurrencesOf(other)[0]["id"].(string)+"/live", nil, f.aliceC)
	if b["state"] != "upcoming" || b["pollAfterMs"] != float64(meetingSlowPollMs) || len(asList(b["chat"])) != 0 {
		t.Fatalf("upcoming view %v", b)
	}
}

// Review item 3: a hand is lowered (audited, by the system) when its person
// leaves, is removed or loses admission; the host's queue never shows it.
func TestMeetingHandsFollowAdmission(t *testing.T) {
	f := newLiveFixture(t)
	for _, c := range []*http.Cookie{f.aliceC, f.bobC, f.peerC} {
		financeOK(t, f.s, "POST", f.base+"/hands/raise", map[string]any{}, c)
	}
	guestReq(t, f.s, "POST", "/api/meeting-guest/hands/raise", map[string]any{}, f.guestC)
	if n := len(asList(f.live(f.ownerC)["hands"])); n != 4 {
		t.Fatalf("queue %d", n)
	}
	systemLowered := func() int64 {
		var n int64
		f.s.db.Model(&Activity{}).Where("company_id=? AND action=? AND user_id LIKE ?", f.cid, "connect_meeting_hand_lowered", "system:%").Count(&n)
		return n
	}
	raised := func(key string) bool {
		var h ConnectMeetingHand
		f.s.db.First(&h, "occurrence_id=? AND participant_key=?", f.occurrence, key)
		return h.Raised
	}
	// The guest leaves: its hand is lowered in the same commit.
	guestReq(t, f.s, "POST", "/api/meeting-guest/leave", map[string]any{}, f.guestC)
	if raised("g:"+f.guest) || systemLowered() != 1 {
		t.Fatalf("guest hand after leaving: raised=%v audits=%d", raised("g:"+f.guest), systemLowered())
	}
	// Bob is removed from the room: the host's queue drops him at once; the
	// sweep job lowers the hand and audits it.
	f.member(f.room, f.bob, "member", false)
	if names := handNames(f.live(f.ownerC)); len(names) != 2 {
		t.Fatalf("queue after Bob was removed %v", names)
	}
	if n, e := f.s.RunMeetingHandSweep(t.Context()); e != nil || n != 1 || raised("m:"+f.bob) {
		t.Fatalf("sweep %d %v", n, e)
	}
	// Peer becomes a viewer: lowered by the next live write.
	f.member(f.room, f.peer, "viewer", true)
	f.say(f.ownerC, "o1", "Next")
	if raised("m:"+f.peer) || systemLowered() != 3 {
		t.Fatalf("viewer hand: raised=%v audits=%d", raised("m:"+f.peer), systemLowered())
	}
	var a Activity
	f.s.db.Where("company_id=? AND action=? AND user_id=?", f.cid, "connect_meeting_hand_lowered", "system:not_admitted").First(&a)
	if !strings.HasPrefix(a.TaskID, "connect:meeting:") || !strings.Contains(a.Detail, `"reason":"not_admitted"`) {
		t.Fatalf("system lowering audit %+v", a)
	}
	// After the meeting the sweep lowers what is left (Alice).
	f.endOccurrence(time.Hour)
	if n, e := f.s.RunMeetingHandSweep(t.Context()); e != nil || n != 1 || raised("m:"+f.alice) {
		t.Fatalf("sweep after the end %d %v", n, e)
	}
	if n, _ := f.s.RunMeetingHandSweep(t.Context()); n != 0 {
		t.Fatalf("second sweep %d", n)
	}
}

// The socket batch rule equals the HTTP rule (meetingMemberAdmitted) for
// every member, across viewers, announcement channels and archiving.
func TestMeetingAdmissionBatchMatchesScope(t *testing.T) {
	f := newLiveFixture(t)
	users := []string{f.owner, f.alice, f.bob, f.peer}
	compare := func(step string) {
		t.Helper()
		var c Conversation
		var m ConnectMeeting
		var o ConnectMeetingOccurrence
		f.s.db.First(&c, "id=?", f.room)
		f.s.db.First(&m, "id=?", f.meeting)
		f.s.db.First(&o, "id=?", f.occurrence)
		gates, e := meetingAdmittedMembers(f.s.db, c, m, o, users)
		if e != nil {
			t.Fatal(e)
		}
		for _, u := range users {
			want := false
			if a, e := conversationAccess(f.s.db, u, f.cid, f.room); e == nil {
				if want, e = meetingMemberAdmitted(f.s.db, a, m, o); e != nil {
					t.Fatal(e)
				}
			}
			if got := gates[u].Admitted; got != want {
				t.Errorf("%s: %s batch=%v scope=%v", step, u, got, want)
			}
		}
	}
	compare("baseline")
	f.member(f.room, f.bob, "viewer", true)
	compare("room viewer")
	f.s.db.Model(&Membership{}).Where("company_id=? AND user_id=?", f.cid, f.peer).Update("role", "viewer")
	compare("company viewer")
	f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.room, f.alice).Update("role", "moderator")
	f.s.db.Model(&Conversation{}).Where("id=?", f.room).Update("posting_policy", postingAnnouncement)
	compare("announcement")
	f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.room, f.alice).Update("role", "member")
	compare("announcement reader")
	f.s.db.Model(&Conversation{}).Where("id=?", f.room).Updates(map[string]any{"posting_policy": "open", "archived": true})
	compare("archived")
}

// Review items 4 and 9: frames reach only admitted members (no viewer), and
// a retry or no-op sends no frame.
func TestMeetingLiveFramesFollowTheHTTPRule(t *testing.T) {
	f := newLiveFixture(t)
	f.member(f.room, f.peer, "viewer", true)
	f.s.useRealtime(RealtimeOptions{PollInterval: 50 * time.Millisecond, RevalidateInterval: 100 * time.Millisecond, Heartbeat: 5 * time.Second})
	server := httptest.NewServer(f.s)
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = f.s.DrainRealtime(ctx)
		server.Close()
	})
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	bob := mustDialV2(t, ctx, server, f.cid, f.bobC)
	viewer := mustDialV2(t, ctx, server, f.cid, f.peerC)
	for _, c := range []*v2Client{bob, viewer} {
		c.send(map[string]any{"type": "subscribe", "inbox": true})
		c.waitFor(func(m map[string]any) bool { return m["type"] == "subscribed" && m["inbox"] == true }, 3*time.Second)
	}
	count := func(c *v2Client, event string) int {
		n := 0
		for _, fr := range c.snapshot() {
			if fr.body["type"] == "meeting_live" && fr.body["event"] == event {
				n++
			}
		}
		return n
	}
	if st, _, _ := req(t, f.s, "POST", f.base+"/reactions", map[string]any{"emoji": "🎉"}, f.aliceC); st != 202 {
		t.Fatalf("reaction %d", st)
	}
	f.say(f.aliceC, "a1", "Once")
	financeOK(t, f.s, "POST", f.base+"/hands/raise", map[string]any{}, f.aliceC)
	bob.waitFor(func(m map[string]any) bool { return m["type"] == "meeting_live" && m["event"] == "hands" }, 3*time.Second)
	// Retries and no-ops: the same chat line, a raised hand raised again,
	// lowering a hand that is not raised.
	f.say(f.aliceC, "a1", "Once")
	financeOK(t, f.s, "POST", f.base+"/hands/raise", map[string]any{}, f.aliceC)
	financeOK(t, f.s, "POST", f.base+"/hands/lower", map[string]any{}, f.bobC)
	time.Sleep(400 * time.Millisecond)
	if count(bob, "reaction") != 1 || count(bob, "chat") != 1 || count(bob, "hands") != 1 {
		t.Fatalf("frames for no-ops: reaction=%d chat=%d hands=%d", count(bob, "reaction"), count(bob, "chat"), count(bob, "hands"))
	}
	for _, fr := range viewer.snapshot() {
		if fr.body["type"] == "meeting_live" {
			t.Fatalf("a viewer got a live frame %v", fr.body)
		}
	}
}

// Moderation: a host removes a chat line; it disappears from every view,
// clients holding it get its seq in "removed", the audit keeps no text.
func TestMeetingChatHostRemovesLine(t *testing.T) {
	f := newLiveFixture(t)
	_, b := f.guestSay(f.guestC, "g1", "Off-topic spam")
	line := b["message"].(map[string]any)
	f.say(f.aliceC, "a1", "Real point")
	cursor := int64(f.live(f.bobC)["chatCursor"].(float64))
	if st, b, _ := req(t, f.s, "POST", f.base+"/chat/"+line["id"].(string)+"/remove", map[string]any{}, f.aliceC); st != 403 || errorCode(b) != "meeting_host_only" {
		t.Fatalf("attendee removes %d %v", st, b)
	}
	financeOK(t, f.s, "POST", f.base+"/chat/"+line["id"].(string)+"/remove", map[string]any{}, f.ownerC)
	financeOK(t, f.s, "POST", f.base+"/chat/"+line["id"].(string)+"/remove", map[string]any{}, f.ownerC)
	if got := chatBodies(f.live(f.bobC)); len(got) != 1 || got[0] != "Real point" {
		t.Fatalf("after removal %v", got)
	}
	if _, g := f.guestLive(); len(asList(g["chat"])) != 1 {
		t.Fatalf("guest view after removal %v", g["chat"])
	}
	page := financeOK(t, f.s, "GET", f.base+"/live?chatAfter="+itoa(cursor), nil, f.bobC)
	if removed := asList(page["removed"]); len(removed) != 1 || removed[0] != line["seq"] {
		t.Fatalf("removed list %v", page["removed"])
	}
	var row ConnectMeetingChatMessage
	f.s.db.First(&row, "id=?", line["id"])
	if row.Body != "" || row.AuthorName != "" || !row.ContentPurged {
		t.Fatalf("removed row keeps content %+v", row)
	}
	if n := auditCount(t, f.s, f.cid, "connect_meeting_chat_removed"); n != 1 {
		t.Fatalf("removal audits %d", n)
	}
	var a Activity
	f.s.db.Where("company_id=? AND action=?", f.cid, "connect_meeting_chat_removed").First(&a)
	if strings.Contains(a.Detail, "spam") {
		t.Fatalf("removal audit keeps the text %s", a.Detail)
	}
	if st, _, _ := req(t, f.s, "POST", f.base+"/chat/nope/remove", map[string]any{}, f.ownerC); st != 404 {
		t.Fatalf("unknown line %d", st)
	}
}

// Review items 1 and 6: the retention job pages through rooms with EXPIRED
// content only, so more rooms with recent content than one page never starve
// it; it clears guest names and request hashes and deletes old hand rows.
func TestMeetingChatRetentionReachesEveryRoom(t *testing.T) {
	f := newLiveFixture(t)
	// T051: the retention job pages through rooms two at a time.
	f.s.retentionBounds = &retentionBounds{rooms: 2, batch: 100, items: 500, pages: 50}
	var c Conversation
	f.s.db.First(&c, "id=?", f.room)
	past := time.Now().UTC().Add(-meetingRetentionOf(t, f.s, c) - time.Hour)
	// Three rooms with recent meeting chat only (more than one page).
	for i := 0; i < 3; i++ {
		room := newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.alice}, "group")
		financeOK(t, f.s, "POST", f.meetingIn(room, []string{f.alice})+"/chat", map[string]any{"clientMessageId": "recent", "body": "Recent line"}, f.aliceC)
	}
	// Three rooms with expired content (more than one page): the fixture's
	// room (a guest line and a hand) and two more.
	f.guestSay(f.guestC, "g-old", "Old guest line")
	f.say(f.aliceC, "a-new", "New line")
	financeOK(t, f.s, "POST", f.base+"/hands/raise", map[string]any{}, f.bobC)
	f.s.db.Model(&ConnectMeetingChatMessage{}).Where("client_message_id=?", "g-old").Update("created_at", past)
	f.s.db.Model(&ConnectMeetingHand{}).Where("occurrence_id=?", f.occurrence).Update("raised_at", past)
	for i := 0; i < 2; i++ {
		room := newConversation(t, f.s, f.ownerC, f.cid, []string{f.owner, f.alice}, "group")
		financeOK(t, f.s, "POST", f.meetingIn(room, []string{f.alice})+"/chat", map[string]any{"clientMessageId": "expired", "body": "Expired line"}, f.aliceC)
	}
	f.s.db.Model(&ConnectMeetingChatMessage{}).Where("client_message_id=?", "expired").Update("created_at", past)
	n, e := f.s.RunRetention(t.Context(), time.Now())
	if e != nil || n != 4 {
		t.Fatalf("retention %d %v (want 3 lines and 1 hand row)", n, e)
	}
	var left int64
	f.s.db.Model(&ConnectMeetingChatMessage{}).Where("content_purged=? AND (client_message_id=? OR client_message_id=?)", false, "expired", "g-old").Count(&left)
	if left != 0 {
		t.Fatalf("%d expired lines left", left)
	}
	var recent int64
	f.s.db.Model(&ConnectMeetingChatMessage{}).Where("content_purged=?", false).Count(&recent)
	if recent != 4 {
		t.Fatalf("recent lines kept %d", recent)
	}
	var old ConnectMeetingChatMessage
	f.s.db.First(&old, "client_message_id=?", "g-old")
	if old.Body != "" || old.AuthorName != "" || old.RequestHash != "" {
		t.Fatalf("purged guest line keeps %+v", old)
	}
	var hands int64
	f.s.db.Model(&ConnectMeetingHand{}).Where("occurrence_id=?", f.occurrence).Count(&hands)
	if hands != 0 {
		t.Fatal("old hand row kept")
	}
	if n, _ := f.s.RunRetention(t.Context(), time.Now()); n != 0 {
		t.Fatalf("second run %d", n)
	}
}
