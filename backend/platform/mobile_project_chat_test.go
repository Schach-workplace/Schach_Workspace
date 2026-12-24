package platform

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

// M11-T34.1: the team of a project has one chat, and nobody else gets in.
func TestMobileProjectChatTeam(t *testing.T) {
	s, _ := testServer(t)
	founder := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, founder)
	base := "/api/companies/" + cid
	anna := addPerson(t, s, founder, cid, "chat-anna@example.com", "member")
	ben := addPerson(t, s, founder, cid, "chat-ben@example.com", "member")
	admin := addPerson(t, s, founder, cid, "chat-admin@example.com", "admin")
	annaC, benC, adminC := login(t, s, "chat-anna@example.com"), login(t, s, "chat-ben@example.com"), login(t, s, "chat-admin@example.com")
	project := financeOK(t, s, "POST", base+"/projects", map[string]any{"name": "Phoenix Tower", "ownerId": me(t, s, founder), "memberIds": []string{anna}}, founder)["id"].(string)
	path := base + "/projects/" + project
	open := path + "/conversation"
	chat := func(c *http.Cookie) any {
		t.Helper()
		link, found := financeOK(t, s, "GET", path, nil, c)["chat"].(map[string]any)
		if !found {
			return nil
		}
		return link["conversationId"]
	}
	if chat(founder) != "" || chat(annaC) != "" || chat(adminC) != nil {
		t.Fatal("before the chat exists", chat(founder), chat(annaC), chat(adminC))
	}
	other := otherCompany(t, s, founder)
	refused := func(name string) {
		t.Helper()
		for _, test := range []struct {
			who    string
			path   string
			cookie *http.Cookie
			want   int
		}{
			{"no session", open, nil, 401},
			{"cannot see the project", open, benC, 404},
			{"not in the team", open, adminC, 403},
			{"project of another company", "/api/companies/" + other + "/projects/" + project + "/conversation", founder, 404},
			{"company without membership", "/api/companies/" + other + "/projects/" + project + "/conversation", annaC, 403},
		} {
			if st, _, _ := req(t, s, "POST", test.path, nil, test.cookie); st != test.want {
				t.Fatal(name, test.who, st)
			}
		}
	}
	refused("before")
	var links int64
	if e := s.db.Model(&ProjectConversation{}).Count(&links).Error; e != nil || links != 0 {
		t.Fatal("a refused person made a chat", links, e)
	}

	// Twice: at the same time on PostgreSQL, one after the other on SQLite.
	var wg sync.WaitGroup
	answers := make(chan string, 2)
	for _, c := range []*http.Cookie{founder, annaC} {
		wg.Add(1)
		send := func() {
			defer wg.Done()
			st, b, _ := req(t, s, "POST", open, nil, c)
			answers <- fmt.Sprint(st, " ", b["conversationId"])
		}
		if os.Getenv("TEST_DATABASE_URL") != "" {
			go send()
		} else {
			send()
		}
	}
	wg.Wait()
	first, second := <-answers, <-answers
	room, found := strings.CutPrefix(first, "200 con_")
	if !found || first != second {
		t.Fatal("two chats", first, second)
	}
	room = "con_" + room
	refused("after")
	if chat(founder) != room || chat(annaC) != room || chat(adminC) != nil {
		t.Fatal("after the chat exists", chat(founder), chat(annaC), chat(adminC))
	}
	view := base + "/conversations/" + room
	one := financeOK(t, s, "GET", view, nil, annaC)["conversation"].(map[string]any)
	if one["title"] != "Phoenix Tower" || one["kind"] != "group" || one["public"] != false {
		t.Fatal(one)
	}
	sendMessage(t, s, annaC, cid, room, "hello", "Slab is poured")
	sees := func(name string, c *http.Cookie, want int) {
		t.Helper()
		if st, _, _ := req(t, s, "GET", view, nil, c); st != want {
			t.Fatal(name, st)
		}
	}
	sees("ben before", benC, 404)
	sees("admin before", adminC, 404)

	// Nobody is let in through the chat itself. Other groups work as before.
	add := func(id string) int {
		st, _, _ := req(t, s, "POST", base+"/conversations/"+id+"/members", map[string]any{"expectedVersion": currentConversationVersion(t, s, id), "userId": ben, "role": "member", "active": true}, founder)
		return st
	}
	group := newConversation(t, s, founder, cid, []string{anna}, "group")
	if add(room) != 422 || add(group) != 200 {
		t.Fatal("members of a chat")
	}
	if st, _, _ := req(t, s, "POST", view+"/invitations", map[string]any{"userId": ben}, founder); st != 422 {
		t.Fatal("invitation", st)
	}
	sees("ben refused", benC, 404)

	// The team decides, in the same commit.
	financeOK(t, s, "PATCH", path, map[string]any{"version": 1, "name": "Phoenix Tower 2", "memberIds": []string{ben}}, founder)
	sees("anna left the team", annaC, 404)
	if one := financeOK(t, s, "GET", view, nil, benC)["conversation"].(map[string]any); one["title"] != "Phoenix Tower 2" {
		t.Fatal("title", one)
	}
	if st, _, _ := req(t, s, "POST", open, nil, annaC); st != 404 {
		t.Fatal("anna opens", st)
	}

	// A person who left stays out until they open the chat again.
	financeOK(t, s, "POST", view+"/leave", map[string]any{}, benC)
	financeOK(t, s, "PATCH", path, map[string]any{"version": 2, "name": "Phoenix"}, founder)
	sees("ben left the chat", benC, 404)
	if chat(benC) != "" {
		t.Fatal("link after leaving", chat(benC))
	}
	if again := financeOK(t, s, "POST", open, nil, benC)["conversationId"]; again != room {
		t.Fatal("ben opens again", again)
	}
	sees("ben is back", benC, 200)

	// A new owner of the project comes in, the old one goes out.
	financeOK(t, s, "PATCH", path, map[string]any{"version": 3, "ownerId": admin}, founder)
	sees("old owner", founder, 404)
	sees("new owner", adminC, 200)
	roles := map[string]string{}
	var rows []ConversationMember
	if e := s.db.Where("conversation_id = ? AND active = ?", room, true).Find(&rows).Error; e != nil {
		t.Fatal(e)
	}
	for _, row := range rows {
		roles[row.UserID] = row.Role
	}
	if len(roles) != 2 || roles[admin] != "moderator" || roles[ben] != "member" {
		t.Fatal("people of the chat", roles)
	}
}

// A viewer of the team reads the chat, but does not make it.
func TestMobileProjectChatViewer(t *testing.T) {
	s, _ := testServer(t)
	founder := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, founder)
	viewer := addPerson(t, s, founder, cid, "chat-viewer@example.com", "viewer")
	viewerC := login(t, s, "chat-viewer@example.com")
	project := financeOK(t, s, "POST", "/api/companies/"+cid+"/projects", map[string]any{"name": strings.Repeat("ü", 70), "ownerId": me(t, s, founder), "memberIds": []string{viewer}}, founder)["id"].(string)
	path := "/api/companies/" + cid + "/projects/" + project
	if _, found := financeOK(t, s, "GET", path, nil, viewerC)["chat"]; found {
		t.Fatal("viewer is offered a chat that does not exist")
	}
	if st, _, _ := req(t, s, "POST", path+"/conversation", nil, viewerC); st != 403 {
		t.Fatal("viewer made the chat", st)
	}
	room := financeOK(t, s, "POST", path+"/conversation", nil, founder)["conversationId"].(string)
	if again := financeOK(t, s, "POST", path+"/conversation", nil, viewerC)["conversationId"]; again != room {
		t.Fatal("viewer opens", again)
	}
	// A long name is cut between two letters.
	one := financeOK(t, s, "GET", "/api/companies/"+cid+"/conversations/"+room, nil, viewerC)["conversation"].(map[string]any)
	if one["title"] != strings.Repeat("ü", 60) {
		t.Fatal("title", one["title"])
	}
	if st, _, _ := req(t, s, "POST", "/api/companies/"+cid+"/conversations/"+room+"/messages", map[string]any{"clientMessageId": "viewer", "body": "No"}, viewerC); st != 403 {
		t.Fatal("viewer wrote", st)
	}
}

// M11-T34.1: a meeting can name a project, and only its readers see it.
func TestMobileProjectChatMeeting(t *testing.T) {
	f := newMeetingFixture(t)
	add := func(root, name string, team ...string) string {
		t.Helper()
		body := map[string]any{"name": name, "ownerId": f.owner}
		if len(team) > 0 {
			body["memberIds"] = team
		}
		return financeOK(t, f.s, "POST", root+"/projects", body, f.ownerC)["id"].(string)
	}
	project, second := add(f.root, "Phoenix Tower", f.alice), add(f.root, "Second project")
	foreign := add("/api/companies/"+otherCompany(t, f.s, f.ownerC), "Foreign project")

	// A hidden, a foreign and an unknown project give the same answer.
	messages := map[string]bool{}
	for _, id := range []string{second, foreign, "unknown"} {
		st, b, _ := req(t, f.s, "POST", f.root+"/meetings", f.body(map[string]any{"projectId": id, "inviteeIds": []string{f.bob}}), f.aliceC)
		if st != 422 {
			t.Fatal("project without the right", id, st)
		}
		messages[fmt.Sprint(b)] = true
	}
	if len(messages) != 1 {
		t.Fatal("the answers tell which project exists", messages)
	}

	body := f.body(map[string]any{"projectId": project, "retryKey": "project-meeting"})
	id := financeOK(t, f.s, "POST", f.root+"/meetings", body, f.ownerC)["id"].(string)
	if again := financeOK(t, f.s, "POST", f.root+"/meetings", body, f.ownerC)["id"]; again != id {
		t.Fatal("retry", again)
	}
	body["projectId"] = second
	if st, _, _ := req(t, f.s, "POST", f.root+"/meetings", body, f.ownerC); st != 409 {
		t.Fatal("changed retry", st)
	}
	path := f.root + "/meetings/" + id
	named := func(row map[string]any) bool {
		_, hasID := row["projectId"]
		_, hasName := row["projectName"]
		if hasID != hasName || (hasID && (row["projectId"] != project || row["projectName"] != "Phoenix Tower")) {
			t.Fatal("project of a meeting", row["projectId"], row["projectName"])
		}
		return hasID
	}
	today := time.Now().UTC()
	list := f.root + "/meetings?timeZone=UTC&from=" + today.Format(time.DateOnly) + "&to=" + today.AddDate(0, 0, 7).Format(time.DateOnly)
	for _, test := range []struct {
		name  string
		c     *http.Cookie
		sees  bool
		found int
	}{{"organizer", f.ownerC, true, 1}, {"team", f.aliceC, true, 1}, {"invited only", f.bobC, false, 0}} {
		if named(financeOK(t, f.s, "GET", path, nil, test.c)) != test.sees {
			t.Fatal(test.name, "detail")
		}
		all := occurrencesOf(financeOK(t, f.s, "GET", list, nil, test.c))
		if len(all) != 1 || named(all[0]) != test.sees {
			t.Fatal(test.name, "calendar", all)
		}
		if rows := occurrencesOf(financeOK(t, f.s, "GET", list+"&projectId="+project, nil, test.c)); len(rows) != test.found {
			t.Fatal(test.name, "filter", rows)
		}
	}
	for _, other := range []string{second, foreign, "unknown"} {
		if rows := occurrencesOf(financeOK(t, f.s, "GET", list+"&projectId="+other, nil, f.ownerC)); len(rows) != 0 {
			t.Fatal("filter", other, rows)
		}
	}

	// An old client does not send the project and does not lose it.
	if !named(financeOK(t, f.s, "PATCH", path, map[string]any{"expectedVersion": 1, "title": "Slab pour"}, f.ownerC)) {
		t.Fatal("old client removed the project")
	}
	if st, _, _ := req(t, f.s, "PATCH", path, map[string]any{"expectedVersion": 2, "projectId": ""}, f.aliceC); st != 403 {
		t.Fatal("attendee changed the project", st)
	}
	if st, _, _ := req(t, f.s, "PATCH", path, map[string]any{"expectedVersion": 2, "projectId": foreign}, f.ownerC); st != 422 {
		t.Fatal("foreign project", st)
	}
	if named(financeOK(t, f.s, "PATCH", path, map[string]any{"expectedVersion": 2, "projectId": ""}, f.ownerC)) {
		t.Fatal("project not removed")
	}
	if named(f.create(f.ownerC, nil)) {
		t.Fatal("old answer changed")
	}
	if raw, e := json.Marshal(meetingCreateInput{}); e != nil || strings.Contains(string(raw), "projectId") {
		t.Fatal("hash of an old request changed", string(raw), e)
	}
}

// A series that is split keeps its project.
func TestMobileProjectChatMeetingSplit(t *testing.T) {
	f := newMeetingFixture(t)
	project := financeOK(t, f.s, "POST", f.root+"/projects", map[string]any{"name": "Phoenix Tower", "ownerId": f.owner}, f.ownerC)["id"].(string)
	clock := time.Now().UTC()
	f.at(&clock)
	monday := nextMonday(clock)
	id := f.create(f.ownerC, map[string]any{"kind": "recurring", "projectId": project, "localStart": monday.Format(wallTimeLayout),
		"recurrence": map[string]any{"frequency": "weekly", "interval": 1, "byDay": []string{"MO"}, "count": 6}})["id"].(string)
	clock = monday.AddDate(0, 0, 1)
	next := f.splitDuration(id, 45)
	if view := financeOK(t, f.s, "GET", f.root+"/meetings/"+next, nil, f.ownerC); view["projectId"] != project {
		t.Fatal("project after the split", view["projectId"])
	}
}

// Migrations 126 and 127 are the same files for both migration owners.
func TestMobileProjectChatMigrationMirror(t *testing.T) {
	for _, name := range []string{
		"126_mobile_project_chat.up.sql", "126_mobile_project_chat.down.sql",
		"127_mobile_task_repeat_time.up.sql", "127_mobile_task_repeat_time.down.sql",
	} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || string(a) != string(b) {
			t.Fatal(name, "differs", e1, e2)
		}
	}
}
