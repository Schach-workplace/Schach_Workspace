package platform

import (
	"net/http"
	"testing"
	"time"
)

func TestTaskListAssignmentHistory(t *testing.T) {
	s, db := testServer(t)
	founder := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, founder)
	founderID := me(t, s, founder)
	memberID := addPerson(t, s, founder, cid, "assignment@example.com", "member")
	member := login(t, s, "assignment@example.com")
	path := "/api/companies/" + cid + "/tasks"
	list := func(cookie *http.Cookie, query string) map[string]map[string]any {
		t.Helper()
		result := map[string]map[string]any{}
		for next := path + "?" + query; next != ""; {
			status, body, _ := req(t, s, "GET", next, nil, cookie)
			if status != 200 {
				t.Fatalf("list tasks: %d %#v", status, body)
			}
			for _, raw := range body["tasks"].([]any) {
				row := raw.(map[string]any)
				result[row["id"].(string)] = row
			}
			next = ""
			if body["hasMore"] == true {
				next = path + "?" + query + "&cursor=" + body["cursor"].(string)
			}
		}
		return result
	}
	assertAssignment := func(row map[string]any, kind, name string) time.Time {
		t.Helper()
		assignment, ok := row["assignment"].(map[string]any)
		if !ok || assignment["kind"] != kind || (name != "" && assignment["byName"] != name) {
			t.Fatalf("expected %s / %s, got %#v", kind, name, row)
		}
		at, err := time.Parse(time.RFC3339Nano, assignment["at"].(string))
		if err != nil || at.IsZero() {
			t.Fatalf("invalid assignment date: %#v", assignment)
		}
		return at
	}

	assigned := createTask(t, s, founder, cid, taskBody(memberID))
	self := createTask(t, s, member, cid, taskBody(memberID))
	legacy := createTask(t, s, founder, cid, taskBody(memberID))
	hidden := createTask(t, s, founder, cid, taskBody(founderID))
	// An imported task can have an owner even when its earlier history is missing.
	if err := db.Model(&Task{}).Where("id = ?", legacy).Update("version", 2).Error; err != nil {
		t.Fatal(err)
	}

	rows := list(member, "includeAssignment=1&limit=1")
	firstAt := assertAssignment(rows[assigned], "person", "Founder")
	assertAssignment(rows[self], "self_created", "")
	if rows[legacy]["assignment"] != nil || rows[hidden] != nil {
		t.Fatal("unrecorded or inaccessible assignment exposed")
	}
	if list(member, "limit=100")[assigned]["assignment"] != nil {
		t.Fatal("assignment should be opt-in")
	}

	financeOK(t, s, "PATCH", path+"/"+assigned, map[string]any{"version": 1, "title": "Edited without reassigning"}, founder)
	if at := assertAssignment(list(member, "includeAssignment=1&limit=100")[assigned], "person", "Founder"); !at.Equal(firstAt) {
		t.Fatalf("title edit changed assignment date: %s vs %s", at, firstAt)
	}
	financeOK(t, s, "PATCH", path+"/"+assigned, map[string]any{"version": 2, "ownerId": founderID}, founder)
	selfAt := assertAssignment(list(founder, "includeAssignment=1&limit=100")[assigned], "self_assigned", "")
	if selfAt.Before(firstAt) {
		t.Fatalf("reassignment preceded creation: %s vs %s", selfAt, firstAt)
	}
	if list(member, "includeAssignment=1&limit=100")[assigned] != nil {
		t.Fatal("reassigned task remained visible to its former owner")
	}
	financeOK(t, s, "PATCH", path+"/"+assigned, map[string]any{"version": 3, "ownerId": memberID}, founder)
	if at := assertAssignment(list(member, "includeAssignment=1&limit=100")[assigned], "person", "Founder"); at.Before(selfAt) {
		t.Fatalf("returning to a former owner restored their old assignment: %s vs %s", at, selfAt)
	}

	repeat := taskBody(memberID)
	repeat["recurrence"] = "weekly"
	repeat["startDate"] = ""
	repeat["dueDate"] = time.Now().UTC().AddDate(0, 0, -2).Format("2006-01-02")
	original := createTask(t, s, founder, cid, repeat)
	financeOK(t, s, "PATCH", path+"/"+original, map[string]any{"version": 1, "status": "done"}, founder)
	created, _, err := s.RunAutomations(t.Context())
	if err != nil || created != 1 {
		t.Fatalf("expected one recurring task, got %d: %v", created, err)
	}
	var occurrence TaskFact
	if err = db.Where("company_id = ? AND operation = ?", cid, "recurrence").First(&occurrence).Error; err != nil {
		t.Fatal(err)
	}
	assertAssignment(list(member, "includeAssignment=1&limit=100")[occurrence.TaskID], "automation", "")
}
