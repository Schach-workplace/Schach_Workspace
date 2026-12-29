package platform

import (
	"bytes"
	"net/http"
	"testing"
	"time"
)

func phaseTwoReport(t *testing.T, f reportQuestionFixture, actor *http.Cookie, intent string, filters map[string]any, want int) map[string]any {
	t.Helper()
	status, body, w := req(t, f.server, http.MethodPost, f.prefix, map[string]any{
		"intent": intent, "filters": filters,
	}, actor)
	if status != want {
		t.Fatalf("%s %+v returned %d, want %d: %s", intent, filters, status, want, w.Body.String())
	}
	return body
}

func TestReportQuestionListUsesCompanyDatesAndAssignedWork(t *testing.T) {
	f := newReportQuestionFixture(t)
	now := time.Now().UTC()
	local := now.In(time.FixedZone("fixture company", 5*3600+30*60))
	day := local.Format("2006-01-02")
	nextMonday := local.AddDate(0, 0, 7-(int(local.Weekday())+6)%7)
	nextDay := nextMonday.Format("2006-01-02")
	if e := f.db.Model(&Task{}).Where("company_id = ?", f.company).Updates(map[string]any{
		"due_date": "", "due_at": nil, "due_timezone": "", "deadline_mode": "all_day",
	}).Error; e != nil {
		t.Fatal(e)
	}
	for id, date := range map[string]string{
		"task_9": local.AddDate(0, 0, -1).Format("2006-01-02"),
		"task_7": "2026-02-30",
		"task_6": day,
		"task_5": nextDay,
	} {
		if e := f.db.Model(&Task{}).Where("id = ?", id).Update("due_date", date).Error; e != nil {
			t.Fatal(e)
		}
	}
	// The stored date is before Monday in the commitment zone, but the instant
	// is within next week in the company zone.
	civil, e := time.Parse("2006-01-02", nextDay)
	if e != nil {
		t.Fatal(e)
	}
	at := civil.Add(-3 * time.Hour)
	if e = f.db.Model(&Task{}).Where("id = ?", "task_7").Updates(map[string]any{
		"due_at": DeadlineInstant(at.Format(time.RFC3339Nano)), "deadline_mode": "timed",
		"due_timezone": "UTC", "due_date": at.Format("2006-01-02"),
	}).Error; e != nil {
		t.Fatal(e)
	}
	for _, tc := range []struct {
		mode string
		ids  []string
	}{
		{"overdue", []string{"task_9"}},
		{"today", []string{"task_9", "task_8"}},
		{"next_week", []string{"task_7", "task_5"}},
		{"review", []string{"task_8"}},
		{"my_reviews", []string{"task_8"}},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			body := phaseTwoReport(t, f, f.member, "task_list", map[string]any{"mode": tc.mode}, 200)
			rows := body["tasks"].([]any)
			if len(rows) != len(tc.ids) || body["metrics"].(map[string]any)["total"] != float64(len(tc.ids)) {
				t.Fatalf("unexpected count: %+v", body)
			}
			for i, want := range tc.ids {
				if rows[i].(map[string]any)["id"] != want {
					t.Fatalf("unexpected ordering: %v", rows)
				}
			}
		})
	}
	phaseTwoReport(t, f, f.viewer, "task_list", map[string]any{"mode": "my_reviews"}, 403)
}

func TestReportQuestionListsVisibleDeadlinesInOrder(t *testing.T) {
	f := newReportQuestionFixture(t)
	for id, date := range map[string]string{
		"task_4":        "2026-12-11",
		"task_5":        "2026-12-12",
		"task_hidden":   "2026-12-10",
		"task_external": "2026-12-10",
	} {
		if err := f.db.Model(&Task{}).Where("id = ?", id).Update("due_date", date).Error; err != nil {
			t.Fatal(err)
		}
	}
	filters := map[string]any{"mode": "deadlines", "limit": 2}
	for page, want := range [][]string{{"task_4", "task_8"}, {"task_5", "task_9"}} {
		body := phaseTwoReport(t, f, f.member, "task_list", filters, 200)
		rows := body["tasks"].([]any)
		if len(rows) != len(want) || body["metrics"].(map[string]any)["total"] != float64(4) {
			t.Fatalf("page %d: expected four visible dated tasks across both pages, got %+v", page+1, body)
		}
		for i, id := range want {
			if row := rows[i].(map[string]any); row["id"] != id || row["dueState"] != "valid" {
				t.Fatalf("page %d row %d = %+v, want valid deadline for %s", page+1, i+1, row, id)
			}
		}
		pagination := body["pagination"].(map[string]any)
		if page == 0 {
			if rows[0].(map[string]any)["status"] != "done" || pagination["hasMore"] != true {
				t.Fatalf("first page must include completed dated work and a continuation: %+v", body)
			}
			filters["cursor"] = pagination["nextCursor"]
		} else if pagination["hasMore"] != false {
			t.Fatalf("unexpected additional page: %+v", pagination)
		}
	}
}

func TestReportQuestionTaskDetailResolvesAndPrunesSources(t *testing.T) {
	f := newReportQuestionFixture(t)
	if e := f.db.Model(&Task{}).Where("id = ?", "task_7").Select("BlockerReason", "Dependencies").Updates(Task{
		BlockerReason: "Awaiting a recorded prerequisite.",
		Dependencies:  []string{"task_hidden", "task_9"},
	}).Error; e != nil {
		t.Fatal(e)
	}
	body := phaseTwoReport(t, f, f.member, "task_detail", map[string]any{"taskRef": "qa-7"}, 200)
	detail := body["detail"].(map[string]any)
	deps := detail["dependencies"].([]any)
	if detail["blockerReason"] != "Awaiting a recorded prerequisite." || len(deps) != 1 || deps[0].(map[string]any)["id"] != "task_9" {
		t.Fatalf("expected one readable prerequisite: %+v", detail)
	}
	_, _, w := req(t, f.server, http.MethodPost, f.prefix, map[string]any{
		"intent": "task_detail", "filters": map[string]any{"taskId": "task_7"},
	}, f.member)
	if bytes.Contains(w.Body.Bytes(), []byte("task_hidden")) {
		t.Fatal("hidden prerequisite ID leaked")
	}
	phaseTwoReport(t, f, f.member, "task_detail", map[string]any{"taskId": "task_hidden"}, 404)
	choices := phaseTwoReport(t, f, f.member, "task_detail", map[string]any{"taskRef": "Synthetic task"}, 200)
	for _, item := range choices["choices"].([]any) {
		id := item.(map[string]any)["id"]
		if id == "task_hidden" || id == "task_external" {
			t.Fatal("ambiguous task candidates leaked across access scopes")
		}
	}
}

func TestReportQuestionProjectWorkloadAndPeriod(t *testing.T) {
	f := newReportQuestionFixture(t)
	project := phaseTwoReport(t, f, f.member, "project_status", map[string]any{"projectId": "project_from_task"}, 200)
	if project["project"].(map[string]any)["status"] != "active" || project["metrics"].(map[string]any)["total"] != float64(1) {
		t.Fatalf("expected one visible project task: %+v", project)
	}
	phaseTwoReport(t, f, f.member, "project_status", map[string]any{"projectId": "project_hidden"}, 404)
	filters := map[string]any{"from": "2026-12-07", "to": "2026-12-13"}
	work := phaseTwoReport(t, f, f.member, "work_summary", filters, 200)
	if work["workload"].(map[string]any)["method"] != "visible_remaining_allocation_v2" {
		t.Fatalf("expected the existing workload metric: %+v", work)
	}
	phaseTwoReport(t, f, f.viewer, "work_summary", filters, 403)
	period := phaseTwoReport(t, f, f.member, "period_report", filters, 200)
	if period["basis"] != "current_due_cohort" || period["period"].(map[string]any)["cohort"] != float64(2) {
		t.Fatalf("expected the current due cohort to have two tasks: %+v", period)
	}
	phaseTwoReport(t, f, f.member, "period_report", map[string]any{"snapshotId": "unavailable"}, 404)
	phaseTwoReport(t, f, f.member, "period_report", map[string]any{"from": "2026-01-01", "to": "2026-05-01"}, 422)
}

func TestReportQuestionHistoricalSnapshotPreservesBasisAndRequester(t *testing.T) {
	f := newReportQuestionFixture(t)
	path := "/api/companies/" + f.company + "/reports/history/snapshots"
	status, capture, w := req(t, f.server, http.MethodPost, path, map[string]any{
		"retryKey": "question-history", "request": historyRequest(),
	}, f.member)
	if status != 200 {
		t.Fatalf("historical capture returned %d: %s", status, w.Body.String())
	}
	filters := map[string]any{"snapshotId": capture["snapshotId"]}
	result := phaseTwoReport(t, f, f.member, "period_report", filters, 200)
	if result["basis"] != "historical_snapshot" || result["historical"] == nil || result["period"] != nil {
		t.Fatalf("historical metrics lost their basis: %+v", result)
	}
	phaseTwoReport(t, f, f.viewer, "period_report", filters, 404)
}
