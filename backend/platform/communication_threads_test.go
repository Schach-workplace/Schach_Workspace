package platform

import (
	"fmt"
	"net/http"
	"net/url"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"schach.local/workspace/backend/migrations"
)

// T022: threads, forum and follow.

func (f *membershipFixture) roomVersion(room string) int64 {
	f.t.Helper()
	var c Conversation
	if e := f.s.db.First(&c, "company_id = ? AND id = ?", f.cid, room).Error; e != nil {
		f.t.Fatal(e)
	}
	return c.Version
}

func (f *membershipFixture) setMember(room, uid, role string, active bool) {
	f.t.Helper()
	financeOK(f.t, f.s, "POST", f.root()+"/conversations/"+room+"/members", map[string]any{"expectedVersion": f.roomVersion(room), "userId": uid, "role": role, "active": active}, f.ownerC)
}

func (f *membershipFixture) reply(c *http.Cookie, room, root, key string, mentions ...string) (int, map[string]any) {
	f.t.Helper()
	body := map[string]any{"clientMessageId": key, "body": "Reply " + key, "replyToId": root}
	if len(mentions) > 0 {
		body["mentionIds"] = mentions
	}
	st, b, _ := req(f.t, f.s, "POST", f.root()+"/conversations/"+room+"/messages", body, c)
	return st, b
}

func (f *membershipFixture) mustReply(c *http.Cookie, room, root, key string, mentions ...string) string {
	f.t.Helper()
	st, b := f.reply(c, room, root, key, mentions...)
	if st != 200 {
		f.t.Fatalf("reply %s: %d %v", key, st, b)
	}
	return b["message"].(map[string]any)["id"].(string)
}

func (f *membershipFixture) thread(c *http.Cookie, room, root string) (int, map[string]any) {
	f.t.Helper()
	st, b, _ := req(f.t, f.s, "GET", f.root()+"/conversations/"+room+"/messages/"+root+"/thread", nil, c)
	if st != 200 {
		return st, nil
	}
	return st, b["thread"].(map[string]any)
}

func (f *membershipFixture) follow(c *http.Cookie, room, root string, following bool) (int, map[string]any) {
	f.t.Helper()
	st, b, _ := req(f.t, f.s, "POST", f.root()+"/conversations/"+room+"/messages/"+root+"/thread/follow", map[string]any{"following": following}, c)
	if st != 200 {
		return st, nil
	}
	return st, b["thread"].(map[string]any)
}

func (f *membershipFixture) threads(c *http.Cookie, room, query string) (int, []map[string]any, map[string]any) {
	f.t.Helper()
	st, b, _ := req(f.t, f.s, "GET", f.root()+"/conversations/"+room+"/threads"+query, nil, c)
	if st != 200 {
		return st, nil, b
	}
	out := []map[string]any{}
	for _, row := range b["threads"].([]any) {
		out = append(out, row.(map[string]any))
	}
	return st, out, b
}

func (f *membershipFixture) patchThread(c *http.Cookie, room, root string, body map[string]any) (int, map[string]any) {
	f.t.Helper()
	st, b, _ := req(f.t, f.s, "PATCH", f.root()+"/conversations/"+room+"/messages/"+root+"/thread", body, c)
	if st != 200 {
		return st, b
	}
	return st, b["thread"].(map[string]any)
}

func threadIDs(rows []map[string]any) []string {
	out := []string{}
	for _, row := range rows {
		out = append(out, row["rootId"].(string))
	}
	return out
}

func (f *membershipFixture) follows(room, root, uid string) bool {
	f.t.Helper()
	ok, e := isThreadFollower(f.s.db, f.cid, room, root, uid)
	if e != nil {
		f.t.Fatal(e)
	}
	return ok
}

func (f *membershipFixture) followers(room, root string) []string {
	f.t.Helper()
	out, e := threadFollowers(f.s.db, f.cid, room, root)
	if e != nil {
		f.t.Fatal(e)
	}
	return out
}

func threadSameIDs(got []string, want ...string) bool {
	if len(got) != len(want) {
		return false
	}
	set := map[string]bool{}
	for _, id := range got {
		set[id] = true
	}
	for _, id := range want {
		if !set[id] {
			return false
		}
	}
	return true
}

// QA-022-01 / E007: a forum topic with tags and 150 replies is paged
// completely and in order; following, unread, tag and resolved filters work.
func TestForumTopicWithManyRepliesFollowAndFilters(t *testing.T) {
	f := newMembershipFixture(t)
	st, b, w := req(t, f.s, "POST", f.root()+"/conversations", map[string]any{"title": "Support", "kind": "channel", "layout": "forum", "forumTags": []string{"bug", "BUG"}, "participantIds": []string{f.owner}}, f.ownerC)
	f.expect(st, 422, w.Body.String(), "duplicate forum tags")
	_ = b
	if st, _, w := req(t, f.s, "POST", f.root()+"/conversations", map[string]any{"title": "Group", "kind": "group", "layout": "forum", "participantIds": []string{f.owner}}, f.ownerC); st != 422 {
		t.Fatalf("a group cannot be a forum: %d %s", st, w.Body.String())
	}
	forum := f.room(map[string]any{"title": "Support", "kind": "channel", "layout": "forum", "forumTags": []string{"bug", "question"}, "participantIds": []string{f.owner, f.bo, f.carol}})
	_, conv, _ := req(t, f.s, "GET", f.root()+"/conversations/"+forum, nil, f.bobC)
	room := conv
	if c, ok := conv["conversation"].(map[string]any); ok {
		room = c
	}
	if room["layout"] != "forum" || fmt.Sprint(room["forumTags"]) != "[bug question]" {
		t.Fatalf("forum settings not returned: %v", conv)
	}
	topic := f.post(f.bobC, forum, "topic-1")
	quiet := f.post(f.carolC, forum, "topic-2")
	// Every top-level message of a forum is a topic, replies or not.
	_, rows, _ := f.threads(f.ownerC, forum, "")
	if !threadSameIDs(threadIDs(rows), topic, quiet) {
		t.Fatalf("forum topics %v", threadIDs(rows))
	}
	if st, tagged := f.patchThread(f.bobC, forum, topic, map[string]any{"expectedRevision": 1, "tags": []string{"bug"}}); st != 200 || fmt.Sprint(tagged["tags"]) != "[bug]" {
		t.Fatalf("author tags topic: %d %v", st, tagged)
	}
	// Carol follows Bob's topic before the replies arrive.
	if st, s := f.follow(f.carolC, forum, topic, true); st != 200 || s["following"] != true || s["followState"] != "following" {
		t.Fatalf("follow: %d %v", st, s)
	}
	const total = 150
	replies := []string{}
	for i := 0; i < total; i++ {
		c := f.ownerC
		if i%2 == 1 {
			c = f.bobC
		}
		replies = append(replies, f.mustReply(c, forum, topic, fmt.Sprintf("r%03d", i)))
	}
	// Paging the thread reaches every reply exactly once, in order.
	thread := f.root() + "/conversations/" + forum + "/messages/" + topic + "/thread"
	_, first, _ := req(t, f.s, "GET", thread, nil, f.carolC)
	_, second, _ := req(t, f.s, "GET", thread+"?cursor="+url.QueryEscape(first["cursor"].(string)), nil, f.carolC)
	if first["hasMore"] != true || second["hasMore"] != false {
		t.Fatal("thread paging flags", first["hasMore"], second["hasMore"])
	}
	all := append(second["messages"].([]any), first["messages"].([]any)...)
	got := []string{}
	for i := len(second["messages"].([]any)) - 1; i >= 0; i-- {
		got = append(got, second["messages"].([]any)[i].(map[string]any)["id"].(string))
	}
	for i := len(first["messages"].([]any)) - 1; i >= 0; i-- {
		got = append(got, first["messages"].([]any)[i].(map[string]any)["id"].(string))
	}
	if len(all) != total || fmt.Sprint(got) != fmt.Sprint(replies) {
		t.Fatalf("thread order: got %d replies", len(got))
	}
	summary := first["thread"].(map[string]any)
	if summary["replyCount"] != float64(total) || summary["unread"] != float64(total) || summary["following"] != true {
		t.Fatalf("carol's summary %v", summary)
	}
	// Reading the thread clears its unread count and tells other devices.
	var syncBefore CommunicationReadSync
	f.s.db.Where("company_id = ? AND user_id = ?", f.cid, f.carol).Limit(1).Find(&syncBefore)
	lastSeq := summary["lastReplySequence"].(float64)
	st, rb, w := req(t, f.s, "POST", thread+"/read", map[string]any{"sequence": lastSeq + 1000}, f.carolC)
	if st != 200 || rb["thread"].(map[string]any)["unread"] != float64(0) || rb["thread"].(map[string]any)["readSequence"] != lastSeq {
		t.Fatalf("read: %d %s", st, w.Body.String())
	}
	var syncAfter CommunicationReadSync
	f.s.db.Where("company_id = ? AND user_id = ?", f.cid, f.carol).Limit(1).Find(&syncAfter)
	if syncAfter.ReadRevision <= syncBefore.ReadRevision {
		t.Fatal("thread read did not bump the read sync revision")
	}
	// A read position never moves back.
	req(t, f.s, "POST", thread+"/read", map[string]any{"sequence": 1}, f.carolC)
	if _, s := f.thread(f.carolC, forum, topic); s["readSequence"] != lastSeq {
		t.Fatalf("read moved back: %v", s["readSequence"])
	}
	f.mustReply(f.ownerC, forum, topic, "after-read")
	if _, s := f.thread(f.carolC, forum, topic); s["unread"] != float64(1) {
		t.Fatalf("unread after a new reply: %v", s["unread"])
	}
	// Unfollowing stops unread; the thread stays readable.
	if st, s := f.follow(f.carolC, forum, topic, false); st != 200 || s["following"] != false || s["unread"] != float64(0) || s["followState"] != "unfollowed" {
		t.Fatalf("unfollow: %d %v", st, s)
	}
	// Following filter, tag filter and resolved filter.
	_, mine, _ := f.threads(f.bobC, forum, "?filter=following")
	if !threadSameIDs(threadIDs(mine), topic) {
		t.Fatalf("bob follows his topic: %v", threadIDs(mine))
	}
	_, mine, _ = f.threads(f.carolC, forum, "?filter=following")
	if !threadSameIDs(threadIDs(mine), quiet) {
		t.Fatalf("carol follows her topic only after unfollowing: %v", threadIDs(mine))
	}
	_, tagged, _ := f.threads(f.carolC, forum, "?tag=bug")
	if !threadSameIDs(threadIDs(tagged), topic) {
		t.Fatalf("tag filter %v", threadIDs(tagged))
	}
	if st, s := f.patchThread(f.bobC, forum, topic, map[string]any{"expectedRevision": 2, "resolved": true}); st != 200 || s["resolved"] != true || s["resolvedBy"] != f.bo {
		t.Fatalf("resolve: %d %v", st, s)
	}
	_, open, _ := f.threads(f.carolC, forum, "?resolved=false")
	_, done, _ := f.threads(f.carolC, forum, "?resolved=true&tag=bug")
	if !threadSameIDs(threadIDs(open), quiet) || !threadSameIDs(threadIDs(done), topic) {
		t.Fatalf("resolved filter open=%v done=%v", threadIDs(open), threadIDs(done))
	}
	// Newest activity first: the topic with replies is ahead of the quiet one.
	_, rows, _ = f.threads(f.carolC, forum, "")
	if rows[0]["rootId"] != topic || rows[0]["replyCount"] != float64(total+1) || rows[0]["root"].(map[string]any)["id"] != topic {
		t.Fatalf("thread list order or summary %v", rows[0])
	}
	if st, _, _ := f.threads(f.carolC, forum, "?filter=nope"); st != 422 {
		t.Fatal("unknown filter accepted", st)
	}
}

// Thread lists page by activity with a bound cursor.
func TestThreadListCursorPagesEveryThread(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.room(map[string]any{"title": "Group", "kind": "group", "participantIds": []string{f.owner, f.bo}})
	roots := map[string]bool{}
	for i := 0; i < threadListPageSize+7; i++ {
		root := f.post(f.ownerC, room, fmt.Sprintf("root-%d", i))
		f.mustReply(f.bobC, room, root, fmt.Sprintf("reply-%d", i))
		roots[root] = true
	}
	f.post(f.ownerC, room, "no-replies")
	_, page, b := f.threads(f.bobC, room, "")
	if len(page) != threadListPageSize || b["hasMore"] != true {
		t.Fatal("first page", len(page), b["hasMore"])
	}
	_, rest, b2 := f.threads(f.bobC, room, "?cursor="+url.QueryEscape(b["cursor"].(string)))
	if len(rest) != 7 || b2["hasMore"] != false {
		t.Fatal("second page", len(rest), b2["hasMore"])
	}
	seen := map[string]bool{}
	for _, id := range append(threadIDs(page), threadIDs(rest)...) {
		if seen[id] || !roots[id] {
			t.Fatal("duplicate or unexpected thread", id)
		}
		seen[id] = true
	}
	if st, _, _ := f.threads(f.ownerC, room, "?cursor="+url.QueryEscape(b["cursor"].(string))); st != 409 {
		t.Fatal("cursor reused by another user", st)
	}
}

// The follow predicate: authored, replied or mentioned follows by default;
// an explicit unfollow wins over a mention until the person replies again;
// access, removal and history floors are always applied.
func TestThreadFollowPredicate(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.room(map[string]any{"title": "Group", "kind": "group", "participantIds": []string{f.owner, f.bo, f.carol, f.founder}})
	root := f.post(f.ownerC, room, "root")
	if f.follows(room, root, f.owner) {
		t.Fatal("a message without replies is not a followed thread yet")
	}
	f.mustReply(f.bobC, room, root, "bob-1", f.carol)
	if !f.follows(room, root, f.owner) || !f.follows(room, root, f.bo) || !f.follows(room, root, f.carol) || f.follows(room, root, f.founder) {
		t.Fatal("implicit followers", f.followers(room, root))
	}
	if got := f.followers(room, root); !threadSameIDs(got, f.owner, f.bo, f.carol) {
		t.Fatal("threadFollowers", got)
	}
	// Carol unfollows; a later mention does not override it.
	if st, _ := f.follow(f.carolC, room, root, false); st != 200 {
		t.Fatal("unfollow", st)
	}
	f.mustReply(f.bobC, room, root, "bob-2", f.carol)
	if f.follows(room, root, f.carol) {
		t.Fatal("a mention overrode an explicit unfollow")
	}
	// Replying again follows again.
	f.mustReply(f.carolC, room, root, "carol-1")
	if !f.follows(room, root, f.carol) {
		t.Fatal("replying did not follow again")
	}
	// The founder follows explicitly.
	if st, s := f.follow(f.founderC, room, root, true); st != 200 || s["following"] != true {
		t.Fatal("explicit follow", st, s)
	}
	if !f.follows(room, root, f.founder) {
		t.Fatal("explicit follow not reflected in the predicate")
	}
	// The batched follow-row form (for T026's followedThreads after merge).
	for uid, want := range map[string]bool{f.founder: true, f.carol: true, f.bo: true, f.owner: true} {
		got, e := followedThreadRoots(f.s.db, f.cid, room, uid, []string{root, "missing"})
		if e != nil || got[root] != want || got["missing"] {
			t.Fatal("followedThreadRoots", uid, got, e)
		}
	}
	if st, _ := f.follow(f.ownerC, room, root, false); st != 200 {
		t.Fatal("owner unfollow", st)
	}
	if got, _ := followedThreadRoots(f.s.db, f.cid, room, f.owner, []string{root}); got[root] {
		t.Fatal("followedThreadRoots ignores an explicit unfollow")
	}
	if st, _ := f.follow(f.ownerC, room, root, true); st != 200 {
		t.Fatal("owner follow", st)
	}
	// Removal from the room: no longer a follower, everything is not_found.
	f.setMember(room, f.bo, "member", false)
	if f.follows(room, root, f.bo) || threadSameIDs(f.followers(room, root), f.owner, f.bo, f.carol, f.founder) {
		t.Fatal("removed member still follows", f.followers(room, root))
	}
	if st, _ := f.thread(f.bobC, room, root); st != 404 {
		t.Fatal("removed member reads thread", st)
	}
	// Re-adding starts a new history floor: the old root stays hidden, with
	// its reply count, follow state and anchor.
	f.setMember(room, f.bo, "member", true)
	if f.follows(room, root, f.bo) {
		t.Fatal("follow survived the new history floor")
	}
	if st, _ := f.thread(f.bobC, room, root); st != 404 {
		t.Fatal("thread before floor", st)
	}
	if st, _ := f.follow(f.bobC, room, root, true); st != 404 {
		t.Fatal("follow before floor", st)
	}
	if st, _, _ := req(t, f.s, "POST", f.root()+"/conversations/"+room+"/messages/"+root+"/thread/read", map[string]any{"sequence": 5}, f.bobC); st != 404 {
		t.Fatal("thread read before floor", st)
	}
	if st, _, _ := req(t, f.s, "GET", f.root()+"/conversations/"+room+"/messages/"+root+"/anchor", nil, f.bobC); st != 404 {
		t.Fatal("anchor before floor", st)
	}
	if _, rows, _ := f.threads(f.bobC, room, ""); len(rows) != 0 {
		t.Fatal("thread list leaks roots before the floor", threadIDs(rows))
	}
	if _, rows, _ := f.threads(f.bobC, room, "?filter=following"); len(rows) != 0 {
		t.Fatal("following list leaks roots before the floor", threadIDs(rows))
	}
	// A removed root: no thread, no follower, nothing listed (QA-022-02).
	var m Message
	f.s.db.First(&m, "id = ?", root)
	financeOK(t, f.s, "PATCH", f.root()+"/conversations/"+room+"/messages/"+root, map[string]any{"expectedRevision": m.Revision, "removed": true}, f.ownerC)
	if f.follows(room, root, f.owner) || len(f.followers(room, root)) != 0 {
		t.Fatal("a removed root still has followers")
	}
	if got, _ := followedThreadRoots(f.s.db, f.cid, room, f.owner, []string{root}); got[root] {
		t.Fatal("followedThreadRoots follows a removed root")
	}
	if st, _ := f.thread(f.ownerC, room, root); st != 404 {
		t.Fatal("removed root thread", st)
	}
	if st, _ := f.follow(f.ownerC, room, root, true); st != 404 {
		t.Fatal("follow on removed root", st)
	}
	if st, _ := f.reply(f.ownerC, room, root, "late"); st != 404 {
		t.Fatal("reply to removed root", st)
	}
	if _, rows, _ := f.threads(f.ownerC, room, ""); len(rows) != 0 {
		t.Fatal("removed root listed", threadIDs(rows))
	}
	// The anchor of a removed message is its tombstone, without content.
	_, anchor, _ := req(t, f.s, "GET", f.root()+"/conversations/"+room+"/messages/"+root+"/anchor", nil, f.ownerC)
	if a := anchor["anchor"].(map[string]any); a["removed"] != true || a["messageId"] != root {
		t.Fatal("tombstone anchor", anchor)
	}
}

// A removed reply leaves the count; the reply anchor names its visible parent.
func TestThreadReplyRemovalAndAnchor(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.room(map[string]any{"title": "Group", "kind": "group", "participantIds": []string{f.owner, f.bo}})
	root := f.post(f.ownerC, room, "root")
	keep := f.mustReply(f.bobC, room, root, "keep")
	gone := f.mustReply(f.bobC, room, root, "gone")
	var m Message
	f.s.db.First(&m, "id = ?", gone)
	financeOK(t, f.s, "PATCH", f.root()+"/conversations/"+room+"/messages/"+gone, map[string]any{"expectedRevision": m.Revision, "removed": true}, f.bobC)
	if _, s := f.thread(f.ownerC, room, root); s["replyCount"] != float64(1) {
		t.Fatal("removed reply still counted", s["replyCount"])
	}
	_, anchor, _ := req(t, f.s, "GET", f.root()+"/conversations/"+room+"/messages/"+keep+"/anchor", nil, f.ownerC)
	a := anchor["anchor"].(map[string]any)
	if a["replyToId"] != root || a["sequence"].(float64) < 2 || a["removed"] != false || a["conversationId"] != room {
		t.Fatal("reply anchor", a)
	}
	if st, _, _ := req(t, f.s, "GET", f.root()+"/conversations/"+room+"/messages/msg_nope/anchor", nil, f.ownerC); st != 404 {
		t.Fatal("unknown anchor", st)
	}
}

// Forum moderation: the author and room managers may tag and resolve; other
// members, viewers and non-forum rooms may not; tags come from the forum's
// set; changes are versioned and audited.
func TestForumTopicPermissionsAndAudit(t *testing.T) {
	f := newMembershipFixture(t)
	viewer := addPerson(t, f.s, f.founderC, f.cid, "vera@example.com", "viewer")
	veraC := login(t, f.s, "vera@example.com")
	forum := f.room(map[string]any{"title": "Ideas", "kind": "channel", "layout": "forum", "forumTags": []string{"idea", "done"}, "participantIds": []string{f.owner, f.bo, f.carol, viewer}})
	topic := f.post(f.bobC, forum, "topic")
	if st, _ := f.patchThread(f.carolC, forum, topic, map[string]any{"expectedRevision": 1, "resolved": true}); st != 403 {
		t.Fatal("another member resolved", st)
	}
	if st, _ := f.patchThread(veraC, forum, topic, map[string]any{"expectedRevision": 1, "tags": []string{"idea"}}); st != 403 {
		t.Fatal("viewer tagged", st)
	}
	if st, _ := f.patchThread(f.bobC, forum, topic, map[string]any{"expectedRevision": 1, "tags": []string{"other"}}); st != 422 {
		t.Fatal("tag outside the forum's set", st)
	}
	if st, _ := f.patchThread(f.bobC, forum, topic, map[string]any{"expectedRevision": 1}); st != 422 {
		t.Fatal("empty change", st)
	}
	if st, _ := f.patchThread(f.bobC, forum, topic, map[string]any{"expectedRevision": 1, "tags": []string{"idea"}}); st != 200 {
		t.Fatal("author tags", st)
	}
	if st, _ := f.patchThread(f.bobC, forum, topic, map[string]any{"expectedRevision": 1, "resolved": true}); st != 409 {
		t.Fatal("stale revision", st)
	}
	// The channel owner moderates someone else's topic.
	if st, s := f.patchThread(f.ownerC, forum, topic, map[string]any{"expectedRevision": 2, "resolved": true, "tags": []string{"done"}}); st != 200 || s["canEdit"] != true {
		t.Fatal("owner moderates", st, s)
	}
	audits := connectAudits(t, f.s, f.cid, "connect_thread_updated")
	if len(audits) != 2 {
		t.Fatalf("audits %v", audits)
	}
	after := audits[1]["after"].(map[string]any)
	if after["moderator"] != true || after["resolved"] != true || fmt.Sprint(after["tags"]) != "[done]" {
		t.Fatalf("moderation audit %v", audits[1])
	}
	// The viewer may still follow and read the topic.
	if st, s := f.follow(veraC, forum, topic, true); st != 200 || s["canEdit"] != false {
		t.Fatal("viewer follow", st, s)
	}
	// A chat room has no forum state.
	room := f.room(map[string]any{"title": "Chat", "kind": "channel", "participantIds": []string{f.owner, f.bo}})
	root := f.post(f.ownerC, room, "chat-root")
	if st, _ := f.patchThread(f.ownerC, room, root, map[string]any{"expectedRevision": 1, "resolved": true}); st != 422 {
		t.Fatal("chat room topic state", st)
	}
	// Forum settings are channel details: Bob (a member) cannot change them;
	// the owner can, and the change is audited.
	if st, _, _ := req(t, f.s, "PATCH", f.root()+"/conversations/"+room, map[string]any{"expectedVersion": f.roomVersion(room), "layout": "forum"}, f.bobC); st != 403 {
		t.Fatal("member changed layout", st)
	}
	financeOK(t, f.s, "PATCH", f.root()+"/conversations/"+room, map[string]any{"expectedVersion": f.roomVersion(room), "layout": "forum", "forumTags": []string{"faq"}}, f.ownerC)
	if audits := connectAudits(t, f.s, f.cid, "connect_room_forum"); len(audits) != 1 {
		t.Fatalf("forum settings audit %v", audits)
	}
	group := f.room(map[string]any{"title": "Group", "kind": "group", "participantIds": []string{f.owner}})
	if st, _, _ := req(t, f.s, "PATCH", f.root()+"/conversations/"+group, map[string]any{"expectedVersion": f.roomVersion(group), "layout": "forum"}, f.ownerC); st != 422 {
		t.Fatal("group became a forum", st)
	}
}

// T019 policy: thread replies are sends, so announcement readers cannot
// reply in threads (announcementAllows); they may still follow and read.
func TestAnnouncementReadersFollowButCannotReplyInThreads(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.room(map[string]any{"title": "News", "kind": "channel", "postingPolicy": "announcement", "participantIds": []string{f.owner, f.bo}})
	root := f.post(f.ownerC, room, "news")
	if st, _ := f.reply(f.bobC, room, root, "reader-reply"); st != 403 {
		t.Fatal("announcement reader replied in a thread", st)
	}
	f.mustReply(f.ownerC, room, root, "owner-reply")
	if st, s := f.follow(f.bobC, room, root, true); st != 200 || s["following"] != true {
		t.Fatal("reader follow", st, s)
	}
	if _, s := f.thread(f.bobC, room, root); s["unread"] != float64(0) {
		t.Fatal("following starts from now", s["unread"])
	}
	f.mustReply(f.ownerC, room, root, "owner-reply-2")
	if _, s := f.thread(f.bobC, room, root); s["unread"] != float64(1) {
		t.Fatal("reader unread", s["unread"])
	}
}

// T020: following a thread is a delivery choice. A reader who left a public
// channel reads its threads but follows none until rejoining; a from_join
// preview sees no threads at all; outsiders get not_found everywhere.
func TestThreadFollowNeedsRoomDelivery(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.publicChannel(historyFull)
	f.join2(f.bobC, room)
	root := f.post(f.ownerC, room, "root")
	f.mustReply(f.ownerC, room, root, "r1", f.bo)
	if !f.follows(room, root, f.bo) {
		t.Fatal("mentioned member follows")
	}
	financeOK(t, f.s, "POST", f.root()+"/conversations/"+room+"/leave", map[string]any{}, f.bobC)
	if f.follows(room, root, f.bo) {
		t.Fatal("a reader who left still follows")
	}
	if st, s := f.thread(f.bobC, room, root); st != 200 || s["following"] != false || s["canFollow"] != false || s["unread"] != float64(0) {
		t.Fatal("left reader summary", st, s)
	}
	if st, _ := f.follow(f.bobC, room, root, true); st != 403 {
		t.Fatal("left reader followed", st)
	}
	if _, rows, _ := f.threads(f.bobC, room, "?filter=following"); len(rows) != 0 {
		t.Fatal("left reader following list", threadIDs(rows))
	}
	if _, rows, _ := f.threads(f.bobC, room, ""); !threadSameIDs(threadIDs(rows), root) {
		t.Fatal("left reader still reads the thread list", threadIDs(rows))
	}
	// Carol never joined a from_join channel: preview only.
	preview := f.publicChannel(historyFromJoin)
	proot := f.post(f.ownerC, preview, "proot")
	f.mustReply(f.ownerC, preview, proot, "p1")
	if st, rows, _ := f.threads(f.carolC, preview, ""); st != 200 || len(rows) != 0 {
		t.Fatal("preview lists threads", st, rows)
	}
	if st, _ := f.thread(f.carolC, preview, proot); st != 404 {
		t.Fatal("preview reads thread", st)
	}
	// Tenant B.
	other := financeOK(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.founderC)["id"].(string)
	addPerson(t, f.s, f.founderC, other, "eve@example.com", "member")
	eveC := login(t, f.s, "eve@example.com")
	for _, p := range []struct {
		method, path string
		body         any
	}{
		{"GET", "/threads", nil}, {"GET", "/messages/" + root + "/thread", nil},
		{"POST", "/messages/" + root + "/thread/follow", map[string]any{"following": true}},
		{"POST", "/messages/" + root + "/thread/read", map[string]any{"sequence": 1}},
		{"PATCH", "/messages/" + root + "/thread", map[string]any{"expectedRevision": 1, "resolved": true}},
		{"GET", "/messages/" + root + "/anchor", nil},
	} {
		body := p.body
		for _, cid := range []string{f.cid, other} {
			if st, _, _ := req(t, f.s, p.method, "/api/companies/"+cid+"/conversations/"+room+p.path, body, eveC); st != 404 {
				t.Fatalf("cross tenant %s %s via %s: %d", p.method, p.path, cid, st)
			}
		}
	}
}

func (f *membershipFixture) join2(c *http.Cookie, room string) {
	f.t.Helper()
	financeOK(f.t, f.s, "POST", f.root()+"/conversations/"+room+"/join", map[string]any{}, c)
}

// Migrate backfills summaries for threads written before migration 78.
func TestThreadBackfillOnMigrate(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.room(map[string]any{"title": "Group", "kind": "group", "participantIds": []string{f.owner, f.bo, f.carol}})
	root := f.post(f.ownerC, room, "root")
	f.mustReply(f.bobC, room, root, "r1", f.carol)
	f.mustReply(f.bobC, room, root, "r2")
	if f.s.db.Dialector.Name() != "sqlite" {
		t.Skip("PostgreSQL databases are backfilled online (TestThreadBackfillDerivesThenWritesRows)")
	}
	for _, table := range []string{"communication_thread_follows", "communication_thread_tags", "communication_threads"} {
		if e := f.s.db.Migrator().DropTable(table); e != nil {
			t.Fatal(e)
		}
	}
	if e := migrateCommunicationThreads(f.s.db); e != nil {
		t.Fatal(e)
	}
	if _, s := f.thread(f.ownerC, room, root); s["replyCount"] != float64(2) {
		t.Fatal("backfilled count", s)
	}
	if !threadSameIDs(f.followers(room, root), f.owner, f.bo, f.carol) {
		t.Fatal("backfilled followers", f.followers(room, root))
	}
}

func (f *membershipFixture) remove(c *http.Cookie, room, id string) {
	f.t.Helper()
	var m Message
	if e := f.s.db.First(&m, "company_id = ? AND id = ?", f.cid, id).Error; e != nil {
		f.t.Fatal(e)
	}
	financeOK(f.t, f.s, "PATCH", f.root()+"/conversations/"+room+"/messages/"+id, map[string]any{"expectedRevision": m.Revision, "removed": true}, c)
}

// Fix round 1: threads written before migration 78 have no rows until the
// online backfill writes them. Meanwhile summary, follow and unread are
// derived from the messages (the same facts), the list answers
// complete=false; the backfill then writes the rows the live path would
// (removed replies do not count) and marks completion.
func TestThreadBackfillDerivesThenWritesRows(t *testing.T) {
	f := newMembershipFixture(t)
	ctx := t.Context()
	room := f.room(map[string]any{"title": "Group", "kind": "group", "participantIds": []string{f.owner, f.bo, f.carol, f.founder}})
	root := f.post(f.ownerC, room, "root")
	f.mustReply(f.bobC, room, root, "r1", f.carol)
	f.remove(f.founderC, room, f.mustReply(f.founderC, room, root, "gone"))
	f.mustReply(f.bobC, room, root, "r3")
	last := f.mustReply(f.ownerC, room, root, "o4")
	lonely := f.post(f.ownerC, room, "lonely")
	f.remove(f.bobC, room, f.mustReply(f.bobC, room, lonely, "lonely-gone"))
	type view struct {
		count, lastSeq                      any
		carolUnread, bobUnread, ownerUnread any
		followers                           []string
		reads                               map[string]int64
	}
	snapshot := func() view {
		_, s := f.thread(f.carolC, room, root)
		_, b := f.thread(f.bobC, room, root)
		_, o := f.thread(f.ownerC, room, root)
		var m Message
		f.s.db.First(&m, "company_id = ? AND id = ?", f.cid, root)
		states, e := loadThreadStates(f.s.db, f.cid, room, []Message{m}, "")
		if e != nil {
			t.Fatal(e)
		}
		reads := map[string]int64{}
		for uid, row := range states[root].follows {
			if row.follows() { // a removed reply's author keeps a non-following row live
				reads[uid] = row.ReadSequence
			}
		}
		return view{s["replyCount"], s["lastReplySequence"], s["unread"], b["unread"], o["unread"], f.followers(room, root), reads}
	}
	live := snapshot()
	if live.count != float64(3) || live.carolUnread != float64(3) || live.bobUnread != float64(1) || !threadSameIDs(live.followers, f.owner, f.bo, f.carol) {
		t.Fatalf("live thread %+v", live)
	}
	// Simulate a database migrated from before T022.
	for _, table := range []string{"communication_thread_follows", "communication_thread_tags", "communication_threads", "communication_thread_backfill"} {
		if e := f.s.db.Exec("DELETE FROM " + table).Error; e != nil {
			t.Fatal(e)
		}
	}
	f.s.threadsDone.Store(false)
	if got := snapshot(); fmt.Sprint(got) != fmt.Sprint(live) {
		t.Fatalf("derived %+v, live %+v", got, live)
	}
	if f.follows(room, lonely, f.owner) || f.follows(room, root, f.founder) {
		t.Fatal("a removed reply made a thread or a follower")
	}
	if _, rows, b := f.threads(f.carolC, room, ""); b["complete"] != false || len(rows) != 0 {
		t.Fatal("list before backfill", b["complete"], len(rows))
	}
	if f.s.db.Dialector.Name() == "postgres" {
		if _, e := migrations.ApplyOnline(ctx, f.s.db); e != nil {
			t.Fatal(e)
		}
	}
	for i := 0; !f.s.threadsBackfilled(ctx); i++ {
		if _, e := f.s.RunThreadBackfillFor(ctx, time.Minute); e != nil || i > 10 {
			t.Fatal("backfill", e, i)
		}
	}
	var rows []CommunicationThread
	f.s.db.Where("company_id = ? AND conversation_id = ?", f.cid, room).Find(&rows)
	if len(rows) != 1 || rows[0].RootID != root || rows[0].ReplyCount != 3 {
		t.Fatalf("backfilled rows %+v", rows)
	}
	if got := snapshot(); fmt.Sprint(got) != fmt.Sprint(live) {
		t.Fatalf("backfilled %+v, live %+v", got, live)
	}
	_, list, b := f.threads(f.carolC, room, "")
	if b["complete"] != true || len(list) != 1 || list[0]["rootId"] != root {
		t.Fatal("list after backfill", b["complete"], list)
	}
	// Removing the last reply recomputes the last-reply data.
	f.remove(f.ownerC, room, last)
	var t2 CommunicationThread
	f.s.db.First(&t2, "company_id = ? AND root_id = ?", f.cid, root)
	var r1 Message
	f.s.db.Order("sequence DESC").First(&r1, "company_id = ? AND reply_to_id = ? AND removed = ?", f.cid, root, false)
	if t2.ReplyCount != 2 || t2.LastReplySequence != r1.Sequence || t2.LastReplyAt != r1.CreatedAt || t2.ActivitySequence != r1.Sequence {
		t.Fatalf("after removing the last reply %+v (want seq %d)", t2, r1.Sequence)
	}
}

// The SQL form of the follow rule (thread list "following" filter) agrees
// with the Go predicate on every row shape.
func TestThreadFollowRuleSQLMatchesGo(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.room(map[string]any{"title": "Group", "kind": "group", "participantIds": []string{f.owner, f.bo}})
	root := f.post(f.ownerC, room, "root")
	f.mustReply(f.bobC, room, root, "r1")
	if e := f.s.db.Exec("DELETE FROM communication_thread_follows").Error; e != nil {
		t.Fatal(e)
	}
	want := map[string]bool{}
	i := 0
	for _, state := range []string{"", threadFollowing, threadUnfollowed} {
		for _, participated := range []bool{false, true} {
			for _, mentioned := range []bool{false, true} {
				row := CommunicationThreadFollow{CompanyID: f.cid, ConversationID: room, RootID: root, UserID: fmt.Sprintf("u%d", i),
					State: state, Participated: participated, Mentioned: mentioned, UpdatedAt: nowString()}
				i++
				if e := f.s.db.Create(&row).Error; e != nil {
					t.Fatal(e)
				}
				want[row.UserID] = row.follows()
			}
		}
	}
	var got []string
	if e := f.s.db.Table("communication_thread_follows f").Where("f.company_id = ? AND f.root_id = ?", f.cid, root).Where(threadFollowsSQL).Pluck("f.user_id", &got).Error; e != nil {
		t.Fatal(e)
	}
	in := map[string]bool{}
	for _, id := range got {
		in[id] = true
	}
	for id, w := range want {
		if in[id] != w {
			t.Fatalf("user %s: SQL %v, Go %v", id, in[id], w)
		}
	}
}

// A reply is never a thread root: follow, read and update answer 404.
func TestReplyIsNotAThreadRoot(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.room(map[string]any{"title": "Group", "kind": "group", "participantIds": []string{f.owner, f.bo}})
	root := f.post(f.ownerC, room, "root")
	reply := f.mustReply(f.bobC, room, root, "r1")
	if st, _ := f.follow(f.bobC, room, reply, true); st != 404 {
		t.Fatal("follow a reply", st)
	}
	if st, _, _ := req(t, f.s, "POST", f.root()+"/conversations/"+room+"/messages/"+reply+"/thread/read", map[string]any{"sequence": 1}, f.bobC); st != 404 {
		t.Fatal("read a reply thread", st)
	}
	if st, _ := f.patchThread(f.ownerC, room, reply, map[string]any{"expectedRevision": 0, "resolved": true}); st != 404 {
		t.Fatal("update a reply thread", st)
	}
	var n int64
	f.s.db.Model(&CommunicationThread{}).Where("company_id = ? AND root_id = ?", f.cid, reply).Count(&n)
	if n != 0 {
		t.Fatal("a reply got a thread row")
	}
}

// Equal activity positions page by root id: every thread once.
func TestThreadListCursorTieBreak(t *testing.T) {
	f := newMembershipFixture(t)
	room := f.room(map[string]any{"title": "Group", "kind": "group", "participantIds": []string{f.owner, f.bo}})
	want := threadListPageSize + 5
	for i := 0; i < want; i++ {
		f.mustReply(f.bobC, room, f.post(f.ownerC, room, fmt.Sprintf("root-%d", i)), fmt.Sprintf("reply-%d", i))
	}
	if e := f.s.db.Model(&CommunicationThread{}).Where("company_id = ? AND conversation_id = ?", f.cid, room).Update("activity_sequence", 7).Error; e != nil {
		t.Fatal(e)
	}
	seen, query := map[string]bool{}, ""
	for page := 0; ; page++ {
		st, rows, b := f.threads(f.bobC, room, query)
		if st != 200 || page > 3 {
			t.Fatal("paging", st, page)
		}
		for _, id := range threadIDs(rows) {
			if seen[id] {
				t.Fatal("thread listed twice", id)
			}
			seen[id] = true
		}
		if b["hasMore"] != true {
			break
		}
		query = "?cursor=" + url.QueryEscape(b["cursor"].(string))
	}
	if len(seen) != want {
		t.Fatal("threads listed", len(seen), want)
	}
}

// Fix round 2: a room that is never idle cannot keep the backfill from
// completing. The first pass skips it (SKIP LOCKED); the next pass waits for
// it, at most threadBackfillLockWait, and gets it between two writers.
func TestThreadBackfillCompletesForBusyRoom(t *testing.T) {
	f := newMembershipFixture(t)
	if f.s.db.Dialector.Name() != "postgres" {
		t.Skip("row locks: PostgreSQL only (SQLite has no SKIP LOCKED)")
	}
	ctx := t.Context()
	room := f.room(map[string]any{"title": "Group", "kind": "group", "participantIds": []string{f.owner, f.bo}})
	root := f.post(f.ownerC, room, "root")
	f.mustReply(f.bobC, room, root, "r1")
	for _, table := range []string{"communication_thread_follows", "communication_threads", "communication_thread_backfill"} {
		if e := f.s.db.Exec("DELETE FROM " + table).Error; e != nil {
			t.Fatal(e)
		}
	}
	f.s.threadsDone.Store(false)
	if _, e := migrations.ApplyOnline(ctx, f.s.db); e != nil {
		t.Fatal(e)
	}
	lockRoom := func() *gorm.DB {
		tx := f.s.db.Begin()
		var c Conversation
		if e := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&c, "company_id = ? AND id = ?", f.cid, room).Error; e != nil {
			t.Error(e)
		}
		return tx
	}
	// Pass 1: the room is locked throughout, so it is skipped and the pass
	// writes no marker.
	hold := lockRoom()
	n, more, e := f.s.RunThreadBackfill(ctx, threadBackfillBatch)
	hold.Rollback()
	if e != nil || n != 0 || more || f.s.threadsBackfilled(ctx) {
		t.Fatal("pass 1", n, more, e)
	}
	// Now two writers take turns: the room row is never unlocked.
	stop := make(chan struct{})
	var writers sync.WaitGroup
	for i := 0; i < 2; i++ {
		writers.Add(1)
		go func() {
			defer writers.Done()
			for {
				select {
				case <-stop:
					return
				default:
				}
				tx := lockRoom()
				time.Sleep(300 * time.Millisecond)
				tx.Commit()
			}
		}()
	}
	time.Sleep(100 * time.Millisecond)
	for i := 0; !f.s.threadsBackfilled(ctx); i++ {
		if i > 3 {
			close(stop)
			writers.Wait()
			t.Fatal("the backfill never completed for a busy room")
		}
		if _, _, e := f.s.RunThreadBackfill(ctx, threadBackfillBatch); e != nil {
			close(stop)
			writers.Wait()
			t.Fatal(e)
		}
	}
	close(stop)
	writers.Wait()
	var rows int64
	f.s.db.Model(&CommunicationThread{}).Where("company_id = ? AND root_id = ?", f.cid, root).Count(&rows)
	if rows != 1 {
		t.Fatal("busy room's thread not written", rows)
	}
}
