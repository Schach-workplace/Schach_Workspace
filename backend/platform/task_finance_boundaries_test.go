package platform

import (
	"strings"
	"testing"
)

func TestTaskFormUnicodeBoundaries(t *testing.T) {
	s, _ := testServer(t)
	c := login(t, s, "founder@example.com")
	cid := firstCompany(t, s, c)
	body := taskBody(me(t, s, c))
	title := strings.Repeat("क", 81) + strings.Repeat("😀", 159)
	body["title"] = title
	body["description"] = strings.Repeat("a", 20000)
	body["tags"] = []string{strings.Repeat("क", 20)}
	body["checklist"] = []ChecklistItem{{ID: "stable", Text: strings.Repeat("क", 166) + "ab", Done: true}}
	id := createTask(t, s, c, cid, body)
	path := "/api/companies/" + cid + "/tasks/" + id
	for key, input := range map[string]any{
		"title":       title + "x",
		"description": strings.Repeat("a", 20001),
		"tags":        []string{strings.Repeat("क", 21)},
		"checklist":   []ChecklistItem{{ID: "stable", Text: strings.Repeat("क", 167), Done: true}},
	} {
		status, _, response := req(t, s, "PATCH", path, map[string]any{"version": 1, key: input}, c)
		if status != 422 || (key != "title" && !strings.Contains(response.Body.String(), "UTF-8 bytes")) {
			t.Fatalf("%s validation: %d %s", key, status, response.Body.String())
		}
	}
	row := taskState(t, s, c, cid, id)
	if row["title"] != title || row["version"] != float64(1) || row["progress"] != float64(100) {
		t.Fatal("rejected changes altered the saved title, version or progress")
	}
}

func TestFinanceZeroBudgetAndProjectAttribution(t *testing.T) {
	f := newFinanceFixture(t)
	budget := f.addBudget(t, 0, "draft")
	for i, minor := range []int{1, 0} {
		financeOK(t, f.s, "PATCH", f.base()+"/budgets/"+budget, map[string]any{"version": i + 1, "amountMinor": minor}, f.cookie)
	}
	project := financeOK(t, f.s, "POST", f.base()+"/projects", map[string]any{
		"name": "Fixture", "ownerId": f.uid, "departmentId": f.department, "color": "#6366F1", "status": "active",
	}, f.cookie)["id"].(string)
	task := taskBody(f.uid)
	task["departmentId"] = f.department
	createTask(t, f.s, f.cookie, f.cid, task)
	task["projectId"] = project
	second := createTask(t, f.s, f.cookie, f.cid, task)
	expense := f.expense(1)
	expense["projectId"], expense["taskId"] = project, second
	id := financeOK(t, f.s, "POST", f.base()+"/expenses", expense, f.cookie)["id"].(string)
	row := f.state(t, id, f.cookie)
	if row["projectId"] != project || row["taskId"] != second || row["amountMinor"] != float64(1) {
		t.Fatal("lost the project or same-title task reference when reopening the expense")
	}
}
