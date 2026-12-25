package platform

import (
	"errors"
	"net/http"
	"time"

	"gorm.io/gorm"
)

// A guest's request to enter: the company the guest typed, a few reminders to
// the host while waiting, one more request after a refusal, and the host's
// undo right after a "no".
//
// A second refusal is final for this guest and this link. The guest is known
// by its own session cookie only, so a blocked guest who gets a new link from
// the organizer can ask again.

const (
	maxGuestCompany = 80
	// guestMaxRequests: the first request and one more.
	guestMaxRequests  = 2
	guestMaxReminders = 3
	guestReminderGap  = 2 * time.Minute
	// guestEndedWindow is how long an ended guest can read why it ended, and
	// ask again.
	guestEndedWindow = time.Hour
	guestUndoWindow  = 30 * time.Second
	// Calls per client address and attemptWindow, for each kind of call. Many
	// guests can sit behind one address.
	guestCallAddressLimit = 600
)

type ConnectMeetingGuestRequest struct {
	GuestID     string     `gorm:"primaryKey;size:80"`
	CompanyID   string     `gorm:"size:80;not null"`
	CompanyName string     `gorm:"size:80;not null;default:''"`
	Requests    int        `gorm:"type:integer;not null;default:1"`
	RequestedAt time.Time  `gorm:"not null"`
	Reminders   int        `gorm:"type:integer;not null;default:0"`
	RemindedAt  *time.Time `gorm:""`
}

func (ConnectMeetingGuestRequest) TableName() string { return "connect_meeting_guest_requests" }

func guestBlockedError() error {
	return &apiError{403, "guest_blocked", "The host did not let you in. You cannot ask again with this link.", nil}
}

// firstGuestRequest is the request of a guest from before the table existed.
func firstGuestRequest(g ConnectMeetingGuest) ConnectMeetingGuestRequest {
	return ConnectMeetingGuestRequest{GuestID: g.ID, CompanyID: g.CompanyID, Requests: 1, RequestedAt: g.CreatedAt}
}

func loadGuestRequest(tx *gorm.DB, g ConnectMeetingGuest) (ConnectMeetingGuestRequest, error) {
	var q ConnectMeetingGuestRequest
	if e := tx.Where("company_id=? AND guest_id=?", g.CompanyID, g.ID).Limit(1).Find(&q).Error; e != nil {
		return q, e
	}
	if q.GuestID == "" {
		return firstGuestRequest(g), nil
	}
	return q, nil
}

// loadGuestRequests reads the requests of many guests of one company at once.
func loadGuestRequests(tx *gorm.DB, companyID string, guests []ConnectMeetingGuest) (map[string]ConnectMeetingGuestRequest, error) {
	out := map[string]ConnectMeetingGuestRequest{}
	if len(guests) == 0 {
		return out, nil
	}
	ids := make([]string, 0, len(guests))
	for _, g := range guests {
		ids = append(ids, g.ID)
		out[g.ID] = firstGuestRequest(g)
	}
	var rows []ConnectMeetingGuestRequest
	if e := tx.Where("company_id=? AND guest_id IN ?", companyID, ids).Find(&rows).Error; e != nil {
		return nil, e
	}
	for _, q := range rows {
		out[q.GuestID] = q
	}
	return out, nil
}

// guestCompanyName hides the company of a guest whose name retention removed.
func guestCompanyName(g ConnectMeetingGuest, q ConnectMeetingGuestRequest) string {
	if g.DisplayName == "" {
		return ""
	}
	return q.CompanyName
}

func (v meetingGuestView) withRequest(g ConnectMeetingGuest, q ConnectMeetingGuestRequest) meetingGuestView {
	asked := q.RequestedAt
	v.Company, v.Requests, v.RequestedAt = guestCompanyName(g, q), q.Requests, &asked
	return v
}

// loadMeetingGuestView is viewMeetingGuest with the guest's request.
func loadMeetingGuestView(tx *gorm.DB, g ConnectMeetingGuest) (meetingGuestView, error) {
	q, e := loadGuestRequest(tx, g)
	return viewMeetingGuest(g, "").withRequest(g, q), e
}

// guestLobbyFull: the occurrence holds as many waiting and admitted guests as
// it may. The caller of a write holds the occurrence row.
func guestLobbyFull(tx *gorm.DB, companyID, occurrenceID string) (bool, error) {
	var live int64
	e := tx.Model(&ConnectMeetingGuest{}).Where("company_id=? AND occurrence_id=? AND state IN ?", companyID, occurrenceID, []string{guestWaiting, guestAdmitted}).Count(&live).Error
	return live >= maxGuestsPerOccurrence, e
}

func guestLobbyFullError() error {
	return &apiError{409, "lobby_full", "This meeting has no room for more guests.", nil}
}

// turnedAway: the host refused this guest or took it out of the meeting.
func turnedAway(g ConnectMeetingGuest) bool {
	return g.State == guestRemoved && in(g.EndReason, "denied", "removed")
}

// countRefusedGuestRequests: how often the browser that redeems link again
// already asked through it and was refused. The old guest gets a new version,
// so the host cannot undo that refusal once the new request exists.
func countRefusedGuestRequests(tx *gorm.DB, sessionHash, linkID string) (int, error) {
	var old ConnectMeetingGuest
	if e := lockCommunicationRow(tx, "UPDATE").Where("session_hash=?", sessionHash).Limit(1).Find(&old).Error; e != nil {
		return 0, e
	}
	if old.ID == "" || old.LinkID != linkID {
		return 0, nil
	}
	q, e := loadGuestRequest(tx, old)
	if e != nil {
		return 0, e
	}
	if !turnedAway(old) {
		return q.Requests - 1, nil // the last request was not refused
	}
	if q.Requests >= guestMaxRequests {
		return q.Requests, guestBlockedError()
	}
	return q.Requests, tx.Model(&ConnectMeetingGuest{}).Where("id=?", old.ID).Update("version", old.Version+1).Error
}

// guestAskAgainRefusal: why a guest that ended may not ask again (nil when it
// may). A locked or full meeting is not a reason: it can change.
func guestAskAgainRefusal(tx *gorm.DB, gc *guestContext, q ConnectMeetingGuestRequest, now time.Time) error {
	g := gc.Guest
	if !turnedAway(g) || g.EndedAt == nil || now.Sub(*g.EndedAt) > guestEndedWindow || gc.Link.RevokedAt != nil {
		return guestSessionEnded()
	}
	policy, e := companyPolicy(tx, g.CompanyID)
	if e != nil {
		return e
	}
	if !now.Before(linkExpiry(policy, gc.Link, gc.Occurrence)) {
		return guestSessionEnded()
	}
	denial, e := occurrenceDenial(tx, gc.Meeting, gc.Occurrence, now)
	if e != nil {
		return e
	}
	if denial != "" {
		return guestSessionEnded()
	}
	if q.Requests >= guestMaxRequests {
		return guestBlockedError()
	}
	return nil
}

// guestBackToWaiting moves a refused guest, locked by the caller, back into
// the lobby. Its old call grants stay ended.
func guestBackToWaiting(tx *gorm.DB, g *ConnectMeetingGuest, now time.Time) error {
	res := tx.Model(&ConnectMeetingGuest{}).Where("id=? AND version=? AND state=?", g.ID, g.Version, guestRemoved).Updates(map[string]any{
		"state": guestWaiting, "end_reason": "", "ended_by": "", "ended_at": nil, "admitted_by": "", "admitted_at": nil, "checked_at": now, "version": g.Version + 1})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return conflict()
	}
	g.State, g.EndReason, g.EndedBy, g.EndedAt, g.AdmittedBy, g.AdmittedAt, g.Version = guestWaiting, "", "", nil, "", nil, g.Version+1
	return nil
}

// --- Why it ended ------------------------------------------------------------

type guestEndedView struct {
	Reason      string `json:"reason"`
	CanAskAgain bool   `json:"canAskAgain"`
	Blocked     bool   `json:"blocked"`
}

// guestEndedReason is what a guest may know about its own ending. A guest who
// left, or who opened the link again, gets no reason.
func guestEndedReason(g ConnectMeetingGuest) string {
	if g.State != guestRemoved {
		return ""
	}
	switch g.EndReason {
	case "denied":
		return "rejected"
	case "removed":
		return "removed"
	case "link_revoked":
		return "link_stopped"
	case "meeting_ended":
		return "meeting_ended"
	case "meeting_cancelled", "occurrence_cancelled", "occurrence_removed":
		return "meeting_cancelled"
	case "host_unavailable", "guests_off":
		return "unavailable"
	}
	return ""
}

// loadGuestEnded reads why the guest who holds this session has no access any
// more. It is nil for an unknown session, a guest without a reason and an
// ending longer ago than guestEndedWindow.
func (s *Server) loadGuestEnded(r *http.Request) (*guestEndedView, error) {
	hash, e := guestSessionHash(r)
	if e != nil {
		return nil, nil
	}
	now := time.Now().UTC()
	var out *guestEndedView
	e = s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		var g ConnectMeetingGuest
		if e := tx.Where("session_hash=?", hash).Limit(1).Find(&g).Error; e != nil {
			return e
		}
		reason := guestEndedReason(g)
		if reason == "" || g.EndedAt == nil || now.Sub(*g.EndedAt) > guestEndedWindow {
			return nil
		}
		gc, e := loadGuestContext(tx, g)
		if e != nil {
			return e
		}
		q, e := loadGuestRequest(tx, g)
		if e != nil {
			return e
		}
		refusal := guestAskAgainRefusal(tx, gc, q, now)
		var refused *apiError
		if refusal != nil && !errors.As(refusal, &refused) {
			return refusal
		}
		out = &guestEndedView{Reason: reason, CanAskAgain: refusal == nil, Blocked: refused != nil && refused.Code == "guest_blocked"}
		return nil
	})
	return out, e
}

// answerEndedGuest writes a guest_session_ended refusal, with the reason in an
// extra field when the guest may know it. The error itself stays as it was.
func (s *Server) answerEndedGuest(w http.ResponseWriter, r *http.Request, refusal error) error {
	var refused *apiError
	if !errors.As(refusal, &refused) || refused.Code != "guest_session_ended" {
		return refusal
	}
	ended, e := s.loadGuestEnded(r)
	if e != nil {
		return e
	}
	if ended == nil {
		return refusal
	}
	return respond(w, refused.Status, map[string]any{"error": map[string]any{"code": refused.Code, "message": refused.Message}, "ended": ended})
}

// --- Remind the host ---------------------------------------------------------

type guestReminderView struct {
	Left   int       `json:"left"`
	NextAt time.Time `json:"nextAt"`
}

func guestReminder(q ConnectMeetingGuestRequest) guestReminderView {
	last := q.RequestedAt
	if q.RemindedAt != nil && q.RemindedAt.After(last) {
		last = *q.RemindedAt
	}
	return guestReminderView{Left: max(guestMaxReminders-q.Reminders, 0), NextAt: last.Add(guestReminderGap)}
}

// remindMeetingHost: POST /api/meeting-guest/remind {}. A waiting guest tells
// the host once more that it waits. The old notice is replaced, so the host
// never has two for one guest.
func (s *Server) remindMeetingHost(w http.ResponseWriter, r *http.Request) error {
	var input struct{}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !s.guestCalls.take("remind:" + s.clientAddress(r)) {
		return tooManyAttempts()
	}
	now := time.Now().UTC()
	var view guestSessionView
	e := s.withMeetingGuestWrite(r, func(tx *gorm.DB, gc *guestContext) error {
		g := gc.Guest
		if g.State != guestWaiting {
			return &apiError{409, "guest_not_waiting", "You are already in the meeting.", nil}
		}
		q, e := loadGuestRequest(tx, g)
		if e != nil {
			return e
		}
		reminder := guestReminder(q)
		if reminder.Left < 1 {
			return &apiError{429, "remind_limit", "You reminded the host three times. Please wait.", nil}
		}
		if now.Before(reminder.NextAt) {
			return &apiError{429, "remind_too_soon", "You can remind the host again in a moment.", nil}
		}
		q.Reminders, q.RemindedAt = q.Reminders+1, &now
		if e := tx.Save(&q).Error; e != nil {
			return e
		}
		var room Conversation
		if e := tx.First(&room, "company_id=? AND id=?", g.CompanyID, g.ConversationID).Error; e != nil {
			return e
		}
		if e := deleteLobbyNotices(tx, g.CompanyID, g.ID); e != nil {
			return e
		}
		if e := appendLobbyNotice(tx, &conversationScope{CompanyID: g.CompanyID, Conversation: room}, gc.Meeting, gc.Occurrence, lobbyGuest, g.ID, g.Version, now); e != nil {
			return e
		}
		if e := connectAudit(tx, g.CompanyID, g.ID, "meeting:"+g.MeetingID, "connect_meeting_guest_reminded", nil, map[string]any{"guestId": g.ID, "occurrenceId": g.OccurrenceID, "reminders": q.Reminders}); e != nil {
			return e
		}
		view, e = loadGuestSessionView(tx, gc)
		return e
	})
	if e != nil {
		return s.answerEndedGuest(w, r, e)
	}
	return respond(w, 200, view)
}

// --- Ask again ---------------------------------------------------------------

// askAgainAsGuest: POST /api/meeting-guest/ask-again {}. A guest the host
// refused or took out asks once more with the same session. It takes no use of
// the link. Sending it twice answers with the request that already waits.
func (s *Server) askAgainAsGuest(w http.ResponseWriter, r *http.Request) error {
	var input struct{}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !s.guestCalls.take("ask-again:" + s.clientAddress(r)) {
		return tooManyAttempts()
	}
	hash, e := guestSessionHash(r)
	if e != nil {
		return e
	}
	now := time.Now().UTC()
	e = s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		var g ConnectMeetingGuest
		if e := tx.Where("session_hash=?", hash).Limit(1).Find(&g).Error; e != nil {
			return e
		}
		if g.ID == "" {
			return guestSessionEnded()
		}
		noteRequestGuest(r.Context(), g.CompanyID, g.ID)
		if isLiveGuest(g) {
			return nil
		}
		// The lock order of a redemption: company reference, room,
		// occurrence, link, guest.
		if e := lockCompanyReference(tx, g.CompanyID); e != nil {
			return e
		}
		var room Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&room, "company_id=? AND id=?", g.CompanyID, g.ConversationID).Error; e != nil {
			return e
		}
		var o ConnectMeetingOccurrence
		if e := lockCommunicationRow(tx, "UPDATE").First(&o, "company_id=? AND id=?", g.CompanyID, g.OccurrenceID).Error; e != nil {
			return e
		}
		var link ConnectMeetingGuestLink
		if e := lockCommunicationRow(tx, "UPDATE").First(&link, "company_id=? AND id=?", g.CompanyID, g.LinkID).Error; e != nil {
			return e
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&g, "id=? AND session_hash=?", g.ID, hash).Error; e != nil {
			return e
		}
		if isLiveGuest(g) {
			return nil
		}
		gc, e := loadGuestContext(tx, g)
		if e != nil {
			return e
		}
		q, e := loadGuestRequest(tx, g)
		if e != nil {
			return e
		}
		if e := guestAskAgainRefusal(tx, gc, q, now); e != nil {
			return e
		}
		lobby, e := loadMeetingLobby(tx, gc.Meeting, gc.Occurrence)
		if e != nil {
			return e
		}
		if lobby.Locked {
			return meetingLockedError()
		}
		if full, e := guestLobbyFull(tx, g.CompanyID, g.OccurrenceID); e != nil {
			return e
		} else if full {
			return guestLobbyFullError()
		}
		before := g.EndReason
		if e := guestBackToWaiting(tx, &g, now); e != nil {
			return e
		}
		q.Requests, q.RequestedAt, q.Reminders, q.RemindedAt = q.Requests+1, now, 0, nil
		if e := tx.Save(&q).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, g.CompanyID, g.ID, "meeting:"+g.MeetingID, "connect_meeting_guest_asked_again", map[string]any{"guestId": g.ID, "state": guestRemoved, "reason": before}, map[string]any{"guestId": g.ID, "state": guestWaiting, "occurrenceId": g.OccurrenceID, "requests": q.Requests}); e != nil {
			return e
		}
		return appendLobbyNotice(tx, &conversationScope{CompanyID: g.CompanyID, Conversation: room}, gc.Meeting, gc.Occurrence, lobbyGuest, g.ID, g.Version, now)
	})
	if e != nil {
		return s.answerEndedGuest(w, r, e)
	}
	return s.guestSession(w, r)
}

// --- The host's undo ---------------------------------------------------------

// undoMeetingGuest: POST /meetings/{mid}/guests/{gid}/undo {expectedVersion}.
// A moderator of the occurrence takes back a "no" to a waiting guest, within
// guestUndoWindow. The guest waits again; its count of requests stays.
func (s *Server) undoMeetingGuest(w http.ResponseWriter, r *http.Request) error {
	m, e := s.meetingScope(r)
	if e != nil {
		return e
	}
	var input struct {
		ExpectedVersion int64 `json:"expectedVersion"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := s.meetingNow()
	var out meetingGuestView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, e := lockMeeting(tx, a, m.ID)
		if e != nil {
			return e
		}
		if a.previewOnly() || !a.can(roomCall) {
			return denied()
		}
		subject, occurrenceID, e := findLobbySubject(tx, a, current.ID, r.PathValue("gid"))
		if e != nil {
			return e
		}
		if subject.Kind != lobbyGuest {
			return missing()
		}
		var o ConnectMeetingOccurrence
		if e := lockCommunicationRow(tx, "UPDATE").First(&o, "company_id=? AND meeting_id=? AND id=?", a.CompanyID, current.ID, occurrenceID).Error; e != nil {
			return e
		}
		role, e := meetingRoleInOccurrence(tx, a, current, o)
		if e != nil {
			return e
		}
		if !moderatorRole(role) {
			return denied()
		}
		g := subject.Guest
		if e := lockCommunicationRow(tx, "UPDATE").First(&g, "id=?", g.ID).Error; e != nil {
			return e
		}
		if input.ExpectedVersion != g.Version {
			return conflict()
		}
		if g.State != guestRemoved || g.EndReason != "denied" || g.EndedAt == nil || now.Sub(*g.EndedAt) > guestUndoWindow {
			return &apiError{409, "guest_undo_expired", "This can no longer be undone. The guest can ask again.", nil}
		}
		if full, e := guestLobbyFull(tx, a.CompanyID, o.ID); e != nil {
			return e
		} else if full {
			return guestLobbyFullError()
		}
		if e := guestBackToWaiting(tx, &g, now); e != nil {
			return e
		}
		gc, e := loadGuestContext(tx, g)
		if e != nil {
			return e
		}
		if denial, e := guestDenial(tx, gc, now); e != nil {
			return e
		} else if denial != "" {
			return &apiError{409, "guest_session_ended", "This guest's access has ended.", nil}
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "meeting:"+current.ID, "connect_meeting_guest_refusal_undone", map[string]any{"guestId": g.ID, "state": guestRemoved, "reason": "denied"}, map[string]any{"guestId": g.ID, "state": guestWaiting, "occurrenceId": o.ID}); e != nil {
			return e
		}
		if out, e = loadMeetingGuestView(tx, g); e != nil {
			return e
		}
		return appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"guest": out})
}
