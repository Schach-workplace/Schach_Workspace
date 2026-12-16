package platform

import (
	"net/http"
	"strings"
	"testing"
)

// T027.03–04: safe forwarding.

type forwardFixture struct {
	*scheduleFixture
	carol  string
	carolC *http.Cookie
	// source: private group (founder, Alice, Bob) with forwarding "selected".
	// dest: channel (founder, Alice, Carol); Carol cannot read the source.
	source, dest string
	secret       map[string]any
}

func newForwardFixture(t *testing.T) *forwardFixture {
	t.Helper()
	f := &forwardFixture{scheduleFixture: newScheduleFixture(t)}
	f.carol = addPerson(t, f.s, f.founderC, f.cid, "carol@example.com", "member")
	f.carolC = login(t, f.s, "carol@example.com")
	f.source = f.room
	f.setForwarding(f.source, "selected")
	st, b, w := req(t, f.s, "POST", f.root()+"/conversations", map[string]any{"title": "Destination", "kind": "channel", "participantIds": []string{f.founder, f.alice, f.carol}}, f.founderC)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	f.dest = b["id"].(string)
	files, e := NewFileMediaStore(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	f.s.opts.MediaStore, f.s.opts.MediaScanner = files, cleanTestScanner{}
	media := uploadCleanTestMedia(t, f.s, f.bobC, f.cid, f.source, "plan.txt", []byte("private attachment"))
	parent := sendMessage(t, f.s, f.aliceC, f.cid, f.source, "parent", "Parent context")
	f.secret = financeOK(t, f.s, "POST", f.root()+"/conversations/"+f.source+"/messages", map[string]any{"clientMessageId": "secret", "body": "**Quarterly** figures for @Alice", "format": richTextFormat, "mentionIds": []string{f.alice}, "replyToId": parent["id"], "mediaIds": []string{media}}, f.bobC)["message"].(map[string]any)
	return f
}

func (f *forwardFixture) setForwarding(room, policy string) {
	f.t.Helper()
	financeOK(f.t, f.s, "PATCH", f.root()+"/conversations/"+room, map[string]any{"expectedVersion": conversationVersionOf(f.scheduleFixture, room), "forwarding": policy}, f.founderC)
}

func (f *forwardFixture) forward(c *http.Cookie, dest, key, source, message string) (int, map[string]any, string) {
	f.t.Helper()
	st, b, w := req(f.t, f.s, "POST", f.root()+"/conversations/"+dest+"/forwards", map[string]any{"clientMessageId": key, "sourceConversationId": source, "sourceMessageId": message}, c)
	return st, b, w.Body.String()
}

// readAs returns the message id as c reads it in room, and the raw page.
func (f *forwardFixture) readAs(c *http.Cookie, room, id string) (map[string]any, string) {
	f.t.Helper()
	st, b, w := req(f.t, f.s, "GET", f.root()+"/conversations/"+room+"/messages", nil, c)
	if st != 200 {
		f.t.Fatalf("read %d %s", st, w.Body.String())
	}
	for _, row := range b["messages"].([]any) {
		if m := row.(map[string]any); m["id"] == id {
			return m, w.Body.String()
		}
	}
	return nil, w.Body.String()
}

func TestForwardCopiesOnlyTheSelectedMessageWithAnAudit(t *testing.T) {
	f := newForwardFixture(t)
	sourceVersion := conversationVersionOf(f.scheduleFixture, f.source)
	destVersion := conversationVersionOf(f.scheduleFixture, f.dest)
	format := f.secret["format"]
	st, b, w := f.forward(f.aliceC, f.dest, "fwd-1", f.source, f.secret["id"].(string))
	if st != 200 {
		t.Fatal(st, w)
	}
	copy := b["message"].(map[string]any)
	if copy["body"] != f.secret["body"] || copy["format"] != format || copy["senderId"] != f.alice {
		t.Fatalf("copy %v", copy)
	}
	// Never the thread context, mentions or attachments.
	if copy["replyToId"] != "" || len(copy["mentionIds"].([]any)) != 0 || len(copy["mediaIds"].([]any)) != 0 || copy["images"] != nil {
		t.Fatalf("copy carries source context: %v", copy)
	}
	ref := copy["forwardedFrom"].(map[string]any)
	if ref["accessible"] != true || ref["conversationId"] != f.source || ref["messageId"] != f.secret["id"] || ref["senderId"] != f.bob || ref["omittedAttachments"] != float64(1) {
		t.Fatalf("forwarder's reference %v", ref)
	}
	// Carol (destination only) sees a neutral reference: no room, sender or
	// message ID of the private source anywhere in her page.
	carolView, raw := f.readAs(f.carolC, f.dest, copy["id"].(string))
	neutral := carolView["forwardedFrom"].(map[string]any)
	if neutral["accessible"] != false || neutral["conversationId"] != nil || neutral["senderId"] != nil || neutral["messageId"] != nil || neutral["createdAt"] != nil {
		t.Fatalf("Carol's reference %v", neutral)
	}
	for _, leak := range []string{f.source, f.secret["id"].(string), "Parent context", "plan.txt"} {
		if strings.Contains(raw, leak) {
			t.Fatalf("destination page leaks %q", leak)
		}
	}
	// The founder reads both rooms and sees the link.
	if v, _ := f.readAs(f.founderC, f.dest, copy["id"].(string)); v["forwardedFrom"].(map[string]any)["accessible"] != true {
		t.Fatal("founder lost the reference")
	}
	// Audited, without content.
	var acts []Activity
	f.s.db.Where("company_id = ? AND task_id = ? AND action = ?", f.cid, "connect:message:"+copy["id"].(string), "message_forwarded").Find(&acts)
	if len(acts) != 1 || acts[0].UserID != f.alice || !strings.Contains(acts[0].Detail, f.source) || strings.Contains(acts[0].Detail, "Quarterly") {
		t.Fatalf("audit %v", acts)
	}
	// Idempotent retry; no second audit row.
	st, again, _ := f.forward(f.aliceC, f.dest, "fwd-1", f.source, f.secret["id"].(string))
	if st != 200 || again["message"].(map[string]any)["id"] != copy["id"] {
		t.Fatalf("retry %d %v", st, again)
	}
	f.s.db.Where("company_id = ? AND action = ?", f.cid, "message_forwarded").Find(&acts)
	if len(acts) != 1 {
		t.Fatal("retry audited twice")
	}
	// No implicit policy change: neither room's version (policy, membership)
	// moved, and the destination's members are unchanged.
	if conversationVersionOf(f.scheduleFixture, f.source) != sourceVersion || conversationVersionOf(f.scheduleFixture, f.dest) != destVersion {
		t.Fatal("forwarding changed a room's version")
	}
	if st, _, _ := req(t, f.s, "GET", f.root()+"/conversations/"+f.source+"/messages", nil, f.carolC); st != 404 {
		t.Fatal("forwarding opened the source room to Carol")
	}
	// A forwarded copy is not editable (removal is).
	if st, _, _ := req(t, f.s, "PATCH", f.root()+"/conversations/"+f.dest+"/messages/"+copy["id"].(string), map[string]any{"expectedRevision": 1, "body": "Forged"}, f.aliceC); st != 422 {
		t.Fatalf("edit forwarded copy %d", st)
	}
	financeOK(t, f.s, "PATCH", f.root()+"/conversations/"+f.dest+"/messages/"+copy["id"].(string), map[string]any{"expectedRevision": 1, "removed": true}, f.aliceC)
	if v, _ := f.readAs(f.founderC, f.dest, copy["id"].(string)); v["forwardedFrom"] != nil {
		t.Fatal("removed copy keeps its source reference")
	}
	// A retry after the source was edited is a conflicting reuse.
	financeOK(t, f.s, "PATCH", f.root()+"/conversations/"+f.source+"/messages/"+f.secret["id"].(string), map[string]any{"expectedRevision": 1, "body": "Edited"}, f.bobC)
	if st, _, _ := f.forward(f.aliceC, f.dest, "fwd-1", f.source, f.secret["id"].(string)); st != 409 {
		t.Fatalf("retry after source edit %d", st)
	}
}

func TestForwardPreview(t *testing.T) {
	f := newForwardFixture(t)
	q := "?sourceConversationId=" + f.source + "&sourceMessageId=" + f.secret["id"].(string)
	b := financeOK(t, f.s, "GET", f.root()+"/conversations/"+f.dest+"/forwards/preview"+q, nil, f.aliceC)
	if b["allowed"] != true || b["omittedAttachments"] != float64(1) || b["sourceVisibility"] != "members" || b["body"] != f.secret["body"] {
		t.Fatalf("preview %v", b)
	}
	// Carol cannot preview a source she cannot read (uniform not_found).
	if st, _, _ := req(t, f.s, "GET", f.root()+"/conversations/"+f.dest+"/forwards/preview"+q, nil, f.carolC); st != 404 {
		t.Fatalf("outsider preview %d", st)
	}
	// It writes nothing.
	var n int64
	f.s.db.Model(&Message{}).Where("conversation_id = ?", f.dest).Count(&n)
	if n != 0 {
		t.Fatal("preview posted")
	}
}

func TestForwardDenials(t *testing.T) {
	t.Run("source policy deny", func(t *testing.T) {
		f := newForwardFixture(t)
		f.setForwarding(f.source, "deny")
		st, b, _ := f.forward(f.aliceC, f.dest, "d1", f.source, f.secret["id"].(string))
		if st != 403 || b["error"].(map[string]any)["code"] != "forwarding_not_allowed" {
			t.Fatalf("%d %v", st, b)
		}
		p := financeOK(t, f.s, "GET", f.root()+"/conversations/"+f.dest+"/forwards/preview?sourceConversationId="+f.source+"&sourceMessageId="+f.secret["id"].(string), nil, f.aliceC)
		if p["allowed"] != false || p["reason"] != "forwarding_not_allowed" {
			t.Fatalf("preview %v", p)
		}
	})
	t.Run("outsider to source gets not_found even under deny", func(t *testing.T) {
		f := newForwardFixture(t)
		f.setForwarding(f.source, "deny")
		if st, _, _ := f.forward(f.carolC, f.dest, "d2", f.source, f.secret["id"].(string)); st != 404 {
			t.Fatalf("%d", st)
		}
	})
	t.Run("destination the forwarder cannot post in", func(t *testing.T) {
		f := newForwardFixture(t)
		// Bob is not in the private destination: not_found.
		if st, _, _ := f.forward(f.bobC, f.dest, "d3", f.source, f.secret["id"].(string)); st != 404 {
			t.Fatalf("non-member destination %d", st)
		}
		// Alice is a plain member of an announcement channel: forbidden.
		financeOK(t, f.s, "PATCH", f.root()+"/conversations/"+f.dest, map[string]any{"expectedVersion": conversationVersionOf(f.scheduleFixture, f.dest), "postingPolicy": "announcement"}, f.founderC)
		if st, _, _ := f.forward(f.aliceC, f.dest, "d4", f.source, f.secret["id"].(string)); st != 403 {
			t.Fatalf("announcement destination %d", st)
		}
		b := financeOK(t, f.s, "GET", f.root()+"/conversations/"+f.dest+"/forwards/preview?sourceConversationId="+f.source+"&sourceMessageId="+f.secret["id"].(string), nil, f.aliceC)
		if b["allowed"] != false || b["reason"] != "cannot_post" {
			t.Fatal("preview allows an announcement destination")
		}
	})
	t.Run("pre-join message after a rejoin", func(t *testing.T) {
		f := newForwardFixture(t)
		for _, active := range []bool{false, true} {
			financeOK(t, f.s, "POST", f.root()+"/conversations/"+f.source+"/members", map[string]any{"expectedVersion": conversationVersionOf(f.scheduleFixture, f.source), "userId": f.alice, "role": "member", "active": active}, f.founderC)
		}
		if st, _, _ := f.forward(f.aliceC, f.dest, "d5", f.source, f.secret["id"].(string)); st != 404 {
			t.Fatalf("pre-join forward %d", st)
		}
	})
	t.Run("pre-join message of a from_join channel", func(t *testing.T) {
		f := newForwardFixture(t)
		m := &membershipFixture{t: t, s: f.s, cid: f.cid, ownerC: f.founderC}
		channel := m.room(map[string]any{"title": "News", "kind": "channel", "public": true, "historyVisibility": "from_join", "participantIds": []string{f.founder}, "forwarding": "selected"})
		early := sendMessage(t, f.s, f.founderC, f.cid, channel, "early", "Before Alice joined")
		financeOK(t, f.s, "POST", f.root()+"/conversations/"+channel+"/join", map[string]any{}, f.aliceC)
		late := sendMessage(t, f.s, f.founderC, f.cid, channel, "late", "After Alice joined")
		if st, _, _ := f.forward(f.aliceC, f.dest, "d6", channel, early["id"].(string)); st != 404 {
			t.Fatalf("pre-join forward %d", st)
		}
		if st, _, w := f.forward(f.aliceC, f.dest, "d7", channel, late["id"].(string)); st != 200 {
			t.Fatalf("post-join forward %d %s", st, w)
		}
	})
	t.Run("full public channel needs no opt-in and links for everyone", func(t *testing.T) {
		f := newForwardFixture(t)
		m := &membershipFixture{t: t, s: f.s, cid: f.cid, ownerC: f.founderC}
		channel := m.room(map[string]any{"title": "Town", "kind": "channel", "public": true, "participantIds": []string{f.founder}})
		msg := sendMessage(t, f.s, f.founderC, f.cid, channel, "town", "Public note")
		st, b, w := f.forward(f.aliceC, f.dest, "d8", channel, msg["id"].(string))
		if st != 200 {
			t.Fatal(st, w)
		}
		v, _ := f.readAs(f.carolC, f.dest, b["message"].(map[string]any)["id"].(string))
		if ref := v["forwardedFrom"].(map[string]any); ref["accessible"] != true || ref["conversationId"] != channel {
			t.Fatalf("public source reference %v", ref)
		}
		// A from_join public channel is not company-readable: it needs the opt-in.
		closed := m.room(map[string]any{"title": "Closed", "kind": "channel", "public": true, "historyVisibility": "from_join", "participantIds": []string{f.founder}})
		financeOK(t, f.s, "POST", f.root()+"/conversations/"+closed+"/join", map[string]any{}, f.aliceC)
		inner := sendMessage(t, f.s, f.founderC, f.cid, closed, "inner", "Inner note")
		if st, _, _ := f.forward(f.aliceC, f.dest, "d9", closed, inner["id"].(string)); st != 403 {
			t.Fatalf("from_join without opt-in %d", st)
		}
	})
	t.Run("banned from the source", func(t *testing.T) {
		f := newForwardFixture(t)
		m := &membershipFixture{t: t, s: f.s, cid: f.cid, ownerC: f.founderC}
		channel := m.room(map[string]any{"title": "Town", "kind": "channel", "public": true, "participantIds": []string{f.founder}})
		msg := sendMessage(t, f.s, f.founderC, f.cid, channel, "town", "Public note")
		financeOK(t, f.s, "POST", f.root()+"/conversations/"+channel+"/bans", map[string]any{"userId": f.alice}, f.founderC)
		if st, _, _ := f.forward(f.aliceC, f.dest, "d10", channel, msg["id"].(string)); st != 404 {
			t.Fatalf("banned source %d", st)
		}
	})
	t.Run("removed source message and cross-company", func(t *testing.T) {
		f := newForwardFixture(t)
		financeOK(t, f.s, "PATCH", f.root()+"/conversations/"+f.source+"/messages/"+f.secret["id"].(string), map[string]any{"expectedRevision": 1, "removed": true}, f.bobC)
		if st, _, _ := f.forward(f.aliceC, f.dest, "d11", f.source, f.secret["id"].(string)); st != 404 {
			t.Fatalf("removed source %d", st)
		}
		st, other, _ := req(t, f.s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, f.founderC)
		if st != 200 {
			t.Fatal(st)
		}
		otherRoom := newConversation(t, f.s, f.founderC, other["id"].(string), []string{f.founder}, "group")
		if st, _, _ := f.forward(f.founderC, f.dest, "d12", otherRoom, "msg_x"); st != 404 {
			t.Fatalf("cross-company source %d", st)
		}
	})
}
