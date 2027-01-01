package platform

import (
	"net/http"
	"strings"
	"time"

	"gorm.io/gorm"
)

// Reports about a message, a person or an AI answer (migration 131). Company
// leadership decides. The reported person is never told and never sees the
// report, also when that person is an administrator.

type ContentReport struct {
	ID             string `gorm:"primaryKey;size:80"`
	CompanyID      string `gorm:"size:80;not null;index:content_reports_company,priority:1;index:content_reports_reporter,priority:1"`
	ReporterID     string `gorm:"size:80;not null;index:content_reports_reporter,priority:2"`
	Kind           string `gorm:"size:20;not null"`
	TargetUserID   string `gorm:"size:80;not null;default:''"`
	ConversationID string `gorm:"size:80;not null;default:''"`
	MessageID      string `gorm:"size:80;not null;default:''"`
	Reason         string `gorm:"size:20;not null"`
	Details        string `gorm:"not null;default:''"`
	// Excerpt is the reported text. It is deleted with the decision.
	Excerpt      string `gorm:"not null;default:''"`
	State        string `gorm:"size:20;not null;default:'open';index:content_reports_company,priority:2"`
	Version      int64  `gorm:"not null;default:1"`
	DecisionNote string `gorm:"not null;default:''"`
	DecidedBy    string `gorm:"size:80;not null;default:''"`
	DecidedAt    *time.Time
	CreatedAt    time.Time `gorm:"not null;index:content_reports_company,priority:3,sort:desc"`
}

// ContentReportView is what leadership reads.
type ContentReportView struct {
	ID             string     `json:"id"`
	Kind           string     `json:"kind"`
	Reason         string     `json:"reason"`
	Details        string     `json:"details"`
	Excerpt        string     `json:"excerpt"`
	State          string     `json:"state"`
	Version        int64      `json:"version"`
	ReporterName   string     `json:"reporterName"`
	TargetUserID   string     `json:"targetUserId"`
	TargetName     string     `json:"targetName"`
	MessageRemoved bool       `json:"messageRemoved"`
	DecisionNote   string     `json:"decisionNote"`
	DecidedByName  string     `json:"decidedByName"`
	DecidedAt      *time.Time `json:"decidedAt"`
	CreatedAt      time.Time  `json:"createdAt"`
}

const (
	contentReportKind    = "content_report"
	contentReportAnswer  = "content_report_answer"
	contentReportsPerDay = 30
	contentReportPage    = 50
	contentExcerptRunes  = 4000
)

func (s *Server) contentReportRoutes() {
	s.route("POST /api/companies/{cid}/conversations/{id}/messages/{mid}/report", s.reportMessage)
	s.route("POST /api/companies/{cid}/reports", s.reportContent)
	s.route("GET /api/companies/{cid}/reports", s.listContentReports)
	s.route("POST /api/companies/{cid}/reports/{id}/decide", s.decideContentReport)
}

func contentReportInput(reason, details string) (string, string, error) {
	details = strings.TrimSpace(details)
	if !in(reason, "harassment", "hate", "sexual", "violence", "spam", "false", "private", "other") {
		return "", "", invalid("Choose a reason.")
	}
	if len([]rune(details)) > 1000 {
		return "", "", invalid("The description can have at most 1,000 characters.")
	}
	if reason == "other" && details == "" {
		return "", "", invalid("Describe what is wrong.")
	}
	return reason, details, nil
}

func contentExcerpt(text string) string {
	runes := []rune(strings.TrimSpace(text))
	if len(runes) > contentExcerptRunes {
		runes = runes[:contentExcerptRunes]
	}
	return string(runes)
}

// createContentReport saves the report and tells those who decide about it. A
// second report of the same person about the same thing returns the open one.
func createContentReport(tx *gorm.DB, report ContentReport) (string, error) {
	var open ContentReport
	if report.Kind != "ai_answer" {
		if e := tx.Where("company_id=? AND reporter_id=? AND kind=? AND target_user_id=? AND message_id=? AND state=?", report.CompanyID, report.ReporterID, report.Kind, report.TargetUserID, report.MessageID, "open").Limit(1).Find(&open).Error; e != nil {
			return "", e
		}
		if open.ID != "" {
			return open.ID, nil
		}
	}
	now := time.Now().UTC()
	var today int64
	if e := tx.Model(&ContentReport{}).Where("company_id=? AND reporter_id=? AND created_at>?", report.CompanyID, report.ReporterID, now.Add(-24*time.Hour)).Count(&today).Error; e != nil {
		return "", e
	}
	if today >= contentReportsPerDay {
		return "", tooManyAttempts()
	}
	var deciders []string
	if e := tx.Table("memberships AS m").Joins("JOIN users u ON u.id=m.user_id").Where("m.company_id=? AND m.active=? AND u.suspended=? AND m.role IN ? AND m.user_id<>?", report.CompanyID, true, false, []string{"founder", "ceo", "admin"}, report.TargetUserID).Order("m.user_id").Pluck("m.user_id", &deciders).Error; e != nil {
		return "", e
	}
	if len(deciders) == 0 {
		return "", &apiError{Status: 409, Code: "no_report_reader", Message: "Nobody else in this company can check this report. Write to the address on the page Privacy policy."}
	}
	report.ID, report.State, report.Version, report.CreatedAt = newID("rep"), "open", 1, now
	if e := tx.Create(&report).Error; e != nil {
		return "", e
	}
	subject := map[string]string{"message": "a message", "person": "a person", "ai_answer": "an AI answer"}[report.Kind]
	for _, uid := range deciders {
		if uid == report.ReporterID {
			continue
		}
		if e := notification(tx, report.CompanyID, "", uid, "New report to check", "Somebody reported "+subject+".", contentReportKind); e != nil {
			return "", e
		}
	}
	return report.ID, nil
}

func (s *Server) reportMessage(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Reason  string `json:"reason"`
		Details string `json:"details"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	reason, details, e := contentReportInput(input.Reason, input.Details)
	if e != nil {
		return e
	}
	id := ""
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		m, e := scopedMessage(tx, a, r.PathValue("mid"))
		if e != nil {
			return e
		}
		if m.Removed {
			return missing()
		}
		if m.SenderID == a.UserID {
			return invalid("This is your own message. You can delete it.")
		}
		id, e = createContentReport(tx, ContentReport{CompanyID: a.CompanyID, ReporterID: a.UserID, Kind: "message", TargetUserID: m.SenderID, ConversationID: m.ConversationID, MessageID: m.ID, Reason: reason, Details: details, Excerpt: contentExcerpt(m.Body)})
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 201, map[string]any{"ok": true, "id": id})
}

func (s *Server) reportContent(w http.ResponseWriter, r *http.Request) error {
	a, e := s.access(r)
	if e != nil {
		return e
	}
	var input struct {
		Kind    string `json:"kind"`
		UserID  string `json:"userId"`
		Text    string `json:"text"`
		Reason  string `json:"reason"`
		Details string `json:"details"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	reason, details, e := contentReportInput(input.Reason, input.Details)
	if e != nil {
		return e
	}
	id := ""
	e = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		report := ContentReport{CompanyID: a.Company.ID, ReporterID: a.User.ID, Kind: input.Kind, Reason: reason, Details: details}
		switch input.Kind {
		case "person":
			if input.UserID == a.User.ID || a.Members[input.UserID].ID == "" {
				return invalid("Choose another company member.")
			}
			report.TargetUserID = input.UserID
		case "ai_answer":
			report.Excerpt = contentExcerpt(input.Text)
			if report.Excerpt == "" {
				return invalid("The AI answer is missing.")
			}
		default:
			return invalid("Choose what you want to report.")
		}
		var e error
		id, e = createContentReport(tx, report)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 201, map[string]any{"ok": true, "id": id})
}

func (s *Server) listContentReports(w http.ResponseWriter, r *http.Request) error {
	a, e := s.access(r)
	if e != nil {
		return e
	}
	if !leadership(a.Member.Role) {
		return denied()
	}
	db := s.db.WithContext(r.Context())
	states := []string{"open"}
	if r.URL.Query().Get("state") == "closed" {
		states = []string{"acted", "dismissed"}
	}
	query := db.Where("company_id=? AND target_user_id<>? AND state IN ?", a.Company.ID, a.User.ID, states)
	if after := r.URL.Query().Get("after"); after != "" {
		var last ContentReport
		if e := db.Where("company_id=? AND id=?", a.Company.ID, after).Limit(1).Find(&last).Error; e != nil {
			return e
		}
		if last.ID == "" {
			return invalid("Open the list again.")
		}
		query = query.Where("created_at<? OR (created_at=? AND id>?)", last.CreatedAt, last.CreatedAt, last.ID)
	}
	var rows []ContentReport
	if e := query.Order("created_at DESC,id").Limit(contentReportPage + 1).Find(&rows).Error; e != nil {
		return e
	}
	next := ""
	if len(rows) > contentReportPage {
		rows = rows[:contentReportPage]
		next = rows[len(rows)-1].ID
	}
	messageIDs := []string{}
	for _, row := range rows {
		if row.MessageID != "" {
			messageIDs = append(messageIDs, row.MessageID)
		}
	}
	var removed []string
	if len(messageIDs) > 0 {
		if e := db.Model(&Message{}).Where("company_id=? AND removed=? AND id IN ?", a.Company.ID, true, messageIDs).Pluck("id", &removed).Error; e != nil {
			return e
		}
	}
	items := make([]ContentReportView, 0, len(rows))
	for _, row := range rows {
		item := ContentReportView{ID: row.ID, Kind: row.Kind, Reason: row.Reason, Details: row.Details, Excerpt: row.Excerpt, State: row.State, Version: row.Version, ReporterName: auditName(a.Users[row.ReporterID]), DecisionNote: row.DecisionNote, DecidedAt: row.DecidedAt, CreatedAt: row.CreatedAt, MessageRemoved: in(row.MessageID, removed...)}
		if target, ok := a.Users[row.TargetUserID]; ok {
			item.TargetUserID, item.TargetName = target.ID, auditName(target)
		}
		if row.DecidedBy != "" {
			item.DecidedByName = auditName(a.Users[row.DecidedBy])
		}
		items = append(items, item)
	}
	return respond(w, 200, map[string]any{"reports": items, "next": next})
}

// decideContentReport closes a report. remove_message also removes the message,
// even in a room that the decider is not in: the report opened it to them.
func (s *Server) decideContentReport(w http.ResponseWriter, r *http.Request) error {
	a, e := s.access(r)
	if e != nil {
		return e
	}
	var input struct {
		ExpectedVersion int64  `json:"expectedVersion"`
		Action          string `json:"action"`
		Note            string `json:"note"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	input.Note = strings.TrimSpace(input.Note)
	if len([]rune(input.Note)) > 1000 {
		return invalid("The note can have at most 1,000 characters.")
	}
	if !in(input.Action, "remove_message", "handled", "dismiss") {
		return invalid("Choose what happens with the report.")
	}
	e = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		if !leadership(a.Member.Role) {
			return denied()
		}
		var report ContentReport
		if e := tx.Where("company_id=? AND id=? AND target_user_id<>?", a.Company.ID, r.PathValue("id"), a.User.ID).Limit(1).Find(&report).Error; e != nil {
			return e
		}
		if report.ID == "" {
			return missing()
		}
		if report.State != "open" || report.Version != input.ExpectedVersion {
			return conflict()
		}
		answer := "Thank you. The report was checked."
		if input.Action == "remove_message" {
			if report.Kind != "message" {
				return invalid("Only a message can be removed.")
			}
			if e := removeReportedMessage(tx, a, report); e != nil {
				return e
			}
			answer = "Thank you. The message was removed."
		}
		state := "acted"
		if input.Action == "dismiss" {
			state = "dismissed"
		}
		result := tx.Model(&ContentReport{}).Where("id=? AND version=? AND state=?", report.ID, report.Version, "open").Updates(map[string]any{"state": state, "version": report.Version + 1, "excerpt": "", "decision_note": input.Note, "decided_by": a.User.ID, "decided_at": time.Now().UTC()})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return conflict()
		}
		if report.ReporterID != a.User.ID && a.activeUser(report.ReporterID) {
			if e := notification(tx, a.Company.ID, "", report.ReporterID, "Your report was checked", answer, contentReportAnswer); e != nil {
				return e
			}
		}
		return audit(tx, a.Company.ID, "", a.User.ID, "content_report_"+state, "Report "+report.ID+" closed.")
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true})
}

func removeReportedMessage(tx *gorm.DB, a *access, report ContentReport) error {
	var room Conversation
	if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND id=?", report.CompanyID, report.ConversationID).Limit(1).Find(&room).Error; e != nil {
		return e
	}
	var m Message
	if e := tx.Where("company_id=? AND conversation_id=? AND id=?", report.CompanyID, report.ConversationID, report.MessageID).Limit(1).Find(&m).Error; e != nil {
		return e
	}
	if room.ID == "" || m.ID == "" || m.Removed {
		return nil // already gone: the report can still be closed
	}
	m.Body, m.Format, m.Removed = "", "", true
	if e := saveMessageRevision(tx, &m, m.MentionIDs); e != nil {
		return e
	}
	return appendCommunicationEvent(tx, &conversationScope{CompanyID: report.CompanyID, UserID: a.User.ID, Conversation: room}, "message_removed", m.ID, m.Sequence)
}
