package platform

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
)

// T021: every message action of the rich composer is authorized on the
// server. This table runs each action for each principal and compares the
// status with the expected one; cross-tenant principals must get the same
// not_found as for an ID that never existed, with nothing of the room in
// the answer. It complements TestRevocationMatrix (T018), which covers the
// transitions; here the principals are fixed and the actions vary.
type actionFixture struct {
	s                                     *Server
	cid, otherCID, room, word             string
	owner, author, peer, viewer, outsider string
	removed, eve                          string
	cookies                               map[string]*http.Cookie
	target                                string // the author's rich message
	sequence                              int
}

const actionWord = "basaltquorum"

func newActionFixture(t *testing.T) *actionFixture {
	t.Helper()
	s, _ := testServer(t)
	f := &actionFixture{s: s, word: actionWord, cookies: map[string]*http.Cookie{}}
	ownerC := login(t, s, "founder@example.com")
	f.cid, f.owner = firstCompany(t, s, ownerC), me(t, s, ownerC)
	f.cookies["owner"] = ownerC
	for _, who := range []string{"author", "peer", "viewer", "outsider", "removed"} {
		id := addPerson(t, s, ownerC, f.cid, who+"@example.com", "member")
		f.cookies[who] = login(t, s, who+"@example.com")
		switch who {
		case "author":
			f.author = id
		case "peer":
			f.peer = id
		case "viewer":
			f.viewer = id
		case "outsider":
			f.outsider = id
		case "removed":
			f.removed = id
		}
	}
	st, other, w := req(t, s, "POST", "/api/companies", map[string]any{"name": "Tenant B", "slug": "tenant-b", "timezone": "UTC", "color": "#6366F1"}, ownerC)
	if st != 200 {
		t.Fatal(st, w.Body.String())
	}
	f.otherCID = other["id"].(string)
	f.eve = addPerson(t, s, ownerC, f.otherCID, "eve@example.com", "member")
	f.cookies["eve"] = login(t, s, "eve@example.com")
	f.room = newConversation(t, s, ownerC, f.cid, []string{f.owner, f.author, f.peer, f.viewer, f.removed}, "group")
	f.setMember(t, f.viewer, "viewer", true)
	f.target = f.post(t, "author", "**Quarterly** "+f.word+" @peer", []string{f.peer})
	f.setMember(t, f.removed, "member", false)
	return f
}

func (f *actionFixture) setMember(t *testing.T, user, role string, active bool) {
	t.Helper()
	var c Conversation
	if e := f.s.db.First(&c, "company_id=? AND id=?", f.cid, f.room).Error; e != nil {
		t.Fatal(e)
	}
	financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.room+"/members", map[string]any{"expectedVersion": c.Version, "userId": user, "role": role, "active": active}, f.cookies["owner"])
}

func (f *actionFixture) post(t *testing.T, who, body string, mentions []string) string {
	t.Helper()
	f.sequence++
	m := financeOK(t, f.s, "POST", "/api/companies/"+f.cid+"/conversations/"+f.room+"/messages", map[string]any{"clientMessageId": fmt.Sprintf("fixture-%d", f.sequence), "body": body, "format": richTextFormat, "mentionIds": mentions}, f.cookies[who])["message"].(map[string]any)
	return m["id"].(string)
}

func (f *actionFixture) revision(t *testing.T, id string) int64 {
	t.Helper()
	var m Message
	if e := f.s.db.First(&m, "id=?", id).Error; e != nil {
		t.Fatal(e)
	}
	return m.Revision
}

type messageAction struct {
	name string
	// run performs the action as the principal through the given company
	// path and returns the HTTP status and body.
	run func(t *testing.T, f *actionFixture, cookie *http.Cookie, company, who string) (int, string)
}

func (f *actionFixture) call(t *testing.T, method, path string, body any, cookie *http.Cookie) (int, string) {
	t.Helper()
	st, _, w := req(t, f.s, method, path, body, cookie)
	return st, w.Body.String()
}

var messageActions = []messageAction{
	{"send_rich", func(t *testing.T, f *actionFixture, c *http.Cookie, company, who string) (int, string) {
		return f.call(t, "POST", company+"/conversations/"+f.room+"/messages", map[string]any{"clientMessageId": "send-" + who, "body": "**hello**", "format": richTextFormat}, c)
	}},
	{"reply", func(t *testing.T, f *actionFixture, c *http.Cookie, company, who string) (int, string) {
		return f.call(t, "POST", company+"/conversations/"+f.room+"/messages", map[string]any{"clientMessageId": "reply-" + who, "body": "> quoted\nreply", "format": richTextFormat, "replyToId": f.target}, c)
	}},
	{"mention_member", func(t *testing.T, f *actionFixture, c *http.Cookie, company, who string) (int, string) {
		return f.call(t, "POST", company+"/conversations/"+f.room+"/messages", map[string]any{"clientMessageId": "mention-" + who, "body": "@peer", "format": richTextFormat, "mentionIds": []string{f.peer}}, c)
	}},
	{"mention_non_member", func(t *testing.T, f *actionFixture, c *http.Cookie, company, who string) (int, string) {
		return f.call(t, "POST", company+"/conversations/"+f.room+"/messages", map[string]any{"clientMessageId": "outsider-" + who, "body": "@outsider", "format": richTextFormat, "mentionIds": []string{f.outsider}}, c)
	}},
	{"mention_other_tenant", func(t *testing.T, f *actionFixture, c *http.Cookie, company, who string) (int, string) {
		return f.call(t, "POST", company+"/conversations/"+f.room+"/messages", map[string]any{"clientMessageId": "eve-" + who, "body": "@eve", "format": richTextFormat, "mentionIds": []string{f.eve}}, c)
	}},
	{"edit_author_message", func(t *testing.T, f *actionFixture, c *http.Cookie, company, who string) (int, string) {
		return f.call(t, "PATCH", company+"/conversations/"+f.room+"/messages/"+f.target, map[string]any{"expectedRevision": f.revision(t, f.target), "body": "**Edited** by " + who, "format": richTextFormat}, c)
	}},
	{"narrow_mentions", func(t *testing.T, f *actionFixture, c *http.Cookie, company, who string) (int, string) {
		return f.call(t, "PATCH", company+"/conversations/"+f.room+"/messages/"+f.target, map[string]any{"expectedRevision": f.revision(t, f.target), "body": "No mention", "mentionIds": []string{}}, c)
	}},
	{"delete_author_message", func(t *testing.T, f *actionFixture, c *http.Cookie, company, who string) (int, string) {
		id := f.post(t, "author", "Removable "+who, nil)
		return f.call(t, "PATCH", company+"/conversations/"+f.room+"/messages/"+id, map[string]any{"expectedRevision": 1, "removed": true}, c)
	}},
	{"pin", func(t *testing.T, f *actionFixture, c *http.Cookie, company, who string) (int, string) {
		return f.call(t, "POST", company+"/conversations/"+f.room+"/messages/"+f.target+"/pin", map[string]any{"pinned": true, "expectedRevision": f.revision(t, f.target)}, c)
	}},
	{"react", func(t *testing.T, f *actionFixture, c *http.Cookie, company, who string) (int, string) {
		return f.call(t, "POST", company+"/conversations/"+f.room+"/messages/"+f.target+"/reactions", map[string]any{"emoji": "👍", "active": true}, c)
	}},
	{"read_interactions", func(t *testing.T, f *actionFixture, c *http.Cookie, company, who string) (int, string) {
		return f.call(t, "GET", company+"/conversations/"+f.room+"/messages/"+f.target+"/interactions", nil, c)
	}},
	// Opening a message link resolves through the scoped thread read.
	{"open_message_link", func(t *testing.T, f *actionFixture, c *http.Cookie, company, who string) (int, string) {
		return f.call(t, "GET", company+"/conversations/"+f.room+"/messages/"+f.target+"/thread", nil, c)
	}},
	{"capabilities", func(t *testing.T, f *actionFixture, c *http.Cookie, company, who string) (int, string) {
		return f.call(t, "GET", company+"/connect/v2/capabilities", nil, c)
	}},
}

func TestMessageActionAuthorityMatrix(t *testing.T) {
	// Expected status per principal and action. Room roles: owner (manager),
	// author and peer (members), viewer (read-only); outsider is a company
	// member outside the private room; removed left the room; eve belongs to
	// tenant B only; "owner via B" is a member of both tenants using B's path.
	const ok, forbidden, notFound, unprocessable = 200, 403, 404, 422
	reader := map[string]int{"read_interactions": ok, "open_message_link": ok, "capabilities": ok}
	poster := map[string]int{"send_rich": ok, "reply": ok, "mention_member": ok, "mention_non_member": unprocessable, "mention_other_tenant": unprocessable, "react": ok}
	merge := func(maps ...map[string]int) map[string]int {
		out := map[string]int{}
		for _, m := range maps {
			for k, v := range m {
				out[k] = v
			}
		}
		return out
	}
	hidden := func(capabilities int) map[string]int {
		out := map[string]int{}
		for _, a := range messageActions {
			out[a.name] = notFound
		}
		out["capabilities"] = capabilities
		return out
	}
	rows := []struct {
		principal, cookie, company string
		want                       map[string]int
	}{
		{"author", "author", "A", merge(reader, poster, map[string]int{"edit_author_message": ok, "narrow_mentions": ok, "delete_author_message": ok, "pin": forbidden})},
		{"owner (room manager)", "owner", "A", merge(reader, poster, map[string]int{"edit_author_message": forbidden, "narrow_mentions": forbidden, "delete_author_message": ok, "pin": ok})},
		{"peer", "peer", "A", merge(reader, poster, map[string]int{"edit_author_message": forbidden, "narrow_mentions": forbidden, "delete_author_message": forbidden, "pin": forbidden})},
		// A room member's participant verdict (another tenant's ID is not an
		// active company member) is decided with the room lock, before the
		// posting role; it reveals nothing a member cannot already see.
		{"viewer", "viewer", "A", merge(reader, map[string]int{"send_rich": forbidden, "reply": forbidden, "mention_member": forbidden, "mention_non_member": forbidden, "mention_other_tenant": unprocessable, "react": forbidden, "edit_author_message": forbidden, "narrow_mentions": forbidden, "delete_author_message": forbidden, "pin": forbidden})},
		{"outsider (company, not room)", "outsider", "A", hidden(ok)},
		{"removed from room", "removed", "A", hidden(ok)},
		{"eve (tenant B) with A's path", "eve", "A", hidden(notFound)},
		{"eve (tenant B) with B's path", "eve", "B", hidden(ok)},
		{"owner via tenant B's path", "owner", "B", hidden(ok)},
	}
	var table strings.Builder
	table.WriteString("\n| principal |")
	for _, a := range messageActions {
		table.WriteString(" " + a.name + " |")
	}
	table.WriteString("\n|---|" + strings.Repeat("---|", len(messageActions)) + "\n")
	for _, row := range rows {
		t.Run(row.principal, func(t *testing.T) {
			f := newActionFixture(t)
			company := "/api/companies/" + f.cid
			if row.company == "B" {
				company = "/api/companies/" + f.otherCID
			}
			table.WriteString("| " + row.principal + " |")
			// The answer for a message that never existed, to a room member.
			_, never := f.call(t, "GET", "/api/companies/"+f.cid+"/conversations/"+f.room+"/messages/msg_never/thread", nil, f.cookies["peer"])
			for _, a := range messageActions {
				got, body := a.run(t, f, f.cookies[row.cookie], company, strings.ReplaceAll(row.cookie+row.company, " ", ""))
				want := row.want[a.name]
				mark := fmt.Sprint(got)
				if got != want {
					mark += fmt.Sprintf(" (UNEXPECTED, want %d)", want)
					t.Errorf("%s: %s answered %d, want %d: %s", row.principal, a.name, got, want, body)
				}
				table.WriteString(" " + mark + " |")
				if got == notFound && body != never {
					t.Errorf("%s: %s not_found differs from a never-existing ID\n got %s\nwant %s", row.principal, a.name, body, never)
				}
				if got >= 400 && (strings.Contains(body, f.word) || strings.Contains(body, f.target)) {
					t.Errorf("%s: %s leaked room content: %s", row.principal, a.name, body)
				}
			}
			table.WriteString("\n")
		})
	}
	t.Log(table.String())
}

// A mention of another tenant's user and of an ID that never existed are
// refused identically, and nobody outside the room gets a mention entry.
func TestMentionsNeverEnumerateOrNotifyOutsiders(t *testing.T) {
	f := newActionFixture(t)
	path := "/api/companies/" + f.cid + "/conversations/" + f.room + "/messages"
	probe := func(id string) (int, string) {
		return f.call(t, "POST", path, map[string]any{"clientMessageId": "probe-" + id, "body": "@x", "format": richTextFormat, "mentionIds": []string{id}}, f.cookies["author"])
	}
	evest, eve := probe(f.eve)
	nost, never := probe("usr_never_existed")
	if evest != 422 || nost != 422 || eve != never {
		t.Fatalf("other-tenant mention %d %s differs from unknown ID %d %s", evest, eve, nost, never)
	}
	if st, body := probe(f.outsider); st != 422 || strings.Contains(body, "outsider") {
		t.Fatalf("non-member mention %d %s", st, body)
	}
	// The two refusals differ, and only by company-level facts the room
	// member already has from the company directory: an ID that is not an
	// active member of this company (another tenant's user or an ID that never
	// existed, answered identically above) versus an active company member
	// who is not in this room.
	if !strings.Contains(eve, "Participants must be active company members.") {
		t.Fatalf("other-tenant mention message: %s", eve)
	}
	if _, body := probe(f.outsider); !strings.Contains(body, "Mention only current conversation participants.") {
		t.Fatalf("non-member mention message: %s", body)
	}
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 100); e != nil {
		t.Fatal(e)
	}
	// Neither the other tenant's user nor the company member outside the
	// room has any inbox entry (mention or otherwise) for the room.
	var count int64
	if e := f.s.db.Model(&CommunicationInbox{}).Where("user_id IN ? AND conversation_id = ?", []string{f.eve, f.outsider}, f.room).Count(&count).Error; e != nil || count != 0 {
		t.Fatalf("outsiders have %d inbox entries for the room (%v)", count, e)
	}
}
