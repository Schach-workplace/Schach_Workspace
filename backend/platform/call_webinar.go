package platform

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"gorm.io/gorm"
)

// Webinar mode (Connect 2.0 T043.03): a scheduled event on a channel's stage
// with registration, moderated questions and an audience cap.
//
//   - At most one webinar is open per channel. Room owners and moderators (the
//     hosts) create, change, close and cancel it.
//   - Registration is open to people who may join the room's calls, never to
//     guests (T002.02: guests join scheduled meetings only, through the
//     lobby). With registrationRequired, only registered people get a
//     listener seat (webinarAdmission, inside the join transaction).
//   - The stage's audience cap bounds both the registrations and the seats.
//     Each is counted and taken under the room row lock, so concurrent
//     registrations or joins never pass it.
//   - Registration data (who, when, the note) is returned to hosts only.
//     Everyone else learns their own registration and whether it is full. It
//     is not written to the audit log. Withdrawing deletes the row.
//   - A question is visible to its author and the hosts until a host approves
//     it. The audience sees approved and answered questions.
//   - Retention: registrations, questions and the webinar's text are deleted
//     once the event is older than the message retention
//     (RunWebinarRetention); a registration whose person lost access is
//     deleted when seats are counted and by the same job.
const (
	webinarOpen      = "open"
	webinarClosed    = "closed"
	webinarCancelled = "cancelled"

	questionPending   = "pending"
	questionApproved  = "approved"
	questionAnswered  = "answered"
	questionDismissed = "dismissed"

	// maxPendingQuestions bounds one person's unmoderated questions.
	maxPendingQuestions = 5
	maxWebinarListed    = 500
	webinarPurgedTitle  = "Expired webinar"
)

type ConnectWebinar struct {
	ID                   string     `json:"id" gorm:"primaryKey;size:80"`
	CompanyID            string     `json:"-" gorm:"size:80;not null"`
	ConversationID       string     `json:"conversationId" gorm:"size:80;not null"`
	VoiceRoomID          string     `json:"voiceRoomId" gorm:"size:80;not null"`
	Title                string     `json:"title" gorm:"size:120;not null"`
	Description          string     `json:"description" gorm:"size:2000;not null;default:''"`
	StartsAt             time.Time  `json:"startsAt" gorm:"not null"`
	RegistrationRequired bool       `json:"registrationRequired" gorm:"not null"`
	QuestionsOpen        bool       `json:"questionsOpen" gorm:"not null"`
	State                string     `json:"state" gorm:"size:16;not null;default:open;check:connect_webinars_state_check,state IN ('open','closed','cancelled') AND (state = 'open') = (closed_at IS NULL)"`
	ClosedAt             *time.Time `json:"closedAt"`
	ContentPurged        bool       `json:"-" gorm:"not null;default:false"`
	Version              int64      `json:"version" gorm:"not null;default:1"`
	CreatedBy            string     `json:"createdBy" gorm:"size:80;not null"`
	CreatedAt            time.Time  `json:"createdAt" gorm:"not null"`
	UpdatedAt            time.Time  `json:"updatedAt" gorm:"not null"`
}

func (ConnectWebinar) TableName() string { return "connect_webinars" }

type ConnectWebinarRegistration struct {
	WebinarID      string    `json:"-" gorm:"primaryKey;size:80"`
	UserID         string    `json:"userId" gorm:"primaryKey;size:80"`
	CompanyID      string    `json:"-" gorm:"size:80;not null"`
	ConversationID string    `json:"-" gorm:"size:80;not null"`
	Note           string    `json:"note" gorm:"size:500;not null;default:''"`
	MemberEpoch    int64     `json:"-" gorm:"not null;default:0"`
	CreatedAt      time.Time `json:"createdAt" gorm:"not null"`
	UpdatedAt      time.Time `json:"updatedAt" gorm:"not null"`
}

func (ConnectWebinarRegistration) TableName() string { return "connect_webinar_registrations" }

type ConnectWebinarQuestion struct {
	ID             string    `json:"id" gorm:"primaryKey;size:80"`
	WebinarID      string    `json:"-" gorm:"size:80;not null;uniqueIndex:connect_webinar_questions_retry,priority:1"`
	CompanyID      string    `json:"-" gorm:"size:80;not null"`
	ConversationID string    `json:"-" gorm:"size:80;not null"`
	AuthorID       string    `json:"authorId" gorm:"size:80;not null;uniqueIndex:connect_webinar_questions_retry,priority:2"`
	ClientKey      string    `json:"-" gorm:"size:100;not null;uniqueIndex:connect_webinar_questions_retry,priority:3"`
	Body           string    `json:"body" gorm:"size:1000;not null"`
	State          string    `json:"state" gorm:"size:16;not null;default:pending;check:connect_webinar_questions_state_check,state IN ('pending','approved','answered','dismissed')"`
	ModeratedBy    string    `json:"-" gorm:"size:80;not null;default:''"`
	CreatedAt      time.Time `json:"createdAt" gorm:"not null"`
	UpdatedAt      time.Time `json:"updatedAt" gorm:"not null"`
}

func (ConnectWebinarQuestion) TableName() string { return "connect_webinar_questions" }

func webinarEnded() error {
	return &apiError{409, "webinar_closed", "This webinar is closed.", nil}
}
func webinarFull() error {
	return &apiError{409, "webinar_full", "All places for this webinar are taken.", nil}
}

// openWebinar is the channel's open webinar, or nil.
func openWebinar(tx *gorm.DB, a *conversationScope, lock string) (*ConnectWebinar, error) {
	var rows []ConnectWebinar
	if e := lockCommunicationRow(tx, lock).Where("company_id=? AND conversation_id=? AND state=?", a.CompanyID, a.Conversation.ID, webinarOpen).Limit(1).Find(&rows).Error; e != nil || len(rows) == 0 {
		return nil, e
	}
	return &rows[0], nil
}

// requireOpenWebinar is openWebinar for a write: 404 when the channel has
// none, webinar_closed when its latest one is over.
func requireOpenWebinar(tx *gorm.DB, a *conversationScope, lock string) (*ConnectWebinar, error) {
	w, e := openWebinar(tx, a, lock)
	if e != nil || w != nil {
		return w, e
	}
	last, e := latestWebinar(tx, a)
	if e != nil {
		return nil, e
	}
	if last == nil {
		return nil, missing()
	}
	return nil, webinarEnded()
}

// latestWebinar is the open webinar, or else the newest one retention has not
// purged, or nil.
func latestWebinar(tx *gorm.DB, a *conversationScope) (*ConnectWebinar, error) {
	if w, e := openWebinar(tx, a, ""); e != nil || w != nil {
		return w, e
	}
	var rows []ConnectWebinar
	if e := tx.Where("company_id=? AND conversation_id=? AND content_purged=?", a.CompanyID, a.Conversation.ID, false).Order("created_at DESC,id").Limit(1).Find(&rows).Error; e != nil || len(rows) == 0 {
		return nil, e
	}
	return &rows[0], nil
}

// currentRegistrationSQL is the condition on connect_webinar_registrations for
// a registration whose person still has the room access it was made with: the
// membership epoch, or for a reader who never joined a public channel (epoch
// 0) a channel that still shows its history to every reader. Joining carries
// the row to the new membership; leaving, removal and a ban delete it.
const currentRegistrationSQL = "EXISTS (SELECT 1 FROM memberships m WHERE m.company_id=connect_webinar_registrations.company_id AND m.user_id=connect_webinar_registrations.user_id AND m.active=?) AND " +
	"((connect_webinar_registrations.member_epoch=0 AND EXISTS (SELECT 1 FROM conversations rc WHERE rc.company_id=connect_webinar_registrations.company_id AND rc.id=connect_webinar_registrations.conversation_id AND rc.public=? AND rc.history_visibility<>'from_join')) OR EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.company_id=connect_webinar_registrations.company_id AND cm.conversation_id=connect_webinar_registrations.conversation_id AND cm.user_id=connect_webinar_registrations.user_id AND cm.active=? AND cm.epoch=connect_webinar_registrations.member_epoch))"

// carryWebinarRegistration moves a public reader's registration to the
// membership they just took, in the transaction of the join.
func carryWebinarRegistration(tx *gorm.DB, c Conversation, userID string, epoch int64) error {
	return tx.Model(&ConnectWebinarRegistration{}).Where("company_id=? AND conversation_id=? AND user_id=? AND member_epoch=0", c.CompanyID, c.ID, userID).UpdateColumn("member_epoch", epoch).Error
}

// registered: the person holds a registration made under their current
// membership epoch.
func registered(tx *gorm.DB, a *conversationScope, webinarID string) (*ConnectWebinarRegistration, error) {
	var rows []ConnectWebinarRegistration
	if e := tx.Where("webinar_id=? AND user_id=? AND member_epoch=?", webinarID, a.UserID, a.Epoch).Limit(1).Find(&rows).Error; e != nil || len(rows) == 0 {
		return nil, e
	}
	return &rows[0], nil
}

// webinarAdmission is the registration gate of a new listener (admitToStage).
func webinarAdmission(tx *gorm.DB, a *conversationScope, _ CommunicationCall) error {
	w, e := openWebinar(tx, a, "")
	if e != nil || w == nil || !w.RegistrationRequired {
		return e
	}
	mine, e := registered(tx, a, w.ID)
	if e != nil {
		return e
	}
	if mine == nil {
		return &apiError{403, "webinar_registration_required", "Register for this webinar to join it.", nil}
	}
	return nil
}

// stageDefinition is the channel's stage, or an error naming what is missing.
func stageDefinition(tx *gorm.DB, a *conversationScope, lock string) (*CommunicationVoiceRoom, error) {
	room, e := currentVoiceRoom(tx, a, lock)
	if e != nil {
		return nil, e
	}
	if room == nil || !room.Stage || room.State != voiceRoomOpen {
		return nil, &apiError{409, "stage_required", "Turn this channel's voice room into a stage first.", nil}
	}
	return room, nil
}

// closeWebinarLocked ends the channel's open webinar (archive or delete of its
// stage). The caller holds the room row lock.
func closeWebinarLocked(tx *gorm.DB, a *conversationScope, now time.Time) error {
	w, e := openWebinar(tx, a, "UPDATE")
	if e != nil || w == nil {
		return e
	}
	return endWebinar(tx, a, w, webinarCancelled, now)
}

func endWebinar(tx *gorm.DB, a *conversationScope, w *ConnectWebinar, state string, now time.Time) error {
	w.State, w.ClosedAt, w.UpdatedAt = state, &now, now
	w.Version++
	if e := tx.Save(w).Error; e != nil {
		return e
	}
	return connectAudit(tx, a.CompanyID, a.UserID, "webinar:"+w.ID, "connect_webinar_"+state, map[string]any{"state": webinarOpen}, map[string]any{"state": state})
}

func (s *Server) webinarRoutes() {
	const root = "/api/companies/{cid}/conversations/{id}/webinar"
	s.route("GET "+root, s.getWebinar)
	s.route("POST "+root, s.createWebinar)
	s.route("PATCH "+root, s.patchWebinar)
	s.route("POST "+root+"/registration", s.registerWebinar)
	s.route("DELETE "+root+"/registration", s.unregisterWebinar)
	s.route("GET "+root+"/registrations", s.listWebinarRegistrations)
	s.route("GET "+root+"/questions", s.listWebinarQuestions)
	s.route("POST "+root+"/questions", s.askWebinarQuestion)
	s.route("POST "+root+"/questions/{question}", s.moderateWebinarQuestion)
}

// getWebinar shows the channel's webinar to the room's readers (the getHuddle
// rule). A closed one is shown to hosts only.
func (s *Server) getWebinar(w http.ResponseWriter, r *http.Request) error {
	out := map[string]any{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !sessionsVisible(a) {
			return missing()
		}
		host := canManageVoiceRoom(a)
		out["webinar"], out["canManage"], out["registered"], out["full"], out["canRegister"] = nil, host, false, false, false
		webinar, e := latestWebinar(tx, a)
		if e != nil || webinar == nil || (webinar.State != webinarOpen && !host) {
			return e
		}
		out["webinar"] = webinar
		mine, e := registered(tx, a, webinar.ID)
		if e != nil {
			return e
		}
		out["registered"] = mine != nil
		if mine != nil {
			out["registration"] = mine
		}
		var room CommunicationVoiceRoom
		if e := tx.First(&room, "company_id=? AND id=?", a.CompanyID, webinar.VoiceRoomID).Error; e != nil {
			return e
		}
		var count int64
		if e := tx.Model(&ConnectWebinarRegistration{}).Where("webinar_id=?", webinar.ID).Where(currentRegistrationSQL, true, true, true).Count(&count).Error; e != nil {
			return e
		}
		out["full"] = count >= int64(room.AudienceCap)
		out["canRegister"] = webinar.State == webinarOpen && a.can(roomCall)
		if host {
			out["registrations"], out["audienceCap"] = count, room.AudienceCap
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

func webinarText(title, description string) error {
	if !validLine(title, 120, false) || !validText(description, 2000) {
		return invalid("Give the webinar a title (up to 120 characters) and a description of up to 2000 characters.")
	}
	return nil
}

func webinarStart(v time.Time, now time.Time) error {
	if v.IsZero() || v.Before(now.Add(-time.Hour)) || v.After(now.AddDate(1, 0, 0)) {
		return invalid("Choose a start time within the next year.")
	}
	return nil
}

func (s *Server) createWebinar(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Title                string    `json:"title"`
		Description          string    `json:"description"`
		StartsAt             time.Time `json:"startsAt"`
		RegistrationRequired *bool     `json:"registrationRequired"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := time.Now().UTC()
	if e := webinarText(input.Title, input.Description); e != nil {
		return e
	}
	if e := webinarStart(input.StartsAt, now); e != nil {
		return e
	}
	var webinar ConnectWebinar
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !canManageVoiceRoom(a) {
			return denied()
		}
		room, e := stageDefinition(tx, a, "UPDATE")
		if e != nil {
			return e
		}
		if open, e := openWebinar(tx, a, "UPDATE"); e != nil || open != nil {
			if e != nil {
				return e
			}
			return &apiError{409, "webinar_exists", "This channel already has an open webinar.", nil}
		}
		webinar = ConnectWebinar{ID: newID("webinar"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, VoiceRoomID: room.ID, Title: strings.TrimSpace(input.Title), Description: strings.TrimSpace(input.Description),
			StartsAt: input.StartsAt.UTC(), RegistrationRequired: input.RegistrationRequired == nil || *input.RegistrationRequired, QuestionsOpen: true, State: webinarOpen, Version: 1, CreatedBy: a.UserID, CreatedAt: now, UpdatedAt: now}
		if e := tx.Create(&webinar).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "webinar:"+webinar.ID, "connect_webinar_created", nil, map[string]any{"conversationId": a.Conversation.ID, "startsAt": webinar.StartsAt, "registrationRequired": webinar.RegistrationRequired}); e != nil {
			return e
		}
		return appendCallEvent(tx, a, eventCallSessionChanged, "")
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"webinar": webinar})
}

func (s *Server) patchWebinar(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedVersion      int64      `json:"expectedVersion"`
		Title                *string    `json:"title"`
		Description          *string    `json:"description"`
		StartsAt             *time.Time `json:"startsAt"`
		RegistrationRequired *bool      `json:"registrationRequired"`
		QuestionsOpen        *bool      `json:"questionsOpen"`
		State                string     `json:"state"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !in(input.State, "", webinarClosed, webinarCancelled) {
		return invalid("A webinar can be closed or cancelled.")
	}
	var webinar *ConnectWebinar
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !canManageVoiceRoom(a) {
			return denied()
		}
		var e error
		if webinar, e = requireOpenWebinar(tx, a, "UPDATE"); e != nil {
			return e
		}
		if webinar.Version != input.ExpectedVersion {
			return conflict()
		}
		now := time.Now().UTC()
		before := map[string]any{"startsAt": webinar.StartsAt, "registrationRequired": webinar.RegistrationRequired, "questionsOpen": webinar.QuestionsOpen}
		if input.Title != nil {
			webinar.Title = strings.TrimSpace(*input.Title)
		}
		if input.Description != nil {
			webinar.Description = strings.TrimSpace(*input.Description)
		}
		if e := webinarText(webinar.Title, webinar.Description); e != nil {
			return e
		}
		if input.StartsAt != nil {
			if e := webinarStart(*input.StartsAt, now); e != nil {
				return e
			}
			webinar.StartsAt = input.StartsAt.UTC()
		}
		if input.RegistrationRequired != nil {
			webinar.RegistrationRequired = *input.RegistrationRequired
		}
		if input.QuestionsOpen != nil {
			webinar.QuestionsOpen = *input.QuestionsOpen
		}
		if input.State != "" {
			e = endWebinar(tx, a, webinar, input.State, now)
		} else {
			webinar.Version++
			webinar.UpdatedAt = now
			if e = tx.Save(webinar).Error; e == nil {
				e = connectAudit(tx, a.CompanyID, a.UserID, "webinar:"+webinar.ID, "connect_webinar_updated", before, map[string]any{"startsAt": webinar.StartsAt, "registrationRequired": webinar.RegistrationRequired, "questionsOpen": webinar.QuestionsOpen})
			}
		}
		if e != nil {
			return e
		}
		return appendCallEvent(tx, a, eventCallSessionChanged, "")
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"webinar": webinar})
}

// --- Registration ----------------------------------------------------------------

func (s *Server) registerWebinar(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		Note string `json:"note"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !validText(input.Note, 500) {
		return invalid("Keep the note to 500 characters.")
	}
	release, e := s.enterCallRoom(w, r, r.PathValue("cid"), r.PathValue("id"), false)
	if e != nil {
		return e
	}
	defer release()
	var row ConnectWebinarRegistration
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		webinar, e := requireOpenWebinar(tx, a, "UPDATE")
		if e != nil {
			return e
		}
		now := time.Now().UTC()
		// A registration from before the person lost and regained access, and
		// those of people who lost it, hold no place.
		if e := tx.Where("webinar_id=? AND NOT ("+currentRegistrationSQL+")", webinar.ID, true, true, true).Delete(&ConnectWebinarRegistration{}).Error; e != nil {
			return e
		}
		mine, e := registered(tx, a, webinar.ID)
		if e != nil {
			return e
		}
		note := strings.TrimSpace(input.Note)
		if mine != nil {
			mine.Note, mine.UpdatedAt = note, now
			row = *mine
			return tx.Save(&row).Error
		}
		var room CommunicationVoiceRoom
		if e := tx.First(&room, "company_id=? AND id=?", a.CompanyID, webinar.VoiceRoomID).Error; e != nil {
			return e
		}
		var count int64
		// Their own row, whatever epoch it names, is replaced below.
		if e := tx.Model(&ConnectWebinarRegistration{}).Where("webinar_id=? AND user_id<>?", webinar.ID, a.UserID).Count(&count).Error; e != nil {
			return e
		}
		if count >= int64(room.AudienceCap) {
			return webinarFull()
		}
		row = ConnectWebinarRegistration{WebinarID: webinar.ID, UserID: a.UserID, CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, Note: note, MemberEpoch: a.Epoch, CreatedAt: now, UpdatedAt: now}
		return tx.Save(&row).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"registered": true, "registration": row})
}

// unregisterWebinar deletes the caller's registration. A listener who is in
// the stage already keeps their seat until they leave.
func (s *Server) unregisterWebinar(w http.ResponseWriter, r *http.Request) error {
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !sessionsVisible(a) {
			return missing()
		}
		webinar, e := requireOpenWebinar(tx, a, "UPDATE")
		if e != nil {
			return e
		}
		return tx.Where("webinar_id=? AND user_id=?", webinar.ID, a.UserID).Delete(&ConnectWebinarRegistration{}).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"registered": false})
}

// listWebinarRegistrations is for hosts only.
func (s *Server) listWebinarRegistrations(w http.ResponseWriter, r *http.Request) error {
	rows := []ConnectWebinarRegistration{}
	after := r.URL.Query().Get("after")
	if len(after) > 80 {
		return invalid("Use the last user id of the previous page.")
	}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !sessionsVisible(a) {
			return missing()
		}
		if !canManageVoiceRoom(a) {
			return denied()
		}
		webinar, e := latestWebinar(tx, a)
		if e != nil {
			return e
		}
		if webinar == nil {
			return missing()
		}
		return tx.Where("webinar_id=? AND user_id>?", webinar.ID, after).Where(currentRegistrationSQL, true, true, true).Order("user_id").Limit(maxWebinarListed).Find(&rows).Error
	})
	if e != nil {
		return e
	}
	next := ""
	if len(rows) == maxWebinarListed {
		next = rows[len(rows)-1].UserID
	}
	return respond(w, 200, map[string]any{"registrations": rows, "next": next})
}

// --- Questions -------------------------------------------------------------------

// listWebinarQuestions: hosts see every question; everyone else sees the
// approved and answered ones and their own.
func (s *Server) listWebinarQuestions(w http.ResponseWriter, r *http.Request) error {
	rows := []ConnectWebinarQuestion{}
	host := false
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !sessionsVisible(a) {
			return missing()
		}
		host = canManageVoiceRoom(a)
		webinar, e := latestWebinar(tx, a)
		if e != nil {
			return e
		}
		if webinar == nil || (webinar.State != webinarOpen && !host) {
			return missing()
		}
		q := tx.Where("webinar_id=?", webinar.ID)
		if !host {
			q = q.Where("state IN ? OR author_id=?", []string{questionApproved, questionAnswered}, a.UserID)
		}
		return q.Order("created_at DESC,id").Limit(maxWebinarListed).Find(&rows).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"questions": rows, "canModerate": host})
}

func (s *Server) askWebinarQuestion(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ClientKey string `json:"clientKey"`
		Body      string `json:"body"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	body := strings.TrimSpace(input.Body)
	if body == "" || !validText(input.Body, 1000) || !clean(input.ClientKey, 100) {
		return invalid("Write a question of up to 1000 characters.")
	}
	release, e := s.enterCallRoom(w, r, r.PathValue("cid"), r.PathValue("id"), false)
	if e != nil {
		return e
	}
	defer release()
	var row ConnectWebinarQuestion
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		webinar, e := requireOpenWebinar(tx, a, "")
		if e != nil {
			return e
		}
		e = tx.First(&row, "webinar_id=? AND author_id=? AND client_key=?", webinar.ID, a.UserID, input.ClientKey).Error
		if e == nil {
			if row.Body != body {
				return conflict()
			}
			return nil
		}
		if !errors.Is(e, gorm.ErrRecordNotFound) {
			return e
		}
		if !webinar.QuestionsOpen {
			return &apiError{409, "questions_closed", "Questions are closed for this webinar.", nil}
		}
		if !canManageVoiceRoom(a) {
			if e := webinarAdmission(tx, a, CommunicationCall{}); e != nil {
				return e
			}
		}
		var pending int64
		if e := tx.Model(&ConnectWebinarQuestion{}).Where("webinar_id=? AND author_id=? AND state=?", webinar.ID, a.UserID, questionPending).Count(&pending).Error; e != nil {
			return e
		}
		if pending >= maxPendingQuestions {
			return &apiError{429, "question_limit", "Wait until the hosts have looked at your earlier questions.", nil}
		}
		now := time.Now().UTC()
		row = ConnectWebinarQuestion{ID: newID("question"), WebinarID: webinar.ID, CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, AuthorID: a.UserID, ClientKey: input.ClientKey, Body: body, State: questionPending, CreatedAt: now, UpdatedAt: now}
		if e := tx.Create(&row).Error; e != nil {
			return e
		}
		return wakeStage(tx, a, "", a.UserID)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"question": row})
}

func (s *Server) moderateWebinarQuestion(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		State string `json:"state"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !in(input.State, questionApproved, questionAnswered, questionDismissed) {
		return invalid("Approve, answer or dismiss the question.")
	}
	var row ConnectWebinarQuestion
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !canManageVoiceRoom(a) {
			return denied()
		}
		webinar, e := requireOpenWebinar(tx, a, "")
		if e != nil {
			return e
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&row, "id=? AND webinar_id=? AND company_id=?", r.PathValue("question"), webinar.ID, a.CompanyID).Error; e != nil {
			return missing()
		}
		if row.State == input.State {
			return nil
		}
		before := row.State
		row.State, row.ModeratedBy, row.UpdatedAt = input.State, a.UserID, time.Now().UTC()
		if e := tx.Save(&row).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "webinar:"+webinar.ID, "connect_webinar_question_moderated", map[string]any{"questionId": row.ID, "state": before}, map[string]any{"questionId": row.ID, "state": row.State}); e != nil {
			return e
		}
		return wakeStage(tx, a, "", row.AuthorID)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"question": row})
}

// --- Retention -------------------------------------------------------------------

// RunWebinarRetention deletes the registrations, questions and text of
// webinars that ended (or should have started, when nobody closed them) longer
// ago than the message retention, and the registrations of people who lost
// access. Settled provider permission rows older than a day go too (after the
// T039 merge its own prune does that).
func (s *Server) RunWebinarRetention(ctx context.Context, now time.Time) (int, error) {
	now = now.UTC()
	db := s.db.WithContext(ctx)
	if e := db.Where("done=? AND updated_at<?", true, now.AddDate(0, 0, -1)).Delete(&ConnectMeetingProviderOp{}).Error; e != nil {
		return 0, e
	}
	if e := db.Where("NOT ("+currentRegistrationSQL+")", true, true, true).Delete(&ConnectWebinarRegistration{}).Error; e != nil {
		return 0, e
	}
	cutoff := now.AddDate(0, 0, -s.opts.MessageRetentionDays)
	due := []ConnectWebinar{}
	if e := db.Where("content_purged=? AND COALESCE(closed_at,starts_at)<?", false, cutoff).Order("id").Limit(100).Find(&due).Error; e != nil {
		return 0, e
	}
	count := 0
	for _, row := range due {
		e := db.Transaction(func(tx *gorm.DB) error {
			// The room lock orders this with registrations and questions.
			var c Conversation
			if e := lockCommunicationRow(tx, "UPDATE").First(&c, "company_id=? AND id=?", row.CompanyID, row.ConversationID).Error; e != nil {
				return e
			}
			var w ConnectWebinar
			if e := lockCommunicationRow(tx, "UPDATE").First(&w, "id=?", row.ID).Error; e != nil {
				return e
			}
			end := w.StartsAt
			if w.ClosedAt != nil {
				end = *w.ClosedAt
			}
			if w.ContentPurged || !end.Before(cutoff) {
				return nil // rescheduled meanwhile
			}
			for _, model := range []any{&ConnectWebinarRegistration{}, &ConnectWebinarQuestion{}} {
				if e := tx.Where("webinar_id=?", w.ID).Delete(model).Error; e != nil {
					return e
				}
			}
			if w.State == webinarOpen {
				w.State, w.ClosedAt = webinarClosed, &now
			}
			w.Title, w.Description, w.ContentPurged, w.UpdatedAt = webinarPurgedTitle, "", true, now
			w.Version++
			count++
			return tx.Save(&w).Error
		})
		if e != nil {
			return count, e
		}
	}
	return count, nil
}
