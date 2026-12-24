package platform

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"gorm.io/gorm"
)

const projectChatSourceLimit = 15
const workspaceChatRoutingDeadline = 45 * time.Second

var projectChatTaskCode = regexp.MustCompile(`(?i)\b[a-z][a-z0-9]{1,20}-[0-9]+\b`)
var projectChatWriteVerb = regexp.MustCompile(`^\s*(?:(?:please|can you|could you|would you) )*(?:delete|change|update|send|mark|edit|cancel|create|approve|assign|close|publish)\b`)
var chatUnsupportedModelScope = regexp.MustCompile(`\b(?:(?:last|previous|prior|past) (?:(?:[0-9]+|one|two|three|few) )?(?:days?|weeks?|months?|quarters?|years?)|yesterday|[0-9]{4}-[0-9]{2}-[0-9]{2}|(?:another|different|other) (?:company|workspace|project))\b`)

const projectChatCountWording = `how many (?:open |pending |active |unfinished )?(?:tasks?|jobs?)(?: (?:are|is))?(?: (?:there|going(?: on)?|ongoing|in progress|pending|left|open|active))?`
const projectChatPeopleWording = `(?:who (?:is|are) (?:working|assigned)|who works|who's working|which people are working|how many (?:people|peoples|team members)(?: are)? (?:working|assigned))`

var projectChatCountQuestion = regexp.MustCompile(`^` + projectChatCountWording + `$`)
var projectChatPeopleQuestion = regexp.MustCompile(`^` + projectChatPeopleWording + `$`)
var projectChatPeopleCountHinglish = regexp.MustCompile(`^(?:is|iss) project (?:me|mein|mai) kitne log kaam kar rahe (?:hai|hain)$`)

var projectChatGroups = []struct {
	mode, label string
	phrases     []string
}{
	{"summary", "project status", []string{"how is this project doing", "how is the project going", "project status", "project summary", "summarize this project", "who owns this project", "when is this project due", "is this project delayed"}},
	{"pending", "pending", []string{"pending", "open", "unfinished", "outstanding", "pending task", "pending tasks", "open task", "open tasks", "which tasks are pending", "what is still pending", "what still needs to be done", "which tasks are still open"}},
	{"in_progress", "in progress", []string{"in progress", "tasks in progress"}},
	{"overdue", "overdue", []string{"overdue", "late", "overdue tasks", "overdue jobs", "what is overdue", "what's overdue", "which tasks are overdue", "what is late", "which tasks are past due"}},
	{"blocked", "blocked", []string{"blocked", "blocked tasks", "what is blocked", "which tasks are blocked", "what are the blockers"}},
	{"review", "awaiting review", []string{"awaiting review", "tasks awaiting review", "pending reviews", "which tasks are waiting for review", "which tasks are in review", "what needs review"}},
	{"done", "completed", []string{"completed", "done", "completed tasks", "which tasks are completed", "what is complete", "what has been completed"}},
	{"deadlines", "with deadlines", []string{"deadline", "deadlines", "task deadlines", "due dates", "when are tasks due"}},
	{"next_week", "due next week", []string{"next week", "due next week", "what is due next week", "which tasks are due next week"}},
}

type projectChatSource struct {
	TaskID string `json:"taskId"`
	Label  string `json:"label"`
	Detail string `json:"detail"`
}

type projectChatResponse struct {
	State        string                     `json:"state"`
	Answer       string                     `json:"answer"`
	Sources      []projectChatSource        `json:"sources,omitempty"`
	Destinations []workspaceChatDestination `json:"destinations,omitempty"`
	Context      string                     `json:"context,omitempty"`
}

type projectChatSnapshot struct {
	access  *access
	project Project
	tasks   []reportQuestionRow
	basis   string
	zone    *time.Location
	asOf    time.Time
}

type projectChatRouter interface {
	ProposeProjectQuestion(context.Context, string) (json.RawMessage, error)
}

func (s *Server) projectChat(w http.ResponseWriter, r *http.Request) error {
	if !s.opts.ReportQuestionsEnabled {
		return missing()
	}
	input, err := readChatQuestion(w, r)
	if err != nil {
		return err
	}
	w.Header().Set("Cache-Control", "no-store")
	snapshot, err := s.loadProjectChat(r)
	if err != nil {
		return err
	}
	previous := ""
	if input.Context != "" {
		cursor, err := s.readReportQuestionCursor(input.Context, snapshot.basis)
		if err != nil {
			return respond(w, http.StatusOK, projectChatResponse{State: "clarify", Answer: "The conversation scope changed. Ask your question again."})
		}
		created, err := time.Parse(time.RFC3339Nano, cursor.Created)
		if err == nil && snapshot.asOf.Sub(created) <= 15*time.Minute {
			previous = cursor.ID
		}
	}
	mode, taskRef := projectChatIntent(input.Question, previous, snapshot.project.Name)
	if mode == "" {
		if input.PersonID != "" || strings.Contains(input.Question, "@") {
			mode, taskRef = s.routeChatOwner(r.Context(), snapshot.access, input)
		} else {
			mode = s.routeProjectChat(r.Context(), snapshot.access.User.ID, input.Question)
		}
		if mode != "" {
			fresh, err := s.loadProjectChat(r)
			if err != nil {
				return err
			}
			if fresh.basis != snapshot.basis {
				return denied()
			}
			snapshot = fresh
		}
	}
	answer, followUp := snapshot.answer(mode, taskRef, input.PersonID)
	if followUp != "" {
		payload := encodeReadCursor(readCursor{Basis: snapshot.basis, Created: snapshot.asOf.Format(time.RFC3339Nano), ID: followUp})
		answer.Context = payload + "." + s.signReportQuestionCursor(payload)
	}
	s.keepChatHistory(r.Context(), snapshot.access, snapshot.project.ID, input.Question, answer)
	return respond(w, http.StatusOK, answer)
}

type chatQuestion struct {
	Question string `json:"question"`
	Context  string `json:"context"`
	PersonID string `json:"personId"`
}

func readChatQuestion(w http.ResponseWriter, r *http.Request) (chatQuestion, error) {
	var input chatQuestion
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 8<<10))
	if err != nil || !utf8.Valid(raw) || !decodeReportQuestionObject(raw, &input, "question", "context", "personId") {
		return input, invalid("Enter a chat question.")
	}
	input.Question = strings.TrimSpace(input.Question)
	if input.Question == "" || utf8.RuneCountInString(input.Question) > 500 || strings.IndexFunc(input.Question, unicode.IsControl) >= 0 {
		return input, invalid("Enter a question of up to 500 characters.")
	}
	if len(input.PersonID) > 120 || strings.IndexFunc(input.PersonID, unicode.IsSpace) >= 0 || strings.IndexFunc(input.PersonID, unicode.IsControl) >= 0 {
		return input, invalid("Choose a person from the Workspace directory.")
	}
	return input, nil
}

func (s *Server) loadProjectChat(r *http.Request) (projectChatSnapshot, error) {
	ctx, cancel := context.WithTimeout(r.Context(), reportQuestionReadTimeout)
	defer cancel()
	r = r.WithContext(ctx)
	var snapshot projectChatSnapshot
	options := &sql.TxOptions{ReadOnly: true}
	if s.db.Dialector.Name() == "postgres" {
		options.Isolation = sql.LevelRepeatableRead
	}
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		scoped := &Server{db: tx, opts: s.opts}
		a, err := scoped.access(r)
		if err != nil {
			return err
		}
		project, err := scopedProject(tx, a, r.PathValue("projectId"))
		if err != nil {
			return err
		}
		session, err := sessionToken(r)
		if err != nil {
			return err
		}
		snapshot, err = workspaceChatTasks(tx, a, time.Now().UTC(), project)
		snapshot.basis = payloadHash([]any{"project_chat", session, accessBasis(a), project.ID})
		return err
	}, options)
	return snapshot, err
}

func normalizeChatQuestion(question string) string {
	wording := strings.ToLower(normalizeWords(strings.TrimRight(strings.TrimSpace(question), "?.!।")))
	if rest, ok := strings.CutPrefix(wording, "how may "); ok {
		subject, _, _ := strings.Cut(rest, " ")
		if in(subject, "people", "peoples", "team", "task", "tasks", "job", "jobs", "project", "projects") {
			return "how many " + rest
		}
	}
	return wording
}

func projectChatIntent(question, previous, projectName string) (string, string) {
	wording := normalizeChatQuestion(question)
	if projectName != "" {
		name := strings.ToLower(normalizeWords(projectName))
		if tail, ok := strings.CutPrefix(wording, name); ok && (strings.HasPrefix(tail, " ") || strings.HasPrefix(tail, ":")) {
			wording = strings.TrimLeft(tail, " :")
		}
	}
	for _, suffix := range []string{" for this project", " in this project", " from this project", " on this project", " to this project"} {
		wording = strings.TrimSuffix(wording, suffix)
	}
	if projectChatWriteVerb.MatchString(wording) {
		return "read_only", ""
	}
	if codes := projectChatTaskCode.FindAllString(wording, 2); len(codes) == 1 {
		return "task", codes[0]
	} else if len(codes) > 1 {
		return "clarify", ""
	}
	switch wording {
	case "who owns those", "who owns them", "show those", "show me those", "which ones", "who owns it", "when is it due", "what is blocking it", "what's blocking it":
		if taskID, ok := strings.CutPrefix(previous, "task:"); ok {
			return "task_id", taskID
		}
		if previous != "" {
			return previous, ""
		}
		return "clarify", ""
	}
	if projectChatPeopleQuestion.MatchString(wording) || projectChatPeopleCountHinglish.MatchString(wording) ||
		in(wording, "project team", "who is on the project team") {
		return "project_people", ""
	}
	if mode, ref := chatNamedOwnerIntent(wording); mode != "" {
		return mode, ref
	}
	if mode, ref := chatCollectionIntent(wording, projectName == ""); mode != "" {
		return mode, ref
	}
	if projectChatCountQuestion.MatchString(wording) {
		return "task_counts", ""
	}
	for _, prefix := range []string{"only ", "just ", "what about ", "show me ", "show ", "list ", "give me ", "i want to see ", "can i see ", "could you show me ", "can you show me "} {
		if tail, ok := strings.CutPrefix(wording, prefix); ok {
			wording = strings.TrimPrefix(strings.TrimPrefix(tail, "all "), "the ")
			break
		}
	}
	for _, candidate := range projectChatGroups {
		if in(wording, candidate.phrases...) {
			return candidate.mode, ""
		}
	}
	for _, prefix := range []string{"who owns ", "who is responsible for ", "what is blocking ", "what's blocking ", "status of ", "when is "} {
		if ref, ok := strings.CutPrefix(wording, prefix); ok {
			return "task", strings.TrimSuffix(strings.TrimPrefix(ref, "task "), " due")
		}
	}
	// A scoped request that needs another entity must be resolved explicitly.
	if strings.Contains(wording, " for ") || strings.Contains(wording, " in ") || strings.Contains(wording, " from ") {
		return "clarify", ""
	}
	return "", ""
}

func (s *Server) routeProjectChat(parent context.Context, actor, question string) string {
	router, ok := s.opts.ReportQuestionRouter.(projectChatRouter)
	if !ok {
		return ""
	}
	return s.routeChat(parent, actor, question, router.ProposeProjectQuestion, projectChatModeAllowed)
}

func projectChatModeAllowed(mode string) bool {
	if in(mode, "project_people", "task_counts", "project_today") {
		return true
	}
	for _, candidate := range projectChatGroups {
		if mode == candidate.mode {
			return true
		}
	}
	return false
}

type chatOwnerRouter interface {
	ProposeChatOwnerQuestion(context.Context, string) (json.RawMessage, error)
}

func chatOwnerSelectionAllowed(selection string) bool {
	return in(selection, "pending", "in_progress", "overdue", "blocked", "review", "done", "deadlines", "next_week", "project_today", "task_counts")
}

func (s *Server) routeChatOwner(ctx context.Context, a *access, input chatQuestion) (string, string) {
	router, ok := s.opts.ReportQuestionRouter.(chatOwnerRouter)
	if !ok {
		return "", ""
	}
	before, rest, ok := strings.Cut(normalizeChatQuestion(input.Question), "@")
	if !ok || strings.Contains(rest, "@") || (before != "" && !strings.HasSuffix(before, " ")) {
		return "", ""
	}
	// Bind the owner before inference. The model only sees the question with
	// one placeholder and can select a supported task status or date view.
	var matchedName, suffix string
	for id, user := range a.Users {
		if (input.PersonID != "" && id != input.PersonID) || !a.activeUser(id) {
			continue
		}
		name := strings.ToLower(normalizeWords(user.Name))
		after, found := strings.CutPrefix(rest, name)
		if name == "" || !found {
			continue
		}
		first, _ := utf8.DecodeRuneInString(after)
		if after != "" && !strings.ContainsRune(" ,.;!:?)'’", first) {
			continue
		}
		if matchedName != "" {
			return "", ""
		}
		matchedName, suffix = name, after
	}
	if matchedName == "" {
		return "", ""
	}
	selection := s.routeChat(ctx, a.User.ID, before+"[person]"+suffix, router.ProposeChatOwnerQuestion, chatOwnerSelectionAllowed)
	if selection == "" {
		return "", ""
	}
	return "owner_tasks:" + selection, "@" + matchedName
}

func (s *Server) routeChat(parent context.Context, actor, question string, propose func(context.Context, string) (json.RawMessage, error), allowed func(string) bool) string {
	// Current snapshots cannot answer historical or cross-scope questions.
	if chatUnsupportedModelScope.MatchString(normalizeChatQuestion(question)) {
		return ""
	}
	ctx, cancel := context.WithTimeout(parent, workspaceChatRoutingDeadline)
	defer cancel()
	if _, busy := s.reportQuestionActors.LoadOrStore(actor, struct{}{}); busy {
		return ""
	}
	defer s.reportQuestionActors.Delete(actor)
	select {
	case s.reportQuestionAdmissions <- struct{}{}:
		defer func() { <-s.reportQuestionAdmissions }()
	default:
		return ""
	}
	release, err := s.opts.LocalProviderBudget.Acquire(ctx)
	if err != nil {
		return ""
	}
	defer release()
	raw, err := propose(ctx, question)
	var parsed reportQuestionRoute
	if err != nil || ctx.Err() != nil || len(raw) > 256 || !decodeReportQuestionObject(raw, &parsed, "selection") {
		return ""
	}
	if allowed(parsed.Selection) {
		return parsed.Selection
	}
	return ""
}

func (p projectChatSnapshot) answer(mode, taskRef, personID string) (projectChatResponse, string) {
	if selection, ok := strings.CutPrefix(mode, "owner_tasks:"); ok {
		return p.ownerTasks(selection, taskRef, personID), ""
	}
	answer := projectChatResponse{State: "answered"}
	switch mode {
	case "read_only":
		return projectChatResponse{State: "clarify", Answer: "Project chat can look up information about tasks and deadlines. To make a change, open the task in Workspace."}, ""
	case "task", "task_id":
		var matches []reportQuestionRow
		for _, row := range p.tasks {
			if (mode == "task_id" && row.ID == taskRef) ||
				(mode == "task" && (strings.EqualFold(row.Code, taskRef) || strings.EqualFold(row.Title, taskRef))) {
				matches = append(matches, row)
			}
		}
		if len(matches) != 1 {
			return projectChatResponse{State: "clarify", Answer: "I couldn't identify one visible task in this project. Try its exact task code or name."}, ""
		}
		row := matches[0]
		source := p.source(row)
		answer.Answer = fmt.Sprintf("%s. %s.", row.Title, source.Detail)
		if reason := strings.TrimSpace(row.BlockerReason); reason != "" {
			answer.Answer += "\nRecorded blocker: " + reason
		}
		answer.Sources = []projectChatSource{source}
		return answer, "task:" + row.ID
	case "summary":
		owner := reportQuestionRecordedOwner(p.access, p.project.OwnerID, &reportQuestionCoverage{})
		answer.Answer = fmt.Sprintf("%s is %s. Project owner: %s. Project due date: %s. Of the %d tasks you can see, %d are pending, %d completed, %d overdue, and %d blocked.",
			p.project.Name, projectChatStatus(p.project.Status), projectChatOwner(owner), projectChatDate(p.project.DueDate),
			len(p.tasks), len(p.matches("pending")), len(p.matches("done")), len(p.matches("overdue")), len(p.matches("blocked")))
		matches := p.matches("overdue")
		if len(matches) == 0 {
			matches = p.matches("blocked")
		}
		answer.Sources = p.sources(matches)
		return answer, mode
	case "task_counts":
		counts := map[string]int{}
		for _, row := range p.tasks {
			counts[row.Status]++
		}
		unfinished := p.matches("pending")
		answer.Answer = fmt.Sprintf("%s has %d visible %s, with %d unfinished and %d completed. Unfinished work includes %d in progress, %d in review, %d to do, %d in the backlog, and %d blocked.",
			p.project.Name, len(p.tasks), projectChatNoun(len(p.tasks)), len(unfinished), counts["done"],
			counts["in_progress"], counts["in_review"], counts["todo"], counts["backlog"], counts["blocked"])
		if counts["cancelled"] > 0 {
			answer.Answer += fmt.Sprintf(" %d are cancelled.", counts["cancelled"])
		}
		answer.Sources = p.sources(unfinished)
		return answer, "pending"
	case "project_people":
		return p.peopleAnswer(), "pending"
	case "my_pending", "my_overdue", "my_today", "my_reviews":
		return p.personalOrToday(mode), mode
	case "project_today":
		return p.personalOrToday("today"), mode
	}
	for _, group := range projectChatGroups {
		if mode == group.mode {
			matches := p.matches(mode)
			answer.Answer = fmt.Sprintf("%s has %d visible %s %s.", p.project.Name, len(matches), projectChatNoun(len(matches)), group.label)
			if len(matches) > projectChatSourceLimit {
				answer.Answer += fmt.Sprintf(" Showing the first %d.", projectChatSourceLimit)
			}
			answer.Sources = p.sources(matches)
			return answer, mode
		}
	}
	return projectChatResponse{State: "clarify", Answer: "I couldn't answer that from the records for this project. Try asking about its status, overdue tasks, blockers, reviews, or a task by code."}, ""
}

func (p projectChatSnapshot) peopleAnswer() projectChatResponse {
	tasks := p.matches("pending")
	owners, reviewers := map[string]int{}, map[string]int{}
	for _, task := range tasks {
		if task.OwnerID != "" {
			owners[task.OwnerID]++
		}
		if task.ReviewerID != "" {
			reviewers[task.ReviewerID]++
		}
	}
	activePeople := map[string]struct{}{}
	var breakdown strings.Builder
	for _, group := range []struct {
		label string
		count map[string]int
	}{{"Task owners", owners}, {"Assigned reviewers", reviewers}} {
		if len(group.count) == 0 {
			continue
		}
		breakdown.WriteString("\n\n" + group.label)
		var lines []string
		for id, count := range group.count {
			owner := reportQuestionRecordedOwner(p.access, id, &reportQuestionCoverage{})
			name := projectChatOwner(owner)
			switch owner.State {
			case "active":
				activePeople[owner.ID] = struct{}{}
			case "inactive":
				name += " (inactive)"
			}
			lines = append(lines, fmt.Sprintf("%s · %d %s", name, count, projectChatNoun(count)))
		}
		sort.Strings(lines)
		breakdown.WriteString("\n" + strings.Join(lines, "\n"))
	}
	people := "people have"
	if len(activePeople) == 1 {
		people = "person has"
	}
	answer := chatAnswer(fmt.Sprintf("%d active %s owner or reviewer assignments on visible unfinished tasks in %s.%s",
		len(activePeople), people, p.project.Name, breakdown.String()))
	answer.Sources = p.sources(tasks)
	return answer
}

func (p projectChatSnapshot) matches(mode string) []reportQuestionRow {
	var rows []reportQuestionRow
	today := p.asOf.In(p.zone).Format(time.DateOnly)
	monday := reportQuestionMonday(p.asOf, p.zone).AddDate(0, 0, 7)
	from, to := monday.Format(time.DateOnly), monday.AddDate(0, 0, 6).Format(time.DateOnly)
	for _, row := range p.tasks {
		due, _ := reportQuestionDue(row, &reportQuestionCoverage{})
		switch {
		case mode == "pending" && in(row.Status, reportQuestionPending...),
			mode == "in_progress" && row.Status == "in_progress",
			mode == "blocked" && row.Status == "blocked",
			mode == "review" && row.Status == "in_review",
			mode == "done" && row.Status == "done",
			mode == "deadlines" && due != nil:
			rows = append(rows, row)
		case mode == "overdue" && due != nil &&
			taskOverdue(Task{Status: row.Status, DeadlineMode: due.Mode, DueDate: due.Date, DueAt: due.At}, p.asOf, p.zone.String()):
			rows = append(rows, row)
		case in(mode, "next_week", "project_today") && due != nil && in(row.Status, reportQuestionPending...):
			date := due.Date
			if due.At != "" {
				at, _ := time.Parse(time.RFC3339Nano, string(due.At))
				date = at.In(p.zone).Format(time.DateOnly)
			}
			if (mode == "next_week" && date >= from && date <= to) || (mode == "project_today" && date == today) {
				rows = append(rows, row)
			}
		}
	}
	if in(mode, "deadlines", "overdue", "next_week") {
		sort.SliceStable(rows, func(i, j int) bool {
			return rows[i].DueDate < rows[j].DueDate
		})
	}
	return rows
}

func (p projectChatSnapshot) sources(rows []reportQuestionRow) []projectChatSource {
	sources := make([]projectChatSource, 0, min(len(rows), projectChatSourceLimit))
	for _, row := range rows[:min(len(rows), projectChatSourceLimit)] {
		sources = append(sources, p.source(row))
	}
	return sources
}

func (p projectChatSnapshot) source(row reportQuestionRow) projectChatSource {
	owner := reportQuestionRecordedOwner(p.access, row.OwnerID, &reportQuestionCoverage{})
	detail := fmt.Sprintf("%s · Owner: %s", projectChatStatus(row.Status), projectChatOwner(owner))
	if row.ReviewerID != "" {
		reviewer := reportQuestionRecordedOwner(p.access, row.ReviewerID, &reportQuestionCoverage{})
		detail += " · Reviewer: " + projectChatOwner(reviewer)
	}
	if due, _ := reportQuestionDue(row, &reportQuestionCoverage{}); due != nil {
		detail += " · Due: " + due.Date
		if due.At != "" {
			at, _ := time.Parse(time.RFC3339Nano, string(due.At))
			zone, _ := time.LoadLocation(due.Timezone)
			detail += " " + at.In(zone).Format("15:04") + " (" + due.Timezone + ")"
		}
	} else {
		detail += " · No recorded usable due date"
	}
	return projectChatSource{TaskID: row.ID, Label: row.Code + " · " + row.Title, Detail: detail}
}

func projectChatDate(date string) string {
	if date != "" && validDate(date) {
		return date
	}
	return "unrecorded"
}

func projectChatOwner(owner reportQuestionOwner) string {
	if owner.Name == "" {
		return "unrecorded"
	}
	return owner.Name
}

func projectChatStatus(status string) string {
	if status == "" {
		return "unrecorded"
	}
	return strings.ReplaceAll(status, "_", " ")
}

func projectChatNoun(count int) string {
	if count == 1 {
		return "task"
	}
	return "tasks"
}
