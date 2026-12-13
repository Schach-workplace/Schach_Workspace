package platform

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type reportQuestionRoutingFake func(context.Context, string) (json.RawMessage, error)

func (f reportQuestionRoutingFake) ProposeReportQuestion(ctx context.Context, question string) (json.RawMessage, error) {
	return f(ctx, question)
}

func newReportQuestionRoutingServer(t *testing.T, f reportQuestionFixture, enabled bool, router ReportQuestionRouter) *Server {
	t.Helper()
	s, err := New(f.db, Options{
		ReportQuestionsEnabled: enabled,
		ReportQuestionRouter:   router,
		LocalProviderBudget:    NewLocalProviderBudget(1),
	})
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func assertReportQuestionSelection(t *testing.T, s *Server, path string, cookie *http.Cookie, question, selection string) {
	t.Helper()
	status, body, response := req(t, s, http.MethodPost, path, map[string]string{"question": question}, cookie)
	if status != http.StatusOK || response.Header().Get("Cache-Control") != "no-store" || !json.Valid(response.Body.Bytes()) {
		t.Fatalf("routing response = %d %v %s", status, response.Header(), response.Body)
	}
	if selection == "" {
		if len(body) != 0 {
			t.Fatalf("expected no proposal, got %s", response.Body)
		}
	} else if len(body) != 1 || body["selection"] != selection {
		t.Fatalf("routing response = %s, want only selection %q", response.Body, selection)
	}
}

func TestReportQuestionRoutingRequiresWorkspaceAccess(t *testing.T) {
	f := newReportQuestionFixture(t)
	router := reportQuestionRoutingFake(func(context.Context, string) (json.RawMessage, error) {
		t.Fatal("inference called without an enabled route and current company access")
		return nil, nil
	})
	enabled := newReportQuestionRoutingServer(t, f, true, router)
	disabled := newReportQuestionRoutingServer(t, f, false, router)
	for _, tc := range []struct {
		name   string
		server *Server
		prefix string
		cookie *http.Cookie
		want   int
	}{
		{"disabled", disabled, f.prefix, f.member, http.StatusNotFound},
		{"unauthenticated", enabled, f.prefix, nil, http.StatusUnauthorized},
		{"other company", enabled, "/api/companies/" + f.foreign + "/reports/questions", f.member, http.StatusForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) {
			status, body, response := req(t, tc.server, http.MethodPost, tc.prefix+"/route", map[string]string{"question": "open work in ordinary wording"}, tc.cookie)
			if status != tc.want || body["selection"] != nil {
				t.Fatalf("routing response = %d %s, want %d", status, response.Body, tc.want)
			}
		})
	}
	for _, tc := range []struct {
		server  *Server
		enabled bool
	}{{disabled, false}, {f.server, true}} {
		status, body, response := req(t, tc.server, http.MethodGet, f.prefix+"/capabilities", nil, f.member)
		if status != http.StatusOK || body["wordingRouting"] != tc.enabled {
			t.Fatalf("capabilities response = %d %s, want wordingRouting %t", status, response.Body, tc.enabled)
		}
	}
}

func TestReportQuestionRoutingAcceptsOnlyBoundedQuestions(t *testing.T) {
	f := newReportQuestionFixture(t)
	inferenceCalls := 0
	s := newReportQuestionRoutingServer(t, f, true, reportQuestionRoutingFake(func(context.Context, string) (json.RawMessage, error) {
		inferenceCalls++
		return json.RawMessage("{}"), nil
	}))
	for _, tc := range []struct {
		name string
		body string
	}{
		{"empty", "{}"},
		{"missing text", "{\"question\":\"   \"}"},
		{"null", "{\"question\":null}"},
		{"non-string question", "{\"question\":1}"},
		{"duplicate key", "{\"question\":\"List pending tasks\",\"question\":\"List overdue tasks\"}"},
		{"wrong casing", "{\"Question\":\"List pending tasks\"}"},
		{"scope field", "{\"question\":\"List pending tasks\",\"companyId\":\"different-company\"}"},
		{"filters", "{\"question\":\"List pending tasks\",\"filters\":{\"ownerId\":\"someone-else\"}}"},
		{"trailing object", "{\"question\":\"List pending tasks\"}{}"},
		{"control in text", "{\"question\":\"List\\tpending tasks\"}"},
		{"invalid UTF-8", "{\"question\":\"\xff\"}"},
		{"more than 500 characters", "{\"question\":\"" + strings.Repeat("क", 501) + "\"}"},
		{"more than four KiB", strings.Repeat(" ", (4<<10)+1) + "{\"question\":\"List pending tasks\"}"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodPost, f.prefix+"/route", strings.NewReader(tc.body))
			r.Header.Set("Content-Type", "application/json")
			r.AddCookie(f.member)
			w := httptest.NewRecorder()
			s.ServeHTTP(w, r)
			if w.Code != http.StatusUnprocessableEntity {
				t.Fatalf("routing response = %d %s, want 422", w.Code, w.Body)
			}
		})
	}
	if inferenceCalls != 0 {
		t.Fatalf("provider received %d invalid requests", inferenceCalls)
	}
	assertReportQuestionSelection(t, s, f.prefix+"/route", f.member, strings.Repeat("क", 500), "")
	if inferenceCalls != 1 {
		t.Fatalf("provider calls = %d, want the single in-bounds request", inferenceCalls)
	}
}

func TestReportQuestionRoutingDeterministicPresetsAndRoles(t *testing.T) {
	f := newReportQuestionFixture(t)
	for _, tc := range []struct {
		question, selection string
		cookie              *http.Cookie
	}{
		{"  SHOW   ME THE PENDING TASKS?!  ", "pending", f.member},
		{"Which tasks are past due?", "overdue", f.member},
		{"Show me all overdue jobs", "overdue", f.member},
		{"Show me all overdue jobs.", "overdue", f.member},
		{"give me all deadline", "deadlines", f.member},
		{"List all task deadlines.", "deadlines", f.viewer},
		{"Show me due dates", "deadlines", f.member},
		{"Change all deadlines", "", f.member},
		{"Show deadlines for my tasks", "", f.member},
		{"What work do I have today?", "today", f.member},
		{"What is due next week?", "next_week", f.member},
		{"Show tasks waiting for review", "review", f.member},
		{"Show my review queue", "my_reviews", f.member},
		{"List pending tasks", "pending", f.viewer},
		{"What work do I have today?", "", f.viewer},
		{"Show my review queue", "", f.viewer},
		{"Show pending tasks for the whole organisation", "", f.member},
		{"Approve the tasks waiting for review", "", f.member},
		{"Show me the weather", "", f.member},
	} {
		t.Run(tc.question, func(t *testing.T) {
			assertReportQuestionSelection(t, f.server, f.prefix+"/route", tc.cookie, tc.question, tc.selection)
		})
	}
}

func TestReportQuestionRoutingValidatesProviderSelectionAndFallsBack(t *testing.T) {
	f := newReportQuestionFixture(t)
	const wording = "Open commitments in alternate wording"
	var reply json.RawMessage
	var replyErr error
	var providerCalls int
	s := newReportQuestionRoutingServer(t, f, true, reportQuestionRoutingFake(func(ctx context.Context, input string) (json.RawMessage, error) {
		providerCalls++
		if input != wording {
			t.Fatalf("provider question = %q, want only the user’s trimmed wording", input)
		}
		if _, ok := ctx.Deadline(); !ok {
			t.Fatal("provider call has no deadline")
		}
		return reply, replyErr
	}))
	assertReportQuestionSelection(t, s, f.prefix+"/route", f.member, "List pending tasks", "pending")
	if providerCalls != 0 {
		t.Fatal("known wording should not call the provider")
	}
	for _, tc := range []struct {
		name, output, selection string
		err                     error
		cookie                  *http.Cookie
	}{
		{name: "availability failure", output: "{\"selection\":\"pending\"}", err: errors.New("provider temporarily unavailable"), cookie: f.member},
		{name: "allowed proposal", output: "{\"selection\":\"overdue\"}", selection: "overdue", cookie: f.member},
		{name: "no proposal", output: "{}", cookie: f.member},
		{name: "unsupported proposal", output: "{\"selection\":\"delete\"}", cookie: f.member},
		{name: "viewer proposal outside role", output: "{\"selection\":\"today\"}", cookie: f.viewer},
		{name: "model output cannot grant company scope", output: "{\"selection\":\"pending\",\"companyId\":\"different-company\"}", cookie: f.member},
		{name: "model output cannot supply owner filter", output: "{\"selection\":\"pending\",\"filters\":{\"ownerId\":\"somebody-else\"}}", cookie: f.member},
		{name: "model output cannot supply task data", output: "{\"selection\":\"pending\",\"tasks\":[]}", cookie: f.member},
		{name: "duplicate selection", output: "{\"selection\":\"overdue\",\"selection\":\"pending\"}", cookie: f.member},
		{name: "case variant", output: "{\"Selection\":\"pending\"}", cookie: f.member},
		{name: "malformed output", output: "{\"selection\":", cookie: f.member},
		{name: "trailing output", output: "{\"selection\":\"overdue\"}{}", cookie: f.member},
		{name: "invalid UTF-8", output: "{\"selection\":\"\xff\"}", cookie: f.member},
		{name: "oversized", output: strings.Repeat(" ", 256) + "{\"selection\":\"overdue\"}", cookie: f.member},
	} {
		t.Run(tc.name, func(t *testing.T) {
			callsBefore := providerCalls
			reply, replyErr = json.RawMessage(tc.output), tc.err
			assertReportQuestionSelection(t, s, f.prefix+"/route", tc.cookie, "  "+wording+"  ", tc.selection)
			if providerCalls != callsBefore+1 {
				t.Fatal("unknown wording should make one provider call")
			}
		})
	}
}

func TestReportQuestionRoutingRechecksMembershipAfterInference(t *testing.T) {
	f := newReportQuestionFixture(t)
	s := newReportQuestionRoutingServer(t, f, true, reportQuestionRoutingFake(func(_ context.Context, _ string) (json.RawMessage, error) {
		update := f.db.Model(&Membership{}).
			Where("company_id = ? AND user_id = ?", f.company, f.memberID).
			Update("role", "viewer")
		if update.Error != nil || update.RowsAffected != 1 {
			t.Fatalf("could not change membership during provider call: %v", update.Error)
		}
		// This selection is authorized for both roles. It must still be withheld
		// because the provider call started under a different read basis.
		return json.RawMessage("{\"selection\":\"pending\"}"), nil
	}))
	status, body, response := req(t, s, http.MethodPost, f.prefix+"/route", map[string]string{"question": "open commitments in new words"}, f.member)
	if status != http.StatusForbidden || body["selection"] != nil {
		t.Fatalf("routing response after membership change = %d %s, want 403 without a proposal", status, response.Body)
	}
}
