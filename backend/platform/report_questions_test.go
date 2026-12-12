package platform

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"
)

type reportQuestionFixture struct {
	db                            *gorm.DB
	server, disabled              *Server
	member, viewer, head, manager *http.Cookie
	company, foreign, prefix      string
	memberID, peerID, formerID    string
}

func newReportQuestionFixture(t *testing.T) reportQuestionFixture {
	t.Helper()
	disabled, db := testServer(t)
	founder := login(t, disabled, "founder@example.com")
	company := firstCompany(t, disabled, founder)
	founderID := me(t, disabled, founder)
	fd := Company{ID: "company_foreign", Name: "Same company name", Slug: "phase-one-other", Timezone: "Asia/Kolkata", CreatedAt: nowString()}
	if e := db.Create(&fd).Error; e != nil {
		t.Fatal(e)
	}
	if e := db.Create(&Membership{ID: "foreign-founder", CompanyID: fd.ID, UserID: founderID, Role: "founder", Active: true}).Error; e != nil {
		t.Fatal(e)
	}
	if e := db.Model(&Company{}).Where("id = ?", company).Update("timezone", "Asia/Kolkata").Error; e != nil {
		t.Fatal(e)
	}
	memberID := addPerson(t, disabled, founder, company, "member-report@example.com", "member")
	peerID := addPerson(t, disabled, founder, company, "peer-report@example.com", "member")
	formerID := addPerson(t, disabled, founder, company, "former-report@example.com", "member")
	addPerson(t, disabled, founder, company, "viewer-report@example.com", "viewer")
	headID := addPerson(t, disabled, founder, company, "head-report@example.com", "head")
	managerID := addPerson(t, disabled, founder, company, "manager-report@example.com", "manager")
	for _, dept := range []Department{
		{ID: "dept_focus", CompanyID: company, Name: "Production", HeadID: headID},
		{ID: "dept_hidden", CompanyID: company, Name: "Sales"},
		{ID: "dept_external", CompanyID: fd.ID, Name: "Production"},
	} {
		if e := db.Create(&dept).Error; e != nil {
			t.Fatal(e)
		}
	}
	if e := db.Model(&Membership{}).Where("company_id = ? AND user_id IN ?", company, []string{memberID, headID}).Update("department_id", "dept_focus").Error; e != nil {
		t.Fatal(e)
	}
	if e := db.Model(&Membership{}).Where("company_id = ? AND user_id = ?", company, memberID).Update("manager_id", managerID).Error; e != nil {
		t.Fatal(e)
	}
	if e := db.Model(&Membership{}).Where("company_id = ? AND user_id = ?", company, formerID).Update("active", false).Error; e != nil {
		t.Fatal(e)
	}
	for _, project := range []Project{
		{ID: "project_empty", CompanyID: company, Name: "Same project name", OwnerID: memberID, DepartmentID: "dept_focus", Status: "active"},
		{ID: "project_from_task", CompanyID: company, Name: "Linked", OwnerID: peerID, DepartmentID: "dept_focus", Status: "active"},
		{ID: "project_hidden", CompanyID: company, Name: "Hidden project", OwnerID: peerID, DepartmentID: "dept_hidden", Status: "active"},
		{ID: "project_external", CompanyID: fd.ID, Name: "Same project name", OwnerID: founderID, DepartmentID: "dept_external", Status: "active"},
	} {
		if e := db.Create(&project).Error; e != nil {
			t.Fatal(e)
		}
	}
	tasks := []Task{
		{ID: "task_9", Code: "QA-9", Status: "todo", OwnerID: memberID, DueDate: "2026-12-13"},
		{ID: "task_8", Code: "QA-8", Status: "in_review", OwnerID: peerID, ReviewerID: memberID, ProjectID: "project_from_task", RequiresApproval: true, DeadlineMode: "timed", DueDate: "2026-12-12", DueAt: "2026-12-12T18:00:00Z", DueTimezone: "Asia/Kolkata"},
		{ID: "task_7", Code: "QA-7", Status: "blocked", OwnerID: peerID, Collaborators: []string{memberID, memberID}, Dependencies: []string{"task_hidden"}, DueDate: "2026-02-30"},
		{ID: "task_6", Code: "QA-6", Status: "in_progress", OwnerID: formerID, CreatedBy: memberID},
		{ID: "task_5", Code: "QA-5", Status: "backlog", OwnerID: memberID},
		{ID: "task_4", Code: "QA-4", Status: "done", OwnerID: memberID, ProjectID: "project_empty"},
		{ID: "task_3", Code: "QA-3", Status: "cancelled", OwnerID: memberID},
		{ID: "task_hidden", Code: "QA-2", Status: "todo", OwnerID: peerID, DepartmentID: "dept_hidden", ProjectID: "project_hidden"},
		{ID: "task_external", Code: "QA-9", Status: "todo", OwnerID: founderID, CompanyID: fd.ID, DepartmentID: "dept_external", ProjectID: "project_external"},
	}
	for _, task := range tasks {
		task.Title = "Synthetic task"
		task.Description = "Private fixture description"
		task.Priority = "medium"
		task.Recurrence = "none"
		task.Version = 1
		task.CreatedAt, task.UpdatedAt = "2026-12-10T08:00:00Z", "2026-12-10T08:00:00Z"
		if task.CreatedBy == "" {
			task.CreatedBy = founderID
		}
		if task.CompanyID == "" {
			task.CompanyID = company
		}
		if task.DepartmentID == "" {
			task.DepartmentID = "dept_focus"
		}
		normalizeTask(&task)
		if e := db.Create(&task).Error; e != nil {
			t.Fatal(e)
		}
	}
	s, e := New(db, Options{ReportQuestionsEnabled: true})
	if e != nil {
		t.Fatal(e)
	}
	return reportQuestionFixture{
		db: db, server: s, disabled: disabled,
		member: login(t, s, "member-report@example.com"), viewer: login(t, s, "viewer-report@example.com"),
		head: login(t, s, "head-report@example.com"), manager: login(t, s, "manager-report@example.com"),
		company: company, foreign: fd.ID, prefix: "/api/companies/" + company + "/reports/questions",
		memberID: memberID, peerID: peerID, formerID: formerID,
	}
}

func questionBody(filters map[string]any) map[string]any {
	filters["mode"] = "pending"
	return map[string]any{"intent": "task_list", "filters": filters}
}

func assertPendingReport(t *testing.T, f reportQuestionFixture, cookie *http.Cookie, filters map[string]any, total int, ids []string) map[string]any {
	t.Helper()
	status, body, w := req(t, f.server, http.MethodPost, f.prefix, questionBody(filters), cookie)
	if status != http.StatusOK {
		t.Fatalf("question status %d: %s", status, w.Body.String())
	}
	actual := []string{}
	sources := []string{}
	for _, task := range body["tasks"].([]any) {
		actual = append(actual, task.(map[string]any)["id"].(string))
	}
	for _, source := range body["sources"].([]any) {
		ref := source.(map[string]any)
		id := ref["id"].(string)
		sources = append(sources, id)
		if ref["apiPath"] != "/api/companies/"+f.company+"/tasks/"+id || ref["kind"] != "task" {
			t.Fatalf("bad source: %+v", ref)
		}
	}
	if body["metrics"].(map[string]any)["total"] != float64(total) || !reflect.DeepEqual(actual, ids) || !reflect.DeepEqual(sources, ids) {
		t.Fatalf("page, links or total: got %v, %v, %v; want %v, %v, %d", actual, sources, body["metrics"], ids, ids, total)
	}
	if body["timezone"] != "Asia/Kolkata" || body["metricVersion"] != float64(1) || body["basis"] != "live" {
		t.Fatalf("bad report basis: %+v", body)
	}
	if _, e := time.Parse(time.RFC3339Nano, body["asOf"].(string)); e != nil {
		t.Fatalf("bad as-of: %v", e)
	}
	if got := w.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("cache-control = %q", got)
	}
	if bytes.Contains(w.Body.Bytes(), []byte("Private fixture description")) || bytes.Contains(w.Body.Bytes(), []byte("@example.com")) {
		t.Fatal("pending report exposes unnecessary personal or task content")
	}
	return body
}

func TestReportQuestionsRoleScopeAndFieldProjection(t *testing.T) {
	f := newReportQuestionFixture(t)
	var before, after []Task
	if e := f.db.Order("id").Find(&before).Error; e != nil {
		t.Fatal(e)
	}
	body := assertPendingReport(t, f, f.member, map[string]any{}, 5, []string{"task_9", "task_8", "task_7", "task_6", "task_5"})
	rows := body["tasks"].([]any)
	review := rows[1].(map[string]any)
	if review["owner"].(map[string]any)["id"] != f.peerID || review["due"].(map[string]any)["at"] != "2026-12-12T18:00:00Z" {
		t.Fatalf("reviewer substituted for owner or timed commitment lost: %+v", review)
	}
	blocked := rows[2].(map[string]any)
	if _, ok := blocked["dependencies"]; ok || blocked["dueState"] != "invalid" || blocked["due"] != nil {
		t.Fatalf("blocked task exposes hidden dependency or presents invalid date: %+v", blocked)
	}
	former := rows[3].(map[string]any)
	owner := former["owner"].(map[string]any)
	if owner["id"] != f.formerID || owner["state"] != "inactive" || former["dueState"] != "undated" || former["due"] != nil {
		t.Fatalf("recorded owner or undated coverage discarded: %+v", former)
	}
	coverage := body["coverage"].(map[string]any)
	if coverage["scope"] != "page" || coverage["invalidDeadlines"] != float64(1) || coverage["undatedTasks"] != float64(2) || coverage["inactiveOwners"] != float64(1) {
		t.Fatalf("unexpected page coverage: %+v", coverage)
	}
	if body["filters"].(map[string]any)["limit"] != float64(25) {
		t.Fatal("default page size should be 25")
	}
	assertPendingReport(t, f, f.viewer, map[string]any{}, 6, []string{"task_hidden", "task_9", "task_8", "task_7", "task_6", "task_5"})
	assertPendingReport(t, f, f.head, map[string]any{}, 5, []string{"task_9", "task_8", "task_7", "task_6", "task_5"})
	assertPendingReport(t, f, f.manager, map[string]any{}, 2, []string{"task_9", "task_5"})
	if e := f.db.Order("id").Find(&after).Error; e != nil || !reflect.DeepEqual(before, after) {
		t.Fatalf("report changed task data: %v", e)
	}
}

func TestReportQuestionsFiltersAndFeatureGate(t *testing.T) {
	f := newReportQuestionFixture(t)
	for _, tc := range []struct {
		s       *Server
		enabled bool
	}{{f.disabled, false}, {f.server, true}} {
		status, body, w := req(t, tc.s, http.MethodGet, f.prefix+"/capabilities", nil, f.member)
		if status != 200 || body["enabled"] != tc.enabled || (len(body["intents"].([]any)) > 0) != tc.enabled {
			t.Fatalf("capabilities flag=%v: %d %s", tc.enabled, status, w.Body.String())
		}
	}
	if status, _, _ := req(t, f.disabled, http.MethodPost, f.prefix, questionBody(map[string]any{}), f.member); status != 404 {
		t.Fatalf("disabled POST returned %d", status)
	}
	if status, _, _ := req(t, f.disabled, http.MethodGet, "/api/companies/"+f.company+"/tasks", nil, f.member); status != 200 {
		t.Fatalf("existing tasks route returned %d with feature disabled", status)
	}
	if status, _, _ := req(t, f.server, http.MethodGet, f.prefix+"/capabilities", nil, nil); status != 401 {
		t.Fatalf("unauthenticated capabilities returned %d", status)
	}
	if status, _, _ := req(t, f.server, http.MethodPost, "/api/companies/"+f.foreign+"/reports/questions", questionBody(map[string]any{}), f.member); status != 403 {
		t.Fatalf("cross-company query returned %d", status)
	}
	assertPendingReport(t, f, f.member, map[string]any{"projectId": "project_empty"}, 0, []string{})
	assertPendingReport(t, f, f.member, map[string]any{"projectId": "project_from_task"}, 1, []string{"task_8"})
	assertPendingReport(t, f, f.member, map[string]any{"ownerId": f.peerID, "departmentId": "dept_focus"}, 2, []string{"task_8", "task_7"})
	for _, filter := range []map[string]any{
		{"projectId": "project_hidden"}, {"projectId": "project_external"}, {"projectId": "unknown"},
		{"departmentId": "dept_hidden"}, {"departmentId": "dept_external"}, {"departmentId": "unknown"},
	} {
		status, body, _ := req(t, f.server, http.MethodPost, f.prefix, questionBody(filter), f.member)
		if status != 404 || body["error"].(map[string]any)["code"] != "not_found" {
			t.Fatalf("missing or inaccessible filter returned %d: %+v", status, body)
		}
	}
	for _, owner := range []string{f.peerID, "unknown"} {
		if status, _, _ := req(t, f.server, http.MethodPost, f.prefix, questionBody(map[string]any{"ownerId": owner}), f.viewer); status != 403 {
			t.Fatalf("viewer owner filter returned %d", status)
		}
	}
}

func TestReportQuestionsRefreshesLiveCountsPerPage(t *testing.T) {
	f := newReportQuestionFixture(t)
	first := assertPendingReport(t, f, f.member, map[string]any{"limit": 2}, 5, []string{"task_9", "task_8"})
	cursor := first["pagination"].(map[string]any)["nextCursor"]
	if e := f.db.Model(&Task{}).Where("id = ?", "task_7").Update("status", "cancelled").Error; e != nil {
		t.Fatal(e)
	}
	assertPendingReport(t, f, f.member, map[string]any{"limit": 2, "cursor": cursor}, 4, []string{"task_6", "task_5"})
}

func TestReportQuestionsBoundsExactTotals(t *testing.T) {
	f := newReportQuestionFixture(t)
	if e := f.db.Exec(`
		WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n < 10001)
		INSERT INTO tasks (id, company_id, code, title, owner_id, created_by, department_id, status, priority, recurrence, version, created_at, updated_at)
		SELECT 'extra_' || CAST(n AS text), ?, 'EXTRA-' || CAST(n AS text), 'Synthetic pending', ?, ?, 'dept_hidden',
		       'todo', 'medium', 'none', 1, '2026-12-10T08:00:00Z', '2026-12-10T08:00:00Z' FROM seq
	`, f.company, f.memberID, f.memberID).Error; e != nil {
		t.Fatal(e)
	}
	status, body, _ := req(t, f.server, http.MethodPost, f.prefix, questionBody(map[string]any{"limit": 1}), f.member)
	if status != 422 || body["error"].(map[string]any)["code"] != "range_too_large" || body["metrics"] != nil || body["tasks"] != nil {
		t.Fatalf("oversized result returned partial data: %d %+v", status, body)
	}
	assertPendingReport(t, f, f.member, map[string]any{"departmentId": "dept_focus", "limit": 1}, 5, []string{"task_9"})
}

func TestReportQuestionsHandlesNullableLegacyTaskFields(t *testing.T) {
	f := newReportQuestionFixture(t)
	if f.db.Dialector.Name() != "sqlite" {
		t.Skip("PostgreSQL schema rejects NULL owners and malformed timestamps")
	}
	if e := f.db.Exec("UPDATE tasks SET owner_id = NULL, due_at = ? WHERE id = ?", "invalid-timestamp", "task_6").Error; e != nil {
		t.Fatal(e)
	}
	body := assertPendingReport(t, f, f.member, map[string]any{}, 5, []string{"task_9", "task_8", "task_7", "task_6", "task_5"})
	task := body["tasks"].([]any)[3].(map[string]any)
	if owner := task["owner"].(map[string]any); owner["state"] != "unknown" || owner["id"] != nil {
		t.Fatalf("unknown owner was guessed: %+v", owner)
	}
	if task["dueState"] != "invalid" || task["due"] != nil {
		t.Fatalf("malformed timestamp was presented as a known commitment: %+v", task)
	}
}

func TestReportQuestionsCursorIsScopedAndAuthenticated(t *testing.T) {
	f := newReportQuestionFixture(t)
	first := assertPendingReport(t, f, f.member, map[string]any{"limit": 2}, 5, []string{"task_9", "task_8"})
	page := first["pagination"].(map[string]any)
	cursor := page["nextCursor"].(string)
	if page["hasMore"] != true || cursor == "" {
		t.Fatalf("missing next page: %+v", page)
	}
	second := assertPendingReport(t, f, f.member, map[string]any{"limit": 2, "cursor": cursor}, 5, []string{"task_7", "task_6"})
	last := assertPendingReport(t, f, f.member, map[string]any{"limit": 2, "cursor": second["pagination"].(map[string]any)["nextCursor"]}, 5, []string{"task_5"})
	if p := last["pagination"].(map[string]any); p["hasMore"] != false || p["nextCursor"] != nil {
		t.Fatalf("last page has continuation: %+v", p)
	}
	corrupt := "A" + cursor[1:]
	if corrupt == cursor {
		corrupt = "B" + cursor[1:]
	}
	for _, tc := range []struct {
		name, cursor string
		cookie       *http.Cookie
		filter       map[string]any
		status       int
	}{
		{"tampered", corrupt, f.member, nil, 422},
		{"another actor", cursor, f.viewer, nil, 409},
		{"another session", cursor, login(t, f.server, "member-report@example.com"), nil, 409},
		{"changed filter", cursor, f.member, map[string]any{"departmentId": "dept_focus"}, 409},
	} {
		t.Run(tc.name, func(t *testing.T) {
			filters := tc.filter
			if filters == nil {
				filters = map[string]any{}
			}
			filters["cursor"], filters["limit"] = tc.cursor, 2
			if status, _, w := req(t, f.server, http.MethodPost, f.prefix, questionBody(filters), tc.cookie); status != tc.status {
				t.Fatalf("cursor status %d, want %d: %s", status, tc.status, w.Body.String())
			}
		})
	}
	if e := f.db.Model(&Membership{}).Where("company_id = ? AND user_id = ?", f.company, f.memberID).Update("role", "viewer").Error; e != nil {
		t.Fatal(e)
	}
	if status, _, w := req(t, f.server, http.MethodPost, f.prefix, questionBody(map[string]any{"limit": 2, "cursor": cursor}), f.member); status != 409 {
		t.Fatalf("stale role cursor returned %d: %s", status, w.Body.String())
	}
	fresh := assertPendingReport(t, f, f.member, map[string]any{}, 6, []string{"task_hidden", "task_9", "task_8", "task_7", "task_6", "task_5"})
	if fresh["pagination"].(map[string]any)["hasMore"] != false {
		t.Fatal("all rows should fit in the default page")
	}
}

func TestReportQuestionsRejectsUntrustedRequestFields(t *testing.T) {
	f := newReportQuestionFixture(t)
	for _, tc := range []struct {
		name, body string
		status     int
	}{
		{"authority", `{"intent":"task_list","filters":{"mode":"pending","companyId":"elsewhere"}}`, 422},
		{"duplicate", `{"intent":"task_list","filters":{"mode":"pending","mode":"pending"}}`, 422},
		{"ambiguous case", `{"intent":"task_list","filters":{"mode":"pending","Mode":"pending"}}`, 422},
		{"unsupported tool", `{"intent":"task_details","filters":{"mode":"pending"}}`, 422},
		{"unsupported mode", `{"intent":"task_list","filters":{"mode":"arbitrary"}}`, 422},
		{"null filters", `{"intent":"task_list","filters":null}`, 422},
		{"null limit", `{"intent":"task_list","filters":{"mode":"pending","limit":null}}`, 422},
		{"range", `{"intent":"task_list","filters":{"mode":"pending","limit":101}}`, 422},
		{"zero", `{"intent":"task_list","filters":{"mode":"pending","limit":0}}`, 422},
		{"trailing documents", `{"intent":"task_list","filters":{"mode":"pending"}} {}`, 422},
		{"oversized", strings.Repeat(" ", 8193), 413},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodPost, f.prefix, strings.NewReader(tc.body))
			r.Header.Set("Content-Type", "application/json")
			r.AddCookie(f.member)
			w := httptest.NewRecorder()
			f.server.ServeHTTP(w, r)
			if w.Code != tc.status {
				t.Fatalf("status %d, want %d: %s", w.Code, tc.status, w.Body.String())
			}
		})
	}
}
