package platform

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"
)

type chatOwnerRoutingFake struct {
	reportQuestionRoutingFake
	propose func(context.Context, string) (json.RawMessage, error)
}

func (f chatOwnerRoutingFake) ProposeChatOwnerQuestion(ctx context.Context, question string) (json.RawMessage, error) {
	return f.propose(ctx, question)
}

func TestChatModelCanSelectTasksForOneVerifiedMention(t *testing.T) {
	f := newReportQuestionFixture(t)
	if err := f.db.Model(&User{}).Where("id = ?", f.peerID).Update("name", "Priya Menon").Error; err != nil {
		t.Fatal(err)
	}
	var questions []string
	server := newReportQuestionRoutingServer(t, f, true, chatOwnerRoutingFake{
		propose: func(_ context.Context, question string) (json.RawMessage, error) {
			questions = append(questions, question)
			if strings.HasPrefix(question, "fabricate") {
				return json.RawMessage(`{"selection":"pending","answer":"invented data"}`), nil
			}
			return json.RawMessage(`{"selection":"pending"}`), nil
		},
	})
	for _, tc := range []struct {
		question, path, personID, state, passedText string
		sourceCount                                 int
	}{
		{"What's still on @Priya Menon's plate?", "/chat", f.peerID, "answered", "what's still on [person]'s plate", 2},
		{"What's still on @Priya Menon's plate?", "/projects/project_from_task/chat", "", "answered", "what's still on [person]'s plate", 1},
		{"What's still on @Priya Menon's plate?", "/chat", f.memberID, "clarify", "", 0},
		{"What's still on @Unknown Person's plate?", "/chat", "", "clarify", "", 0},
		{"Compare @Priya Menon and @Unknown Person", "/chat", "", "clarify", "", 0},
		{"Fabricate data about @Priya Menon please", "/chat", "", "clarify", "fabricate data about [person] please", 0},
	} {
		before := len(questions)
		status, body, response := req(t, server, http.MethodPost, "/api/companies/"+f.company+tc.path,
			map[string]string{"question": tc.question, "personId": tc.personID}, f.member)
		sources, _ := body["sources"].([]any)
		if status != http.StatusOK || body["state"] != tc.state || len(sources) != tc.sourceCount ||
			strings.Contains(response.Body.String(), "task_hidden") {
			t.Fatalf("%q returned %s", tc.question, response.Body.String())
		}
		got := questions[before:]
		if tc.passedText == "" && len(got) != 0 || tc.passedText != "" && !slices.Equal(got, []string{tc.passedText}) {
			t.Fatalf("%q sent model input %q", tc.question, got)
		}
	}
}

func TestWorkspaceChatScopesRecordsAndOffersExistingWorkflows(t *testing.T) {
	f := newReportQuestionFixture(t)
	// Keep the overdue test independent of the day and timezone of the runner.
	now := time.Now().UTC()
	for _, deadline := range []struct {
		tasks  []string
		offset int
	}{
		{[]string{"task_8", "task_hidden"}, -2},
		{[]string{"task_9"}, 2},
	} {
		if err := f.db.Model(&Task{}).Where("id IN ?", deadline.tasks).Updates(map[string]any{
			"deadline_mode": "all_day",
			"due_date":      now.AddDate(0, 0, deadline.offset).Format(time.DateOnly),
			"due_at":        nil,
			"due_timezone":  "",
		}).Error; err != nil {
			t.Fatal(err)
		}
	}
	for id, status := range map[string]string{"project_from_task": "active", "project_empty": "on_hold", "project_hidden": "active", "project_external": "active"} {
		if err := f.db.Model(&Project{}).Where("id = ?", id).Update("status", status).Error; err != nil {
			t.Fatal(err)
		}
	}
	category := ExpenseCategory{ID: "chat-category", CompanyID: f.company, Name: "Chat test expenses", Active: true, Version: 1}
	if err := f.db.Create(&category).Error; err != nil {
		t.Fatal(err)
	}
	for _, expense := range []Expense{
		{ID: "chat-own", Code: "EXP-QA1", DepartmentID: "dept_focus", CreatedBy: f.memberID, Title: "Visible expense", AmountMinor: 12345},
		{ID: "chat-private", Code: "EXP-QA2", DepartmentID: "dept_hidden", CreatedBy: f.peerID, Title: "Hidden expense", AmountMinor: 77777},
	} {
		expense.CompanyID, expense.CategoryID = f.company, category.ID
		expense.Vendor, expense.Currency = "Test vendor", "INR"
		expense.ExpenseDate = now.Format(time.DateOnly)
		expense.Status, expense.SubmittedAt, expense.Version = "submitted", now.Format(time.RFC3339), 1
		if err := f.db.Create(&expense).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, work := range []WorkRequest{
		{ID: "chat-own", CompanyID: f.company, RequestedBy: f.memberID, DepartmentID: "dept_focus", RetryKey: "own", Title: "Visible request", State: "open", NeededBy: "2027-01-01", Version: 1},
		{ID: "chat-private", CompanyID: f.company, RequestedBy: f.peerID, DepartmentID: "dept_hidden", RetryKey: "hidden", Title: "Hidden request", State: "open", Version: 1},
	} {
		if err := f.db.Create(&work).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, conversation := range []Conversation{
		{ID: "chat-shared", CompanyID: f.company, Kind: "channel", Public: true, Title: "Visible channel", CreatedBy: f.memberID},
		{ID: "chat-private", CompanyID: f.company, Kind: "channel", Title: "Hidden channel", CreatedBy: f.peerID},
	} {
		conversation.Forwarding, conversation.Version = "deny", 1
		if err := f.db.Create(&conversation).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, goal := range []Goal{
		{ID: "chat-own", CompanyID: f.company, OwnerID: f.memberID, Name: "Visible goal", Unit: "items", Target: 1, TaskIDs: []string{}},
		{ID: "chat-private", CompanyID: f.company, OwnerID: f.peerID, Name: "Hidden goal", Unit: "items", Target: 1, TaskIDs: []string{}},
	} {
		if err := f.db.Create(&goal).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, notification := range []Notification{
		{ID: "chat-visible-alert", CompanyID: f.company, UserID: f.memberID, TaskID: "task_8", Title: "Visible update"},
		{ID: "chat-hidden-alert", CompanyID: f.company, UserID: f.memberID, TaskID: "task_hidden", Title: "Hidden update"},
		{ID: "chat-other-recipient", CompanyID: f.company, UserID: f.peerID, TaskID: "task_8", Title: "Other recipient"},
	} {
		if err := f.db.Create(&notification).Error; err != nil {
			t.Fatal(err)
		}
	}
	path := "/api/companies/" + f.company + "/chat"
	for _, test := range []struct {
		question, text, hidden, view string
	}{
		{"Which expenses are waiting for approval?", "INR 123.45", "Hidden expense", "finance"},
		{"What work requests are open?", "Visible request", "Hidden request", "requests"},
		{"What channels can I see?", "Visible channel", "Hidden channel", "connect"},
		{"How are our goals doing?", "Visible goal", "Hidden goal", "goals"},
		{"Project status for Linked", "Linked", "Hidden project", "projects"},
		{"how many project is ongoing", "1 active project", "Hidden project", "projects"},
		{"how many project are ongoing", "1 active project", "Hidden project", "projects"},
		{"What is the number of projects still underway?", "1 active project", "Hidden project", "projects"},
		{"How many projects are on hold right now?", "1 project on hold", "Hidden project", "projects"},
		{"Kitne projects chal rahe hain?", "1 active project", "Hidden project", "projects"},
		{"कितने प्रोजेक्ट चल रहे हैं?", "1 active project", "Hidden project", "projects"},
		{"How many work items are waiting for review?", "1 visible task awaiting review", "task_hidden", "tasks"},
		{"How many tasks are in progress?", "1 visible task in progress", "task_hidden", "tasks"},
		{"Abhi tak kaunse kaam poore nahi hue?", "visible tasks pending", "task_hidden", "tasks"},
		{"Kitne kaam baki hain?", "visible tasks pending", "task_hidden", "tasks"},
		{"अभी तक कौन से काम पूरे नहीं हुए?", "visible tasks pending", "task_hidden", "tasks"},
		{"Jin kaamon ki deadline nikal chuki hai unki list do", "1 visible task overdue", "task_hidden", "tasks"},
		{"Which tasks are assigned to me?", "visible tasks in", "task_hidden", "tasks"},
		{"How many expense are awaiting approval?", "INR 123.45", "Hidden expense", "finance"},
		{"how many task are going in the : Linked project", "1 unfinished and 0 completed. Unfinished work includes 0 in progress, 1 in review", "task_hidden", "projects"},
		{"Who is working on Linked?", "Task owners", "task_hidden", "projects"},
		{"Linked who is working for this project", "Assigned reviewers", "task_hidden", "projects"},
		{"Who is assigned to QA-8?", "QA-8", "task_hidden", "tasks"},
		{"Who is working on QA-8?", "QA-8", "task_hidden", "tasks"},
		{"What is due today?", "tasks due today", "task_hidden", "calendar"},
		{"What needs my attention?", "1 unread inbox update.", "Hidden update", "inbox"},
		{"Workload this week", "recorded remaining effort", "task_hidden", "workload"},
		{"Workspace summary", "tasks", "task_hidden", "reports"},
		{"Open Settings", "Settings", "task_hidden", "settings"},
		{"How do I create a task?", "Open the task form", "task_hidden", "tasks"},
	} {
		t.Run(test.question, func(t *testing.T) {
			status, body, response := req(t, f.server, http.MethodPost, path, map[string]string{"question": test.question}, f.member)
			if status != http.StatusOK || body["state"] != "answered" || !strings.Contains(response.Body.String(), test.text) ||
				strings.Contains(response.Body.String(), test.hidden) {
				t.Fatalf("unexpected response %d: %s", status, response.Body.String())
			}
			destinations, _ := body["destinations"].([]any)
			if len(destinations) == 0 || destinations[0].(map[string]any)["view"] != test.view {
				t.Fatalf("incorrect destination: %s", response.Body.String())
			}
		})
	}
	for _, question := range []string{"How many projects were active last month?", "How many projects are active in Procurement?", "How many projects are not active?"} {
		_, body, response := req(t, f.server, http.MethodPost, path, map[string]string{"question": question}, f.member)
		if body["state"] != "clarify" || body["sources"] != nil || body["destinations"] != nil {
			t.Fatalf("unsupported filter changed the scope of %q: %s", question, response.Body.String())
		}
	}
	_, count, response := req(t, f.server, http.MethodPost, path, map[string]string{"question": "How many projects are running?"}, f.member)
	context, ok := count["context"].(string)
	if !ok || strings.Contains(count["answer"].(string), "Linked") {
		t.Fatalf("expected a count with follow-up context: %s", response.Body.String())
	}
	_, list, response := req(t, f.server, http.MethodPost, path, map[string]string{"question": "Which ones?", "context": context}, f.member)
	if list["state"] != "answered" || !strings.Contains(list["answer"].(string), "Linked") ||
		strings.Contains(list["answer"].(string), "Same company name") || strings.Contains(list["answer"].(string), "Hidden project") {
		t.Fatalf("follow-up lost the prior status filter: %s", response.Body.String())
	}
	for _, question := range []string{"How many tasks are in Hidden project?", "Who is working on a missing project?"} {
		_, body, response := req(t, f.server, http.MethodPost, path, map[string]string{"question": question}, f.member)
		if body["state"] != "clarify" || body["sources"] != nil || body["destinations"] != nil {
			t.Fatalf("inaccessible project data or link was returned: %s", response.Body.String())
		}
	}
	_, body, response := req(t, f.server, http.MethodPost, path, map[string]string{"question": "What expenses can I approve?"}, f.viewer)
	if body["state"] != "clarify" || body["sources"] != nil || body["destinations"] != nil {
		t.Fatalf("viewer acquired a finance link or records: %s", response.Body.String())
	}
	_, body, response = req(t, f.server, http.MethodPost, path, map[string]string{"question": "create a task"}, f.viewer)
	if body["state"] != "clarify" || body["destinations"] != nil {
		t.Fatalf("viewer acquired a creation link: %s", response.Body.String())
	}
	if status, _, response := req(t, f.server, http.MethodPost, "/api/companies/"+f.foreign+"/chat",
		map[string]string{"question": "Workspace summary"}, f.member); status != http.StatusForbidden {
		t.Fatalf("cross-company status %d: %s", status, response.Body.String())
	}
}

func TestChatNamedOwnerHinglishPreservesScopeAndTaskStatus(t *testing.T) {
	f := newReportQuestionFixture(t)
	_, inProgress, response := req(t, f.server, http.MethodPost, "/api/companies/"+f.company+"/projects/project_from_task/chat",
		map[string]string{"question": "How many tasks are in progress?"}, f.member)
	if inProgress["state"] != "answered" || !strings.Contains(inProgress["answer"].(string), "0 visible tasks in progress") {
		t.Fatalf("expected a project-scoped count for in-progress tasks: %s", response.Body.String())
	}
	_, pending, response := req(t, f.server, http.MethodPost, "/api/companies/"+f.company+"/projects/project_from_task/chat",
		map[string]string{"question": "Abhi tak kaunse kaam poore nahi hue?"}, f.member)
	sources, _ := pending["sources"].([]any)
	if pending["state"] != "answered" || !strings.Contains(pending["answer"].(string), "1 visible task pending") ||
		len(sources) != 1 || sources[0].(map[string]any)["taskId"] != "task_8" {
		t.Fatalf("expected only eligible tasks in the selected project: %s", response.Body.String())
	}
	if err := f.db.Model(&User{}).Where("id = ?", f.peerID).Update("name", "Ananya Nair").Error; err != nil {
		t.Fatal(err)
	}
	yesterday := time.Now().UTC().AddDate(0, 0, -2).Format(time.DateOnly)
	if err := f.db.Model(&Task{}).Where("id IN ?", []string{"task_8", "task_hidden"}).Updates(map[string]any{
		"due_date": yesterday, "deadline_mode": "all_day", "due_at": nil, "due_timezone": "",
	}).Error; err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/chat", "/projects/project_from_task/chat"} {
		for _, question := range []string{
			"Ananya Nair ke overdue task konse hai",
			"Ananya ke kitne overdue kaam hain?",
			"Ananya Nair ke overdue tasks batao",
			"Which overdue tasks are assigned to Ananya Nair?",
		} {
			status, body, response := req(t, f.server, http.MethodPost, "/api/companies/"+f.company+path, map[string]string{"question": question}, f.member)
			sources, _ := body["sources"].([]any)
			if status != http.StatusOK || body["state"] != "answered" || len(sources) != 1 ||
				sources[0].(map[string]any)["taskId"] != "task_8" || !strings.Contains(body["answer"].(string), "Ananya Nair has 1 visible overdue task") {
				t.Fatalf("unexpected result for %q in %s: %s", question, path, response.Body.String())
			}
		}
	}
	path := "/api/companies/" + f.company + "/projects/project_from_task/chat"
	status, body, response := req(t, f.server, http.MethodPost, path, map[string]string{"question": "Ananya Nair ke blocked task kaun se hain?"}, f.member)
	if status != http.StatusOK || body["state"] != "answered" || body["sources"] != nil ||
		!strings.Contains(body["answer"].(string), "Ananya Nair has 0 visible blocked tasks") {
		t.Fatalf("zero-count query returned: %s", response.Body.String())
	}
}

func TestChatNamedOwnerWorkingQuestionsKeepOwnerAndScope(t *testing.T) {
	f := newReportQuestionFixture(t)
	if err := f.db.Model(&User{}).Where("id = ?", f.peerID).Update("name", "Priya Menon").Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&Task{}).Where("id = ?", "task_7").Update("status", "in_progress").Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&Task{}).Where("id = ?", "task_4").Updates(map[string]any{
		"owner_id": f.peerID, "created_by": f.memberID, "project_id": "project_from_task",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&Task{}).Where("id = ?", "task_5").Update("reviewer_id", f.peerID).Error; err != nil {
		t.Fatal(err)
	}

	for _, scope := range []struct {
		path, name, unfinished string
		pending, inProgress    []string
	}{
		{"/chat", "My company", "2 visible pending tasks", []string{"task_7", "task_8"}, []string{"task_7"}},
		{"/projects/project_from_task/chat", "Linked", "1 visible pending task", []string{"task_8"}, nil},
	} {
		t.Run(scope.name, func(t *testing.T) {
			for _, tc := range []struct {
				question, answer string
				taskIDs          []string
			}{
				{"which task is Priya Menon doing", scope.unfinished, scope.pending},
				{"on which task @Priya Menon is working", scope.unfinished, scope.pending},
				{"On which tasks is Priya Menon working?", scope.unfinished, scope.pending},
				{"On which task is Priya Menon currently working?", "in progress", scope.inProgress},
				{"What is Priya working on?", scope.unfinished, scope.pending},
				{"Priya Menon, what is she working on?", scope.unfinished, scope.pending},
				{"@Priya Menon what she is doing", scope.unfinished, scope.pending},
				{"@Priya Menon what they're currently doing", "in progress", scope.inProgress},
				{"@Priya Menon which tasks in review is she working on?", "1 visible task awaiting review", []string{"task_8"}},
				{"How many tasks is Priya Menon doing?", scope.unfinished, scope.pending},
				{"Priya Menon kaunse tasks kar rahi hai?", scope.unfinished, scope.pending},
				{"Priya Menon kis task par kaam kar rahi hai?", scope.unfinished, scope.pending},
				{"Which tasks is Priya Menon actively working on?", "in progress", scope.inProgress},
				{"Which in progress tasks is Priya Menon doing?", "in progress", scope.inProgress},
				{"Which tasks in review is Priya Menon working on?", "1 visible task awaiting review", []string{"task_8"}},
			} {
				t.Run(tc.question, func(t *testing.T) {
					status, body, response := req(t, f.server, http.MethodPost, "/api/companies/"+f.company+scope.path,
						map[string]string{"question": tc.question}, f.member)
					answer, _ := body["answer"].(string)
					var ids []string
					sources, _ := body["sources"].([]any)
					for _, source := range sources {
						ids = append(ids, source.(map[string]any)["taskId"].(string))
					}
					slices.Sort(ids)
					if status != http.StatusOK || body["state"] != "answered" || !slices.Equal(ids, tc.taskIDs) ||
						!strings.Contains(answer, tc.answer) || !strings.Contains(answer, "Priya Menon") || !strings.Contains(answer, scope.name) {
						t.Fatalf("unexpected answer: %s", response.Body.String())
					}
				})
			}
			for _, question := range []string{
				"Which task is Unknown Person doing?",
				"Which tasks is Priya Menon doing in another company?",
				"On which tasks is Priya Menon working in another company?",
			} {
				_, body, response := req(t, f.server, http.MethodPost, "/api/companies/"+f.company+scope.path,
					map[string]string{"question": question}, f.member)
				if body["state"] != "clarify" || body["sources"] != nil {
					t.Fatalf("unresolved owner or scope returned records: %s", response.Body.String())
				}
			}
		})
	}
}

func TestChatNamedOwnerMentionUsesSelectedVisibleOwner(t *testing.T) {
	f := newReportQuestionFixture(t)
	if err := f.db.Model(&User{}).Where("id IN ?", []string{f.peerID, f.memberID}).Update("name", "Ananya Nair").Error; err != nil {
		t.Fatal(err)
	}
	if err := f.db.Model(&Task{}).Where("id = ?", "task_7").Update("status", "in_progress").Error; err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		path, question, personID, state string
		taskIDs                         []string
	}{
		{"/chat", "What is @Ananya Nair task are on going", f.peerID, "answered", []string{"task_7"}},
		{"/chat", "What is @Ananya Nair task are on going", f.memberID, "answered", nil},
		{"/chat", "What is @Ananya Nair task are on going", "", "clarify", nil},
		{"/chat", "What is @Another Person task are on going", f.peerID, "clarify", nil},
		{"/chat", "@Ananya Nair what she is doing", f.peerID, "answered", []string{"task_8", "task_7"}},
		{"/chat", "@Ananya Nair what she is doing in another company", f.peerID, "clarify", nil},
		{"/projects/project_from_task/chat", "@Ananya Nair what she is doing in this project", f.peerID, "answered", []string{"task_8"}},
		{"/projects/project_from_task/chat", "on which task @Ananya Nair is working", f.peerID, "answered", []string{"task_8"}},
		{"/projects/project_from_task/chat", "on which task @Ananya Nair is working", f.memberID, "clarify", nil},
		{"/projects/project_hidden/chat", "@Ananya Nair what she is doing", f.peerID, "missing", nil},
		{"/projects/project_from_task/chat", "@Ananya Nair kaunse tasks kar rahi hai?", f.peerID, "answered", []string{"task_8"}},
		{"/projects/project_from_task/chat", "@Ananya Nair kaunse tasks kar rahi hai?", f.memberID, "clarify", nil},
	} {
		status, body, response := req(t, f.server, http.MethodPost, "/api/companies/"+f.company+tc.path,
			map[string]string{"question": tc.question, "personId": tc.personID}, f.member)
		if tc.state == "missing" {
			if status != http.StatusNotFound || body["sources"] != nil {
				t.Fatalf("unavailable project returned records: %s", response.Body.String())
			}
			continue
		}
		var ids []string
		sources, _ := body["sources"].([]any)
		for _, source := range sources {
			ids = append(ids, source.(map[string]any)["taskId"].(string))
		}
		if status != http.StatusOK || body["state"] != tc.state || !slices.Equal(ids, tc.taskIDs) {
			t.Fatalf("unexpected response for %q in %s: %s", tc.question, tc.path, response.Body.String())
		}
	}
}
