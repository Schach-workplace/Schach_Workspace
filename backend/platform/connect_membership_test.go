package platform

import (
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"
)

// T020: join/leave, invitations and public bans.

type membershipFixture struct {
	t                  *testing.T
	s                  *Server
	cid                string
	founder, owner, bo string // founder (leadership), channel owner, Bob
	founderC, ownerC   *http.Cookie
	bobC, carolC       *http.Cookie
	carol              string
}

// newMembershipFixture: the founder (company leadership), Olivia (a plain
// company member who will own rooms), Bob and Carol.
func newMembershipFixture(t *testing.T) *membershipFixture {
	t.Helper()
	s, _ := testServer(t)
	f := &membershipFixture{t: t, s: s}
	f.founderC = login(t, s, "founder@example.com")
	f.cid = firstCompany(t, s, f.founderC)
	f.founder = me(t, s, f.founderC)
	f.owner = addPerson(t, s, f.founderC, f.cid, "olivia@example.com", "member")
	f.bo = addPerson(t, s, f.founderC, f.cid, "bob@example.com", "member")
	f.carol = addPerson(t, s, f.founderC, f.cid, "carol@example.com", "member")
	f.ownerC, f.bobC, f.carolC = login(t, s, "olivia@example.com"), login(t, s, "bob@example.com"), login(t, s, "carol@example.com")
	return f
}

func (f *membershipFixture) root() string { return "/api/companies/" + f.cid }

func (f *membershipFixture) room(body map[string]any) string {
	f.t.Helper()
	return financeOK(f.t, f.s, "POST", f.root()+"/conversations", body, f.ownerC)["id"].(string)
}

func (f *membershipFixture) publicChannel(visibility string) string {
	return f.room(map[string]any{"title": "Town square", "kind": "channel", "public": true, "historyVisibility": visibility, "participantIds": []string{f.owner}})
}

func (f *membershipFixture) post(c *http.Cookie, room, key string) string {
	f.t.Helper()
	return sendMessage(f.t, f.s, c, f.cid, room, key, "Message "+key)["id"].(string)
}

// visible returns the message IDs c can read in room, or nil with the status.
func (f *membershipFixture) visible(c *http.Cookie, room string) (int, map[string]bool) {
	f.t.Helper()
	st, b, _ := req(f.t, f.s, "GET", f.root()+"/conversations/"+room+"/messages", nil, c)
	if st != 200 {
		return st, nil
	}
	out := map[string]bool{}
	rows, _ := b["messages"].([]any)
	for _, row := range rows {
		out[row.(map[string]any)["id"].(string)] = true
	}
	return st, out
}

func (f *membershipFixture) member(room, uid string) ConversationMember {
	f.t.Helper()
	var m ConversationMember
	f.s.db.Where("company_id = ? AND conversation_id = ? AND user_id = ?", f.cid, room, uid).Limit(1).Find(&m)
	return m
}

func (f *membershipFixture) expect(st int, want int, w string, what string) {
	f.t.Helper()
	if st != want {
		f.t.Fatalf("%s: %d, want %d: %s", what, st, want, w)
	}
}

func (f *membershipFixture) do(method, path string, body any, c *http.Cookie) (int, map[string]any, string) {
	f.t.Helper()
	st, b, w := req(f.t, f.s, method, path, body, c)
	return st, b, w.Body.String()
}

// T020.01 and T002.01: from_join gives a new floor at every join; a
// non-member reads nothing and must join before posting.
func TestFromJoinChannelNewHistoryFloorOnJoinAndRejoin(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.publicChannel(historyFromJoin)
	before := f.post(f.ownerC, room, "before")
	st, seen := f.visible(f.bobC, room)
	if st != 200 || len(seen) != 0 {
		t.Fatalf("non-member of a from_join channel reads %d %v", st, seen)
	}
	st, _, w := f.do("POST", f.root()+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": "early", "body": "hi"}, f.bobC)
	f.expect(st, 403, w, "non-member post")
	st, b, w := f.do("GET", f.root()+"/conversations/"+room, nil, f.bobC)
	f.expect(st, 200, w, "details")
	perms := b["permissions"].(map[string]any)
	if perms["join"] != true || perms["joined"] != false || perms["leave"] != false {
		t.Fatalf("non-member permissions %v", perms)
	}
	st, b, w = f.do("POST", f.root()+"/conversations/"+room+"/join", map[string]any{}, f.bobC)
	f.expect(st, 200, w, "join")
	if b["joined"] != true {
		t.Fatalf("join answer %v", b)
	}
	first := f.member(room, f.bo)
	if !first.Active || first.Epoch != 1 || first.HistoryFromSequence != 2 {
		t.Fatalf("first join row %+v", first)
	}
	during := f.post(f.ownerC, room, "during")
	_, seen = f.visible(f.bobC, room)
	if seen[before] || !seen[during] {
		t.Fatalf("after join %v (before %s during %s)", seen, before, during)
	}
	f.post(f.bobC, room, "bob-says")
	st, b, w = f.do("POST", f.root()+"/conversations/"+room+"/leave", map[string]any{}, f.bobC)
	f.expect(st, 200, w, "leave")
	if b["left"] != true {
		t.Fatalf("leave answer %v", b)
	}
	gone := f.post(f.ownerC, room, "while-gone")
	_, seen = f.visible(f.bobC, room)
	if len(seen) != 0 {
		t.Fatalf("a from_join channel stays readable after leave: %v", seen)
	}
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/join", map[string]any{}, f.bobC)
	after := f.post(f.ownerC, room, "after")
	_, seen = f.visible(f.bobC, room)
	if seen[during] || seen[gone] || !seen[after] {
		t.Fatalf("rejoin floor %v", seen)
	}
	second := f.member(room, f.bo)
	if second.Epoch != 2 || second.HistoryFromSequence <= first.HistoryFromSequence {
		t.Fatalf("rejoin row %+v after %+v", second, first)
	}
	if got := len(connectAudits(t, f.s, f.cid, "connect_room_joined")); got != 2 {
		t.Fatalf("join audits %d", got)
	}
	left := connectAudits(t, f.s, f.cid, "connect_room_left")
	if len(left) != 1 || left[0]["actor"] != f.bo {
		t.Fatalf("leave audits %v", left)
	}
}

// Acceptance: "public unfollow preserves read policy". Leaving a full public
// channel keeps the read position and the channel stays readable, but no
// event is delivered and posting needs a rejoin. A rejoin reads everything.
func TestPublicUnfollowPreservesReadPolicy(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.publicChannel(historyFull)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/join", map[string]any{}, f.bobC)
	old := f.post(f.ownerC, room, "old")
	var c Conversation
	f.s.db.First(&c, "id = ?", room)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/read", map[string]any{"sequence": c.NextSequence}, f.bobC)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/leave", map[string]any{}, f.bobC)
	row := f.member(room, f.bo)
	if row.Active || row.LeftAt == "" || row.ReadSequence != c.NextSequence {
		t.Fatalf("unfollow row %+v (head %d)", row, c.NextSequence)
	}
	fresh := f.post(f.ownerC, room, "fresh")
	_, seen := f.visible(f.bobC, room)
	if !seen[old] || !seen[fresh] {
		t.Fatalf("full public channel unreadable after unfollow: %v", seen)
	}
	var event CommunicationEvent
	f.s.db.Where("conversation_id = ? AND message_id = ?", room, fresh).First(&event)
	var bob, carol int64
	f.s.db.Model(&CommunicationAudience{}).Where("event_id = ? AND user_id = ?", event.ID, f.bo).Count(&bob)
	f.s.db.Model(&CommunicationAudience{}).Where("event_id = ? AND user_id = ?", event.ID, f.carol).Count(&carol)
	if bob != 0 || carol != 1 {
		t.Fatalf("delivery after unfollow: bob %d (want 0), never-follower carol %d (want 1)", bob, carol)
	}
	st, _, w := f.do("POST", f.root()+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": "x", "body": "hi"}, f.bobC)
	f.expect(st, 403, w, "post after unfollow")
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/join", map[string]any{}, f.bobC)
	row = f.member(room, f.bo)
	if !row.Active || row.HistoryFromSequence != 1 || row.ReadSequence != c.NextSequence || row.Epoch != 2 {
		t.Fatalf("rejoin of a full channel %+v", row)
	}
	f.post(f.bobC, room, "back")
}

// unreadIn returns the unread count of room in c's attention summary.
func (f *membershipFixture) unreadIn(c *http.Cookie, room string) int {
	f.t.Helper()
	b := financeOK(f.t, f.s, "GET", f.root()+"/communication/attention?conversationIds="+room, nil, c)
	for _, raw := range b["conversations"].([]any) {
		row := raw.(map[string]any)
		if row["conversationId"] == room {
			return int(row["unread"].(float64))
		}
	}
	return 0
}

// Leaving a full public channel stops the badge, the inbox and push: the
// channel stays readable on demand, but new messages are not unread.
// (Push is probed per device by the revocation matrix row public_leave.)
func TestPublicLeaveStopsUnreadAndInbox(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.publicChannel(historyFull)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/join", map[string]any{}, f.bobC)
	first := f.post(f.ownerC, room, "while-following")
	if got := f.unreadIn(f.bobC, room); got != 1 {
		t.Fatalf("follower unread %d, want 1", got)
	}
	// Carol never joined: the legacy implicit reader keeps her badge.
	if got := f.unreadIn(f.carolC, room); got != 1 {
		t.Fatalf("implicit reader unread %d, want 1", got)
	}
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/leave", map[string]any{}, f.bobC)
	var c Conversation
	f.s.db.First(&c, "id = ?", room)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/read", map[string]any{"sequence": c.NextSequence}, f.bobC)
	fresh := f.post(f.ownerC, room, "after-leave")
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	if got := f.unreadIn(f.bobC, room); got != 0 {
		t.Fatalf("unread after leave %d, want 0", got)
	}
	var event CommunicationEvent
	f.s.db.Where("conversation_id = ? AND message_id = ?", room, fresh).First(&event)
	var inbox, pushes int64
	f.s.db.Model(&CommunicationInbox{}).Where("event_id = ? AND user_id = ?", event.ID, f.bo).Count(&inbox)
	f.s.db.Model(&CommunicationPush{}).Where("event_id = ? AND user_id = ?", event.ID, f.bo).Count(&pushes)
	if inbox != 0 || pushes != 0 {
		t.Fatalf("delivery after leave: inbox %d push %d", inbox, pushes)
	}
	if _, seen := f.visible(f.bobC, room); !seen[first] || !seen[fresh] {
		t.Fatalf("left reader cannot read on demand: %v", seen)
	}
	// Rejoining restores the badge for new messages.
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/join", map[string]any{}, f.bobC)
	f.post(f.ownerC, room, "after-rejoin")
	if got := f.unreadIn(f.bobC, room); got != 2 {
		t.Fatalf("unread after rejoin %d, want 2 (the message while away was never read)", got)
	}
}

// R05: reading a public channel never turns the reader into a member.
func TestPublicReadDoesNotCreateMembership(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.publicChannel(historyFull)
	f.post(f.ownerC, room, "one")
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/read", map[string]any{"sequence": 1}, f.carolC)
	row := f.member(room, f.carol)
	if row.Active || row.LeftAt != "" || row.ReadSequence != 1 || row.Epoch != 1 {
		t.Fatalf("reader row %+v", row)
	}
	_, b, _ := f.do("GET", f.root()+"/conversations/"+room, nil, f.carolC)
	for _, m := range b["members"].([]any) {
		if m.(map[string]any)["userId"] == f.carol {
			t.Fatal("reader listed as a member")
		}
	}
	// Still an implicit reader: delivery and posting unchanged.
	next := f.post(f.ownerC, room, "two")
	var event CommunicationEvent
	f.s.db.Where("conversation_id = ? AND message_id = ?", room, next).First(&event)
	var n int64
	f.s.db.Model(&CommunicationAudience{}).Where("event_id = ? AND user_id = ?", event.ID, f.carol).Count(&n)
	if n != 1 {
		t.Fatal("implicit reader lost delivery after reading")
	}
	f.post(f.carolC, room, "carol")
}

// T002.01: full -> from_join keeps current members' history and applies to
// later joins; from_join -> full needs company leadership and is audited.
func TestHistoryVisibilityChange(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.publicChannel(historyFull)
	early := f.post(f.ownerC, room, "early")
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/join", map[string]any{}, f.bobC)
	version := func() int64 {
		var c Conversation
		f.s.db.First(&c, "id = ?", room)
		return c.Version
	}
	v := version()
	st, _, w := f.do("PATCH", f.root()+"/conversations/"+room, map[string]any{"expectedVersion": v, "historyVisibility": "from_join"}, f.bobC)
	f.expect(st, 403, w, "member sets visibility")
	financeOK(t, f.s, "PATCH", f.root()+"/conversations/"+room, map[string]any{"expectedVersion": v, "historyVisibility": "from_join"}, f.ownerC)
	if version() != v+1 {
		t.Fatal("visibility change did not bump the room version")
	}
	if _, seen := f.visible(f.bobC, room); !seen[early] {
		t.Fatal("full -> from_join revoked history already visible to a member")
	}
	if _, seen := f.visible(f.carolC, room); len(seen) != 0 {
		t.Fatalf("non-member still previews after from_join: %v", seen)
	}
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/join", map[string]any{}, f.carolC)
	if _, seen := f.visible(f.carolC, room); seen[early] {
		t.Fatal("joiner after from_join reads earlier history")
	}
	st, _, w = f.do("PATCH", f.root()+"/conversations/"+room, map[string]any{"expectedVersion": version(), "historyVisibility": "full"}, f.ownerC)
	f.expect(st, 403, w, "channel owner opens history")
	// The permissions say so per direction, so clients never offer a change
	// the server refuses.
	for _, want := range []struct {
		c              *http.Cookie
		fromJoin, full bool
	}{{f.ownerC, true, false}, {f.founderC, true, true}, {f.bobC, false, false}} {
		_, details, _ := f.do("GET", f.root()+"/conversations/"+room, nil, want.c)
		p := details["permissions"].(map[string]any)
		if p["setHistoryFromJoin"] != want.fromJoin || p["setHistoryFull"] != want.full || p["setHistoryVisibility"] != (want.fromJoin || want.full) {
			t.Fatalf("visibility permissions %v, want from_join %v full %v", p, want.fromJoin, want.full)
		}
	}
	financeOK(t, f.s, "PATCH", f.root()+"/conversations/"+room, map[string]any{"expectedVersion": version(), "historyVisibility": "full"}, f.founderC)
	if _, seen := f.visible(f.carolC, room); !seen[early] {
		t.Fatal("from_join -> full by an admin must open the history")
	}
	audits := connectAudits(t, f.s, f.cid, "connect_room_history_visibility")
	if len(audits) != 2 || audits[0]["before"] != "full" || audits[0]["after"] != "from_join" || audits[1]["actor"] != f.founder || audits[1]["after"] != "full" {
		t.Fatalf("visibility audits %v", audits)
	}
	group := f.room(map[string]any{"title": "Group", "kind": "group", "participantIds": []string{f.bo}})
	var g Conversation
	f.s.db.First(&g, "id = ?", group)
	st, _, w = f.do("PATCH", f.root()+"/conversations/"+group, map[string]any{"expectedVersion": g.Version, "historyVisibility": "from_join"}, f.founderC)
	if st != 404 && st != 422 {
		t.Fatalf("visibility on a private room: %d %s", st, w)
	}
	st, _, w = f.do("POST", f.root()+"/conversations", map[string]any{"title": "x", "kind": "channel", "historyVisibility": "from_join"}, f.ownerC)
	f.expect(st, 422, w, "from_join on a private channel")
}

// T020.02: targeted, single-use, expiring invitations. The first join of a
// private room reads its full history (T002.01); a rejoin starts a new floor.
func TestPrivateInvitationAcceptanceAndExpiry(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.room(map[string]any{"title": "Board room", "kind": "channel", "participantIds": []string{f.carol}})
	early := f.post(f.ownerC, room, "early")
	st, _, w := f.do("POST", f.root()+"/conversations/"+room+"/invitations", map[string]any{"userId": f.bo}, f.carolC)
	f.expect(st, 403, w, "plain member invites")
	st, b, w := f.do("POST", f.root()+"/conversations/"+room+"/invitations", map[string]any{"userId": f.bo, "expiresInHours": 48}, f.ownerC)
	f.expect(st, 200, w, "invite")
	token := b["token"].(string)
	inv := b["invitation"].(map[string]any)
	if !strings.HasPrefix(token, "cri_") || inv["status"] != "pending" || inv["tokenHash"] != nil {
		t.Fatalf("invitation answer %v", b)
	}
	// Only the invitee sees it, with the room title.
	_, mine, _ := f.do("GET", f.root()+"/connect/v2/room-invitations", nil, f.bobC)
	list := mine["invitations"].([]any)
	if len(list) != 1 || list[0].(map[string]any)["roomTitle"] != "Board room" {
		t.Fatalf("invitee list %v", mine)
	}
	_, others, _ := f.do("GET", f.root()+"/connect/v2/room-invitations", nil, f.founderC)
	if len(others["invitations"].([]any)) != 0 {
		t.Fatal("another person sees the invitation")
	}
	// Anyone but the invitee gets the same 404 as an unknown token.
	accept := f.root() + "/connect/v2/room-invitations/accept"
	for _, c := range []*http.Cookie{f.founderC, f.carolC} {
		st, _, w = f.do("POST", accept, map[string]any{"token": token}, c)
		f.expect(st, 404, w, "accept by someone else")
	}
	st, _, w = f.do("POST", accept, map[string]any{"token": "cri_" + strings.Repeat("0", 64)}, f.bobC)
	f.expect(st, 404, w, "unknown token")
	st, _, w = f.do("POST", f.root()+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": "x", "body": "x"}, f.bobC)
	f.expect(st, 404, w, "invitee before accepting")
	st, b, w = f.do("POST", accept, map[string]any{"token": token}, f.bobC)
	f.expect(st, 200, w, "accept")
	if b["conversationId"] != room {
		t.Fatalf("accept answer %v", b)
	}
	if _, seen := f.visible(f.bobC, room); !seen[early] {
		t.Fatal("first join of a private channel must read its full history (T002.01)")
	}
	st, _, w = f.do("POST", accept, map[string]any{"token": token}, f.bobC)
	f.expect(st, 410, w, "token reuse")
	// Removal, then a new invitation: the rejoin starts a new floor.
	var c Conversation
	f.s.db.First(&c, "id = ?", room)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/members", map[string]any{"expectedVersion": c.Version, "userId": f.bo, "role": "member", "active": false}, f.ownerC)
	during := f.post(f.ownerC, room, "during")
	b = financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/invitations", map[string]any{"userId": f.bo}, f.ownerC)
	second := b["invitation"].(map[string]any)["id"].(string)
	financeOK(t, f.s, "POST", f.root()+"/connect/v2/room-invitations/"+second+"/accept", map[string]any{}, f.bobC)
	after := f.post(f.ownerC, room, "after")
	if _, seen := f.visible(f.bobC, room); seen[early] || seen[during] || !seen[after] {
		t.Fatalf("rejoin floor %v", seen)
	}
	// Expiry and revocation.
	f.s.db.First(&c, "id = ?", room)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/members", map[string]any{"expectedVersion": c.Version, "userId": f.bo, "role": "member", "active": false}, f.ownerC)
	b = financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/invitations", map[string]any{"userId": f.bo}, f.ownerC)
	expiring := b["token"].(string)
	f.s.db.Model(&ConnectRoomInvitation{}).Where("id = ?", b["invitation"].(map[string]any)["id"]).Update("expires_at", time.Now().UTC().Add(-time.Minute).Format(time.RFC3339Nano))
	st, _, w = f.do("POST", accept, map[string]any{"token": expiring}, f.bobC)
	f.expect(st, 410, w, "expired invitation")
	_, managed, _ := f.do("GET", f.root()+"/conversations/"+room+"/invitations", nil, f.ownerC)
	if first := managed["invitations"].([]any)[0].(map[string]any); first["status"] != "expired" {
		t.Fatalf("manager list %v", first)
	}
	b = financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/invitations", map[string]any{"userId": f.bo}, f.ownerC)
	revoked, revokedID := b["token"].(string), b["invitation"].(map[string]any)["id"].(string)
	financeOK(t, f.s, "DELETE", f.root()+"/conversations/"+room+"/invitations/"+revokedID, nil, f.ownerC)
	st, _, w = f.do("POST", accept, map[string]any{"token": revoked}, f.bobC)
	f.expect(st, 410, w, "revoked invitation")
	// A direct add settles a pending invitation: it cannot be replayed after
	// a later removal.
	b = financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/invitations", map[string]any{"userId": f.bo}, f.ownerC)
	stale := b["token"].(string)
	f.s.db.First(&c, "id = ?", room)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/members", map[string]any{"expectedVersion": c.Version, "userId": f.bo, "role": "member", "active": true}, f.ownerC)
	f.s.db.First(&c, "id = ?", room)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/members", map[string]any{"expectedVersion": c.Version, "userId": f.bo, "role": "member", "active": false}, f.ownerC)
	st, _, w = f.do("POST", accept, map[string]any{"token": stale}, f.bobC)
	f.expect(st, 410, w, "invitation replayed after removal")
	// Invitations are for private rooms; public channels are joined.
	public := f.publicChannel(historyFull)
	st, _, w = f.do("POST", f.root()+"/conversations/"+public+"/invitations", map[string]any{"userId": f.bo}, f.ownerC)
	f.expect(st, 422, w, "invite to a public channel")
	// Tokens never reach audit rows.
	var rows []Activity
	f.s.db.Where("company_id = ?", f.cid).Find(&rows)
	for _, r := range rows {
		for _, tok := range []string{token, expiring, revoked, stale} {
			if strings.Contains(r.Detail, strings.TrimPrefix(tok, "cri_")[:16]) {
				t.Fatalf("token in audit %s: %s", r.Action, r.Detail)
			}
		}
	}
	if got := len(connectAudits(t, f.s, f.cid, "connect_room_invitation_accepted")); got != 2 {
		t.Fatalf("accept audits %d", got)
	}
}

// T020.03 and QA-020-02: the owner cannot leave without handing over.
func TestOwnerTransferBeforeLeave(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.room(map[string]any{"title": "Ops", "kind": "channel", "participantIds": []string{f.bo}})
	leave := f.root() + "/conversations/" + room + "/leave"
	st, b, w := f.do("POST", leave, map[string]any{}, f.ownerC)
	f.expect(st, 409, w, "owner leaves without handover")
	if !strings.Contains(w, "owner_transfer_required") {
		t.Fatalf("code %v", b)
	}
	st, _, w = f.do("POST", leave, map[string]any{"transferTo": f.carol}, f.ownerC)
	f.expect(st, 422, w, "handover to a non-member")
	st, _, w = f.do("POST", leave, map[string]any{"transferTo": f.owner}, f.bobC)
	f.expect(st, 422, w, "non-owner hands over")
	financeOK(t, f.s, "POST", leave, map[string]any{"transferTo": f.bo}, f.ownerC)
	if m := f.member(room, f.bo); m.Role != "owner" || !m.Active {
		t.Fatalf("new owner %+v", m)
	}
	if m := f.member(room, f.owner); m.Active {
		t.Fatalf("old owner still active %+v", m)
	}
	st, _, w = f.do("GET", f.root()+"/conversations/"+room, nil, f.ownerC)
	f.expect(st, 404, w, "former owner reads a private room")
	audits := connectAudits(t, f.s, f.cid, "connect_room_owner_transferred")
	if len(audits) != 1 || audits[0]["after"].(map[string]any)["owner"] != f.bo {
		t.Fatalf("transfer audits %v", audits)
	}
	dm := newConversation(t, f.s, f.bobC, f.cid, []string{f.bo, f.carol}, "dm")
	st, _, w = f.do("POST", f.root()+"/conversations/"+dm+"/leave", map[string]any{}, f.bobC)
	f.expect(st, 422, w, "leave a DM")
}

// T020.04 and QA-020-02: a public ban is explicit, distinct from removal,
// and denies implicit read and post, join, listing and search.
func TestPublicBanDistinctFromRemoval(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.publicChannel(historyFull)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/join", map[string]any{}, f.bobC)
	f.post(f.ownerC, room, "searchable zirconban")
	bans := f.root() + "/conversations/" + room + "/bans"
	st, _, w := f.do("POST", bans, map[string]any{"userId": f.carol}, f.bobC)
	f.expect(st, 403, w, "member bans")
	st, _, w = f.do("POST", bans, map[string]any{"userId": f.owner}, f.founderC)
	f.expect(st, 422, w, "ban the owner")
	// Removal of a public member is an unfollow, not a ban: reading stays.
	var c Conversation
	f.s.db.First(&c, "id = ?", room)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/members", map[string]any{"expectedVersion": c.Version, "userId": f.bo, "role": "member", "active": false}, f.ownerC)
	if st, _ := f.visible(f.bobC, room); st != 200 {
		t.Fatalf("removed public member cannot read: %d", st)
	}
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/join", map[string]any{}, f.bobC)
	financeOK(t, f.s, "POST", bans, map[string]any{"userId": f.bo, "reason": "spam"}, f.ownerC)
	// Carol never joined: a ban also covers implicit readers.
	financeOK(t, f.s, "POST", bans, map[string]any{"userId": f.carol}, f.founderC)
	for _, c := range []*http.Cookie{f.bobC, f.carolC} {
		st, _, w = f.do("GET", f.root()+"/conversations/"+room+"/messages", nil, c)
		f.expect(st, 403, w, "banned read")
		if !strings.Contains(w, "room_banned") {
			t.Fatalf("ban code: %s", w)
		}
		st, _, w = f.do("POST", f.root()+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": "b", "body": "b"}, c)
		f.expect(st, 403, w, "banned post")
		st, _, w = f.do("POST", f.root()+"/conversations/"+room+"/join", map[string]any{}, c)
		f.expect(st, 403, w, "banned join")
		_, list, _ := f.do("GET", f.root()+"/conversations", nil, c)
		for _, row := range list["conversations"].([]any) {
			if row.(map[string]any)["id"] == room {
				t.Fatal("banned channel listed")
			}
		}
		_, found, _ := f.do("GET", f.root()+"/communication/search?q="+url.QueryEscape("zirconban"), nil, c)
		if len(found["messages"].([]any)) != 0 {
			t.Fatal("banned channel searchable")
		}
	}
	if m := f.member(room, f.bo); m.Active {
		t.Fatal("ban kept the membership")
	}
	f.s.db.First(&c, "id = ?", room)
	st, _, w = f.do("POST", f.root()+"/conversations/"+room+"/members", map[string]any{"expectedVersion": c.Version, "userId": f.bo, "role": "member", "active": true}, f.ownerC)
	f.expect(st, 422, w, "re-add a banned person")
	_, listed, _ := f.do("GET", bans, nil, f.ownerC)
	if len(listed["bans"].([]any)) != 2 {
		t.Fatalf("ban list %v", listed)
	}
	// Unban: readable again under the policy, not following, joins anew.
	financeOK(t, f.s, "DELETE", bans+"/"+f.bo, nil, f.ownerC)
	if st, _ := f.visible(f.bobC, room); st != 200 {
		t.Fatalf("unbanned read %d", st)
	}
	st, _, w = f.do("POST", f.root()+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": "u", "body": "u"}, f.bobC)
	f.expect(st, 403, w, "unbanned post before rejoin")
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/join", map[string]any{}, f.bobC)
	f.post(f.bobC, room, "back")
	st, _, w = f.do("DELETE", bans+"/"+f.bo, nil, f.ownerC)
	f.expect(st, 404, w, "unban twice")
	banned := connectAudits(t, f.s, f.cid, "connect_room_banned")
	if len(banned) != 2 || banned[0]["after"].(map[string]any)["reason"] != "spam" {
		t.Fatalf("ban audits %v", banned)
	}
	if len(connectAudits(t, f.s, f.cid, "connect_room_unbanned")) != 1 {
		t.Fatal("unban audit")
	}
	private := f.room(map[string]any{"title": "Private", "kind": "channel", "participantIds": []string{f.bo}})
	st, _, w = f.do("POST", f.root()+"/conversations/"+private+"/bans", map[string]any{"userId": f.bo}, f.ownerC)
	f.expect(st, 422, w, "ban in a private channel")
}

// A from_join unban does not restore history beyond the policy: the rejoin
// floor is the rejoin point.
func TestUnbanDoesNotRestoreHistory(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.publicChannel(historyFromJoin)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/join", map[string]any{}, f.bobC)
	seenBefore := f.post(f.ownerC, room, "seen")
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/bans", map[string]any{"userId": f.bo}, f.ownerC)
	hidden := f.post(f.ownerC, room, "hidden")
	financeOK(t, f.s, "DELETE", f.root()+"/conversations/"+room+"/bans/"+f.bo, nil, f.ownerC)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/join", map[string]any{}, f.bobC)
	after := f.post(f.ownerC, room, "after")
	_, seen := f.visible(f.bobC, room)
	if seen[seenBefore] || seen[hidden] || !seen[after] {
		t.Fatalf("unban restored history: %v", seen)
	}
}

// No cross-tenant joins, invitations, bans or acceptances.
func TestMembershipCrossTenant(t *testing.T) {
	f := newMembershipFixture(t)
	st, other, created := req(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.founderC)
	if st != 200 {
		t.Fatal(st, created.Body.String())
	}
	otherCID := other["id"].(string)
	eve := addPerson(t, f.s, f.founderC, otherCID, "eve@example.com", "member")
	eveC := login(t, f.s, "eve@example.com")
	public := f.publicChannel(historyFull)
	private := f.room(map[string]any{"title": "Private", "kind": "channel", "participantIds": []string{f.bo}})
	b := financeOK(t, f.s, "POST", f.root()+"/conversations/"+private+"/invitations", map[string]any{"userId": f.carol}, f.ownerC)
	token := b["token"].(string)
	for _, path := range []string{"/join", "/leave"} {
		st, _, w := f.do("POST", f.root()+"/conversations/"+public+path, map[string]any{}, eveC)
		f.expect(st, 404, w, "cross-tenant "+path)
	}
	st, _, w := f.do("POST", f.root()+"/conversations/"+public+"/bans", map[string]any{"userId": f.bo}, eveC)
	f.expect(st, 404, w, "cross-tenant ban")
	st, _, w = f.do("POST", f.root()+"/conversations/"+private+"/invitations", map[string]any{"userId": eve}, f.ownerC)
	f.expect(st, 422, w, "invite someone from another company")
	st, _, w = f.do("POST", f.root()+"/connect/v2/room-invitations/accept", map[string]any{"token": token}, eveC)
	f.expect(st, 404, w, "accept in a company of which Eve is not a member")
	st, _, w = f.do("POST", "/api/companies/"+otherCID+"/connect/v2/room-invitations/accept", map[string]any{"token": token}, eveC)
	f.expect(st, 404, w, "accept another company's token")
	// The founder belongs to both companies: the token is bound to its
	// company and invitee, so it is not accepted in tenant B either.
	st, _, w = f.do("POST", "/api/companies/"+otherCID+"/connect/v2/room-invitations/accept", map[string]any{"token": token}, f.founderC)
	f.expect(st, 404, w, "token used in the other company")
	st, _, w = f.do("POST", f.root()+"/conversations/"+public+"/bans", map[string]any{"userId": eve}, f.ownerC)
	f.expect(st, 422, w, "ban someone from another company")
}

// setRole makes uid an active member of room with role, as the room owner.
func (f *membershipFixture) setRole(room, uid, role string) {
	f.t.Helper()
	var c Conversation
	f.s.db.First(&c, "id = ?", room)
	financeOK(f.t, f.s, "POST", f.root()+"/conversations/"+room+"/members", map[string]any{"expectedVersion": c.Version, "userId": uid, "role": role, "active": true}, f.ownerC)
}

// Review M1: concurrent accepts of one invitation: exactly one wins, the
// others get 410, and only one acceptance is audited.
func TestInvitationAcceptIsSingleUseUnderConcurrency(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.room(map[string]any{"title": "Board room", "kind": "channel", "participantIds": []string{f.carol}})
	token := financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/invitations", map[string]any{"userId": f.bo}, f.ownerC)["token"].(string)
	const n = 8
	codes := make(chan int, n)
	start := make(chan struct{})
	for i := 0; i < n; i++ {
		go func() {
			<-start
			st, _, _ := req(t, f.s, "POST", f.root()+"/connect/v2/room-invitations/accept", map[string]any{"token": token}, f.bobC)
			codes <- st
		}()
	}
	close(start)
	won, gone := 0, 0
	for i := 0; i < n; i++ {
		switch st := <-codes; st {
		case 200:
			won++
		case 410:
			gone++
		default:
			t.Fatalf("concurrent accept answered %d", st)
		}
	}
	if won != 1 || gone != n-1 {
		t.Fatalf("accepts: %d won, %d unavailable", won, gone)
	}
	if got := len(connectAudits(t, f.s, f.cid, "connect_room_invitation_accepted")); got != 1 {
		t.Fatalf("accept audits %d, want 1", got)
	}
	if got := len(connectAudits(t, f.s, f.cid, "connect_room_joined")) + len(connectAudits(t, f.s, f.cid, "connect_room_member_added")); got > 1 {
		t.Fatalf("membership audits %d", got)
	}
}

// Review M2: an invitation carries its inviter's authority, so it fails
// closed once the inviter can no longer manage the room.
func TestInvitationFailsClosedWhenInviterLosesAuthority(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.room(map[string]any{"title": "Board room", "kind": "channel", "participantIds": []string{f.carol}})
	f.setRole(room, f.carol, "moderator")
	token := financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/invitations", map[string]any{"userId": f.bo}, f.carolC)["token"].(string)
	f.setRole(room, f.carol, "member")
	st, _, w := f.do("POST", f.root()+"/connect/v2/room-invitations/accept", map[string]any{"token": token}, f.bobC)
	f.expect(st, 410, w, "accept after the inviter was demoted")
	if m := f.member(room, f.bo); m.Active {
		t.Fatal("demoted inviter's invitation still admitted the invitee")
	}
	if got := len(connectAudits(t, f.s, f.cid, "connect_room_invitation_accepted")); got != 0 {
		t.Fatalf("accept audits %d", got)
	}
	// Inviter removed from the room altogether.
	f.setRole(room, f.carol, "moderator")
	b := financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/invitations", map[string]any{"userId": f.bo}, f.carolC)
	var c Conversation
	f.s.db.First(&c, "id = ?", room)
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/members", map[string]any{"expectedVersion": c.Version, "userId": f.carol, "role": "member", "active": false}, f.ownerC)
	st, _, w = f.do("POST", f.root()+"/connect/v2/room-invitations/"+b["invitation"].(map[string]any)["id"].(string)+"/accept", map[string]any{}, f.bobC)
	f.expect(st, 410, w, "accept after the inviter left the room")
	// The owner's own invitation still works.
	ownerToken := financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/invitations", map[string]any{"userId": f.bo}, f.ownerC)["token"].(string)
	financeOK(t, f.s, "POST", f.root()+"/connect/v2/room-invitations/accept", map[string]any{"token": ownerToken}, f.bobC)
	if m := f.member(room, f.bo); !m.Active {
		t.Fatal("a valid invitation did not admit the invitee")
	}
}

// Review M3: room owners and moderators cannot ban company leadership.
func TestRoomModeratorCannotBanLeadership(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.publicChannel(historyFull)
	f.setRole(room, f.carol, "moderator")
	bans := f.root() + "/conversations/" + room + "/bans"
	for _, c := range []*http.Cookie{f.carolC, f.ownerC} {
		st, _, w := f.do("POST", bans, map[string]any{"userId": f.founder}, c)
		f.expect(st, 403, w, "room-level ban of the founder")
	}
	var n int64
	f.s.db.Model(&ConnectRoomBan{}).Where("conversation_id = ?", room).Count(&n)
	if n != 0 {
		t.Fatalf("leadership banned: %d rows", n)
	}
	// A moderator still bans a plain member.
	financeOK(t, f.s, "POST", bans, map[string]any{"userId": f.bo}, f.carolC)
}
