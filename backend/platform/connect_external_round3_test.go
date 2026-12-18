package platform

import (
	"testing"
	"time"

	"gorm.io/gorm"
)

// T052 round 3, from the re-review of the round 2 commit.

// Without the operator's approval no room is shared, even while a grant row
// is still live (the sweep has not ended it yet): no external label in the
// list or the room, and a forward into it is not "to outsiders".
func TestExternalLabelNeedsTheApproval(t *testing.T) {
	f := newExternalFixture(t)
	f.join("Vera Vendor", nil)
	labelled := func() (list, room, forward bool) {
		t.Helper()
		for _, raw := range asList(financeOK(t, f.s, "GET", f.root+"/conversations", nil, f.memberC)["conversations"]) {
			if c := raw.(map[string]any); c["id"] == f.channel {
				list = c["externalShared"] == true
			}
		}
		room = financeOK(t, f.s, "GET", f.root+"/conversations/"+f.channel, nil, f.memberC)["conversation"].(map[string]any)["externalShared"] == true
		source := sendMessage(t, f.s, f.memberC, f.cid, f.other, newID("fwd"), "Forward me")["id"].(string)
		preview := financeOK(t, f.s, "GET", f.root+"/conversations/"+f.channel+"/forwards/preview?sourceConversationId="+f.other+"&sourceMessageId="+source, nil, f.memberC)
		forward = preview["destinationExternal"] == true
		return
	}
	if list, room, forward := labelled(); !list || !room || !forward {
		t.Fatalf("approved, with a guest: list %v, room %v, forward %v", list, room, forward)
	}
	f.s.opts.ExternalChannelsApproved = false
	var live int64
	f.s.db.Model(&ConnectExternalGuest{}).Where("conversation_id=? AND state=?", f.channel, externalActive).Count(&live)
	if live != 1 {
		t.Fatalf("the grant should still be live before the sweep: %d", live)
	}
	if list, room, forward := labelled(); list || room || forward {
		t.Fatalf("not approved, the room is still shared: list %v, room %v, forward %v", list, room, forward)
	}
}

// Every guest path that loads one message hides a reply in a server notice's
// thread, and the notice itself. The guest API has no single-message, thread
// or search route, so these are the file routes (download here; preview reads
// the same lookup) and the shared single-message lookup (scopedMessage).
func TestExternalGuestsDoNotLoadOneMessageOfANoticeThread(t *testing.T) {
	f := newExternalFixture(t)
	guestC, id := f.join("Vera Vendor", nil)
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
	attach := func(key, name, parent string) (string, string) {
		media := uploadCleanTestMedia(t, f.s, f.memberC, f.cid, f.channel, name, []byte("bytes of "+name))
		m := financeOK(t, f.s, "POST", f.root+"/conversations/"+f.channel+"/messages", map[string]any{"clientMessageId": key, "body": "With " + name, "replyToId": parent, "mentionIds": []string{}, "mediaIds": []string{media}}, f.memberC)["message"].(map[string]any)
		return m["id"].(string), media
	}
	reply, hiddenFile := attach("r1", "notes.txt", notice.ID)
	nested, nestedFile := attach("r2", "nested.txt", reply)
	open, openFile := attach("o1", "open.txt", "")

	get := func(media string) int {
		st, _, _ := req(t, f.s, "GET", "/api/external/media/"+media+"/download", nil, guestC)
		return st
	}
	if st := get(openFile); st != 200 {
		t.Fatalf("a file on an ordinary message: %d", st)
	}
	for _, media := range []string{hiddenFile, nestedFile} {
		if st := get(media); st != 404 {
			t.Errorf("a file in a notice thread reached the guest: %d", st)
		}
	}

	var g ConnectExternalGuest
	f.s.db.First(&g, "id=?", id)
	var c Conversation
	f.s.db.First(&c, "id=?", f.channel)
	guest := externalScope(g, c)
	for _, mid := range []string{notice.ID, reply, nested} {
		if _, e := scopedMessage(f.s.db, guest, mid); !isAPIError(e) {
			t.Errorf("the guest loads %s of a notice thread: %v", mid, e)
		}
	}
	if _, e := scopedMessage(f.s.db, guest, open); e != nil {
		t.Fatalf("the guest cannot load an ordinary message: %v", e)
	}
	// Members are unaffected.
	member, e := conversationAccess(f.s.db, f.member, f.cid, f.channel)
	if e != nil {
		t.Fatal(e)
	}
	if _, e := scopedMessage(f.s.db, member, nested); e != nil {
		t.Fatalf("a member cannot load a notice-thread reply: %v", e)
	}
}

// An open socket's history floor follows the channel: narrowed to history
// from joining, it rises to the acceptance point on the next recheck, so
// changes to older messages are no longer hinted at.
func TestExternalSocketFloorFollowsTheChannel(t *testing.T) {
	f := newExternalFixture(t)
	room := financeOK(t, f.s, "POST", f.root+"/conversations", map[string]any{"title": "Open", "kind": "channel", "public": true, "participantIds": []string{f.admin, f.member}}, f.ownerC)
	if r, ok := room["conversation"].(map[string]any); ok {
		room = r
	}
	f.channel = room["id"].(string)
	sendMessage(t, f.s, f.ownerC, f.cid, f.channel, "old", "Internal history")
	_, id := f.join("Vera Vendor", map[string]any{"history": "full"})
	var g ConnectExternalGuest
	f.s.db.First(&g, "id=?", id)
	var c Conversation
	f.s.db.First(&c, "id=?", f.channel)
	k := newExternalSocket(externalScope(g, c))
	if k.from != g.HistoryFromSequence || g.AcceptSequence <= k.from {
		t.Fatalf("full history at open: floor %d, accepted at %d", k.from, g.AcceptSequence)
	}
	f.s.checkExternalSockets(t.Context(), []*externalSocket{k}, time.Now().UTC())
	if k.from != g.HistoryFromSequence {
		t.Fatalf("a recheck moved the floor of a full-history channel: %d", k.from)
	}
	financeOK(t, f.s, "PATCH", f.root+"/conversations/"+f.channel, map[string]any{"expectedVersion": c.Version, "historyVisibility": "from_join"}, f.ownerC)
	f.s.checkExternalSockets(t.Context(), []*externalSocket{k}, time.Now().UTC())
	select {
	case <-k.ended:
		t.Fatal("narrowing the history ended the guest's socket")
	default:
	}
	if k.from != g.AcceptSequence {
		t.Fatalf("after narrowing, the socket's floor is %d, want the acceptance point %d", k.from, g.AcceptSequence)
	}
}
