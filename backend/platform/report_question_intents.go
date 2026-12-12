package platform

import (
	"errors"
	"net/url"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"
)

type reportQuestionWindow struct {
	From              string `json:"from,omitempty"`
	To                string `json:"to,omitempty"`
	UnusableDeadlines int    `json:"unusableDeadlines,omitempty"`
}

type reportQuestionAdvice struct {
	Reason   string `json:"reason"`
	Advisory bool   `json:"advisory"`
}

type reportQuestionChoice struct {
	ID    string `json:"id"`
	Code  string `json:"code"`
	Title string `json:"title"`
}

type reportQuestionDependency struct {
	ID         string              `json:"id"`
	Code       string              `json:"code"`
	Title      string              `json:"title"`
	Status     string              `json:"status"`
	Owner      reportQuestionOwner `json:"owner"`
	Unresolved bool                `json:"unresolved"`
}

type reportQuestionDetail struct {
	BlockerReason         string                     `json:"blockerReason,omitempty"`
	DeadlineChangeReason  string                     `json:"deadlineChangeReason,omitempty"`
	Dependencies          []reportQuestionDependency `json:"dependencies"`
	DependenciesTruncated bool                       `json:"dependenciesTruncated"`
}

type reportQuestionProject struct {
	ID     string         `json:"id"`
	Name   string         `json:"name"`
	Status string         `json:"status"`
	Due    string         `json:"due,omitempty"`
	Counts map[string]int `json:"counts"`
}

func reportQuestionMonday(now time.Time, loc *time.Location) time.Time {
	local := now.In(loc)
	day := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, time.UTC)
	return day.AddDate(0, 0, -(int(day.Weekday())+6)%7)
}

func (s *Server) windowReportQuestion(a *access, query *gorm.DB, result *reportQuestionResult, cursor readCursor, basis string, loc *time.Location) error {
	mode := result.Filters.Mode
	today := result.AsOf.In(loc).Format(time.DateOnly)
	window := &reportQuestionWindow{To: today}
	result.Window = window
	var deadlineOrder map[string]time.Time
	if mode == reportQuestionDeadlines {
		window.To = ""
		deadlineOrder = make(map[string]time.Time)
	}
	if mode == "next_week" {
		monday := reportQuestionMonday(result.AsOf, loc).AddDate(0, 0, 7)
		window.From, window.To = monday.Format(time.DateOnly), monday.AddDate(0, 0, 6).Format(time.DateOnly)
	}
	if mode == "today" {
		window.From = today
		query = query.Where("((owner_id = ? AND status <> ?) OR (reviewer_id = ? AND owner_id <> ? AND status = ?))",
			a.User.ID, "in_review", a.User.ID, a.User.ID, "in_review")
	}
	var candidates []reportQuestionRow
	if err := query.Select(reportQuestionColumns).Order("created_at DESC, id DESC").Limit(reportQuestionCountLimit + 1).Find(&candidates).Error; err != nil {
		return err
	}
	if len(candidates) > reportQuestionCountLimit {
		return reportQuestionTooLarge()
	}
	rows := make([]reportQuestionRow, 0, len(candidates))
	reasons := make(map[string]string)
	for _, row := range candidates {
		if mode == "today" {
			if !validDate(row.StartDate) || row.StartDate > today {
				continue
			}
			if row.Status == "in_review" {
				rows = append(rows, row)
				reasons[row.ID] = "review_requested"
				continue
			}
		}
		deadline, _ := reportQuestionDue(row, &reportQuestionCoverage{})
		if deadline == nil {
			window.UnusableDeadlines++
			continue
		}
		day := deadline.Date
		var instant time.Time
		if deadline.Mode == "timed" {
			instant, _ = time.Parse(time.RFC3339Nano, string(deadline.At))
			day = instant.In(loc).Format(time.DateOnly)
		}
		if mode == reportQuestionDeadlines {
			if deadline.Mode == "all_day" {
				civil, _ := time.ParseInLocation(time.DateOnly, day, loc)
				instant = civil.AddDate(0, 0, 1).Add(-time.Nanosecond)
			}
			deadlineOrder[row.ID] = instant
			rows = append(rows, row)
			continue
		}
		overdue := taskOverdue(Task{Status: row.Status, DeadlineMode: deadline.Mode, DueDate: deadline.Date, DueAt: deadline.At}, result.AsOf, loc.String())
		switch {
		case mode == "overdue" && overdue:
			rows = append(rows, row)
		case mode == "next_week" && day >= window.From && day <= window.To:
			rows = append(rows, row)
		case mode == "today" && (overdue || day == today):
			rows = append(rows, row)
			reasons[row.ID] = "due_today"
			if overdue {
				reasons[row.ID] = "overdue"
			}
		}
	}
	if mode == reportQuestionDeadlines {
		sort.SliceStable(rows, func(i, j int) bool {
			return deadlineOrder[rows[i].ID].Before(deadlineOrder[rows[j].ID])
		})
	}
	if mode == "today" {
		rank := map[string]int{"overdue": 0, "due_today": 1, "review_requested": 2}
		priority := map[string]int{"critical": 4, "high": 3, "medium": 2, "low": 1}
		sort.SliceStable(rows, func(i, j int) bool {
			if rank[reasons[rows[i].ID]] != rank[reasons[rows[j].ID]] {
				return rank[reasons[rows[i].ID]] < rank[reasons[rows[j].ID]]
			}
			return priority[rows[i].Priority] > priority[rows[j].Priority]
		})
	}
	result.Metrics.Total = int64(len(rows))
	if cursor.ID != "" {
		after := -1
		for i, row := range rows {
			if row.ID == cursor.ID && row.CreatedAt == cursor.Created {
				after = i + 1
				break
			}
		}
		if after < 0 {
			return &apiError{Status: 409, Code: "stale_cursor", Message: "The report changed. Start again from the first page."}
		}
		rows = rows[after:]
	}
	s.projectReportQuestionPage(a, result, rows, basis, reasons)
	return nil
}

func completeReportQuestion(tx *gorm.DB, a *access, visible *gorm.DB, result *reportQuestionResult, loc *time.Location) error {
	f := result.Filters
	switch result.Intent {
	case "task_detail":
		return detailReportQuestion(a, visible, result)
	case "project_status":
		project, err := scopedProject(tx, a, f.ProjectID)
		if err != nil {
			return err
		}
		return projectReportQuestion(a, visible, result, project)
	case "work_summary":
		if err := validateReportQuestionFilters(tx, a, visible, f); err != nil {
			return err
		}
		if f.From == "" && f.To == "" {
			monday := reportQuestionMonday(result.AsOf, loc)
			f.From, f.To = monday.Format(time.DateOnly), monday.AddDate(0, 0, 6).Format(time.DateOnly)
		}
		view, err := loadPlanning(tx, a, PlanningFilters{From: f.From, To: f.To, OwnerID: f.OwnerID, DepartmentID: f.DepartmentID, ProjectID: f.ProjectID}, result.AsOf)
		if err != nil {
			return err
		}
		result.Filters, result.Workload, result.Basis = f, &view, view.Method
		result.Metrics.Total = int64(view.Coverage.VisibleTasks)
		result.Window = &reportQuestionWindow{From: f.From, To: f.To}
		return nil
	case "period_report":
		if f.SnapshotID != "" {
			return historicalReportQuestion(tx, a, result)
		}
		if err := validateReportQuestionFilters(tx, a, visible, f); err != nil {
			return err
		}
		return currentPeriodReportQuestion(a, visible, result, loc)
	}
	return invalid("Choose a supported report question.")
}

func detailReportQuestion(a *access, visible *gorm.DB, result *reportQuestionResult) error {
	var rows []reportQuestionRow
	q := visible.Session(&gorm.Session{})
	f := result.Filters
	if f.TaskID != "" {
		q = q.Where("id = ?", f.TaskID)
	} else {
		ref := strings.ToLower(f.TaskRef)
		q = q.Where("(LOWER(code) = ? OR LOWER(title) = ? OR title = ?)", ref, ref, f.TaskRef)
	}
	// Resolve ambiguity over the safe projection before reading individual evidence.
	if err := q.Select(reportQuestionColumns).Order("code, id").Limit(21).Find(&rows).Error; err != nil {
		return err
	}
	if len(rows) == 0 {
		return missing()
	}
	if len(rows) > 20 {
		return invalid("More than 20 visible tasks match. Use the exact task code.")
	}
	if len(rows) > 1 {
		for _, row := range rows {
			result.Choices = append(result.Choices, reportQuestionChoice{ID: row.ID, Code: row.Code, Title: row.Title})
		}
		return nil
	}
	row := rows[0]
	var evidence Task
	restricted := visible.Session(&gorm.Session{})
	if err := restricted.Select("blocker_reason", "deadline_change_reason", "dependencies").Where("id = ?", row.ID).Take(&evidence).Error; err != nil {
		return err
	}
	if len(evidence.Dependencies) > 200 {
		return reportQuestionTooLarge()
	}
	detail := &reportQuestionDetail{BlockerReason: evidence.BlockerReason, DeadlineChangeReason: evidence.DeadlineChangeReason, Dependencies: []reportQuestionDependency{}}
	result.Detail = detail
	result.Metrics.Total = 1
	appendReportQuestionTask(a, result, row)
	if len(evidence.Dependencies) == 0 {
		return nil
	}
	var deps []Task
	if err := visible.Session(&gorm.Session{}).Select("id", "code", "title", "status", "owner_id").
		Where("id IN ?", evidence.Dependencies).Order("code, id").Limit(21).Find(&deps).Error; err != nil {
		return err
	}
	if len(deps) > 20 {
		detail.DependenciesTruncated = true
		deps = deps[:20]
	}
	for _, dep := range deps {
		detail.Dependencies = append(detail.Dependencies, reportQuestionDependency{
			ID: dep.ID, Code: dep.Code, Title: dep.Title, Status: dep.Status,
			Owner: reportQuestionRecordedOwner(a, dep.OwnerID, &reportQuestionCoverage{}), Unresolved: dep.Status != "done",
		})
		result.Sources = append(result.Sources, reportQuestionTaskSource(a.Company.ID, dep.ID))
	}
	return nil
}

func projectReportQuestion(a *access, visible *gorm.DB, result *reportQuestionResult, project Project) error {
	var rows []reportQuestionRow
	if err := visible.Where("project_id = ?", project.ID).Select(reportQuestionColumns).
		Order("created_at DESC, id DESC").Limit(reportQuestionCountLimit + 1).Find(&rows).Error; err != nil {
		return err
	}
	if len(rows) > reportQuestionCountLimit {
		return reportQuestionTooLarge()
	}
	data := &reportQuestionProject{ID: project.ID, Name: project.Name, Status: project.Status, Counts: map[string]int{}}
	if validDate(project.DueDate) {
		data.Due = project.DueDate
	}
	for i, row := range rows {
		data.Counts[row.Status]++
		if i < reportQuestionDefaultLimit {
			appendReportQuestionTask(a, result, row)
		}
	}
	result.Project = data
	result.Metrics.Total = int64(len(rows))
	return nil
}

func currentPeriodReportQuestion(a *access, visible *gorm.DB, result *reportQuestionResult, loc *time.Location) error {
	f := result.Filters
	if _, err := resolveReportPeriod(f.From, f.To, a.Company.Timezone); err != nil {
		return err
	}
	from, _ := time.Parse(time.DateOnly, f.From)
	to, _ := time.Parse(time.DateOnly, f.To)
	if to.Sub(from) >= 84*24*time.Hour {
		return invalid("Choose at most 84 report days.")
	}
	q := applyReportQuestionDimensions(visible.Where("status <> ?", "cancelled"), f).
		Select(reportQuestionColumns + ", completed_at, original_due_date, original_deadline_mode, original_due_at, original_due_timezone")
	rows, err := loadCurrentReportRows(q, f.From, f.To, loc)
	if err != nil {
		return err
	}
	result.Basis = "current_due_cohort"
	result.Window = &reportQuestionWindow{From: f.From, To: f.To}
	result.Period = summarizeReport(rows, f.From, f.To, a.Company.Timezone, result.AsOf)
	result.Metrics.Total = int64(len(rows))
	for i, task := range rows {
		if i >= reportQuestionDefaultLimit {
			break
		}
		appendReportQuestionTask(a, result, reportQuestionRow{
			ID: task.ID, Code: task.Code, Title: task.Title, Status: task.Status, Priority: task.Priority, OwnerID: task.OwnerID,
			ReviewerID: task.ReviewerID, DueDate: task.DueDate, DeadlineMode: task.DeadlineMode, DueTimezone: task.DueTimezone,
			DueAt: reportQuestionInstant{instant: task.DueAt},
		})
	}
	return nil
}

func historicalReportQuestion(tx *gorm.DB, a *access, result *reportQuestionResult) error {
	id := result.Filters.SnapshotID
	if err := authorizeHistoricalSources(tx, a, id); err != nil {
		return err
	}
	var snapshot HistoricalReportSnapshot
	if err := tx.Take(&snapshot, "id = ? AND company_id = ?", id, a.Company.ID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return missing()
		}
		return err
	}
	result.Basis = "historical_snapshot"
	result.AsOf, result.Timezone = snapshot.GeneratedAt, snapshot.Period.Zone
	result.MetricVersion = snapshot.MetricVersion
	result.Window = &reportQuestionWindow{From: snapshot.Period.From, To: snapshot.Period.To}
	result.Historical = &snapshot.Summary
	result.Metrics.Total = int64(snapshot.RowCount)
	result.Sources = append(result.Sources, reportQuestionSource{
		Kind: "historical_report", ID: id,
		APIPath: "/api/companies/" + url.PathEscape(a.Company.ID) + "/reports/history/snapshots/" + url.PathEscape(id),
	})
	return nil
}
