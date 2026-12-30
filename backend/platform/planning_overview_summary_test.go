package platform

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestOverviewSummaryOmitsSourceTextAndEnforcesScope(t *testing.T) {
	s, a := planningFixture(t)
	founder := login(t, s, "founder@example.com")
	cid := a.Company.ID
	const memberEmail = "summary-member@example.com"
	memberID := addPerson(t, s, founder, cid, memberEmail, "member")
	member := login(t, s, memberEmail)
	secretTask := taskBody(a.User.ID)
	secretTask["title"] = "Founder task text outside summary projection"
	taskID := createTask(t, s, founder, cid, secretTask)
	path := "/api/companies/" + cid + "/planning/overview-summary"
	if status, _, _ := req(t, s, "GET", path, nil, founder); status != 404 {
		t.Fatalf("pilot is disabled by default: %d", status)
	}
	s.opts.PageSessions = true
	read := func(cookieRole string) []overviewTaskInput {
		t.Helper()
		cookie := founder
		if cookieRole == "member" {
			cookie = member
		}
		status, _, rec := req(t, s, "GET", path, nil, cookie)
		if status != 200 {
			t.Fatalf("summary for %s: %d %s", cookieRole, status, rec.Body.String())
		}
		var reply struct {
			Workspace struct {
				Me    overviewPersonInput
				Tasks []overviewTaskInput
			}
			Extra overviewProjection
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &reply); err != nil {
			t.Fatal(err)
		}
		if len(reply.Extra.Weeks) != 2 || reply.Workspace.Me.Role != cookieRole ||
			strings.Contains(rec.Body.String(), secretTask["title"].(string)) {
			t.Fatal("response must contain scoped calculation inputs without source titles")
		}
		return reply.Workspace.Tasks
	}
	tasks := read("founder")
	if len(tasks) != 1 || tasks[0].ID != taskID || tasks[0].Status != "todo" {
		t.Fatal("founder summary must include the task", tasks)
	}
	if tasks := read("member"); len(tasks) != 0 {
		t.Fatal("member summary must omit founder task", tasks)
	}
	ownTask := createTask(t, s, founder, cid, taskBody(memberID))
	if tasks := read("member"); len(tasks) != 1 || tasks[0].ID != ownTask {
		t.Fatal("member summary must include assigned task", tasks)
	}
}
