package platform

import (
	"fmt"
	"net/url"
	"testing"
)

// T009.02 / C09: thread replies expose a bounded older-reply cursor while the
// cursor-less response keeps its newest-first shape for older clients.
func TestThreadRepliesOlderCursorPagesEveryReply(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	root := "/api/companies/" + cid + "/conversations/" + id
	mid := sendMessage(t, s, c, cid, id, "root", "Thread root")["id"].(string)
	other := sendMessage(t, s, c, cid, id, "other-root", "Other root")["id"].(string)
	const total = 105
	for i := 0; i < total; i++ {
		st, _, w := req(t, s, "POST", root+"/messages", map[string]any{"clientMessageId": fmt.Sprintf("reply-%d", i), "body": fmt.Sprintf("Reply %d", i), "replyToId": mid}, mc)
		if st != 200 {
			t.Fatalf("reply %d: %d %s", i, st, w.Body.String())
		}
	}
	thread := root + "/messages/" + mid + "/thread"
	st, first, w := req(t, s, "GET", thread, nil, mc)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	if first["root"].(map[string]any)["id"] != mid || first["reactions"] == nil {
		t.Fatal("cursor-less shape changed", w.Body.String())
	}
	page := first["messages"].([]any)
	if len(page) != 100 || first["hasMore"] != true || first["cursor"] == "" {
		t.Fatal("first page", len(page), first["hasMore"], first["cursor"])
	}
	seq := func(m any) float64 { return m.(map[string]any)["sequence"].(float64) }
	if seq(page[0]) <= seq(page[len(page)-1]) {
		t.Fatal("cursor-less page must stay newest first")
	}
	seen := map[string]bool{}
	for _, m := range page {
		seen[m.(map[string]any)["id"].(string)] = true
	}
	oldestLoaded := seq(page[len(page)-1])
	cursor := first["cursor"].(string)
	st, second, w := req(t, s, "GET", thread+"?cursor="+url.QueryEscape(cursor), nil, mc)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	older := second["messages"].([]any)
	if len(older) != total-100 || second["hasMore"] != false {
		t.Fatal("older page", len(older), second["hasMore"])
	}
	for _, m := range older {
		row := m.(map[string]any)
		if seq(m) >= oldestLoaded || seen[row["id"].(string)] || row["replyToId"] != mid {
			t.Fatal("older page overlapped or leaked", row)
		}
		seen[row["id"].(string)] = true
	}
	if len(seen) != total {
		t.Fatal("not every reply reachable", len(seen))
	}
	// A cursor is bound to its thread root, the caller, and the room's epoch.
	if st, _, _ := req(t, s, "GET", root+"/messages/"+other+"/thread?cursor="+url.QueryEscape(cursor), nil, mc); st != 409 {
		t.Fatal("cursor reused on another root", st)
	}
	if st, _, _ := req(t, s, "GET", thread+"?cursor="+url.QueryEscape(cursor), nil, c); st != 409 {
		t.Fatal("cursor reused by another user", st)
	}
	if st, _, _ := req(t, s, "GET", thread+"?cursor=%25%25bad", nil, mc); st != 422 {
		t.Fatal("garbage cursor", st)
	}
	_, ownerPage, _ := req(t, s, "GET", thread, nil, c)
	ownerCursor := ownerPage["cursor"].(string)
	// QA-009-02: revoking the room during pagination rejects stale cursors and
	// never returns hidden rows.
	if st, _, w := req(t, s, "POST", root+"/members", map[string]any{"expectedVersion": 1, "userId": uid, "role": "member", "active": false}, c); st != 200 {
		t.Fatal(st, w.Body.String())
	}
	if st, b, _ := req(t, s, "GET", thread+"?cursor="+url.QueryEscape(cursor), nil, mc); st == 200 || b["messages"] != nil {
		t.Fatal("revoked member paged thread", st, b)
	}
	if st, b, _ := req(t, s, "GET", thread+"?cursor="+url.QueryEscape(ownerCursor), nil, c); st != 409 || b["messages"] != nil {
		t.Fatal("stale cursor accepted after membership change", st)
	}
}
