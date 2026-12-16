package platform

import (
	"testing"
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

			// Followed explicitly again: push, center and badge. (The badge is
			// computed from the current follow state, so the unread reply
			// sent while unfollowed would count again: read it first.)
			readAll()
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
