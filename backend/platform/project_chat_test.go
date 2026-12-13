package platform

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"testing"
)

func TestProjectChatUsesVisibleProjectRecordsAndFollowUps(t *testing.T) {
	f := newReportQuestionFixture(t)
	path := "/api/companies/" + f.company + "/projects/project_from_task/chat"
	ask := func(question, conversation string) map[string]any {
		t.Helper()
		status, result, response := req(t, f.server, http.MethodPost, path, map[string]string{
			"question": question, "context": conversation,
		}, f.member)
		if status != http.StatusOK || response.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%q returned %d: %s", question, status, response.Body.String())
		}
		return result
	}
	first := ask("What needs review?", "")
	context, ok := first["context"].(string)
	sources, _ := first["sources"].([]any)
	if first["state"] != "answered" || !ok || len(sources) != 1 ||
		sources[0].(map[string]any)["taskId"] != "task_8" {
		t.Fatalf("expected the one visible project review: %+v", first)
	}
	followUp := ask("Who owns those?", context)
	if followUp["state"] != "answered" || len(followUp["sources"].([]any)) != 1 {
		t.Fatalf("follow-up lost the confirmed project scope: %+v", followUp)
	}
	if other := ask("Who owns QA-2?", ""); other["state"] != "clarify" || other["sources"] != nil {
		t.Fatalf("task outside the project was revealed: %+v", other)
	}
	detail := ask("Who owns QA-8?", "")
	if detail["state"] != "answered" || !strings.Contains(detail["answer"].(string), "Owner:") {
		t.Fatalf("task detail missing: %+v", detail)
	}
	for _, question := range []string{"Linked who is working for this project", "Who is working on this project?"} {
		team := ask(question, "")
		if team["state"] != "answered" || !strings.Contains(team["answer"].(string), "Task owners") ||
			!strings.Contains(team["answer"].(string), "Assigned reviewers") ||
			len(team["sources"].([]any)) != 1 || team["sources"].([]any)[0].(map[string]any)["taskId"] != "task_8" {
			t.Fatalf("project team returned unexpected data: %+v", team)
		}
	}
	if replay := ask("Who owns those?", context+"x"); replay["state"] != "clarify" || replay["sources"] != nil {
		t.Fatalf("accepted altered context: %+v", replay)
	}
	for _, test := range []struct {
		path   string
		cookie *http.Cookie
		want   int
	}{
		{path, nil, http.StatusUnauthorized},
		{"/api/companies/" + f.company + "/projects/project_hidden/chat", f.member, http.StatusNotFound},
		{"/api/companies/" + f.foreign + "/projects/project_external/chat", f.member, http.StatusForbidden},
	} {
		if status, _, response := req(t, f.server, http.MethodPost, test.path, map[string]string{"question": "Project status"}, test.cookie); status != test.want {
			t.Fatalf("%s returned %d, want %d: %s", test.path, status, test.want, response.Body.String())
		}
	}
	otherProject := "/api/companies/" + f.company + "/projects/project_empty/chat"
	if status, body, response := req(t, f.server, http.MethodPost, otherProject, map[string]string{
		"question": "Who owns those?", "context": context,
	}, f.member); status != http.StatusOK || body["state"] != "clarify" || body["sources"] != nil {
		t.Fatalf("previous project context survived a project switch: %s", response.Body.String())
	}
}

func TestChatCountsDistinctPeopleFromVisibleUnfinishedTasks(t *testing.T) {
	f := newReportQuestionFixture(t)
	var task Task
	if err := f.db.First(&task, "id = ?", "task_8").Error; err != nil {
		t.Fatal(err)
	}
	// A person can own one task and review another. Count them once.
	task.ID, task.Code, task.OwnerID, task.ReviewerID = "team-visible", "QA-88", f.memberID, f.peerID
	if err := f.db.Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	task.ID, task.Code, task.ReviewerID = "team-inactive-reviewer", "QA-89", f.formerID
	if err := f.db.Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	task.ID, task.Code, task.OwnerID, task.ReviewerID = "team-hidden", "QA-90", me(t, f.server, f.viewer), ""
	task.Status, task.RequiresApproval = "todo", false
	if err := f.db.Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	task.ID, task.Code, task.Status, task.ReviewerID = "team-completed", "QA-91", "done", f.memberID
	if err := f.db.Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	company := "/api/companies/" + f.company
	visible := []string{"task_8", "team-inactive-reviewer", "team-visible"}
	for _, test := range []struct {
		question, path, want string
		sources              []string
	}{
		{"how many peoples are working in this project", "/projects/project_from_task/chat", "2 active people", visible},
		{"how may peoples are working on this project", "/projects/project_from_task/chat", "2 active people", visible},
		{"How many people are assigned to this project?", "/projects/project_from_task/chat", "2 active people", visible},
		{"Is project mein kitne log kaam kar rahe hain?", "/projects/project_from_task/chat", "2 active people", visible},
		{"How many people are working on the Linked project?", "/chat", "2 active people", visible},
		{"How many people are working on this project?", "/projects/project_empty/chat", "0 active people", nil},
	} {
		t.Run(test.question+test.path, func(t *testing.T) {
			status, body, response := req(t, f.server, http.MethodPost, company+test.path, map[string]string{"question": test.question}, f.member)
			if status != http.StatusOK || body["state"] != "answered" || !strings.HasPrefix(body["answer"].(string), test.want+" ") {
				t.Fatalf("expected headcount %s, got %d: %s", test.want, status, response.Body.String())
			}
			var got []string
			if sources, ok := body["sources"].([]any); ok {
				for _, source := range sources {
					got = append(got, source.(map[string]any)["taskId"].(string))
				}
			}
			slices.Sort(got)
			if !slices.Equal(got, test.sources) {
				t.Fatalf("sources = %v, want %v", got, test.sources)
			}
		})
	}
}

type projectChatRoutingFake struct {
	reportQuestionRoutingFake
	propose func(context.Context, string) (json.RawMessage, error)
}

func (f projectChatRoutingFake) ProposeProjectQuestion(ctx context.Context, question string) (json.RawMessage, error) {
	return f.propose(ctx, question)
}

func TestProjectChatValidatesModelProposalsWithoutUsingThemAsAnswers(t *testing.T) {
	f := newReportQuestionFixture(t)
	path := "/api/companies/" + f.company + "/projects/project_from_task/chat"
	var calls int
	server := newReportQuestionRoutingServer(t, f, true, projectChatRoutingFake{
		propose: func(_ context.Context, question string) (json.RawMessage, error) {
			calls++
			if question == "Which work is at the handoff stage?" {
				return json.RawMessage(`{"selection":"review"}`), nil
			}
			if question == "What's the size of the crew handling the remaining work?" {
				return json.RawMessage(`{"selection":"project_people"}`), nil
			}
			return json.RawMessage(`{"selection":"review","answer":"invented data"}`), nil
		},
	})
	for _, test := range []struct {
		question, want string
		calls          int
	}{
		{"Mark QA-8 complete", "clarify", 0},
		{"i want to see pending task from this project", "answered", 0},
		{"Which work is at the handoff stage?", "answered", 1},
		{"What's the size of the crew handling the remaining work?", "answered", 2},
		{"Who worked on this project during the previous quarter?", "clarify", 2},
		{"Something that needs clarification", "clarify", 3},
	} {
		status, body, response := req(t, server, http.MethodPost, path, map[string]string{"question": test.question}, f.member)
		if status != http.StatusOK || body["state"] != test.want || calls != test.calls {
			t.Fatalf("%q returned %d with %d model calls: %s", test.question, status, calls, response.Body.String())
		}
		if test.want == "answered" && body["sources"].([]any)[0].(map[string]any)["taskId"] != "task_8" {
			t.Fatalf("model-selected intent returned wrong records: %+v", body)
		}
	}
}
