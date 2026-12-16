package platform

import (
	"testing"
	"time"
)

// T022 x T026: the notification policy's "followed thread" is the thread
// follow predicate (followedThreads delegates to followedThreadRoots). An
// unfollowed thread produces no thread-reply push, center item or badge; a
// followed one does, also for a thread that has no rows yet (written before
// migration 78, not yet backfilled).
func TestThreadFollowDrivesThreadReplyNotifications(t *testing.T) {
	for _, unfilled := range []bool{false, true} {
		name := "rows"
		if unfilled {
			name = "unfilled"
		}
		t.Run(name, func(t *testing.T) {
			f := newNotifyFixture(t)
			f.level(notifyMentions)
			base := "/api/companies/" + f.cid + "/conversations/" + f.room
			center := "/api/companies/" + f.cid + "/communication/notifications"
			root := financeOK(t, f.s, "POST", base+"/messages", map[string]any{"clientMessageId": "root", "body": "member root"}, f.member)["message"].(map[string]any)["id"].(string)
			f.deliver()
			readAll := func() {
				var c Conversation
				f.s.db.First(&c, "company_id=? AND id=?", f.cid, f.room)
				financeOK(t, f.s, "POST", base+"/read", map[string]any{"sequence": c.NextSequence}, f.member)
			}
			centerHas := func(id string) (bool, float64) {
				got := financeOK(t, f.s, "GET", center, nil, f.member)
				for _, raw := range got["items"].([]any) {
					item := raw.(map[string]any)
					if item["messageId"] == id {
						if item["reason"] != reasonThread || item["threadRootId"] != root {
							t.Fatalf("center item %v", item)
						}
						return true, got["summary"].(map[string]any)["badge"].(float64)
					}
				}
				return false, got["summary"].(map[string]any)["badge"].(float64)
			}
			reply := func(key string) string {
				id := f.post(map[string]any{"clientMessageId": key, "body": "owner reply", "replyToId": root})
				if unfilled {
					for _, table := range []string{"communication_thread_follows", "communication_threads"} {
						if e := f.s.db.Exec("DELETE FROM " + table).Error; e != nil {
							t.Fatal(e)
						}
					}
				}
				return id
			}

			// The member authored the root: followed implicitly.
			first := reply("o1")
			if hints := f.deliver(); len(hints) != 1 || nativePushTitle(hints[0]) != "New reply in a thread you follow" {
				t.Fatalf("followed thread reply push %+v", hints)
			}
			if listed, badge := centerHas(first); !listed || badge != 1 {
				t.Fatal("followed thread reply center/badge", listed, badge)
			}
			if unfilled {
				return // an explicit follow choice writes rows
			}

			// Unfollowed: nothing.
			readAll()
			financeOK(t, f.s, "POST", base+"/messages/"+root+"/thread/follow", map[string]any{"following": false}, f.member)
			second := reply("o2")
			if hints := f.deliver(); len(hints) != 0 {
				t.Fatalf("unfollowed thread reply push %+v", hints)
			}
			if listed, badge := centerHas(second); listed || badge != 0 {
				t.Fatal("unfollowed thread reply center/badge", listed, badge)
			}

			// Followed explicitly again: push, center and badge. Following
			// starts from now: the reply sent while unfollowed (still unread
			// in the room) does not count, like the thread's unread count.
			financeOK(t, f.s, "POST", base+"/messages/"+root+"/thread/follow", map[string]any{"following": true}, f.member)
			third := reply("o3")
			if hints := f.deliver(); len(hints) != 1 || nativePushTitle(hints[0]) != "New reply in a thread you follow" {
				t.Fatalf("refollowed thread reply push %+v", hints)
			}
			if listed, badge := centerHas(third); !listed || badge != 1 {
				t.Fatal("refollowed thread reply center/badge", listed, badge)
			}
		})
	}
}

// Fix round 2: a followed thread whose ROOT is before the reader's current
// history floor (removed and re-added; a from_join rejoin, E007) produces no
// thread-reply push, center item or badge, though the reply is after the
// floor and the old follow row survives; with and without thread rows.
func TestFollowedThreadAlertsRespectRootFloor(t *testing.T) {
	for _, variant := range []string{"readded", "from_join_rejoin"} {
		for _, unfilled := range []bool{false, true} {
			name := variant + "/rows"
			if unfilled {
				name = variant + "/unfilled"
			}
			t.Run(name, func(t *testing.T) {
				f := newMembershipFixture(t)
				sender := &testPushSender{}
				f.s.opts.PushSender = sender
				var room string
				if variant == "readded" {
					room = f.room(map[string]any{"title": "Group", "kind": "group", "participantIds": []string{f.owner, f.bo}})
				} else {
					room = f.publicChannel(historyFromJoin)
					f.join2(f.bobC, room)
				}
				financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "android", "name": "Bob", "pushProvider": "fcm", "pushToken": "bob-floor-token"}, f.bobC)
				financeOK(t, f.s, "PUT", f.root()+"/conversations/"+room+"/notifications", map[string]any{"level": notifyMentions}, f.bobC)
				deliver := func() []PushHint {
					t.Helper()
					before := len(sender.Hints)
					if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
						t.Fatal(e)
					}
					if _, e := f.s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil {
						t.Fatal(e)
					}
					return append([]PushHint(nil), sender.Hints[before:]...)
				}
				center := func() (bool, float64) {
					t.Helper()
					got := financeOK(t, f.s, "GET", f.root()+"/communication/notifications", nil, f.bobC)
					thread := false
					for _, raw := range got["items"].([]any) {
						if raw.(map[string]any)["reason"] == reasonThread {
							thread = true
						}
					}
					return thread, got["summary"].(map[string]any)["badge"].(float64)
				}
				readAll := func() {
					var c Conversation
					f.s.db.First(&c, "company_id=? AND id=?", f.cid, room)
					financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/read", map[string]any{"sequence": c.NextSequence}, f.bobC)
				}
				root := f.post(f.ownerC, room, "root")
				f.mustReply(f.bobC, room, root, "bob-1")
				deliver()
				// Control: while Bob's window covers the root, a reply alerts.
				f.mustReply(f.ownerC, room, root, "owner-1")
				if hints := deliver(); len(hints) != 1 || nativePushTitle(hints[0]) != "New reply in a thread you follow" {
					t.Fatalf("control push %+v", hints)
				}
				readAll()
				// A new floor after the root.
				if variant == "readded" {
					f.setMember(room, f.bo, "member", false)
					f.setMember(room, f.bo, "member", true)
				} else {
					financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/leave", map[string]any{}, f.bobC)
					f.join2(f.bobC, room)
				}
				var m Message
				f.s.db.First(&m, "company_id = ? AND id = ?", f.cid, root)
				if floor := f.member(room, f.bo).HistoryFromSequence; floor <= m.Sequence {
					t.Fatalf("no new floor: %d <= root %d", floor, m.Sequence)
				}
				f.mustReply(f.ownerC, room, root, "owner-2")
				if unfilled {
					for _, table := range []string{"communication_thread_follows", "communication_threads"} {
						if e := f.s.db.Exec("DELETE FROM " + table).Error; e != nil {
							t.Fatal(e)
						}
					}
				} else {
					var n int64
					f.s.db.Model(&CommunicationThreadFollow{}).Where("company_id = ? AND root_id = ? AND user_id = ?", f.cid, root, f.bo).Count(&n)
					if n != 1 {
						t.Fatal("the old follow row is expected to survive", n)
					}
				}
				if hints := deliver(); len(hints) != 0 {
					t.Fatalf("push for a thread whose root is before the floor %+v", hints)
				}
				if thread, badge := center(); thread || badge != 0 {
					t.Fatal("center item or badge for a pre-floor root", thread, badge)
				}
				if got, e := followedThreadRoots(f.s.db, f.cid, room, f.bo, []string{root}); e != nil || got[root] {
					t.Fatal("followedThreadRoots ignores the root's floor", got, e)
				}
				if f.follows(room, root, f.bo) {
					t.Fatal("isThreadFollower and the T026 check disagree")
				}
			})
		}
	}
}
