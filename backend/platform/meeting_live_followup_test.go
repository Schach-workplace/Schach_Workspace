package platform

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

// T040 follow-up: a full -> from_join switch keeps the meeting chat a member
// could already read; ended or denied guests' hands leave every queue at once
// (frame after the commit); the hand sweep survives a broken occurrence.

// liveSocket opens a v2 socket for c (inbox subscription) on f's server.
func (f *liveFixture) liveSocket(c *http.Cookie) *v2Client {
	f.t.Helper()
	f.s.useRealtime(RealtimeOptions{PollInterval: 50 * time.Millisecond, RevalidateInterval: 100 * time.Millisecond, Heartbeat: 5 * time.Second})
	server := httptest.NewServer(f.s)
	f.t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = f.s.DrainRealtime(ctx)
		server.Close()
	})
	ctx, cancel := context.WithTimeout(f.t.Context(), 20*time.Second)
	f.t.Cleanup(cancel)
	client := mustDialV2(f.t, ctx, server, f.cid, c)
	client.send(map[string]any{"type": "subscribe", "inbox": true})
	client.waitFor(func(m map[string]any) bool { return m["type"] == "subscribed" && m["inbox"] == true }, 3*time.Second)
	return client
}

func handFrames(c *v2Client) int {
	n := 0
	for _, fr := range c.snapshot() {
		if fr.body["type"] == "meeting_live" && fr.body["event"] == "hands" {
			n++
		}
	}
	return n
}

// waitHandFrames waits until c has received at least want hands frames.
func waitHandFrames(t *testing.T, c *v2Client, want int, step string) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for handFrames(c) < want {
		if time.Now().After(deadline) {
			t.Fatalf("%s: %d hands frames, want %d", step, handFrames(c), want)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// Item 1 / T002.01: switching a channel from full history to from_join never
// revokes meeting chat its members could already read; people who join (or
// rejoin) after the switch read only what follows their join.
func TestMeetingChatKeepsHistoryGrantedBeforeFromJoin(t *testing.T) {
	f := newLiveFixture(t)
	ch := createRoom(t, f.s, f.ownerC, f.cid, map[string]any{"title": "Wide floor", "kind": "channel", "public": true, "historyVisibility": "full", "participantIds": []string{f.owner, f.alice}})
	base := f.meetingIn(ch, []string{f.alice})
	financeOK(t, f.s, "POST", base+"/chat", map[string]any{"clientMessageId": "w1", "body": "Said under full history"}, f.ownerC)
	endAt(t, f.s, base, time.Hour)
	reads := func(c *http.Cookie) int {
		t.Helper()
		return len(chatBodies(financeOK(t, f.s, "GET", base+"/live", nil, c)))
	}
	// Peer joins after the meeting while history is full: it reads the line.
	time.Sleep(5 * time.Millisecond)
	financeOK(t, f.s, "POST", f.root+"/conversations/"+ch+"/join", map[string]any{}, f.peerC)
	if n := reads(f.peerC); n != 1 {
		t.Fatalf("full-history joiner reads %d", n)
	}
	var c Conversation
	f.s.db.First(&c, "id=?", ch)
	financeOK(t, f.s, "PATCH", f.root+"/conversations/"+ch, map[string]any{"expectedVersion": c.Version, "historyVisibility": "from_join"}, f.ownerC)
	// The switch keeps what the members could already read.
	for name, cookie := range map[string]*http.Cookie{"peer": f.peerC, "alice": f.aliceC, "owner": f.ownerC} {
		if n := reads(cookie); n != 1 {
			t.Fatalf("%s lost meeting chat on the switch: %d", name, n)
		}
	}
	// Bob joins after the switch (the room has no messages, so his floor is
	// also 1): the switch happened before his join, so he reads nothing.
	time.Sleep(5 * time.Millisecond)
	financeOK(t, f.s, "POST", f.root+"/conversations/"+ch+"/join", map[string]any{}, f.bobC)
	var bob ConversationMember
	f.s.db.First(&bob, "conversation_id=? AND user_id=?", ch, f.bob)
	if bob.HistoryFromSequence != 1 {
		t.Fatalf("expected the empty-room floor 1, got %d", bob.HistoryFromSequence)
	}
	if n := reads(f.bobC); n != 0 {
		t.Fatalf("joiner after the switch reads %d", n)
	}
	// Alice leaves and rejoins after the switch: her new interval reads nothing.
	financeOK(t, f.s, "POST", f.root+"/conversations/"+ch+"/leave", map[string]any{}, f.aliceC)
	time.Sleep(5 * time.Millisecond)
	financeOK(t, f.s, "POST", f.root+"/conversations/"+ch+"/join", map[string]any{}, f.aliceC)
	if n := reads(f.aliceC); n != 0 {
		t.Fatalf("rejoiner after the switch reads %d", n)
	}
	if n := reads(f.peerC); n != 1 {
		t.Fatalf("peer after the others moved: %d", n)
	}
}

// Item 3: revoking a link removes its guests and lowers their hands in one
// commit; the admitted members' sockets get the hands frame after it.
func TestMeetingLinkRevocationSendsHandsFrame(t *testing.T) {
	f := newLiveFixture(t)
	alice := f.liveSocket(f.aliceC)
	guestReq(t, f.s, "POST", "/api/meeting-guest/hands/raise", map[string]any{}, f.guestC)
	waitHandFrames(t, alice, 1, "raise")
	var g ConnectMeetingGuest
	f.s.db.First(&g, "id=?", f.guest)
	financeOK(t, f.s, "POST", f.linksPath()+"/"+g.LinkID+"/revoke", map[string]any{}, f.ownerC)
	waitHandFrames(t, alice, 2, "link revoked")
	if names := handNames(f.live(f.aliceC)); len(names) != 0 {
		t.Fatalf("queue after the link was revoked %v", names)
	}
}

// Items 3 and 4: a guest still admitted but denied (the organizer can no
// longer host) does not count in the queue or the sweep; the revocation job
// that ends the guest's media grant wakes the members' sockets.
func TestMeetingGuestHandStaleWhenHostUnavailable(t *testing.T) {
	f := newLiveFixture(t)
	gC, gid, _, _ := f.admittedWithGrant("Gail")
	guestReq(t, f.s, "POST", "/api/meeting-guest/hands/raise", map[string]any{}, gC)
	guestReq(t, f.s, "POST", "/api/meeting-guest/hands/raise", map[string]any{}, f.guestC)
	financeOK(t, f.s, "POST", f.base+"/hands/raise", map[string]any{}, f.aliceC)
	if names := handNames(f.live(f.aliceC)); len(names) != 3 {
		t.Fatalf("queue %v", names)
	}
	alice := f.liveSocket(f.aliceC)
	// The organizer becomes a room viewer: T037 denies every guest
	// (host_unavailable) though their rows are still admitted.
	f.s.db.Model(&ConversationMember{}).Where("conversation_id=? AND user_id=?", f.room, f.owner).Update("role", "viewer")
	if names := handNames(f.live(f.aliceC)); len(names) != 1 {
		t.Fatalf("queue with the host unavailable %v", names)
	}
	before := handFrames(alice)
	if n, e := f.s.RunMeetingGuestRevocations(t.Context()); e != nil || n < 1 {
		t.Fatalf("revocation job %d %v", n, e)
	}
	waitHandFrames(t, alice, before+1, "revocation job")
	// The job ended Gail for good (T037 fix 2), which lowered her hand in the
	// same commit; the other guest, not due for the job's sweep yet, is left
	// for the hand sweep.
	raised := func(guest string) bool {
		var h ConnectMeetingHand
		if e := f.s.db.First(&h, "occurrence_id=? AND participant_key=?", f.occurrence, "g:"+guest).Error; e != nil {
			t.Fatal(e)
		}
		return h.Raised
	}
	if raised(gid) || !raised(f.guest) {
		t.Fatalf("hands after the job: Gail %v, other %v", raised(gid), raised(f.guest))
	}
	if n, e := f.s.RunMeetingHandSweep(t.Context()); e != nil || n != 1 {
		t.Fatalf("sweep %d %v", n, e)
	}
	if raised(f.guest) {
		t.Fatalf("denied guest's hand still raised")
	}
	var mine ConnectMeetingHand
	f.s.db.First(&mine, "occurrence_id=? AND participant_key=?", f.occurrence, "m:"+f.alice)
	if !mine.Raised {
		t.Fatalf("the sweep lowered an admitted member's hand")
	}
}

// Item 6: an occurrence the sweep cannot process is logged and skipped; the
// others are still swept.
func TestMeetingHandSweepSkipsABrokenOccurrence(t *testing.T) {
	f := newLiveFixture(t)
	other := f.meetingIn(f.room, []string{f.alice})
	financeOK(t, f.s, "POST", f.base+"/hands/raise", map[string]any{}, f.aliceC)
	financeOK(t, f.s, "POST", other+"/hands/raise", map[string]any{}, f.aliceC)
	f.endOccurrence(time.Hour)
	endAt(t, f.s, other, time.Hour)
	ids := []string{f.occurrence, other[strings.LastIndex(other, "/")+1:]}
	if ids[1] < ids[0] {
		ids[0], ids[1] = ids[1], ids[0]
	}
	// The occurrence swept first fails.
	saved := meetingHandSweepStep
	t.Cleanup(func() { meetingHandSweepStep = saved })
	meetingHandSweepStep = func(tx *gorm.DB, c Conversation, m ConnectMeeting, o ConnectMeetingOccurrence, now time.Time) (int, error) {
		if o.ID == ids[0] {
			return 0, errors.New("broken occurrence")
		}
		return saved(tx, c, m, o, now)
	}
	if n, e := f.s.RunMeetingHandSweep(t.Context()); e != nil || n != 1 {
		t.Fatalf("sweep %d %v", n, e)
	}
	raised := func(occurrence string) bool {
		var h ConnectMeetingHand
		f.s.db.First(&h, "occurrence_id=? AND participant_key=?", occurrence, "m:"+f.alice)
		return h.Raised
	}
	if !raised(ids[0]) || raised(ids[1]) {
		t.Fatalf("broken occurrence raised=%v, next occurrence raised=%v", raised(ids[0]), raised(ids[1]))
	}
}
