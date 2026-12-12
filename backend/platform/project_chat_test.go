package platform

import (
	"context"
	"encoding/json"
	"net/http"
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
		{"Something that needs clarification", "clarify", 2},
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
