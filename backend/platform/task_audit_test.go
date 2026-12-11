package platform

import "testing"

func TestTaskUpdateDetailDeadlineAndStatus(t *testing.T) {
	before := Task{Status: "todo", DeadlineMode: "all_day", DueDate: "2026-12-18"}
	after := before
	after.Status = "in_review"
	after.Progress = 100
	after.DeadlineMode = "timed"
	after.DueAt = "2026-12-18T12:00:00Z"
	after.DueTimezone = "Asia/Kolkata"
	after.DeadlineChangeReason = "Agree a handoff time."
	want := "Status changed from To do to In review. Deadline changed from 18 Dec 2026 (all day) to 18 Dec 2026, 5:30 pm IST. Progress changed from 0% to 100%. Deadline change reason — Agree a handoff time."
	if got := taskUpdateDetail(before, after); got != want {
		t.Fatalf("audit detail = %q, want %q", got, want)
	}
}

func TestTaskPatchAuditTracksActualFields(t *testing.T) {
	s, db := testServer(t)
	cookie := login(t, s, "founder@example.com")
	company := firstCompany(t, s, cookie)
	body := taskBody(me(t, s, cookie))
	body["tags"] = []string{"before"}
	id := createTask(t, s, cookie, company, body)
	path := "/api/companies/" + company + "/tasks/" + id

	for _, example := range []struct {
		version int
		want    string
	}{
		{1, "Status changed from To do to In progress. Updated tags."},
		{2, "Saved with no field changes."},
	} {
		status, _, response := req(t, s, "PATCH", path, map[string]any{
			"version": example.version,
			"title":   body["title"],
			"status":  "in_progress",
			"tags":    []string{"after"},
		}, cookie)
		if status != 200 {
			t.Fatal(status, response.Body.String())
		}
		var rows []Activity
		if err := db.Where("task_id = ? AND action = ?", id, "task_updated").Order("created_at").Find(&rows).Error; err != nil {
			t.Fatal(err)
		}
		if len(rows) != example.version || rows[len(rows)-1].Detail != example.want {
			t.Fatalf("audit entries after patch %d = %+v, want latest detail %q", example.version, rows, example.want)
		}
	}
}
