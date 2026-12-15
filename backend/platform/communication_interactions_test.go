package platform

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// Connect 2.0 T011 / C10: clients need the current pin state and every
// supported reaction with its count and the caller's selection so they can
// offer unpin and toggle-off with accessible counts.
func TestMessageInteractionsExposePinAndEverySupportedReaction(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	conv := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	root := "/api/companies/" + cid + "/conversations/" + conv
	mid := sendMessage(t, s, mc, cid, conv, "interactions", "React to me")["id"].(string)
	message := root + "/messages/" + mid
	path := message + "/interactions"

	summary := func(cookie *http.Cookie) (bool, map[string][2]any, []string) {
		t.Helper()
		b := financeOK(t, s, "GET", path, nil, cookie)
		if b["messageId"] != mid || b["revision"] != float64(1) {
			t.Fatal("unexpected interaction identity", b)
		}
		out := map[string][2]any{}
		order := []string{}
		for _, raw := range b["reactions"].([]any) {
			row := raw.(map[string]any)
			out[row["emoji"].(string)] = [2]any{row["count"], row["reacted"]}
			order = append(order, row["emoji"].(string))
		}
		return b["pinned"] == true, out, order
	}

	pinned, reactions, order := summary(mc)
	if pinned || strings.Join(order, "") != strings.Join(communicationReactionEmoji, "") {
		t.Fatal("expected every supported reaction in server order and no pin", pinned, order)
	}
	for _, emoji := range communicationReactionEmoji {
		if reactions[emoji] != [2]any{float64(0), false} {
			t.Fatal("unexpected empty reaction summary", emoji, reactions[emoji])
		}
	}

	financeOK(t, s, "POST", message+"/reactions", map[string]any{"emoji": "🎉", "active": true}, c)
	financeOK(t, s, "POST", message+"/reactions", map[string]any{"emoji": "🎉", "active": true}, mc)
	financeOK(t, s, "POST", message+"/reactions", map[string]any{"emoji": "❓", "active": true}, c)
	financeOK(t, s, "POST", message+"/pin", map[string]any{"pinned": true, "expectedRevision": 1}, c)

	pinned, reactions, _ = summary(mc)
	if !pinned || reactions["🎉"] != [2]any{float64(2), true} || reactions["❓"] != [2]any{float64(1), false} {
		t.Fatal("member view of counts or pin is wrong", pinned, reactions)
	}
	pinned, reactions, _ = summary(c)
	if !pinned || reactions["❓"] != [2]any{float64(1), true} {
		t.Fatal("owner view of own reaction is wrong", pinned, reactions)
	}

	// Toggle-off and unpin are reflected for every viewer.
	financeOK(t, s, "POST", message+"/reactions", map[string]any{"emoji": "🎉", "active": false}, mc)
	financeOK(t, s, "POST", message+"/pin", map[string]any{"pinned": false, "expectedRevision": 1}, c)
	pinned, reactions, _ = summary(c)
	if pinned || reactions["🎉"] != [2]any{float64(1), true} {
		t.Fatal("toggle-off or unpin not reflected", pinned, reactions)
	}
	pinned, reactions, _ = summary(mc)
	if pinned || reactions["🎉"] != [2]any{float64(1), false} {
		t.Fatal("member did not see toggle-off", pinned, reactions)
	}

	// Outsiders and removed messages stay hidden.
	addPerson(t, s, c, cid, "outsider@example.com", "member")
	oc := login(t, s, "outsider@example.com")
	if st, _, _ := req(t, s, "GET", path, nil, oc); st != 403 && st != 404 {
		t.Fatal("outsider read message interactions", st)
	}
	financeOK(t, s, "PATCH", message, map[string]any{"expectedRevision": 1, "removed": true}, mc)
	if st, _, _ := req(t, s, "GET", path, nil, c); st != 404 {
		t.Fatal("removed message interactions visible", st)
	}
}

func TestMessageInteractionsRespectRejoinBoundary(t *testing.T) {
	s, c, cid, owner, uid, mc := conversationFixture(t)
	id := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	root := "/api/companies/" + cid + "/conversations/" + id
	mid := sendMessage(t, s, c, cid, id, "old", "Old root")["id"].(string)
	for i, active := range []bool{false, true} {
		financeOK(t, s, "POST", root+"/members", map[string]any{"expectedVersion": i + 1, "userId": uid, "role": "member", "active": active}, c)
	}
	if st, _, _ := req(t, s, "GET", root+"/messages/"+mid+"/interactions", nil, mc); st != 404 {
		t.Fatal("pre-rejoin message interactions leaked", st)
	}
}

// The clients render reactions from shared/communication/reactions.ts; the
// accepted set must not drift from the server's validation list.
func TestCommunicationReactionsMatchSharedRegistry(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "shared", "communication", "reactions.ts"))
	if err != nil {
		t.Fatalf("read shared reactions: %v", err)
	}
	block := regexp.MustCompile(`(?s)COMMUNICATION_REACTIONS = \[(.*?)\] as const`).FindSubmatch(raw)
	if block == nil {
		t.Fatal("COMMUNICATION_REACTIONS not found")
	}
	shared := []string{}
	for _, m := range regexp.MustCompile(`emoji: "([^"]+)"`).FindAllSubmatch(block[1], -1) {
		shared = append(shared, string(m[1]))
	}
	if strings.Join(shared, ",") != strings.Join(communicationReactionEmoji, ",") {
		t.Fatalf("reaction drift\nshared: %v\ngo:     %v", shared, communicationReactionEmoji)
	}
}

func TestSelectedExportRejectsMoreThanOneHundredWithoutAudit(t *testing.T) {
	s, c, cid, owner, uid, _ := conversationFixture(t)
	conv := newConversation(t, s, c, cid, []string{owner, uid}, "group")
	allowPublication(t, s, c, cid, conv)
	// 101 distinct, current messages with a complete revision map and a retry
	// key: only the size bound can reject this request.
	ids := make([]string, 101)
	revisions := map[string]int64{}
	for i := range ids {
		m := sendMessage(t, s, c, cid, conv, fmt.Sprintf("bulk-%d", i), fmt.Sprintf("Bulk message %d", i))
		ids[i] = m["id"].(string)
		revisions[ids[i]] = int64(m["revision"].(float64))
	}
	path := "/api/companies/" + cid + "/conversations/" + conv + "/exports"
	body := map[string]any{"expectedPolicyVersion": 2, "messageIds": ids, "messageRevisions": revisions, "purpose": "Too many", "acknowledgedIndependentCopy": true, "retryKey": "web-export"}
	st, b, w := req(t, s, "POST", path, body, c)
	apiErr, _ := b["error"].(map[string]any)
	if st != 422 || apiErr["code"] != "validation" || !strings.Contains(fmt.Sprint(apiErr["message"]), "Select 1–100 messages") {
		t.Fatal("export above 100 not rejected by the size bound", st, w.Body.String())
	}
	var count int64
	s.db.Model(&CommunicationExportAudit{}).Where("conversation_id=?", conv).Count(&count)
	if count != 0 {
		t.Fatal("rejected export created audit", count)
	}
	// The same request at exactly 100 is accepted, so the bound is the cause.
	body["messageIds"] = ids[:100]
	delete(revisions, ids[100])
	financeOK(t, s, "POST", path, body, c)
}
