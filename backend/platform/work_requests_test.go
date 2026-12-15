package platform

import (
	"fmt"
	"net/http"
	"net/url"
	"testing"
	"time"
)

type workRequestFixture struct {
	s                       *Server
	cid, ops, tech          string
	founder                 *http.Cookie
	head, engineer, planner *http.Cookie
	ids                     map[string]string
}

func newWorkRequestFixture(t *testing.T) workRequestFixture {
	t.Helper()
	s, _ := testServer(t)
	founder := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, founder)
	base := "/api/companies/" + cid
	dept := func(name string) string {
		st, b, _ := req(t, s, "POST", base+"/departments", map[string]any{"name": name, "headId": "", "color": "#6366F1", "description": ""}, founder)
		if st != 200 && st != 201 {
			t.Fatal(st, b)
		}
		return b["id"].(string)
	}
	ops, tech := dept("Operations"), dept("Tech")
	f := workRequestFixture{s: s, cid: cid, ops: ops, tech: tech, founder: founder, ids: map[string]string{}}
	add := func(email, role, department string) *http.Cookie {
		st, b, _ := req(t, s, "POST", base+"/people", map[string]any{"name": email, "email": email, "password": strongPassword, "role": role, "departmentId": department, "capacityHours": 40}, founder)
		if st != 200 && st != 201 {
			t.Fatal(st, b)
		}
		var u User
		s.db.First(&u, "email=?", email)
		f.ids[email] = u.ID
		return login(t, s, email)
	}
	f.head = add("tech.head@example.com", "head", tech)
	f.engineer = add("engineer@example.com", "member", tech)
	f.planner = add("planner@example.com", "member", ops)
	return f
}

func (f workRequestFixture) path(suffix string) string {
	return "/api/companies/" + f.cid + "/work-requests" + suffix
}

func (f workRequestFixture) request(t *testing.T, neededBy string) (string, int64) {
	t.Helper()
	st, b, _ := req(t, f.s, "POST", f.path(""), map[string]any{"retryKey": "k-" + neededBy, "departmentId": f.tech, "title": "Fix the dispatch export", "details": "Export drops the last row.", "neededBy": neededBy}, f.planner)
	if st != 201 {
		t.Fatal(st, b)
	}
	return b["id"].(string), 1
}

func TestWorkRequestPaginationPreservesLegacyAndScopesTiedDates(t *testing.T) {
	f := newWorkRequestFixture(t)
	created := time.Now().UTC().Format(time.RFC3339Nano)
	requests := make([]WorkRequest, 0, 202)
	for i := 0; i < 201; i++ {
		id := fmt.Sprintf("req_page_%03d", i)
		requests = append(requests, WorkRequest{
			ID: id, CompanyID: f.cid, RequestedBy: f.ids["planner@example.com"],
			RetryKey: id, RequestHash: id, DepartmentID: f.tech,
			Title: id, State: "open", CreatedAt: created, UpdatedAt: created,
		})
	}
	hidden := requests[0]
	hidden.ID = "req_other_actor"
	hidden.RequestedBy = f.ids["engineer@example.com"]
	requests = append(requests, hidden)
	if err := f.s.db.CreateInBatches(&requests, 50).Error; err != nil {
		t.Fatal(err)
	}

	status, legacy, _ := req(t, f.s, "GET", f.path(""), nil, f.planner)
	if status != 200 || len(legacy["mine"].([]any)) != 200 || legacy["nextCursor"] != nil {
		t.Fatal("legacy response should retain its cap and shape", status)
	}
	cursor, checked := "", 0
	for _, count := range []int{100, 100, 1} {
		path := f.path("?limit=100")
		if cursor != "" {
			path += "&cursor=" + url.QueryEscape(cursor)
			if status, _, _ := req(t, f.s, "GET", path, nil, f.engineer); status != http.StatusUnprocessableEntity {
				t.Fatal("cursor from another actor must be denied", status)
			}
		}
		status, page, _ := req(t, f.s, "GET", path, nil, f.planner)
		if status != 200 {
			t.Fatal(status, page)
		}
		rows := page["mine"].([]any)
		if len(rows) != count {
			t.Fatalf("got %d rows, expected %d", len(rows), count)
		}
		for _, row := range rows {
			id := row.(map[string]any)["id"]
			if want := requests[checked].ID; id != want {
				t.Fatalf("got %v at row %d, expected %s", id, checked, want)
			}
			checked++
		}
		cursor = page["nextCursor"].(string)
		if page["hasMore"] != (checked < 201) || (cursor != "") != (checked < 201) {
			t.Fatal("incorrect continuation", checked, page["hasMore"])
		}
	}
}

func TestWorkRequestReachesReceivingHeadWithPipeline(t *testing.T) {
	f := newWorkRequestFixture(t)
	needed := time.Now().UTC().AddDate(0, 0, 10).Format("2006-01-02")
	id, _ := f.request(t, needed)
	// Retrying with the same key returns the same request.
	st, b, _ := req(t, f.s, "POST", f.path(""), map[string]any{"retryKey": "k-" + needed, "departmentId": f.tech, "title": "Fix the dispatch export", "details": "Export drops the last row.", "neededBy": needed}, f.planner)
	if st != 201 || b["id"] != id {
		t.Fatal("retry must replay the original request", st, b)
	}
	var n Notification
	if err := f.s.db.First(&n, "user_id=? AND kind=?", f.ids["tech.head@example.com"], "work_request").Error; err != nil {
		t.Fatal("receiving head must be notified", err)
	}
	_, b, _ = req(t, f.s, "GET", f.path(""), nil, f.head)
	incoming := b["incoming"].([]any)
	if len(incoming) != 1 || incoming[0].(map[string]any)["canTriage"] != true {
		t.Fatal(b)
	}
	pipeline := b["pipelines"].(map[string]any)[f.tech].([]any)
	if len(pipeline) != 2 {
		t.Fatal("pipeline should list both Tech members", pipeline)
	}
	_, b, _ = req(t, f.s, "GET", f.path(""), nil, f.engineer)
	if len(b["incoming"].([]any)) != 0 || len(b["pipelines"].(map[string]any)) != 0 {
		t.Fatal("ordinary members do not see the team queue before assignment", b)
	}
	_, b, _ = req(t, f.s, "GET", f.path(""), nil, f.planner)
	if len(b["departments"].([]any)) != 2 {
		t.Fatal("members can choose any department as the destination", b["departments"])
	}
	if len(b["mine"].([]any)) != 1 {
		t.Fatal("requester tracks own request", b)
	}
}

func TestSchedulingCommitsTimelineAsATaskAndRequiresReasonWhenLate(t *testing.T) {
	f := newWorkRequestFixture(t)
	needed := time.Now().UTC().AddDate(0, 0, 5).Format("2006-01-02")
	id, version := f.request(t, needed)
	start := time.Now().UTC().AddDate(0, 0, 3).Format("2006-01-02")
	late := time.Now().UTC().AddDate(0, 0, 9).Format("2006-01-02")
	body := map[string]any{"expectedVersion": version, "assigneeId": f.ids["engineer@example.com"], "startDate": start, "dueDate": late, "estimatedHours": 6, "requesterReviews": true}
	if st, b, _ := req(t, f.s, "POST", f.path("/"+id+"/schedule"), body, f.planner); st != 403 {
		t.Fatal("requester cannot schedule another team's work", st, b)
	}
	if st, b, _ := req(t, f.s, "POST", f.path("/"+id+"/schedule"), body, f.head); st != 422 {
		t.Fatal("later than needed requires a reason", st, b)
	}
	body["assigneeId"] = f.ids["planner@example.com"]
	body["reason"] = "Two releases ahead of it in the pipeline."
	if st, b, _ := req(t, f.s, "POST", f.path("/"+id+"/schedule"), body, f.head); st != 422 {
		t.Fatal("assignee must belong to the receiving department", st, b)
	}
	body["assigneeId"] = f.ids["engineer@example.com"]
	st, b, _ := req(t, f.s, "POST", f.path("/"+id+"/schedule"), body, f.head)
	if st != 200 {
		t.Fatal(st, b)
	}
	var task Task
	if err := f.s.db.First(&task, "id=?", b["taskId"]).Error; err != nil {
		t.Fatal(err)
	}
	if task.OwnerID != f.ids["engineer@example.com"] || task.DueDate != late || task.StartDate != start || task.DepartmentID != f.tech || task.ReviewerID != f.ids["planner@example.com"] {
		t.Fatalf("task does not carry the committed timeline: %+v", task)
	}
	_, b, _ = req(t, f.s, "GET", f.path(""), nil, f.planner)
	mine := b["mine"].([]any)[0].(map[string]any)
	if mine["state"] != "scheduled" || mine["committedDue"] != late || mine["laterThanNeeded"] != true || mine["commitNote"] == "" || mine["taskStatus"] == "" {
		t.Fatal("requester must see the committed timeline and task status", mine)
	}
	if st, _, _ := req(t, f.s, "POST", f.path("/"+id+"/schedule"), body, f.head); st != 409 {
		t.Fatal("a stale version cannot schedule twice", st)
	}
	var notice Notification
	if err := f.s.db.First(&notice, "user_id=? AND title=?", f.ids["planner@example.com"], "Your work request has a timeline").Error; err != nil {
		t.Fatal("requester must be told the timeline", err)
	}
}

func TestDeclineAndCancelWorkRequests(t *testing.T) {
	f := newWorkRequestFixture(t)
	a, _ := f.request(t, "")
	if st, _, _ := req(t, f.s, "POST", f.path("/"+a+"/decline"), map[string]any{"expectedVersion": 1}, f.head); st != 422 {
		t.Fatal("decline needs a reason", st)
	}
	if st, b, _ := req(t, f.s, "POST", f.path("/"+a+"/decline"), map[string]any{"expectedVersion": 1, "reason": "Vendor owns this export."}, f.head); st != 200 {
		t.Fatal(st, b)
	}
	b2 := time.Now().UTC().AddDate(0, 0, 3).Format("2006-01-02")
	second, _ := f.request(t, b2)
	if st, _, _ := req(t, f.s, "POST", f.path("/"+second+"/cancel"), map[string]any{"expectedVersion": 1}, f.head); st != 403 {
		t.Fatal("only the requester withdraws", st)
	}
	if st, b, _ := req(t, f.s, "POST", f.path("/"+second+"/cancel"), map[string]any{"expectedVersion": 1}, f.planner); st != 200 {
		t.Fatal(st, b)
	}
	if st, _, _ := req(t, f.s, "POST", f.path(""), map[string]any{"retryKey": "past", "departmentId": f.tech, "title": "Old", "neededBy": "2000-01-01"}, f.planner); st != 422 {
		t.Fatal("needed-by in the past is refused", st)
	}
}
