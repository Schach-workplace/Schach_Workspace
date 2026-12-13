package platform

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"gorm.io/gorm"
)

const (
	reportQuestionDefaultLimit = 25
	reportQuestionMaxLimit     = 100
	reportQuestionCountLimit   = 10000
	reportQuestionBodyLimit    = 8 << 10
	reportQuestionReadTimeout  = 2 * time.Second
	reportQuestionMetric       = 1
	reportQuestionDeadlines    = "deadlines"
)

var reportQuestionPending = []string{"backlog", "todo", "in_progress", "blocked", "in_review"}

type reportQuestionFilters struct {
	Mode         string `json:"mode,omitempty"`
	OwnerID      string `json:"ownerId,omitempty"`
	DepartmentID string `json:"departmentId,omitempty"`
	ProjectID    string `json:"projectId,omitempty"`
	TaskID       string `json:"taskId,omitempty"`
	TaskRef      string `json:"taskRef,omitempty"`
	From         string `json:"from,omitempty"`
	To           string `json:"to,omitempty"`
	SnapshotID   string `json:"snapshotId,omitempty"`
	Limit        int    `json:"limit,omitempty"`
	Cursor       string `json:"cursor,omitempty"`
}

type reportQuestionResult struct {
	Basis         string                `json:"basis"`
	Intent        string                `json:"intent"`
	AsOf          time.Time             `json:"asOf"`
	Timezone      string                `json:"timezone"`
	MetricVersion int                   `json:"metricVersion"`
	Filters       reportQuestionFilters `json:"filters"`
	Metrics       struct {
		Total int64 `json:"total"`
	} `json:"metrics"`
	Tasks      []reportQuestionTask     `json:"tasks"`
	Sources    []reportQuestionSource   `json:"sources"`
	Coverage   reportQuestionCoverage   `json:"coverage"`
	Pagination reportQuestionPagination `json:"pagination"`
	Window     *reportQuestionWindow    `json:"window,omitempty"`
	Detail     *reportQuestionDetail    `json:"detail,omitempty"`
	Choices    []reportQuestionChoice   `json:"choices,omitempty"`
	Project    *reportQuestionProject   `json:"project,omitempty"`
	Workload   *PlanningView            `json:"workload,omitempty"`
	Period     map[string]any           `json:"period,omitempty"`
	Historical *HistoricalReportSummary `json:"historical,omitempty"`
}

type reportQuestionTask struct {
	ID       string                  `json:"id"`
	Code     string                  `json:"code"`
	Title    string                  `json:"title"`
	Status   string                  `json:"status"`
	Priority string                  `json:"priority"`
	Owner    reportQuestionOwner     `json:"owner"`
	Reviewer *reportQuestionOwner    `json:"reviewer,omitempty"`
	Due      *reportQuestionDeadline `json:"due"`
	DueState string                  `json:"dueState"`
	Advice   *reportQuestionAdvice   `json:"advice,omitempty"`
}

type reportQuestionOwner struct {
	ID    string `json:"id,omitempty"`
	Name  string `json:"name,omitempty"`
	State string `json:"state"`
}

type reportQuestionDeadline struct {
	Mode     string          `json:"mode"`
	Date     string          `json:"date"`
	At       DeadlineInstant `json:"at,omitempty"`
	Timezone string          `json:"timezone,omitempty"`
}

type reportQuestionSource struct {
	Kind    string `json:"kind"`
	ID      string `json:"id"`
	APIPath string `json:"apiPath"`
}

type reportQuestionCoverage struct {
	Scope            string `json:"scope"`
	UnknownOwners    int    `json:"unknownOwners"`
	InactiveOwners   int    `json:"inactiveOwners"`
	UndatedTasks     int    `json:"undatedTasks"`
	InvalidDeadlines int    `json:"invalidDeadlines"`
}

type reportQuestionPagination struct {
	HasMore    bool    `json:"hasMore"`
	NextCursor *string `json:"nextCursor"`
}

func (s *Server) reportQuestionCapabilities(w http.ResponseWriter, r *http.Request) error {
	a, err := s.access(r)
	if err != nil {
		return err
	}
	intents := []map[string]any{}
	if s.opts.ReportQuestionsEnabled {
		filters := []string{"departmentId", "projectId"}
		modes := []string{"pending", "overdue", reportQuestionDeadlines, "next_week", "review"}
		if a.Member.Role != "viewer" {
			filters = append(filters, "ownerId")
			modes = append(modes, "today", "my_reviews")
			intents = append(intents, map[string]any{"intent": "work_summary", "filters": filters})
		}
		intents = append(intents, map[string]any{
			"intent": "task_list", "modes": modes, "filters": filters,
			"defaultLimit": reportQuestionDefaultLimit, "maxLimit": reportQuestionMaxLimit, "pageBasis": "live",
		})
		intents = append(intents, map[string]any{"intent": "task_detail"}, map[string]any{"intent": "project_status"},
			map[string]any{"intent": "period_report", "filters": filters})
	}
	return respond(w, http.StatusOK, map[string]any{
		"enabled": s.opts.ReportQuestionsEnabled, "intents": intents, "wordingRouting": s.opts.ReportQuestionsEnabled,
		"projectChat": s.opts.ReportQuestionsEnabled, "workspaceChat": s.opts.ReportQuestionsEnabled,
	})
}

func (s *Server) reportQuestions(w http.ResponseWriter, r *http.Request) error {
	if !s.opts.ReportQuestionsEnabled {
		return missing()
	}
	intent, filters, err := readReportQuestion(w, r)
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(r.Context(), reportQuestionReadTimeout)
	defer cancel()
	r = r.WithContext(ctx)
	options := &sql.TxOptions{ReadOnly: true}
	if s.db.Dialector.Name() == "postgres" {
		options.Isolation = sql.LevelRepeatableRead
	}
	var result reportQuestionResult
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Authorization, count, and rows see the same request snapshot.
		scoped := &Server{db: tx, opts: s.opts}
		a, err := scoped.access(r)
		if err != nil {
			return err
		}
		location, err := time.LoadLocation(a.Company.Timezone)
		if err != nil || a.Company.Timezone == "" {
			return invalid("The company report timezone is invalid.")
		}
		if a.Member.Role == "viewer" && (intent == "work_summary" || in(filters.Mode, "today", "my_reviews")) {
			return denied()
		}
		now := time.Now().UTC()
		result = newReportQuestionResult(intent, filters, now, a.Company.Timezone)
		query := taskReadQuery(tx, a)
		if intent != "task_list" {
			return completeReportQuestion(tx, a, query, &result, location)
		}
		session, err := sessionToken(r)
		if err != nil {
			return unauthenticated()
		}
		pageToken := filters.Cursor
		filters.Cursor = ""
		day := ""
		if in(filters.Mode, "overdue", "today", "next_week") {
			day = now.In(location).Format(time.DateOnly)
		}
		basis := payloadHash([]any{"report_questions", reportQuestionMetric, accessBasis(a), session, filters, day})
		var cursor readCursor
		if pageToken != "" {
			cursor, err = s.readReportQuestionCursor(pageToken, basis)
			if err != nil {
				return err
			}
		}
		if err := validateReportQuestionFilters(tx, a, query, filters); err != nil {
			return err
		}
		result.Filters = filters
		return s.listReportQuestion(tx, a, query, &result, cursor, basis, location)
	}, options)
	if err != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return &apiError{Status: 422, Code: "range_too_large", Message: "The report question reached its time limit. Narrow its filters."}
		}
		return err
	}
	raw, err := json.Marshal(result)
	if err != nil {
		return err
	}
	if len(raw) > 2<<20 {
		return reportQuestionTooLarge()
	}
	return respond(w, http.StatusOK, json.RawMessage(raw))
}

func readReportQuestion(w http.ResponseWriter, r *http.Request) (string, reportQuestionFilters, error) {
	var request struct {
		Intent  string          `json:"intent"`
		Filters json.RawMessage `json:"filters"`
	}
	var filters reportQuestionFilters
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, reportQuestionBodyLimit))
	if err != nil {
		var limit *http.MaxBytesError
		if errors.As(err, &limit) {
			return "", filters, &apiError{Status: 413, Code: "request_too_large", Message: "The report question exceeds 8 KiB."}
		}
		return "", filters, invalid("Invalid report question body.")
	}
	bad := invalid("Choose a supported report question and filters.")
	if !decodeReportQuestionObject(raw, &request, "intent", "filters") {
		return "", filters, bad
	}
	switch request.Intent {
	case "task_list":
		filters.Limit = reportQuestionDefaultLimit
		if !decodeReportQuestionObject(request.Filters, &filters, "mode", "ownerId", "departmentId", "projectId", "limit", "cursor") ||
			!in(filters.Mode, "pending", "overdue", reportQuestionDeadlines, "today", "next_week", "review", "my_reviews") {
			return "", filters, bad
		}
		if filters.Limit < 1 || filters.Limit > reportQuestionMaxLimit {
			return "", filters, invalid("Page size must be between 1 and 100.")
		}
	case "task_detail":
		if !decodeReportQuestionObject(request.Filters, &filters, "taskId", "taskRef") ||
			(filters.TaskID == "") == (filters.TaskRef == "") || len(filters.TaskRef) > 200 ||
			strings.TrimSpace(filters.TaskRef) != filters.TaskRef {
			return "", filters, bad
		}
	case "project_status":
		if !decodeReportQuestionObject(request.Filters, &filters, "projectId") || filters.ProjectID == "" {
			return "", filters, bad
		}
	case "work_summary":
		if !decodeReportQuestionObject(request.Filters, &filters, "ownerId", "departmentId", "projectId", "from", "to") {
			return "", filters, bad
		}
	case "period_report":
		if !decodeReportQuestionObject(request.Filters, &filters, "ownerId", "departmentId", "projectId", "from", "to", "snapshotId") ||
			(filters.SnapshotID != "" && (filters.From != "" || filters.To != "" || filters.OwnerID != "" || filters.DepartmentID != "" || filters.ProjectID != "")) {
			return "", filters, bad
		}
	default:
		return "", filters, bad
	}
	for _, id := range []string{filters.OwnerID, filters.DepartmentID, filters.ProjectID, filters.TaskID, filters.SnapshotID} {
		if len(id) > 80 || strings.TrimSpace(id) != id {
			return "", filters, invalid("Use valid workspace filter IDs.")
		}
	}
	return request.Intent, filters, nil
}

func decodeReportQuestionObject(raw []byte, dst any, allowed ...string) bool {
	var fields map[string]json.RawMessage
	if strictIntelligenceJSON(raw, &fields) != nil || fields == nil {
		return false
	}
	// The standard typed decoder matches field names case-insensitively.
	for field, value := range fields {
		if !in(field, allowed...) || bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
			return false
		}
	}
	return json.Unmarshal(raw, dst) == nil
}

func validateReportQuestionFilters(tx *gorm.DB, a *access, visible *gorm.DB, f reportQuestionFilters) error {
	if f.OwnerID != "" {
		if a.Member.Role == "viewer" {
			return denied()
		}
		if _, exists := a.Members[f.OwnerID]; !exists {
			return missing()
		}
		if !a.ownsScope(f.OwnerID) {
			if err := requireVisibleReportQuestionTask(visible.Session(&gorm.Session{}).Where("owner_id = ?", f.OwnerID)); err != nil {
				return err
			}
		}
	}
	if f.DepartmentID != "" {
		var department Department
		err := tx.Select("id").Take(&department, "company_id = ? AND id = ?", a.Company.ID, f.DepartmentID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return missing()
		}
		if err != nil {
			return err
		}
		if !leadership(a.Member.Role) && a.Member.Role != "viewer" && a.Member.DepartmentID != f.DepartmentID {
			if err := requireVisibleReportQuestionTask(visible.Session(&gorm.Session{}).Where("department_id = ?", f.DepartmentID)); err != nil {
				return err
			}
		}
	}
	if f.ProjectID != "" {
		var project Project
		err := tx.Select("id", "department_id", "owner_id").Take(&project, "company_id = ? AND id = ?", a.Company.ID, f.ProjectID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return missing()
		}
		if err != nil {
			return err
		}
		allowed, err := canReadProject(tx, a, project)
		if err != nil {
			return err
		}
		if !allowed {
			return missing()
		}
	}
	return nil
}

func requireVisibleReportQuestionTask(visible *gorm.DB) error {
	var task Task
	err := visible.Select("id").Take(&task).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return missing()
	}
	return err
}

func newReportQuestionResult(intent string, f reportQuestionFilters, now time.Time, zone string) reportQuestionResult {
	return reportQuestionResult{
		Basis: "live", Intent: intent, AsOf: now, Timezone: zone, MetricVersion: reportQuestionMetric,
		Filters: f, Tasks: []reportQuestionTask{}, Sources: []reportQuestionSource{}, Coverage: reportQuestionCoverage{Scope: "page"},
	}
}

func applyReportQuestionDimensions(query *gorm.DB, f reportQuestionFilters) *gorm.DB {
	for _, filter := range []struct{ column, id string }{{"owner_id", f.OwnerID}, {"department_id", f.DepartmentID}, {"project_id", f.ProjectID}} {
		if filter.id != "" {
			query = query.Where(filter.column+" = ?", filter.id)
		}
	}
	return query
}

const reportQuestionColumns = "id, code, title, status, priority, owner_id, reviewer_id, start_date, due_date, deadline_mode, due_at, due_timezone, created_at"

func (s *Server) listReportQuestion(tx *gorm.DB, a *access, visible *gorm.DB, result *reportQuestionResult, cursor readCursor, basis string, location *time.Location) error {
	f := result.Filters
	scoped := applyReportQuestionDimensions(visible, f)
	if f.Mode == reportQuestionDeadlines {
		return s.windowReportQuestion(a, scoped, result, cursor, basis, location)
	}
	pending := scoped.Where("status IN ?", reportQuestionPending)
	if in(f.Mode, "overdue", "today", "next_week") {
		return s.windowReportQuestion(a, pending, result, cursor, basis, location)
	}
	if in(f.Mode, "review", "my_reviews") {
		pending = pending.Where("status = ?", "in_review")
		if f.Mode == "my_reviews" {
			pending = pending.Where("reviewer_id = ? AND owner_id <> ?", a.User.ID, a.User.ID)
		}
	}
	countable := pending.Session(&gorm.Session{}).Select("id").Limit(reportQuestionCountLimit + 1)
	if err := tx.Table("(?) AS pending_matches", countable).Count(&result.Metrics.Total).Error; err != nil {
		return err
	}
	if result.Metrics.Total > reportQuestionCountLimit {
		return reportQuestionTooLarge()
	}
	page := pending.Session(&gorm.Session{})
	if cursor.ID != "" {
		page = page.Where("(created_at < ? OR (created_at = ? AND id < ?))", cursor.Created, cursor.Created, cursor.ID)
	}
	var rows []reportQuestionRow
	err := page.Select(reportQuestionColumns).
		Order("created_at DESC, id DESC").Limit(f.Limit + 1).Find(&rows).Error
	if err != nil {
		return err
	}
	s.projectReportQuestionPage(a, result, rows, basis, nil)
	return nil
}

func reportQuestionTooLarge() error {
	return &apiError{Status: 422, Code: "range_too_large", Message: "The report question exceeds its read or result limit. Narrow its filters."}
}

func (s *Server) projectReportQuestionPage(a *access, result *reportQuestionResult, rows []reportQuestionRow, basis string, advice map[string]string) {
	if len(rows) > result.Filters.Limit {
		rows = rows[:result.Filters.Limit]
		last := rows[len(rows)-1]
		payload := encodeReadCursor(readCursor{Basis: basis, Created: last.CreatedAt, ID: last.ID})
		continuation := payload + "." + s.signReportQuestionCursor(payload)
		result.Pagination = reportQuestionPagination{HasMore: true, NextCursor: &continuation}
	}
	for _, row := range rows {
		task := appendReportQuestionTask(a, result, row)
		if reason := advice[row.ID]; reason != "" {
			task.Advice = &reportQuestionAdvice{Reason: reason, Advisory: true}
		}
	}
}

func appendReportQuestionTask(a *access, result *reportQuestionResult, row reportQuestionRow) *reportQuestionTask {
	task := reportQuestionTask{
		ID: row.ID, Code: row.Code, Title: row.Title, Status: row.Status, Priority: row.Priority,
		Owner: reportQuestionRecordedOwner(a, row.OwnerID, &result.Coverage),
	}
	if row.ReviewerID != "" {
		reviewer := reportQuestionRecordedOwner(a, row.ReviewerID, &reportQuestionCoverage{})
		task.Reviewer = &reviewer
	}
	task.Due, task.DueState = reportQuestionDue(row, &result.Coverage)
	result.Tasks = append(result.Tasks, task)
	result.Sources = append(result.Sources, reportQuestionTaskSource(a.Company.ID, row.ID))
	return &result.Tasks[len(result.Tasks)-1]
}

func reportQuestionTaskSource(companyID, taskID string) reportQuestionSource {
	return reportQuestionSource{Kind: "task", ID: taskID, APIPath: "/api/companies/" + url.PathEscape(companyID) + "/tasks/" + url.PathEscape(taskID)}
}

type reportQuestionRow struct {
	ID, Code, Title, Status, Priority, OwnerID, ReviewerID, CreatedAt string
	BlockerReason                                                     string
	StartDate, DueDate, DeadlineMode, DueTimezone                     string
	DueAt                                                             reportQuestionInstant `gorm:"type:timestamptz"`
}

type reportQuestionInstant struct {
	instant DeadlineInstant
	invalid bool
}

func (d *reportQuestionInstant) Scan(value any) error {
	// Report malformed legacy values as missing coverage without failing the page.
	d.invalid = d.instant.Scan(value) != nil
	return nil
}

func reportQuestionDue(row reportQuestionRow, coverage *reportQuestionCoverage) (*reportQuestionDeadline, string) {
	t := Task{DueDate: row.DueDate, DeadlineMode: row.DeadlineMode, DueAt: row.DueAt.instant, DueTimezone: row.DueTimezone}
	if row.DueAt.invalid || !validDate(t.DueDate) || validateDeadline(&t) != nil {
		coverage.InvalidDeadlines++
		return nil, "invalid"
	}
	if t.DueDate == "" {
		coverage.UndatedTasks++
		return nil, "undated"
	}
	return &reportQuestionDeadline{Mode: t.DeadlineMode, Date: t.DueDate, At: t.DueAt, Timezone: t.DueTimezone}, "valid"
}

func reportQuestionRecordedOwner(a *access, id string, coverage *reportQuestionCoverage) reportQuestionOwner {
	user, known := a.Users[id]
	if _, sameCompany := a.Members[id]; !sameCompany || !known {
		coverage.UnknownOwners++
		return reportQuestionOwner{State: "unknown"}
	}
	state := "active"
	if !a.activeUser(id) {
		state = "inactive"
		coverage.InactiveOwners++
	}
	return reportQuestionOwner{ID: id, Name: user.Name, State: state}
}

func (s *Server) signReportQuestionCursor(payload string) string {
	mac := hmac.New(sha256.New, s.questionCursorKey[:])
	_, _ = io.WriteString(mac, payload)
	return hex.EncodeToString(mac.Sum(nil))
}

func (s *Server) readReportQuestionCursor(token, basis string) (readCursor, error) {
	payload, signature, ok := strings.Cut(token, ".")
	if !ok || len(token) > 2048 || !hmac.Equal([]byte(signature), []byte(s.signReportQuestionCursor(payload))) {
		return readCursor{}, invalid("Invalid report question cursor.")
	}
	cursor, err := decodeReadCursor(payload, basis)
	if err != nil {
		return readCursor{}, &apiError{Status: 409, Code: "stale_cursor", Message: "Report question scope changed. Start again from the first page."}
	}
	return cursor, nil
}
