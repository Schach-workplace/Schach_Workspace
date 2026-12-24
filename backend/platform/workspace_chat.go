package platform

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"
)

type workspaceChatDestination struct {
	View      string `json:"view"`
	Label     string `json:"label"`
	ProjectID string `json:"projectId,omitempty"`
	ExpenseID string `json:"expenseId,omitempty"`
	Create    bool   `json:"create,omitempty"`
}

var workspaceChatViews = map[string]string{
	"overview": "Overview", "tasks": "All tasks", "my-work": "My work",
	"projects": "Projects", "requests": "Requests", "calendar": "Calendar",
	"workload": "Workload", "goals": "Goals", "finance": "Finance",
	"reports": "Reports", "people": "People", "inbox": "Inbox",
	"connect": "Connect", "settings": "Settings",
}

var workspaceProjectCountQuestion = regexp.MustCompile(`^` + projectChatCountWording + ` (?:in|on|for|from) (.+)$`)
var workspaceProjectPeopleQuestion = regexp.MustCompile(`^` + projectChatPeopleWording + ` (?:in|on|for|to) (.+)$`)
var workspaceProjectPeopleWithNameFirst = regexp.MustCompile(`^(.+?)[: ]+who (?:is|are) working (?:in|on|for) this project$`)

var workspaceChatGroups = []struct {
	mode    string
	phrases []string
}{
	{"summary", []string{"workspace summary", "how is work going", "delivery summary", "report summary", "give me a report", "current report"}},
	{"my_pending", []string{"my work", "my tasks", "what are my tasks", "my pending tasks", "my open tasks", "what should i work on"}},
	{"my_today", []string{"what should i do today", "what is next today", "what's next today", "my next actions today", "my tasks today"}},
	{"my_reviews", []string{"my reviews", "reviews assigned to me", "which reviews are waiting for me", "which tasks do i need to review"}},
	{"today", []string{"due today", "what is due today", "what's due today", "which tasks are due today", "calendar today", "what is on the calendar today"}},
	{"projects", []string{"projects", "project list", "what projects can i see"}},
	{"active_projects", []string{"active projects", "which projects are active"}},
	{"finance", []string{"finance", "expenses", "finance summary", "spending summary", "how much have we spent", "what have we spent"}},
	{"finance_mine", []string{"my expenses", "my spending", "what did i spend"}},
	{"finance_pending", []string{"expenses waiting for approval", "expenses awaiting approval", "which expenses are waiting for approval", "which expenses need approval", "which expenses still need approval", "pending expenses", "expense approvals"}},
	{"finance_approve", []string{"what expenses can i approve", "which expenses can i approve", "my expense approvals"}},
	{"budgets", []string{"budgets", "budget summary", "active budgets", "what are our budgets"}},
	{"goals", []string{"goals", "goal progress", "how are our goals doing", "which goals are on track", "what are the goals"}},
	{"requests", []string{"requests", "work requests", "open work requests", "what work requests are open", "what requests need attention"}},
	{"workload", []string{"workload", "workload this week", "show workload", "who is overloaded", "who has too much work", "how much work is left this week"}},
	{"people", []string{"people", "team", "who is on my team", "who is in the workspace", "team directory"}},
	{"inbox", []string{"inbox", "what is in my inbox", "what's in my inbox", "what needs my attention", "what needs my answer", "my open inbox items"}},
	{"connect", []string{"connect", "channels", "my channels", "conversations", "what channels can i see", "which conversations can i see"}},
}

type workspaceChatRouter interface {
	ProposeWorkspaceQuestion(context.Context, string) (json.RawMessage, error)
}

func (s *Server) workspaceChat(w http.ResponseWriter, r *http.Request) error {
	if !s.opts.ReportQuestionsEnabled {
		return missing()
	}
	input, err := readChatQuestion(w, r)
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "no-store")
	a, err := s.access(r)
	if err != nil {
		return err
	}
	session, err := sessionToken(r)
	if err != nil {
		return err
	}
	basis := payloadHash([]any{"workspace_chat", session, accessBasis(a)})
	now := time.Now().UTC()
	previous := ""
	if input.Context != "" {
		cursor, err := s.readReportQuestionCursor(input.Context, basis)
		if err != nil {
			return respond(w, http.StatusOK, projectChatResponse{State: "clarify", Answer: "The conversation scope changed. Ask your question again."})
		}
		if at, err := time.Parse(time.RFC3339Nano, cursor.Created); err == nil && now.Sub(at) <= 15*time.Minute {
			previous = cursor.ID
		}
	}
	mode, reference := workspaceChatIntent(input.Question, previous)
	if mode == "" {
		if input.PersonID != "" || strings.Contains(input.Question, "@") {
			mode, reference = s.routeChatOwner(r.Context(), a, input)
		} else if router, ok := s.opts.ReportQuestionRouter.(workspaceChatRouter); ok {
			mode = s.routeChat(r.Context(), a.User.ID, input.Question, router.ProposeWorkspaceQuestion, workspaceChatModeAllowed)
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), reportQuestionReadTimeout)
	defer cancel()
	var answer projectChatResponse
	var followUp string
	options := &sql.TxOptions{ReadOnly: true}
	if s.db.Dialector.Name() == "postgres" {
		options.Isolation = sql.LevelRepeatableRead
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		fresh, err := (&Server{db: tx, opts: s.opts}).access(r.WithContext(ctx))
		if err != nil {
			return err
		}
		if accessBasis(fresh) != accessBasis(a) {
			return denied()
		}
		answer, followUp, err = workspaceChatAnswer(tx, fresh, now, mode, reference, input.PersonID)
		return err
	}, options)
	if err != nil {
		return err
	}
	if followUp != "" {
		token := encodeReadCursor(readCursor{Basis: basis, Created: now.Format(time.RFC3339Nano), ID: followUp})
		answer.Context = token + "." + s.signReportQuestionCursor(token)
	}
	s.keepChatHistory(r.Context(), a, "", input.Question, answer)
	return respond(w, http.StatusOK, answer)
}

// --- History of questions and answers ---------------------------------------
//
// Only the person who asked can list or delete the entries; there is no route
// for an admin, and audit exports do not contain them. The text is stored like
// a queued email (encrypted when the deployment has its key) and is never
// logged. RunChatHistoryCleanup deletes entries after 30 days.
// invalidatePeopleOutputs deletes them when the person leaves the company or
// their access changes, like other personal outputs made under the old access.

const chatHistoryDays = 30

// ChatHistoryEntry is one question with its answer (migration 115).
type ChatHistoryEntry struct {
	ID        string    `gorm:"primaryKey;size:80;index:ai_question_history_owner,priority:4"`
	CompanyID string    `gorm:"size:80;not null;index:ai_question_history_owner,priority:1"`
	UserID    string    `gorm:"size:80;not null;index:ai_question_history_owner,priority:2"`
	ProjectID string    `gorm:"size:80;not null;default:''"`
	State     string    `gorm:"size:20;not null"`
	Body      []byte    `gorm:"not null"`
	Sealed    bool      `gorm:"not null"`
	CreatedAt time.Time `gorm:"not null;index:ai_question_history_owner,priority:3"`
	ExpiresAt time.Time `gorm:"not null;index:ai_question_history_expiry"`
}

func (ChatHistoryEntry) TableName() string { return "ai_question_history" }

// chatHistoryText is the content of ChatHistoryEntry.Body.
type chatHistoryText struct {
	Question string `json:"question"`
	Answer   string `json:"answer"`
}

type chatHistoryView struct {
	ID        string `json:"id"`
	Question  string `json:"question"`
	Answer    string `json:"answer"`
	State     string `json:"state"`
	ProjectID string `json:"projectId,omitempty"`
	AskedAt   string `json:"askedAt"`
	ExpiresAt string `json:"expiresAt"`
}

// binding ties the encrypted text to its row, so it opens nowhere else.
func (h ChatHistoryEntry) binding() []byte {
	return []byte("ai_question:" + h.CompanyID + ":" + h.UserID + ":" + h.ID)
}

func (s *Server) sealChatHistory(row *ChatHistoryEntry, text chatHistoryText) error {
	body, err := json.Marshal(text)
	if err != nil {
		return err
	}
	if len(s.opts.MFAEncryptionKey) == 32 {
		aead, err := s.mfaCipher()
		if err != nil {
			return err
		}
		nonce := make([]byte, aead.NonceSize())
		if _, err = rand.Read(nonce); err != nil {
			return err
		}
		body, row.Sealed = aead.Seal(nonce, nonce, body, row.binding()), true
	}
	row.Body = body
	return nil
}

func (s *Server) openChatHistory(row ChatHistoryEntry) (chatHistoryText, error) {
	var text chatHistoryText
	body := row.Body
	if row.Sealed {
		aead, err := s.mfaCipher()
		if err != nil {
			return text, err
		}
		if len(body) < aead.NonceSize() {
			return text, errors.New("sealed AI question is truncated")
		}
		if body, err = aead.Open(nil, body[:aead.NonceSize()], body[aead.NonceSize():], row.binding()); err != nil {
			return text, err
		}
	}
	return text, json.Unmarshal(body, &text)
}

// keepChatHistory stores one answered question. The person has the answer
// already, so a failure here never fails the request.
func (s *Server) keepChatHistory(parent context.Context, a *access, projectID, question string, answer projectChatResponse) {
	ctx, cancel := context.WithTimeout(parent, reportQuestionReadTimeout)
	defer cancel()
	now := time.Now().UTC().Truncate(time.Microsecond)
	row := ChatHistoryEntry{ID: newID("aiq"), CompanyID: a.Company.ID, UserID: a.User.ID, ProjectID: projectID,
		State: answer.State, CreatedAt: now, ExpiresAt: now.AddDate(0, 0, chatHistoryDays)}
	err := s.sealChatHistory(&row, chatHistoryText{Question: question, Answer: answer.Answer})
	if err == nil {
		err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			// The lock orders this write before or after a removal of the person.
			// After it the access epoch differs, and nothing is stored.
			var member Membership
			err := lockCommunicationRow(tx, "SHARE").Where("company_id = ? AND user_id = ? AND active = ? AND access_epoch = ?",
				a.Company.ID, a.User.ID, true, a.Member.AccessEpoch).First(&member).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil
			}
			if err != nil {
				return err
			}
			return tx.Create(&row).Error
		})
	}
	if err != nil && parent.Err() == nil {
		// Without the error itself: it could carry parts of the text.
		slog.Warn("AI question not kept", "code", "history_unavailable")
	}
}

// chatHistory: GET /api/companies/{cid}/chat/history?limit=&cursor=, the own
// entries, newest first.
func (s *Server) chatHistory(w http.ResponseWriter, r *http.Request) error {
	limit, err := searchLimit(r.URL.Query().Get("limit"), searchDefaultLimit)
	if err != nil {
		return err
	}
	entries, next := []chatHistoryView{}, ""
	err = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		basis := payloadHash([]any{"chat_history", a.CompanyID, a.UserID})
		query := tx.Where("company_id = ? AND user_id = ? AND expires_at > ?", a.CompanyID, a.UserID, time.Now().UTC())
		if raw := r.URL.Query().Get("cursor"); raw != "" {
			after, err := decodeReadCursor(raw, basis)
			if err != nil {
				return err
			}
			at, err := time.Parse(time.RFC3339Nano, after.Created)
			if err != nil {
				return invalid("Invalid read cursor.")
			}
			query = query.Where("(created_at < ? OR (created_at = ? AND id < ?))", at.UTC(), at.UTC(), after.ID)
		}
		var rows []ChatHistoryEntry
		if err := query.Order("created_at DESC, id DESC").Limit(limit + 1).Find(&rows).Error; err != nil {
			return err
		}
		if len(rows) > limit {
			rows = rows[:limit]
			last := rows[len(rows)-1]
			next = encodeReadCursor(readCursor{Basis: basis, Created: last.CreatedAt.UTC().Format(time.RFC3339Nano), ID: last.ID})
		}
		for _, row := range rows {
			text, err := s.openChatHistory(row)
			if err != nil {
				// The deployment key changed: the entry cannot be read any more
				// and the cleanup removes it at its end date.
				continue
			}
			entries = append(entries, chatHistoryView{ID: row.ID, Question: text.Question, Answer: text.Answer, State: row.State, ProjectID: row.ProjectID,
				AskedAt: row.CreatedAt.UTC().Format(time.RFC3339), ExpiresAt: row.ExpiresAt.UTC().Format(time.RFC3339)})
		}
		return nil
	})
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "no-store")
	out := map[string]any{"entries": entries, "keptDays": chatHistoryDays}
	if next != "" {
		out["nextCursor"] = next
	}
	return respond(w, http.StatusOK, out)
}

// deleteChatHistory: DELETE /api/companies/{cid}/chat/history/{entryId} deletes
// one own entry, DELETE /api/companies/{cid}/chat/history all of them. Someone
// else's entry answers like one that does not exist.
func (s *Server) deleteChatHistory(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("entryId")
	err := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		query := tx.Where("company_id = ? AND user_id = ?", a.CompanyID, a.UserID)
		if id != "" {
			query = query.Where("id = ?", id)
		}
		result := query.Delete(&ChatHistoryEntry{})
		if result.Error == nil && id != "" && result.RowsAffected == 0 {
			return missing()
		}
		return result.Error
	})
	if err != nil {
		return err
	}
	return ok(w, id)
}

// RunChatHistoryCleanup deletes expired entries, and entries of people who are
// no longer active in the company (an older server version that removed the
// person did not know this table).
func (s *Server) RunChatHistoryCleanup(ctx context.Context, now time.Time) (int, error) {
	total := 0
	for _, due := range []struct {
		where string
		args  []any
	}{
		{"expires_at <= ?", []any{now.UTC()}},
		{"EXISTS (SELECT 1 FROM memberships m WHERE m.company_id = ai_question_history.company_id AND m.user_id = ai_question_history.user_id AND m.active = ?)", []any{false}},
	} {
		for {
			if err := ctx.Err(); err != nil {
				return total, err
			}
			var ids []string
			if err := s.db.WithContext(ctx).Model(&ChatHistoryEntry{}).Where(due.where, due.args...).Limit(500).Pluck("id", &ids).Error; err != nil {
				return total, err
			}
			if len(ids) == 0 {
				break
			}
			result := s.db.WithContext(ctx).Where("id IN ?", ids).Delete(&ChatHistoryEntry{})
			if result.Error != nil {
				return total, result.Error
			}
			total += int(result.RowsAffected)
			if len(ids) < 500 {
				break
			}
		}
	}
	return total, nil
}

func workspaceChatModeAllowed(mode string) bool {
	for _, group := range workspaceChatGroups {
		if mode == group.mode {
			return true
		}
	}
	// These reads need a project selected by the user.
	return !in(mode, "project_people", "task_counts", "project_today") && projectChatModeAllowed(mode)
}

func workspaceChatIntent(question, previous string) (string, string) {
	wording := normalizeChatQuestion(question)
	if status, ok := strings.CutPrefix(previous, "project_collection:"); ok &&
		in(wording, "which ones", "show those", "show them", "list those", "list them", "show me those") {
		return "project_list", status
	}
	if mode, ref := chatCollectionIntent(wording, true); mode != "" {
		return mode, ref
	}
	if mode, ref := chatNamedOwnerIntent(wording); mode != "" {
		return mode, ref
	}
	if match := workspaceProjectCountQuestion.FindStringSubmatch(wording); match != nil && match[1] != "this project" {
		return "task_counts", match[1]
	}
	if match := workspaceProjectPeopleQuestion.FindStringSubmatch(wording); match != nil && match[1] != "this project" {
		ref := strings.TrimPrefix(match[1], "task ")
		if projectChatTaskCode.FindString(ref) != ref {
			return "project_people", match[1]
		}
	}
	if match := workspaceProjectPeopleWithNameFirst.FindStringSubmatch(wording); match != nil {
		return "project_people", match[1]
	}
	if chatUnsupportedProjectCount(wording, true) {
		return "project_count_scope", ""
	}
	if after, ok := strings.CutPrefix(wording, "open "); ok {
		if view, found := workspaceChatView(after); found {
			return "navigate", view
		}
	}
	workflow := wording
	for _, prefix := range []string{"how do i ", "how can i ", "where can i ", "i want to ", "please "} {
		workflow = strings.TrimPrefix(workflow, prefix)
	}
	switch workflow {
	case "create a task", "create task", "add a task", "new task":
		return "new_task", ""
	case "approve an expense", "review an expense", "submit an expense", "create a budget", "add an expense":
		return "navigate", "finance"
	case "create a project", "add a project":
		return "navigate", "projects"
	case "create a goal", "record a goal measurement":
		return "navigate", "goals"
	case "send a message", "start a call", "create a channel":
		return "navigate", "connect"
	case "send a work request", "create a work request":
		return "navigate", "requests"
	case "invite someone", "add a person", "invite a teammate":
		return "navigate", "people"
	case "change my password", "manage my account":
		return "navigate", "settings"
	}
	for _, prefix := range []string{"status of project ", "project status for ", "how is project ", "how is the project "} {
		if ref, ok := strings.CutPrefix(wording, prefix); ok && ref != "" {
			return "project", strings.TrimSuffix(ref, " doing")
		}
	}
	if strings.Contains(wording, "this project") {
		return "project_required", ""
	}
	if ref, ok := strings.CutPrefix(wording, "who is "); ok &&
		!in(ref, "overloaded", "on my team", "in the workspace") &&
		!strings.HasPrefix(ref, "responsible for ") && !projectChatTaskCode.MatchString(ref) {
		return "person", ref
	}
	original := wording
	for _, prefix := range []string{"show me ", "show ", "list ", "give me "} {
		if after, ok := strings.CutPrefix(wording, prefix); ok {
			wording = strings.TrimPrefix(strings.TrimPrefix(after, "all "), "the ")
			break
		}
	}
	for _, group := range workspaceChatGroups {
		if in(wording, group.phrases...) || in(original, group.phrases...) {
			return group.mode, ""
		}
	}
	return projectChatIntent(question, previous, "")
}

func workspaceChatView(label string) (string, bool) {
	for view, title := range workspaceChatViews {
		if strings.EqualFold(label, title) || label == view {
			return view, true
		}
	}
	return "", false
}

func workspaceChatAnswer(tx *gorm.DB, a *access, now time.Time, mode, reference, personID string) (projectChatResponse, string, error) {
	switch mode {
	case "new_task":
		if a.Member.Role == "viewer" {
			return chatClarify("Task creation is unavailable for your role."), "", nil
		}
		return chatAnswer("Open the task form and enter the details to create a task.", workspaceChatDestination{View: "tasks", Label: "Open task form", Create: true}), "", nil
	case "navigate":
		if (reference == "finance" && a.financeScope() == "none") || (reference == "overview" && a.Member.Role == "member") {
			return chatClarify("That area is unavailable for your role."), "", nil
		}
		title := workspaceChatViews[reference]
		return chatAnswer("Continue in "+title+".", chatDestination(reference)), "", nil
	case "finance", "finance_mine", "finance_pending", "finance_approve":
		answer, err := chatFinance(tx, a, mode)
		return answer, mode, err
	case "budgets":
		answer, err := chatBudgets(tx, a)
		return answer, mode, err
	case "goals":
		answer, err := chatGoals(tx, a)
		return answer, mode, err
	case "requests":
		answer, err := chatRequests(tx, a)
		return answer, mode, err
	case "workload":
		answer, err := chatWorkload(tx, a, now)
		return answer, mode, err
	case "inbox":
		answer, err := chatInbox(tx, a)
		return answer, mode, err
	case "connect":
		answer, err := chatConnect(tx, a)
		return answer, mode, err
	case "projects", "active_projects", "project":
		status := ""
		if mode == "active_projects" {
			status = "active"
		}
		answer, err := chatProjects(tx, a, now, reference, status, "summary", false)
		return answer, mode, err
	case "project_count", "project_list":
		if !in(reference, "", "active", "on_hold", "completed", "archived") {
			return chatClarify("Choose a project status such as active, on hold, completed, or archived."), "", nil
		}
		answer, err := chatProjects(tx, a, now, "", reference, "summary", mode == "project_count")
		return answer, "project_collection:" + reference, err
	case "project_count_scope":
		return chatClarify("I can count the current projects you can see by status. Try active, on hold, completed, or archived, or ask for the total."), "", nil
	case "task_counts", "project_people":
		if reference != "" {
			answer, err := chatProjects(tx, a, now, reference, "", mode, false)
			return answer, "", err
		}
		if mode == "project_people" {
			return chatClarify("Choose a project in Scope or include its exact name."), "", nil
		}
	case "read_only":
		return chatClarify("Open the relevant Workspace screen to review and submit that change."), "", nil
	case "project_required":
		return chatClarify("Choose the project in Scope or ask for its status by exact name."), "", nil
	case "", "clarify":
		return chatClarify("I couldn't match that to Workspace records. Try asking about tasks, deadlines, projects, goals, finance, requests, people, or your inbox."), "", nil
	}
	snapshot, err := workspaceChatTasks(tx, a, now, Project{Name: a.Company.Name})
	if err != nil {
		return projectChatResponse{}, "", err
	}
	if mode == "people" || mode == "person" {
		answer, err := chatPeople(tx, snapshot, reference)
		return answer, "", err
	}
	if mode == "summary" {
		overdue := snapshot.matches("overdue")
		answer := chatAnswer(fmt.Sprintf("In %s, you can see %d tasks. %d are pending, %d completed, %d overdue, and %d blocked.",
			a.Company.Name, len(snapshot.tasks), len(snapshot.matches("pending")), len(snapshot.matches("done")), len(overdue), len(snapshot.matches("blocked"))), chatDestination("reports"))
		answer.Sources = snapshot.sources(overdue)
		return answer, mode, nil
	}
	if in(mode, "today", "my_pending", "my_overdue", "my_today", "my_reviews") {
		return snapshot.personalOrToday(mode), mode, nil
	}
	answer, followUp := snapshot.answer(mode, reference, personID)
	if answer.State == "answered" {
		answer.Destinations = []workspaceChatDestination{chatDestination("tasks")}
	}
	return answer, followUp, nil
}

func workspaceChatTasks(tx *gorm.DB, a *access, now time.Time, project Project) (projectChatSnapshot, error) {
	var p projectChatSnapshot
	zone, err := time.LoadLocation(a.Company.Timezone)
	if err != nil || a.Company.Timezone == "" {
		return p, invalid("The company report timezone is invalid.")
	}
	p = projectChatSnapshot{access: a, project: project, zone: zone, asOf: now}
	q := taskReadQuery(tx, a)
	if project.ID != "" {
		q = q.Where("project_id = ?", project.ID)
	}
	err = q.Select(reportQuestionColumns + ", blocker_reason").Order("created_at DESC, id DESC").
		Limit(reportQuestionCountLimit + 1).Find(&p.tasks).Error
	if len(p.tasks) > reportQuestionCountLimit {
		return p, reportQuestionTooLarge()
	}
	return p, err
}

func (p projectChatSnapshot) personalOrToday(mode string) projectChatResponse {
	if p.access.Member.Role == "viewer" && in(mode, "my_today", "my_reviews") {
		return chatClarify("Personal work queues are unavailable for your role.")
	}
	var rows []reportQuestionRow
	view, label := "calendar", "tasks due today"
	today := p.asOf.In(p.zone).Format(time.DateOnly)
	for _, item := range p.tasks {
		switch mode {
		case "my_pending":
			if item.OwnerID == p.access.User.ID && in(item.Status, reportQuestionPending...) {
				rows = append(rows, item)
			}
		case "my_overdue":
			if item.OwnerID == p.access.User.ID {
				if due, _ := reportQuestionDue(item, &reportQuestionCoverage{}); due != nil &&
					taskOverdue(Task{Status: item.Status, DeadlineMode: due.Mode, DueDate: due.Date, DueAt: due.At}, p.asOf, p.zone.String()) {
					rows = append(rows, item)
				}
			}
		case "my_reviews":
			if item.ReviewerID == p.access.User.ID && item.OwnerID != p.access.User.ID && item.Status == "in_review" {
				rows = append(rows, item)
			}
		case "today", "my_today":
			if !in(item.Status, reportQuestionPending...) {
				continue
			}
			if mode == "my_today" {
				if !validDate(item.StartDate) || item.StartDate > today {
					continue
				}
				if item.Status == "in_review" && item.ReviewerID == p.access.User.ID && item.OwnerID != p.access.User.ID {
					rows = append(rows, item)
					continue
				}
				if item.OwnerID != p.access.User.ID || item.Status == "in_review" {
					continue
				}
			}
			if due, _ := reportQuestionDue(item, &reportQuestionCoverage{}); due != nil {
				date := due.Date
				if due.At != "" {
					at, _ := time.Parse(time.RFC3339Nano, string(due.At))
					date = at.In(p.zone).Format(time.DateOnly)
				}
				if date == today || (mode == "my_today" &&
					taskOverdue(Task{Status: item.Status, DeadlineMode: due.Mode, DueDate: due.Date, DueAt: due.At}, p.asOf, p.zone.String())) {
					rows = append(rows, item)
				}
			}
		}
	}
	switch mode {
	case "my_today":
		view, label = "my-work", "tasks in your action queue today"
	case "my_pending":
		view, label = "my-work", "pending tasks assigned to you"
	case "my_overdue":
		view, label = "my-work", "overdue tasks assigned to you"
	case "my_reviews":
		view, label = "my-work", "reviews assigned to you"
	}
	answer := chatAnswer(chatResultCaption(fmt.Sprintf("There are %d %s.", len(rows), label), int64(len(rows)), min(len(rows), projectChatSourceLimit)), chatDestination(view))
	answer.Sources = p.sources(rows)
	return answer
}

func chatDestination(view string) workspaceChatDestination {
	return workspaceChatDestination{View: view, Label: "Open " + workspaceChatViews[view]}
}

func chatAnswer(answer string, destinations ...workspaceChatDestination) projectChatResponse {
	return projectChatResponse{State: "answered", Answer: answer, Destinations: destinations}
}

func chatClarify(answer string) projectChatResponse {
	return projectChatResponse{State: "clarify", Answer: answer}
}

func chatResultCaption(intro string, total int64, shown int) string {
	if total > int64(shown) {
		return fmt.Sprintf("%s Showing %d of %d.", intro, shown, total)
	}
	return intro
}

func chatList[T any](query *gorm.DB, fields, order string) ([]T, int64, error) {
	var total int64
	if err := query.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var rows []T
	err := query.Select(fields).Order(order).Limit(projectChatSourceLimit).Find(&rows).Error
	return rows, total, err
}

func chatProjects(tx *gorm.DB, a *access, now time.Time, ref, status, answerMode string, countOnly bool) (projectChatResponse, error) {
	query := tx.Where("company_id = ?", a.Company.ID)
	var alternate string
	if ref != "" {
		if tail, ok := strings.CutPrefix(ref, "the :"); ok {
			ref = tail
		}
		ref = strings.Trim(ref, " :\"'")
		alternate = strings.TrimSpace(strings.TrimSuffix(strings.TrimPrefix(strings.TrimPrefix(ref, "the "), "project "), " project"))
		query = query.Where("LOWER(name) IN ?", []string{ref, alternate})
	}
	if status != "" {
		query = query.Where("status = ?", status)
	}
	var rows []Project
	err := query.Select("id, name, owner_id, department_id, due_date, status").
		Order("name, id").Limit(reportQuestionCountLimit + 1).Find(&rows).Error
	if err != nil {
		return projectChatResponse{}, err
	}
	if len(rows) > reportQuestionCountLimit {
		return chatClarify("Ask for a project by its exact name or open Projects."), nil
	}
	visible := rows[:0]
	for _, row := range rows {
		allowed, err := canReadProject(tx, a, row)
		if err != nil {
			return projectChatResponse{}, err
		}
		if allowed {
			visible = append(visible, row)
		}
	}
	if ref != "" {
		exact := []Project{}
		for _, row := range visible {
			if strings.EqualFold(row.Name, ref) {
				exact = append(exact, row)
			}
		}
		if len(exact) > 0 {
			visible = exact
		}
		if len(visible) != 1 {
			return chatClarify("I couldn't identify one visible project with that name. Choose it in the chat scope selector."), nil
		}
		p, err := workspaceChatTasks(tx, a, now, visible[0])
		if err != nil {
			return projectChatResponse{}, err
		}
		answer, _ := p.answer(answerMode, "", "")
		answer.Destinations = []workspaceChatDestination{{View: "projects", ProjectID: p.project.ID, Label: "Open " + p.project.Name}}
		return answer, nil
	}
	intro := fmt.Sprintf("You can see %d %s.", len(visible), chatProjectStatusLabel(status, len(visible)))
	if countOnly {
		return chatAnswer(intro, chatDestination("projects")), nil
	}
	shown := visible[:min(len(visible), projectChatSourceLimit)]
	answer := chatAnswer(chatResultCaption(intro, int64(len(visible)), len(shown)), chatDestination("projects"))
	for _, p := range shown {
		answer.Answer += fmt.Sprintf("\n%s · %s · Due %s", p.Name, projectChatStatus(p.Status), projectChatDate(p.DueDate))
		answer.Destinations = append(answer.Destinations, workspaceChatDestination{View: "projects", ProjectID: p.ID, Label: "Open " + p.Name})
	}
	return answer, nil
}

func chatPeople(tx *gorm.DB, p projectChatSnapshot, ref string) (projectChatResponse, error) {
	a := p.access
	if a.Member.Role == "viewer" {
		return chatClarify("The team directory is available in People."), nil
	}
	linked := map[string]bool{a.User.ID: true}
	for _, task := range p.tasks {
		linked[task.OwnerID], linked[task.ReviewerID] = true, true
	}
	departments, err := departmentNames(tx, a.Company.ID)
	if err != nil {
		return projectChatResponse{}, err
	}
	type entry struct{ name, detail string }
	var matches []entry
	for id, m := range a.Members {
		u := a.Users[id]
		if !m.Active || u.Suspended || u.Name == "" || (!linked[id] && !a.ownsScope(id)) ||
			(ref != "" && !strings.EqualFold(ref, u.Name)) {
			continue
		}
		matches = append(matches, entry{u.Name, strings.Trim(strings.Join([]string{departments[m.DepartmentID], projectChatStatus(m.Role)}, " · "), " ·")})
	}
	if ref != "" && len(matches) != 1 {
		return chatClarify("I couldn't identify one visible team member by that name."), nil
	}
	sort.Slice(matches, func(i, j int) bool {
		if matches[i].name == matches[j].name {
			return matches[i].detail < matches[j].detail
		}
		return matches[i].name < matches[j].name
	})
	shown := matches[:min(len(matches), projectChatSourceLimit)]
	answer := chatAnswer(chatResultCaption(fmt.Sprintf("I found %d active team members in this scope.", len(matches)), int64(len(matches)), len(shown)), chatDestination("people"))
	for _, entry := range shown {
		answer.Answer += "\n" + entry.name + " · " + entry.detail
	}
	return answer, nil
}
