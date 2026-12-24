package platform

import (
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

// projectRow reads the project list and returns one project, or nil.
func projectRow(t *testing.T, s *Server, cid, query, id string, c *http.Cookie) map[string]any {
	t.Helper()
	for _, raw := range financeOK(t, s, "GET", "/api/companies/"+cid+"/projects"+query, nil, c)["projects"].([]any) {
		if row := raw.(map[string]any); row["id"] == id {
			return row
		}
	}
	return nil
}

// M11-T33.1: the numbers of a project count only the tasks the reader may see.
func TestMobileProjListNumbers(t *testing.T) {
	s, a := planningFixture(t)
	founder := login(t, s, "founder@example.com")
	cid := a.Company.ID
	uid := addPerson(t, s, founder, cid, "numbers-member@example.com", "member")
	member := login(t, s, "numbers-member@example.com")
	project := financeOK(t, s, "POST", "/api/companies/"+cid+"/projects", map[string]any{"name": "Phoenix Tower", "ownerId": a.User.ID}, founder)["id"].(string)
	empty := financeOK(t, s, "POST", "/api/companies/"+cid+"/projects", map[string]any{"name": "Empty", "ownerId": a.User.ID}, founder)["id"].(string)
	blocked := calendarFixtureTask(a, a.User.ID, "numbers-blocked", "2190-01-01", "blocked")
	blocked.BlockerReason = "Drawing is missing"
	own := calendarFixtureTask(a, uid, "numbers-own", "2020-01-01", "blocked")
	own.BlockerReason = "Lift is broken"
	timed := calendarFixtureTask(a, a.User.ID, "numbers-timed", "2020-01-01", "in_progress")
	timed.DeadlineMode, timed.DueAt, timed.DueTimezone = "timed", "2020-01-01T10:00:00Z", "UTC"
	tasks := []Task{
		calendarFixtureTask(a, a.User.ID, "numbers-late", "2020-01-01", "todo"),
		calendarFixtureTask(a, a.User.ID, "numbers-done", "2020-01-01", "done"),
		calendarFixtureTask(a, a.User.ID, "numbers-undated", "", "todo"),
		blocked, own, timed,
	}
	for i := range tasks {
		tasks[i].ProjectID = project
	}
	if e := s.db.Create(&tasks).Error; e != nil {
		t.Fatal(e)
	}
	numbers := func(name, id string, c *http.Cookie, total, accepted, late, blocked float64) {
		t.Helper()
		row := projectRow(t, s, cid, "?counts=true", id, c)
		if row == nil {
			t.Fatal(name, "does not see the project")
		}
		summary := row["summary"].(map[string]any)
		if summary["total"] != total || summary["accepted"] != accepted || summary["late"] != late || summary["blocked"] != blocked {
			t.Fatal(name, summary)
		}
	}
	numbers("founder", project, founder, 6, 1, 3, 2)
	numbers("empty project", empty, founder, 0, 0, 0, 0)
	numbers("member", project, member, 1, 0, 1, 1)
	// The member has no task in the other project and does not see it.
	if row := projectRow(t, s, cid, "?counts=true", empty, member); row != nil {
		t.Fatal("hidden project", row)
	}
	// Without the option the old answer has no new field.
	for _, query := range []string{"", "?counts=false"} {
		row := projectRow(t, s, cid, query, project, founder)
		if _, found := row["summary"]; row == nil || found {
			t.Fatal("old answer changed", row)
		}
	}
	if st, _, _ := req(t, s, "GET", "/api/companies/"+cid+"/projects?counts=maybe", nil, founder); st != 422 {
		t.Fatal("unknown option", st)
	}
	other := otherCompany(t, s, founder)
	if row := projectRow(t, s, other, "?counts=true", project, founder); row != nil {
		t.Fatal("project in another company", row)
	}
	if st, _, _ := req(t, s, "GET", "/api/companies/"+other+"/projects?counts=true", nil, member); st != 403 {
		t.Fatal("company without membership", st)
	}
}

// M11-T33.2: the start date is optional, and an old client is not disturbed.
func TestMobileProjStartDate(t *testing.T) {
	s, a := planningFixture(t)
	founder := login(t, s, "founder@example.com")
	base := "/api/companies/" + a.Company.ID
	addPerson(t, s, founder, a.Company.ID, "start-member@example.com", "member")
	member := login(t, s, "start-member@example.com")
	start := func(id string) any {
		t.Helper()
		return financeOK(t, s, "GET", base+"/projects/"+id, nil, founder)["project"].(map[string]any)["startDate"]
	}
	old := financeOK(t, s, "POST", base+"/projects", map[string]any{"name": "Old client", "ownerId": a.User.ID, "dueDate": "2027-01-30"}, founder)["id"].(string)
	if start(old) != nil {
		t.Fatal("old answer changed", start(old))
	}
	body := map[string]any{"name": "Phoenix Tower", "ownerId": a.User.ID, "startDate": "2026-11-02", "dueDate": "2027-01-30", "retryKey": "start-once"}
	id := financeOK(t, s, "POST", base+"/projects", body, founder)["id"].(string)
	if again := financeOK(t, s, "POST", base+"/projects", body, founder)["id"]; again != id || start(id) != "2026-11-02" {
		t.Fatal("create", again, start(id))
	}
	path := base + "/projects/" + id
	for name, change := range map[string]map[string]any{
		"no date":       {"version": 1, "startDate": "2 November"},
		"after the end": {"version": 1, "startDate": "2027-02-01"},
	} {
		if st, _, _ := req(t, s, "PATCH", path, change, founder); st != 422 {
			t.Fatal(name, st)
		}
	}
	if st, _, _ := req(t, s, "PATCH", path, map[string]any{"version": 1, "startDate": "2026-12-01"}, member); st != 403 {
		t.Fatal("member changed the project", st)
	}
	other := otherCompany(t, s, founder)
	if st, _, _ := req(t, s, "PATCH", "/api/companies/"+other+"/projects/"+id, map[string]any{"version": 1, "startDate": "2026-12-01"}, founder); st != 404 {
		t.Fatal("project of another company", st)
	}
	// A client that does not know the start date can still move the end date.
	financeOK(t, s, "PATCH", path, map[string]any{"version": 1, "dueDate": "2026-10-01"}, founder)
	if start(id) != "2026-11-02" {
		t.Fatal("old client lost the start date", start(id))
	}
	change := map[string]any{"version": 2, "startDate": "", "dueDate": "2027-01-30"}
	financeOK(t, s, "PATCH", path, change, founder)
	if start(id) != nil {
		t.Fatal("start date not cleared", start(id))
	}
	if st, _, _ := req(t, s, "PATCH", path, change, founder); st != 409 {
		t.Fatal("repeated change", st)
	}
}

// mobileMilestone makes a milestone of the founder for the given fixture.
func mobileMilestone(t *testing.T, s *Server, cid, project, task, reviewer string, c *http.Cookie) string {
	t.Helper()
	return financeOK(t, s, "POST", "/api/companies/"+cid+"/projects/"+project+"/milestones", map[string]any{"retryKey": "mobile-milestone", "expectedProjectVersion": 1, "title": "Slab pour", "ownerId": me(t, s, c), "reviewerId": reviewer, "criteria": []any{map[string]any{"id": "c", "text": "Slab is poured"}}, "taskIds": []string{task}, "dueDate": "2026-10-20"}, c)["id"].(string)
}

// M11-T33.3: milestones with a due date are in the calendar, on request.
func TestMobileProjCalendarMilestones(t *testing.T) {
	s, cid, project, task, reviewer := milestoneFixture(t)
	founder := login(t, s, "founder@example.com")
	rc := login(t, s, "milestone-reviewer@example.com")
	addPerson(t, s, founder, cid, "calendar-outsider@example.com", "member")
	outsider := login(t, s, "calendar-outsider@example.com")
	id := mobileMilestone(t, s, cid, project, task, reviewer, founder)
	path := "/api/companies/" + cid + "/planning/calendar?from=2026-10-19&to=2026-10-25"
	rows := func(query string, c *http.Cookie) []any {
		t.Helper()
		return financeOK(t, s, "GET", path+"&milestones=true"+query, nil, c)["milestones"].([]any)
	}
	for name, c := range map[string]*http.Cookie{"founder": founder, "reviewer": rc} {
		found := rows("", c)
		if len(found) != 1 {
			t.Fatal(name, found)
		}
		row := found[0].(map[string]any)
		if row["id"] != id || row["projectId"] != project || row["projectName"] != "Release" || row["title"] != "Slab pour" || row["dueDate"] != "2026-10-20" || row["state"] != "draft" || row["criteria"] != nil {
			t.Fatal(name, row)
		}
	}
	if found := rows("", outsider); len(found) != 0 {
		t.Fatal("outsider", found)
	}
	for _, query := range []string{"&ownerId=" + reviewer, "&projectId=unknown", "&departmentId=unknown"} {
		if found := rows(query, founder); len(found) != 0 {
			t.Fatal(query, found)
		}
	}
	if found := rows("&projectId="+project, founder); len(found) != 1 {
		t.Fatal("project filter", found)
	}
	// Without the option the old answer has no new field.
	for _, query := range []string{"", "&milestones=false"} {
		if body := financeOK(t, s, "GET", path+query, nil, founder); len(body) != 4 {
			t.Fatal("old answer changed", body)
		}
	}
	if st, _, _ := req(t, s, "GET", path+"&milestones=maybe", nil, founder); st != 422 {
		t.Fatal("unknown option", st)
	}
	other := otherCompany(t, s, founder)
	if found := financeOK(t, s, "GET", "/api/companies/"+other+"/planning/calendar?from=2026-10-19&to=2026-10-25&milestones=true", nil, founder)["milestones"].([]any); len(found) != 0 {
		t.Fatal("another company", found)
	}
	// A time late in the evening in UTC is the next day in the company.
	if e := s.db.Model(&Company{}).Where("id=?", cid).Update("timezone", "Asia/Kolkata").Error; e != nil {
		t.Fatal(e)
	}
	change := func(fields map[string]any) {
		t.Helper()
		if e := s.db.Model(&ProjectMilestone{}).Where("id=?", id).Updates(fields).Error; e != nil {
			t.Fatal(e)
		}
	}
	change(map[string]any{"deadline_mode": "timed", "due_at": "2026-10-20T22:30:00Z", "due_timezone": "Asia/Kolkata"})
	if found := rows("", founder); len(found) != 1 || found[0].(map[string]any)["dueDate"] != "2026-10-21" {
		t.Fatal("timed", found)
	}
	// The same rule as in the list of the project: a hidden task in the history
	// hides the milestone.
	hidden := taskBody(me(t, s, founder))
	hidden["projectId"] = project
	secret := createTask(t, s, founder, cid, hidden)
	if e := s.db.Create(&MilestoneEvent{ID: "mobile-history", CompanyID: cid, MilestoneID: id, ActorID: me(t, s, founder), Action: "submit", Version: 2, CreatedAt: nowString(), Tasks: []MilestoneTaskBasis{{TaskID: secret, Version: 1}}, Assertions: []MilestoneAssertion{}}).Error; e != nil {
		t.Fatal(e)
	}
	if len(rows("", rc)) != 0 || len(rows("", founder)) != 1 {
		t.Fatal("history", rows("", rc), rows("", founder))
	}
	change(map[string]any{"state": "accepted"})
	if len(rows("", founder)) != 0 || len(rows("&openOnly=false", founder)) != 1 {
		t.Fatal("accepted", rows("", founder), rows("&openOnly=false", founder))
	}
}

// M11-T33.4: each step of a milestone is told once to the people who wait.
func TestMobileProjMilestoneNotices(t *testing.T) {
	s, cid, project, task, reviewer := milestoneFixture(t)
	founder := login(t, s, "founder@example.com")
	owner := me(t, s, founder)
	rc := login(t, s, "milestone-reviewer@example.com")
	adminID := addPerson(t, s, founder, cid, "notice-admin@example.com", "admin")
	admin := login(t, s, "notice-admin@example.com")
	id := mobileMilestone(t, s, cid, project, task, reviewer, founder)
	path := "/api/companies/" + cid + "/project-milestones/" + id + "/transition"
	basis := []any{map[string]any{"taskId": task, "version": 1}}
	step := func(action string, version int, extra map[string]any, c *http.Cookie) map[string]any {
		body := map[string]any{"retryKey": fmt.Sprintf("notice-%s-%d", action, version), "version": version, "expectedProjectVersion": 1, "action": action}
		for k, v := range extra {
			body[k] = v
		}
		// Twice: at the same time on PostgreSQL, one after the other on SQLite.
		var wg sync.WaitGroup
		codes := make(chan int, 2)
		for range 2 {
			wg.Add(1)
			send := func() { defer wg.Done(); st, _, _ := req(t, s, "POST", path, body, c); codes <- st }
			if os.Getenv("TEST_DATABASE_URL") != "" {
				go send()
			} else {
				send()
			}
		}
		wg.Wait()
		close(codes)
		for st := range codes {
			if st != 200 {
				t.Fatal(action, st)
			}
		}
		return body
	}
	told := func(name, title string, ownerWant, reviewerWant int64) {
		t.Helper()
		for uid, want := range map[string]int64{owner: ownerWant, reviewer: reviewerWant, adminID: 0} {
			var n int64
			if e := s.db.Model(&Notification{}).Where("company_id=? AND user_id=? AND kind='milestone' AND title=?", cid, uid, title).Count(&n).Error; e != nil || n != want {
				t.Fatal(name, uid, "was told", n, "want", want, e)
			}
		}
	}
	submit := map[string]any{"criteriaVersion": 1, "tasks": basis, "assertions": []any{map[string]any{"criterionId": "c", "statement": "Private statement"}}}
	step("submit", 1, submit, founder)
	told("submit", "Milestone sent for review", 0, 1)
	// A refused step tells nobody.
	if st, _, _ := req(t, s, "POST", path, map[string]any{"retryKey": "own", "version": 2, "expectedProjectVersion": 1, "action": "approve", "criteriaVersion": 1, "tasks": basis}, founder); st != 403 {
		t.Fatal("owner approved", st)
	}
	told("refused", "Milestone approved", 0, 0)
	step("request_changes", 2, map[string]any{"criteriaVersion": 1, "tasks": basis, "reason": "Private reason"}, rc)
	told("sent back", "Milestone sent back", 1, 0)
	step("submit", 3, submit, founder)
	told("second submit", "Milestone sent for review", 0, 2)
	step("approve", 4, map[string]any{"criteriaVersion": 1, "tasks": basis}, rc)
	told("approve", "Milestone approved", 1, 0)
	step("reopen", 5, map[string]any{"reason": "Private reason"}, admin)
	told("reopen", "Milestone reopened", 1, 1)
	// The updates are in the list of the person and hold no reason.
	list := financeOK(t, s, "GET", "/api/companies/"+cid+"/notifications?filter=unread", nil, rc)["items"].([]any)
	seen := 0
	for _, raw := range list {
		n := raw.(map[string]any)
		if n["kind"] == "milestone" {
			seen++
			if text := n["body"].(string); !strings.Contains(text, "Slab pour") || !strings.Contains(text, "Release") || strings.Contains(text, "Private") {
				t.Fatal(text)
			}
		}
	}
	if seen != 3 {
		t.Fatal("updates of the reviewer", seen)
	}
	// A reviewer who may no longer read the task is not told.
	if e := s.db.Model(&Task{}).Where("id=?", task).Update("reviewer_id", "").Error; e != nil {
		t.Fatal(e)
	}
	if e := s.db.Model(&ProjectMilestone{}).Where("id=?", id).Update("state", "accepted").Error; e != nil {
		t.Fatal(e)
	}
	step("reopen", 6, map[string]any{"reason": "Again"}, admin)
	told("reviewer without the right", "Milestone reopened", 2, 1)
}

// M11-T33.5: every request from chat can be reached, the newest first.
func TestMobileProjIntakePages(t *testing.T) {
	f := newFinanceFixture(t)
	sender, uid := f.person(t, "pages-sender@example.com", "member", f.department)
	outsider, _ := f.person(t, "pages-outsider@example.com", "member", f.department)
	room := newConversation(t, f.s, f.cookie, f.cid, []string{f.uid, uid}, "group")
	message := sendMessage(t, f.s, sender, f.cid, room, "pages", "Private context")["id"].(string)
	first := time.Date(2026, 10, 1, 8, 0, 0, 0, time.UTC)
	rows := []CommunicationRequest{}
	for i := range 101 {
		id := fmt.Sprintf("intake_page_%03d", i)
		// Two requests share each time.
		at := first.Add(time.Duration(i/2) * time.Second).Format(time.RFC3339Nano)
		rows = append(rows, CommunicationRequest{ID: id, CompanyID: f.cid, ConversationID: room, AnchorMessageID: message, SourceRevision: 1, CreatedBy: uid, RetryKey: id, RequestHash: id, DepartmentID: f.department, Title: id, State: "open", Version: 1, CreatedAt: at, UpdatedAt: at})
	}
	if e := f.db.CreateInBatches(&rows, 50).Error; e != nil {
		t.Fatal(e)
	}
	path := f.base() + "/communication/requests"
	legacy := financeOK(t, f.s, "GET", path, nil, sender)
	if list := legacy["requests"].([]any); len(legacy) != 1 || len(list) != 100 || list[0].(map[string]any)["id"] != rows[0].ID {
		t.Fatal("old answer changed", len(legacy), len(list))
	}
	next, cursor := 100, ""
	for _, want := range []int{60, 41} {
		query := path + "?limit=60"
		if cursor != "" {
			query += "&cursor=" + url.QueryEscape(cursor)
			if st, _, _ := req(t, f.s, "GET", query, nil, outsider); st != 422 {
				t.Fatal("cursor of another person", st)
			}
		}
		page := financeOK(t, f.s, "GET", query, nil, sender)
		list := page["requests"].([]any)
		if len(list) != want {
			t.Fatal("page", len(list), want)
		}
		for _, raw := range list {
			if id := raw.(map[string]any)["id"]; id != rows[next].ID {
				t.Fatal("order", id, rows[next].ID)
			}
			next--
		}
		cursor = page["nextCursor"].(string)
		if page["hasMore"] != (next >= 0) || (cursor != "") != (next >= 0) {
			t.Fatal("continuation", next, page["hasMore"])
		}
	}
	if list := financeOK(t, f.s, "GET", path+"?limit=60", nil, outsider)["requests"].([]any); len(list) != 0 {
		t.Fatal("outsider", len(list))
	}
	other := otherCompany(t, f.s, f.cookie)
	if list := financeOK(t, f.s, "GET", "/api/companies/"+other+"/communication/requests?limit=60", nil, f.cookie)["requests"].([]any); len(list) != 0 {
		t.Fatal("another company", len(list))
	}
	if st, _, _ := req(t, f.s, "GET", path+"?limit=101", nil, sender); st != 422 {
		t.Fatal("page too large", st)
	}
}

// M11-T33.6: a request can name a project, and only its readers see it.
func TestMobileProjWorkRequestProject(t *testing.T) {
	f := newWorkRequestFixture(t)
	base := "/api/companies/" + f.cid
	add := func(root, name, department string) string {
		t.Helper()
		return financeOK(t, f.s, "POST", root+"/projects", map[string]any{"name": name, "ownerId": me(t, f.s, f.founder), "departmentId": department}, f.founder)["id"].(string)
	}
	open, closed := add(base, "Phoenix Tower", f.ops), add(base, "Closed project", f.tech)
	foreign := add("/api/companies/"+otherCompany(t, f.s, f.founder), "Foreign project", "")
	body := func(key, project string) map[string]any {
		return map[string]any{"retryKey": key, "departmentId": f.tech, "title": "Shuttering panels", "details": "", "neededBy": "", "projectId": project}
	}
	messages := map[any]bool{}
	for _, project := range []string{closed, foreign, "unknown"} {
		st, b, _ := req(t, f.s, "POST", f.path(""), body("refused", project), f.planner)
		if st != 422 {
			t.Fatal("project without the right", project, st)
		}
		messages[fmt.Sprint(b)] = true
	}
	if len(messages) != 1 {
		t.Fatal("the answers tell which project exists", messages)
	}
	st, b, _ := req(t, f.s, "POST", f.path(""), body("project-once", open), f.planner)
	if st != 201 {
		t.Fatal(st, b)
	}
	id := b["id"]
	if st, b, _ = req(t, f.s, "POST", f.path(""), body("project-once", open), f.planner); st != 201 || b["id"] != id {
		t.Fatal("retry", st, b)
	}
	if st, _, _ = req(t, f.s, "POST", f.path(""), body("project-once", ""), f.planner); st != 409 {
		t.Fatal("changed retry", st)
	}
	row := func(list string, id any, c *http.Cookie) map[string]any {
		t.Helper()
		for _, raw := range financeOK(t, f.s, "GET", f.path(""), nil, c)[list].([]any) {
			if one := raw.(map[string]any); one["id"] == id {
				return one
			}
		}
		t.Fatal("request not in", list)
		return nil
	}
	if one := row("mine", id, f.planner); one["projectId"] != open || one["projectName"] != "Phoenix Tower" {
		t.Fatal("requester", one)
	}
	hidden := row("incoming", id, f.head)
	for _, field := range []string{"projectId", "projectName"} {
		if _, found := hidden[field]; found {
			t.Fatal("head without the right sees the project", hidden)
		}
	}
	financeOK(t, f.s, "PATCH", base+"/projects/"+open, map[string]any{"version": 1, "memberIds": []string{f.ids["tech.head@example.com"]}}, f.founder)
	if one := row("incoming", id, f.head); one["projectName"] != "Phoenix Tower" {
		t.Fatal("head in the project team", one)
	}
	// An old client sends no project: the same hash and the same answer.
	old, _ := f.request(t, "")
	one := row("mine", old, f.planner)
	if _, found := one["projectId"]; found {
		t.Fatal("old answer changed", one)
	}
	var stored WorkRequest
	if e := f.s.db.First(&stored, "id=?", old).Error; e != nil || stored.RequestHash != payloadHash([]any{f.tech, "Fix the dispatch export", "Export drops the last row.", ""}) {
		t.Fatal("hash of an old request changed", e)
	}
}

// Migration 123 is the same file for both migration owners.
func TestMobileProjMigrationMirror(t *testing.T) {
	for _, direction := range []string{"up", "down"} {
		name := "123_mobile_proj." + direction + ".sql"
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || string(a) != string(b) {
			t.Fatal(name, "differs", e1, e2)
		}
	}
}
