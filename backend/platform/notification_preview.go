package platform

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"gorm.io/gorm"
)

// The names and words of one alert (D-NOTIF-02). An alert goes through Google
// or Apple with ids, numbers and fixed copy only. The phone then asks this
// server, with the session of the person, for what the alert is about. Every
// answer checks the person again, and only an alert that is still true has one:
// the message is unread and not removed, the meeting still takes place, the
// guest still waits, the task still waits. Everything else is the same 404.

// previewTextMax bounds the words of a message, in characters.
const previewTextMax = 300

// The buttons of an alert. The phone shows only those in actions; opening the
// alert itself is always possible.
const (
	alertActionReply    = "reply"
	alertActionMarkRead = "mark_read"
	alertActionJoin     = "join"
	alertActionDetails  = "details"
	alertActionApprove  = "approve"
	alertActionReject   = "reject"
	alertActionCallBack = "call_back"
	alertActionMessage  = "message"
	alertActionOpenChat = "open_chat"
	alertActionClear    = "clear"
	alertActionOpen     = "open"
)

type alertPreview struct {
	CompanyID string `json:"companyId"`
	EventID   string `json:"eventId"`
	// Type is the class of the alert, as in the alert itself (alertType).
	Type string `json:"type"`
	Kind string `json:"kind"`
	// General is the text without any name, for a locked phone that hides them.
	General string `json:"general"`
	Title   string `json:"title"`
	// Text may use the grammar of a message, named by Format (T021).
	Text   string `json:"text,omitempty"`
	Format string `json:"format,omitempty"`
	Detail string `json:"detail,omitempty"`
	// At is when it happened. StartAt and EndAt are the times of a meeting.
	At      string     `json:"at,omitempty"`
	StartAt *time.Time `json:"startAt,omitempty"`
	EndAt   *time.Time `json:"endAt,omitempty"`
	// Count is the number of unread messages of the chat.
	Count int `json:"count,omitempty"`
	// ShowDetails: this phone may show the names and words while it is locked.
	ShowDetails bool     `json:"showDetails"`
	Actions     []string `json:"actions"`

	ConversationID   string `json:"conversationId,omitempty"`
	ConversationName string `json:"conversationName,omitempty"`
	Group            bool   `json:"group,omitempty"`
	MessageID        string `json:"messageId,omitempty"`
	ThreadRootID     string `json:"threadRootId,omitempty"`
	// The person who wrote, called or invited. Empty when a workflow wrote.
	PersonID   string `json:"personId,omitempty"`
	PersonName string `json:"personName,omitempty"`
	Automated  bool   `json:"automated,omitempty"`

	CallID   string `json:"callId,omitempty"`
	CallKind string `json:"callKind,omitempty"`

	MeetingID    string `json:"meetingId,omitempty"`
	OccurrenceID string `json:"occurrenceId,omitempty"`
	// Who waits to join: the entry and its version are what the approve and the
	// reject route of the lobby take.
	WaitingName    string `json:"waitingName,omitempty"`
	WaitingGuest   bool   `json:"waitingGuest,omitempty"`
	WaitingID      string `json:"waitingId,omitempty"`
	WaitingVersion int64  `json:"waitingVersion,omitempty"`

	workAlertIDs
}

// workAlertIDs say what an alert about work opens: an item of the Inbox
// (attentionId) or an update (notificationId), and its record.
type workAlertIDs struct {
	AttentionID       string `json:"attentionId,omitempty"`
	NotificationID    string `json:"notificationId,omitempty"`
	SourceKind        string `json:"sourceKind,omitempty"`
	SourceID          string `json:"sourceId,omitempty"`
	TaskID            string `json:"taskId,omitempty"`
	ExpenseID         string `json:"expenseId,omitempty"`
	KnowledgeID       string `json:"knowledgeId,omitempty"`
	DevelopmentPlanID string `json:"developmentPlanId,omitempty"`
	Link              string `json:"link,omitempty"`
}

func itemAlertIDs(v AttentionView) workAlertIDs {
	out := workAlertIDs{AttentionID: v.ID, SourceKind: v.SourceKind, SourceID: v.SourceID, Link: v.Link}
	switch v.SourceKind {
	case "task":
		out.TaskID = v.SourceID
	case "expense":
		out.ExpenseID = v.SourceID
	}
	return out
}

func noticeAlertIDs(n Notification) workAlertIDs {
	return workAlertIDs{NotificationID: n.ID, TaskID: n.TaskID, ExpenseID: n.ExpenseID, KnowledgeID: n.KnowledgeID, DevelopmentPlanID: n.DevelopmentPlanID}
}

func (p *alertPreview) describe(kind string) {
	p.Kind, p.Type = kind, alertType(PushHint{alertKind: kind, AttentionID: p.AttentionID + p.NotificationID})
	p.General = generalAlertTitle(kind, p.Count)
	if p.Title == "" {
		p.Title = p.General
	}
}

// previewText is a message as the phone may show it: no hidden characters and
// not the whole of a long text.
func previewText(format, body string) string {
	return truncateRunes(strings.TrimSpace(messageSearchSource(format, body)), previewTextMax)
}

// deviceShowsDetails reads "Show details on the lock screen" of the phone of
// this session. Off is the default.
func deviceShowsDetails(tx *gorm.DB, companyID, userID, sessionHash string) (bool, error) {
	var device CommunicationDevice
	if e := tx.Where("user_id=? AND session_hash=? AND active=?", userID, sessionHash, true).Order("last_seen_at DESC,id").Limit(1).Find(&device).Error; e != nil || device.ID == "" {
		return false, e
	}
	var pref CommunicationPreference
	e := tx.Where("company_id=? AND device_id=?", companyID, device.ID).Limit(1).Find(&pref).Error
	return pref.ShowDetails, e
}

func personName(tx *gorm.DB, userID string) (string, error) {
	var user User
	e := tx.Select("id", "name").Where("id=?", userID).Limit(1).Find(&user).Error
	return user.Name, e
}

// notificationPreview: GET the words, the times and the allowed buttons of one
// alert. An incoming call has its own route (GET /calls/incoming).
func (s *Server) notificationPreview(w http.ResponseWriter, r *http.Request) error {
	w.Header().Set("Cache-Control", "no-store")
	if isWorkAlert(r) {
		return s.workAlertPreview(w, r)
	}
	event, e := s.notificationEventScope(r)
	if e != nil {
		return e
	}
	out := alertPreview{CompanyID: event.CompanyID, EventID: event.ID, ConversationID: event.ConversationID, At: event.CreatedAt, Actions: []string{}}
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		// The same rows as the center and the badge: only a current recipient,
		// never the person who acted, and nothing that was read since.
		var waiting int64
		if e := notificationInboxScope(tx, a.CompanyID, a.UserID).
			Where("i.event_id=? AND i.read=? AND e.actor_id<>? AND (e.message_sequence=0 OR e.message_sequence>COALESCE(cm.read_sequence,0))", event.ID, false, a.UserID).
			Count(&waiting).Error; e != nil {
			return e
		}
		if waiting == 0 || !a.receivesNotifications() {
			return missing()
		}
		if a.Conversation.Kind != "dm" {
			out.Group, out.ConversationName = true, a.Conversation.Title
		}
		var e error
		switch event.Kind {
		case "message_created":
			e = previewMessage(tx, a, event, &out)
		case eventCallMissed:
			e = previewMissedCall(tx, a, event, &out)
		case eventMeetingReminder, eventMeetingInvitation, eventMeetingLobby:
			e = previewMeeting(tx, a, event, &out)
		default:
			e = missing()
		}
		if e != nil {
			return e
		}
		out.ShowDetails, e = deviceShowsDetails(tx, a.CompanyID, a.UserID, a.sessionHash)
		return e
	})
	if e != nil {
		return notificationDenial(e)
	}
	return respond(w, 200, out)
}

func previewMessage(tx *gorm.DB, a *conversationScope, event CommunicationEvent, out *alertPreview) error {
	m, e := scopedMessage(tx, a, event.MessageID)
	if e != nil {
		return e
	}
	reason := classifyMessage(m, a.UserID, !out.Group, false)
	if m.Removed || m.ContentPurged || m.SenderID == a.UserID || reason == "" {
		return missing()
	}
	if out.Count, e = unreadInRoom(tx, a.CompanyID, a.UserID, a.Conversation.ID); e != nil {
		return e
	}
	out.MessageID, out.ThreadRootID, out.Text, out.Format = m.ID, m.ReplyToID, previewText(m.Format, m.Body), m.Format
	kind := "message_created"
	if in(reason, reasonMention, reasonMentionAll) {
		kind = "message_mention"
	}
	// T050: the message of a workflow is never announced as a person's.
	if out.Automated = messageAutomations(tx, a.CompanyID, []string{m.ID})[m.ID] != nil; !out.Automated {
		out.PersonID = m.SenderID
		if out.PersonName, e = personName(tx, m.SenderID); e != nil {
			return e
		}
	}
	out.Title = out.PersonName
	if out.Group {
		out.Title = out.ConversationName
	}
	out.describe(kind)
	if a.canPost() {
		out.Actions = append(out.Actions, alertActionReply)
	}
	out.Actions = append(out.Actions, alertActionMarkRead)
	return nil
}

func previewMissedCall(tx *gorm.DB, a *conversationScope, event CommunicationEvent, out *alertPreview) error {
	missed, e := missedCallsOf(tx, a.CompanyID, a.UserID, []string{event.CallID})
	if e != nil {
		return e
	}
	if !missed[event.CallID] {
		return missing()
	}
	var call CommunicationCall
	if e := tx.First(&call, "company_id=? AND conversation_id=? AND id=?", a.CompanyID, a.Conversation.ID, event.CallID).Error; e != nil {
		return e
	}
	out.CallID, out.CallKind, out.At, out.PersonID = call.ID, call.Kind, call.CreatedAt, call.CreatedBy
	if out.PersonName, e = personName(tx, call.CreatedBy); e != nil {
		return e
	}
	if out.Group {
		out.Title = out.ConversationName
		out.Actions = []string{alertActionOpenChat, alertActionClear}
	} else {
		out.Title = out.PersonName
		if a.can(roomCall) {
			out.Actions = append(out.Actions, alertActionCallBack)
		}
		if a.canPost() {
			out.Actions = append(out.Actions, alertActionMessage)
		}
	}
	out.describe(eventCallMissed)
	return nil
}

func previewMeeting(tx *gorm.DB, a *conversationScope, event CommunicationEvent, out *alertPreview) error {
	now := time.Now().UTC()
	var target meetingReminderTarget
	var current bool
	var e error
	var kind string
	switch event.Kind {
	case eventMeetingInvitation:
		kind = "meeting_invitation"
		target, current, e = meetingInvitationCurrent(tx, a.CompanyID, event.ID, a.UserID, now)
	case eventMeetingReminder:
		kind = "meeting_reminder"
		target, current, e = meetingReminderCurrent(tx, event, a.UserID, now)
	default:
		kind = "meeting_lobby"
		target, current, e = meetingLobbyNoticeCurrent(tx, a.CompanyID, event.ID, a.UserID)
	}
	if e != nil {
		return e
	}
	if !current || !a.can(roomCall) {
		return missing()
	}
	var m ConnectMeeting
	if e := tx.First(&m, "company_id=? AND id=?", a.CompanyID, target.MeetingID).Error; e != nil {
		return e
	}
	var o ConnectMeetingOccurrence
	if e := tx.First(&o, "company_id=? AND id=?", a.CompanyID, target.OccurrenceID).Error; e != nil {
		return e
	}
	out.MeetingID, out.OccurrenceID, out.Title, out.StartAt, out.EndAt = m.ID, o.ID, m.Title, &o.StartAt, &o.EndAt
	switch kind {
	case "meeting_reminder":
		out.Actions = []string{alertActionJoin, alertActionDetails}
	case "meeting_invitation":
		out.PersonID = m.OrganizerID
		if out.PersonName, e = personName(tx, m.OrganizerID); e != nil {
			return e
		}
		out.Actions = []string{alertActionDetails}
	case "meeting_lobby":
		if e := previewWaiting(tx, a.CompanyID, event.ID, out); e != nil {
			return e
		}
		out.Actions = []string{alertActionReject, alertActionApprove}
	}
	out.describe(kind)
	return nil
}

// previewWaiting names the person who waits to join. meetingLobbyNoticeCurrent
// has checked that the reader hosts the meeting and that this request still
// waits with this version.
func previewWaiting(tx *gorm.DB, companyID, eventID string, out *alertPreview) error {
	var n ConnectMeetingLobbyNotice
	if e := tx.First(&n, "company_id=? AND event_id=?", companyID, eventID).Error; e != nil {
		return e
	}
	out.WaitingID, out.WaitingVersion, out.WaitingGuest = n.SubjectID, n.SubjectVersion, n.SubjectKind == lobbyGuest
	if out.WaitingGuest {
		var g ConnectMeetingGuest
		if e := tx.First(&g, "company_id=? AND id=?", companyID, n.SubjectID).Error; e != nil {
			return e
		}
		out.WaitingName = guestDisplayName(g.DisplayName)
		return nil
	}
	var entry ConnectMeetingLobbyEntry
	if e := tx.First(&entry, "company_id=? AND id=?", companyID, n.SubjectID).Error; e != nil {
		return e
	}
	var e error
	out.WaitingName, e = personName(tx, entry.UserID)
	return e
}

// isWorkAlert: the event id of an alert about work names its AttentionPush, not
// an event of a chat.
func isWorkAlert(r *http.Request) bool {
	return strings.HasPrefix(r.PathValue("event"), "attnpush_")
}

// withWorkAlert finds the caller's own alert under the same access checks as
// GET /attention/{item}. A person outside the company gets the same 404 as one
// who asks for an alert that does not exist.
func (s *Server) withWorkAlert(r *http.Request, fn func(*gorm.DB, *access, AttentionPush) error) error {
	a, e := s.access(r)
	if e == nil {
		e = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
			current, e := currentAttentionActorLocked(tx, a.Company.ID, a.User.ID)
			if e != nil {
				return e
			}
			var job AttentionPush
			if e := tx.Where("event_id=? AND company_id=? AND user_id=?", r.PathValue("event"), a.Company.ID, a.User.ID).Limit(1).Find(&job).Error; e != nil {
				return e
			}
			if job.EventID == "" {
				return missing()
			}
			return fn(tx, current, job)
		})
	}
	var api *apiError
	if attentionMissing(e) || errors.As(e, &api) && api.Code == "forbidden" {
		return missing()
	}
	return e
}

func (s *Server) workAlertPreview(w http.ResponseWriter, r *http.Request) error {
	var out alertPreview
	e := s.withWorkAlert(r, func(tx *gorm.DB, a *access, job AttentionPush) error {
		out = alertPreview{CompanyID: job.CompanyID, EventID: job.EventID, At: job.CreatedAt.UTC().Format(time.RFC3339Nano), Actions: []string{alertActionOpen}}
		if job.Notice {
			kind, _, e := attentionPushNotice(tx, a, job.ItemID)
			if e != nil {
				return e
			}
			var n Notification
			if e := tx.First(&n, "id=?", job.ItemID).Error; e != nil {
				return e
			}
			out.workAlertIDs, out.At = noticeAlertIDs(n), n.CreatedAt
			out.ConversationID, out.MeetingID, out.OccurrenceID = n.ConversationID, n.MeetingID, n.OccurrenceID
			out.Title, out.Text = n.Title, previewText("", n.Body)
			out.describe(kind)
		} else {
			kind, view, e := openAttentionAlert(tx, a, job.ItemID)
			if e != nil {
				return e
			}
			out.workAlertIDs = itemAlertIDs(view)
			out.Text = previewText("", view.Title)
			switch view.SourceKind {
			case "expense":
				out.Detail = view.Summary // the amount, only for people who decide
			case "bookmark":
				out.Text = previewText("", view.Summary) // the saved message
			}
			out.describe(kind)
		}
		raw, e := sessionToken(r)
		if e != nil {
			return e
		}
		out.ShowDetails, e = deviceShowsDetails(tx, job.CompanyID, job.UserID, hashToken(raw))
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// workAlertTarget says what a tap on an alert about work opens. Unlike the words
// it also answers for something that was read or done since: the person may
// still open it.
func (s *Server) workAlertTarget(w http.ResponseWriter, r *http.Request) error {
	var out struct {
		CompanyID string `json:"companyId"`
		EventID   string `json:"eventId"`
		Kind      string `json:"kind"`
		// What an update about a recording opens.
		ConversationID string `json:"conversationId,omitempty"`
		MeetingID      string `json:"meetingId,omitempty"`
		OccurrenceID   string `json:"occurrenceId,omitempty"`
		workAlertIDs
	}
	e := s.withWorkAlert(r, func(tx *gorm.DB, a *access, job AttentionPush) error {
		out.CompanyID, out.EventID, out.Kind = job.CompanyID, job.EventID, "work"
		if job.Notice {
			var n Notification
			if e := notificationReadQuery(tx, a).Where("id=?", job.ItemID).Limit(1).Find(&n).Error; e != nil {
				return e
			}
			if n.ID == "" {
				return missing()
			}
			out.workAlertIDs = noticeAlertIDs(n)
			out.ConversationID, out.MeetingID, out.OccurrenceID = n.ConversationID, n.MeetingID, n.OccurrenceID
			return nil
		}
		var item AttentionItem
		if e := tx.First(&item, "company_id=? AND recipient_id=? AND id=?", a.Company.ID, a.User.ID, job.ItemID).Error; e != nil {
			return e
		}
		view, e := attentionSource(tx, a, item)
		if e != nil {
			return e
		}
		out.workAlertIDs = itemAlertIDs(view)
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}
