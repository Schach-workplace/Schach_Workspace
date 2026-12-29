package platform

import (
	"database/sql"
	"gorm.io/gorm"
	"net/http"
	"time"
)

const overviewPilotLimit = 10000

type overviewTaskInput struct {
	ID                   string          `json:"id"`
	OwnerID              string          `json:"ownerId"`
	ReviewerID           string          `json:"reviewerId"`
	DepartmentID         string          `json:"departmentId"`
	ProjectID            string          `json:"projectId"`
	Status               string          `json:"status"`
	Priority             string          `json:"priority"`
	StartDate            string          `json:"startDate"`
	DueDate              string          `json:"dueDate"`
	DeadlineMode         string          `json:"deadlineMode"`
	DueAt                DeadlineInstant `json:"dueAt"`
	OriginalDueDate      string          `json:"originalDueDate"`
	OriginalDeadlineMode string          `json:"originalDeadlineMode"`
	OriginalDueAt        DeadlineInstant `json:"originalDueAt"`
	CompletedAt          string          `json:"completedAt"`
	EstimatedHours       float64         `json:"estimatedHours"`
	EstimateProvided     bool            `json:"estimateProvided"`
	Collaborators        []string        `json:"collaborators" gorm:"serializer:json"`
	Dependencies         []string        `json:"dependencies" gorm:"serializer:json"`
}

type overviewPersonInput struct {
	ID           string  `json:"id"`
	Role         string  `json:"role,omitempty"`
	DepartmentID string  `json:"departmentId"`
	Capacity     float64 `json:"capacityHours,omitempty"`
}

type overviewProjectInput struct {
	ID           string `json:"id"`
	Status       string `json:"status"`
	DepartmentID string `json:"departmentId"`
	DueDate      string `json:"dueDate"`
}

type overviewBudgetInput struct {
	DepartmentID string `json:"departmentId"`
	Status       string `json:"status"`
	StartDate    string `json:"startDate"`
	EndDate      string `json:"endDate"`
	AmountMinor  int64  `json:"amountMinor"`
	Currency     string `json:"currency"`
}

type overviewExpenseInput struct {
	DepartmentID string `json:"departmentId"`
	Status       string `json:"status"`
	ExpenseDate  string `json:"expenseDate"`
	AmountMinor  int64  `json:"amountMinor"`
	Currency     string `json:"currency"`
}

// Overview Summary serves calculation inputs only and relies on the same access
// fence as the full planning view. The caller sends just counts to the browser.
func (s *Server) planningOverviewSummary(w http.ResponseWriter, r *http.Request) error {
	if !s.opts.PageSessions {
		return missing()
	}
	a, err := s.access(r)
	if err != nil {
		return err
	}
	var result map[string]any
	err = s.withReportAccessTransaction(r, a, func(tx *gorm.DB) error {
		switch a.Member.Role {
		case "founder", "ceo", "head", "member":
		default:
			return denied()
		}
		loc, err := time.LoadLocation(a.Company.Timezone)
		if err != nil {
			return err
		}
		now := time.Now().In(loc)
		extra, err := readOverviewProjection(tx, a, now)
		if err != nil {
			return err
		}
		inputs, err := overviewSummaryInputs(tx, a, extra, now.Format(time.DateOnly))
		if err != nil {
			return err
		}
		result = map[string]any{"workspace": inputs, "extra": extra, "generatedAt": now}
		return nil
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead})
	if err != nil {
		return err
	}
	return respond(w, 200, result)
}

func overviewSummaryInputs(tx *gorm.DB, a *access, extra overviewProjection, day string) (map[string]any, error) {
	tasks := []overviewTaskInput{}
	columns := []string{
		"id", "owner_id", "reviewer_id", "department_id", "project_id", "status", "priority",
		"start_date", "due_date", "deadline_mode", "due_at", "original_due_date",
		"original_deadline_mode", "original_due_at", "completed_at",
		"estimated_hours", "estimate_provided", "collaborators", "dependencies",
	}
	if err := taskReadQuery(tx, a).Select(columns).Limit(overviewPilotLimit + 1).Find(&tasks).Error; err != nil {
		return nil, err
	}
	if len(tasks) > overviewPilotLimit {
		return nil, rangeTooLarge()
	}
	visible, projectIDs := map[string]bool{}, map[string]bool{}
	for _, task := range tasks {
		visible[task.ID] = true
		projectIDs[task.ProjectID] = true
	}
	for i := range tasks {
		links := []string{}
		for _, id := range tasks[i].Dependencies {
			if visible[id] {
				links = append(links, id)
			}
		}
		tasks[i].Dependencies = links
	}

	projects := []overviewProjectInput{}
	var activeProjects []Project
	if err := tx.Where("company_id = ? AND status = ?", a.Company.ID, "active").
		Select("id", "status", "department_id", "due_date", "owner_id", "member_ids").
		Limit(overviewPilotLimit + 1).Find(&activeProjects).Error; err != nil {
		return nil, err
	}
	if len(activeProjects) > overviewPilotLimit {
		return nil, rangeTooLarge()
	}
	for _, p := range activeProjects {
		if projectIDs[p.ID] || a.canReadProjectByMembership(p) {
			projects = append(projects, overviewProjectInput{p.ID, p.Status, p.DepartmentID, p.DueDate})
		}
	}
	people := []overviewPersonInput{}
	seen := map[string]bool{}
	for _, week := range extra.Weeks {
		for _, item := range week.People {
			if seen[item.ID] {
				continue
			}
			seen[item.ID] = true
			if member, ok := a.Members[item.ID]; ok {
				people = append(people, overviewPersonInput{ID: item.ID, DepartmentID: member.DepartmentID})
			}
		}
	}

	scope := a.financeScope()
	budgets, expenses, err := overviewFinanceInputs(tx, a, scope, day)
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"me":      overviewPersonInput{a.User.ID, a.Member.Role, a.Member.DepartmentID, a.Member.CapacityHours},
		"company": map[string]string{"timezone": a.Company.Timezone, "currency": a.Company.Currency},
		"tasks":   tasks, "people": people, "departments": []string{}, "projects": projects,
		"financeScope": scope, "budgets": budgets, "expenses": expenses,
	}, nil
}

func overviewFinanceInputs(db *gorm.DB, a *access, scope, day string) ([]overviewBudgetInput, []overviewExpenseInput, error) {
	budgets, expenses := []overviewBudgetInput{}, []overviewExpenseInput{}
	if scope != "company" || (a.Member.Role != "founder" && a.Member.Role != "ceo") {
		return budgets, expenses, nil
	}
	err := db.Model(&Budget{}).Select("department_id", "status", "start_date", "end_date", "amount_minor", "currency").
		Where("company_id = ? AND status = ? AND start_date <= ? AND end_date >= ?", a.Company.ID, "active", day, day).
		Limit(overviewPilotLimit + 1).Find(&budgets).Error
	if err != nil {
		return nil, nil, err
	}
	if len(budgets) > overviewPilotLimit {
		return nil, nil, rangeTooLarge()
	}
	if len(budgets) == 0 {
		return budgets, expenses, nil
	}
	start, end := day, day
	for _, budget := range budgets {
		start = min(start, budget.StartDate)
		end = max(end, budget.EndDate)
	}
	err = expenseReadQuery(db, a).Select("department_id", "status", "expense_date", "amount_minor", "currency").
		Where("expense_date >= ? AND expense_date <= ? AND status IN ?", start, end, []string{"submitted", "approved", "paid"}).
		Limit(overviewPilotLimit + 1).Find(&expenses).Error
	if err != nil {
		return nil, nil, err
	}
	if len(expenses) > overviewPilotLimit {
		return nil, nil, rangeTooLarge()
	}
	return budgets, expenses, nil
}
