package platform

import "testing"

func TestProjectTeamGrantsProjectAccessBeforeTasks(t *testing.T) {
	s, _ := testServer(t)
	founder := login(t, s, "founder@example.com")
	company := firstCompany(t, s, founder)
	base := "/api/companies/" + company
	developerID := addPerson(t, s, founder, company, "developer@example.com", "member")
	developer := login(t, s, "developer@example.com")
	addPerson(t, s, founder, company, "colleague@example.com", "member")
	colleague := login(t, s, "colleague@example.com")
	other := financeOK(t, s, "POST", "/api/companies", map[string]any{"name": "Separate company", "slug": "separate-company"}, founder)["id"].(string)
	outsiderID := addPerson(t, s, founder, other, "outsider@example.com", "member")
	input := map[string]any{"name": "New project", "ownerId": me(t, s, founder), "retryKey": "create-project-team", "memberIds": []string{developerID}}
	projectID := financeOK(t, s, "POST", base+"/projects", input, founder)["id"].(string)
	projectPath := base + "/projects/" + projectID
	if replay := financeOK(t, s, "POST", base+"/projects", input, founder)["id"]; replay != projectID {
		t.Fatalf("retry created a duplicate project: %v", replay)
	}
	for _, route := range []string{"/bootstrap", "/workspace", "/projects"} {
		projects := financeOK(t, s, "GET", base+route, nil, developer)["projects"].([]any)
		if len(projects) != 1 || projects[0].(map[string]any)["id"] != projectID {
			t.Fatalf("team member should see the project before tasks exist in %s: %v", route, projects)
		}
	}
	detail := financeOK(t, s, "GET", projectPath, nil, developer)
	if detail["canEdit"] != false || detail["summary"].(map[string]any)["total"] != float64(0) {
		t.Fatalf("expected a read-only, empty project: %v", detail)
	}
	if status, _, _ := req(t, s, "GET", projectPath, nil, colleague); status != 404 {
		t.Fatalf("unselected colleague should not see the project: %d", status)
	}
	founderTask := taskBody(me(t, s, founder))
	founderTask["projectId"] = projectID
	taskID := createTask(t, s, founder, company, founderTask)
	if status, _, _ := req(t, s, "GET", base+"/tasks/"+taskID, nil, developer); status != 404 {
		t.Fatalf("project team must not grant access to another person's task: %d", status)
	}
	for _, invalid := range [][]string{{outsiderID}, {developerID, developerID}} {
		if status, _, _ := req(t, s, "PATCH", projectPath, map[string]any{"version": 1, "memberIds": invalid}, founder); status != 422 {
			t.Fatalf("invalid project teams must be rejected: %d", status)
		}
	}
	financeOK(t, s, "PATCH", projectPath, map[string]any{"version": 1, "name": "Renamed project"}, founder)
	financeOK(t, s, "GET", projectPath, nil, developer)
	financeOK(t, s, "PATCH", projectPath, map[string]any{"version": 2, "memberIds": []string{}}, founder)
	if status, _, _ := req(t, s, "GET", projectPath, nil, developer); status != 404 {
		t.Fatalf("removing the chosen team member must remove their project access: %d", status)
	}
	financeOK(t, s, "GET", "/api/auth/session", nil, developer)
}
