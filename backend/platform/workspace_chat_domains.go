package platform

import (
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"
)

func chatFinance(tx *gorm.DB, a *access, mode string) (projectChatResponse, error) {
	if a.financeScope() == "none" {
		return chatClarify("Finance records are unavailable for your role."), nil
	}
	query := expenseReadQuery(tx, a)
	label := "expenses"
	switch mode {
	case "finance_pending":
		query = query.Where("status = ?", "submitted")
		label = "expenses awaiting approval"
	case "finance_approve":
		switch {
		case financeAuthority(a.Member.Role):
		case a.Member.Role == "head" && a.Member.DepartmentID != "":
			query = query.Where("department_id = ?", a.Member.DepartmentID)
		default:
			return chatClarify("Expense approvals are unavailable for your role."), nil
		}
		query = query.Where("status = ? AND created_by <> ?", "submitted", a.User.ID)
		label = "expenses you can review"
	case "finance_mine":
		query = query.Where("created_by = ?", a.User.ID)
		label = "expenses you recorded"
	}
	rows, total, err := chatList[Expense](query.Session(&gorm.Session{}), "id, code, title, status, currency, amount_minor", "created_at DESC, id DESC")
	if err != nil {
		return projectChatResponse{}, err
	}
	answer := chatAnswer(chatResultCaption(fmt.Sprintf("You can see %d %s.", total, label), total, len(rows)), chatDestination("finance"))
	if in(mode, "finance", "finance_mine") {
		var paid []struct {
			Currency string
			Amount   int64
		}
		err = query.Where("status = ?", "paid").Select("currency, SUM(amount_minor) AS amount").
			Group("currency").Order("currency").Scan(&paid).Error
		if err != nil {
			return projectChatResponse{}, err
		}
		for _, row := range paid {
			answer.Answer += "\nRecorded paid expenses · " + moneyLabel(row.Currency, row.Amount)
		}
	}
	for _, row := range rows {
		answer.Answer += fmt.Sprintf("\n%s · %s · %s · %s", row.Code, row.Title, projectChatStatus(row.Status), moneyLabel(row.Currency, row.AmountMinor))
		answer.Destinations = append(answer.Destinations, workspaceChatDestination{View: "finance", ExpenseID: row.ID, Label: "Open " + row.Code})
	}
	return answer, nil
}

func chatBudgets(tx *gorm.DB, a *access) (projectChatResponse, error) {
	query := tx.Model(&Budget{}).Where("company_id = ?", a.Company.ID)
	switch a.financeScope() {
	case "department":
		query = query.Where("department_id = ? AND department_id <> ''", a.Member.DepartmentID)
	case "company":
	default:
		return chatClarify("Budget records are unavailable in your finance scope."), nil
	}
	rows, total, err := chatList[Budget](query, "name, status, start_date, end_date, currency, amount_minor", "start_date DESC, id")
	if err != nil {
		return projectChatResponse{}, err
	}
	answer := chatAnswer(chatResultCaption(fmt.Sprintf("You can see %d budgets.", total), total, len(rows)), chatDestination("finance"))
	for _, row := range rows {
		answer.Answer += fmt.Sprintf("\n%s · %s · %s to %s · %s", row.Name, projectChatStatus(row.Status), row.StartDate, row.EndDate, moneyLabel(row.Currency, row.AmountMinor))
	}
	return answer, nil
}

func chatGoals(tx *gorm.DB, a *access) (projectChatResponse, error) {
	rows, total, err := chatList[Goal](goalReadQuery(tx, a), "name, unit, target, current, current_measurement_id, due_date", "name, id")
	if err != nil {
		return projectChatResponse{}, err
	}
	answer := chatAnswer(chatResultCaption(fmt.Sprintf("You can see %d goals.", total), total, len(rows)), chatDestination("goals"))
	for _, row := range rows {
		measurement := "no current measurement"
		if row.CurrentMeasurementID != "" {
			measurement = fmt.Sprintf("%g of %g %s", row.Current, row.Target, row.Unit)
		}
		answer.Answer += fmt.Sprintf("\n%s · %s · Due %s", row.Name, measurement, projectChatDate(row.DueDate))
	}
	return answer, nil
}

func chatRequests(tx *gorm.DB, a *access) (projectChatResponse, error) {
	query := workRequestReadQuery(tx, a).Where("state = ?", "open")
	rows, total, err := chatList[WorkRequest](query, "title, needed_by", "created_at DESC, id")
	if err != nil {
		return projectChatResponse{}, err
	}
	answer := chatAnswer(chatResultCaption(fmt.Sprintf("You can see %d open work requests.", total), total, len(rows)), chatDestination("requests"))
	for _, row := range rows {
		answer.Answer += fmt.Sprintf("\n%s · Needed by %s", row.Title, projectChatDate(row.NeededBy))
	}
	return answer, nil
}

func chatWorkload(tx *gorm.DB, a *access, now time.Time) (projectChatResponse, error) {
	if a.Member.Role == "viewer" {
		return chatClarify("Workload summaries are unavailable for your role."), nil
	}
	zone, err := time.LoadLocation(a.Company.Timezone)
	if err != nil || a.Company.Timezone == "" {
		return projectChatResponse{}, invalid("The company report timezone is invalid.")
	}
	start := reportQuestionMonday(now, zone)
	from, to := start.Format(time.DateOnly), start.AddDate(0, 0, 6).Format(time.DateOnly)
	planning, err := loadPlanning(tx, a, PlanningFilters{From: from, To: to}, now)
	if err != nil {
		return projectChatResponse{}, err
	}
	answer := chatAnswer(fmt.Sprintf("For %s to %s, recorded remaining effort is %g hours across %d visible tasks.",
		from, to, planning.Coverage.UniqueSelectedRemainingHours, planning.Coverage.VisibleTasks), chatDestination("workload"))
	if len(planning.Weeks) > 0 {
		for _, person := range planning.Weeks[0].People[:min(len(planning.Weeks[0].People), projectChatSourceLimit)] {
			answer.Answer += fmt.Sprintf("\n%s · %g hours remaining", person.Name, person.RemainingHours)
			if person.Utilization != nil {
				answer.Answer += fmt.Sprintf(" · %g recorded capacity hours", person.RecordedCapacity)
			}
		}
	}
	return answer, nil
}

func chatInbox(tx *gorm.DB, a *access) (projectChatResponse, error) {
	var unread int64
	visibleTasks := taskReadQuery(tx, a).Select("id")
	visibleExpenses := expenseReadQuery(tx, a).Select("id")
	err := tx.Model(&Notification{}).Where("company_id = ? AND user_id = ? AND read = ?", a.Company.ID, a.User.ID, false).
		Where("((expense_id <> '' AND expense_id IN (?)) OR (COALESCE(expense_id, '') = '' AND (task_id = '' OR task_id IN (?))))", visibleExpenses, visibleTasks).
		Count(&unread).Error
	if err != nil {
		return projectChatResponse{}, err
	}
	var items []AttentionItem
	if err := attentionCandidates(tx, a).Where("state = ?", "open").
		Order("created_at DESC, id DESC").Limit(100).Find(&items).Error; err != nil {
		return projectChatResponse{}, err
	}
	titles := []string{}
	for _, item := range items {
		view, err := attentionSource(tx, a, item)
		if attentionMissing(err) {
			continue
		}
		if err != nil {
			return projectChatResponse{}, err
		}
		titles = append(titles, view.Title)
		if len(titles) == projectChatSourceLimit {
			break
		}
	}
	unit := "unread inbox updates"
	if unread == 1 {
		unit = "unread inbox update"
	}
	answer := fmt.Sprintf("You have %d %s.", unread, unit)
	if len(titles) > 0 {
		answer += fmt.Sprintf(" Showing %d recent open items.\n%s", len(titles), strings.Join(titles, "\n"))
	}
	return chatAnswer(answer, chatDestination("inbox")), nil
}

func chatConnect(tx *gorm.DB, a *access) (projectChatResponse, error) {
	rows, total, err := chatList[Conversation](conversationListQuery(tx, a.Company.ID, a.User.ID).
		Where("archived = ? AND kind IN ?", false, []string{"channel", "group"}),
		"title, kind", "title, id")
	if err != nil {
		return projectChatResponse{}, err
	}
	answer := chatAnswer(chatResultCaption(fmt.Sprintf("You can see %d active channels and groups.", total), total, len(rows)), chatDestination("connect"))
	for _, row := range rows {
		answer.Answer += fmt.Sprintf("\n%s · %s", row.Title, row.Kind)
	}
	return answer, nil
}
