package platform

import (
	"errors"
	"net/http"
	"time"

	"gorm.io/gorm"
)

// T026: the unified notification center. Every surface here re-authorizes
// through the same predicates as the room itself (T013): the inbox row must
// match the caller's current company access epoch and room epoch, the room
// must still be readable, and a message event must lie inside the caller's
// history window. Items carry identifiers and a fixed reason only, never
// message content; clients open the room (which authorizes again) to read it.

type notificationItem struct {
	EventID        string `json:"eventId"`
	ConversationID string `json:"conversationId"`
	Kind           string `json:"kind"`
	Reason         string `json:"reason"`
	MessageID      string `json:"messageId,omitempty"`
	ThreadRootID   string `json:"threadRootId,omitempty"`
	// The person who wrote the message. Absent when a workflow posted it and
	// for calls and meetings.
	SenderID string `json:"senderId,omitempty"`
	// Meeting notifications name their meeting and occurrence.
	MeetingID    string `json:"meetingId,omitempty"`
	OccurrenceID string `json:"occurrenceId,omitempty"`
	// The call of an incoming or a missed call. A missed call is listed next to
	// its incoming call; the same callId says that they are one.
	CallID    string `json:"callId,omitempty"`
	CreatedAt string `json:"createdAt"`
	Read      bool   `json:"read"`
	// Automated (T050): a workflow posted the message.
	Automated bool `json:"automated,omitempty"`
}

// Center reads at most this many recent inbox rows and returns at most
// notificationCenterLimit items that the policy admits.
const (
	notificationCenterScan  = 500
	notificationCenterLimit = 100
)

type centerRow struct {
	EventID          string
	ConversationID   string
	Read             bool
	Kind             string
	CreatedAt        string
	MessageID        string
	CallID           string
	MessageSequence  int64
	ConversationKind string
	Member           bool
	ReadSequence     int64
}

// notificationInboxScope is the one inbox authority (T013, T014, T020),
// shared by GET /communication/inbox, the notification center and the badge:
// rows of the user whose company access epoch and room epoch are current, in
// a room the user still receives, inside their history window. A full-history
// public channel counts for an implicit reader who is not banned and never
// left it (publicFullReadSQL plus the T020 unfollow, as the unread count);
// every other room needs an active membership and its history floor, so a
// from_join non-member, a person who left and a banned person get nothing.
func notificationInboxScope(tx *gorm.DB, companyID, userID string) *gorm.DB {
	return tx.Table("communication_inboxes AS i").
		Joins("JOIN communication_events e ON e.id=i.event_id AND e.company_id=i.company_id").
		Joins("JOIN conversations c ON c.id=i.conversation_id AND c.company_id=i.company_id").
		Joins("LEFT JOIN conversation_members cm ON cm.company_id=i.company_id AND cm.conversation_id=i.conversation_id AND cm.user_id=i.user_id").
		Joins("JOIN memberships im ON im.company_id=i.company_id AND im.user_id=i.user_id AND im.active=true AND im.access_epoch=i.membership_epoch").
		Where("i.recipient_epoch=CASE WHEN cm.active=true THEN cm.epoch ELSE 0 END").
		Where("i.company_id=? AND i.user_id=?", companyID, userID).
		Where("(("+publicFullReadSQL("c", "i.user_id")+" AND (cm.active=? OR COALESCE(cm.left_at,'')='')) OR (cm.active=? AND (e.message_sequence=0 OR e.message_sequence>=cm.history_from_sequence)))", true, true, true)
}

func (s *Server) notificationCenter(w http.ResponseWriter, r *http.Request) error {
	now := time.Now().UTC()
	items := []notificationItem{}
	var summary notifySummary
	var setting CommunicationNotificationSetting
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var rows []centerRow
		if e := notificationInboxScope(tx, a.CompanyID, a.UserID).
			Select("i.event_id, i.conversation_id, i.read, e.kind, e.created_at, e.message_id, e.call_id, e.message_sequence, c.kind AS conversation_kind, COALESCE(cm.active,false) AS member, COALESCE(cm.read_sequence,0) AS read_sequence").
			Where("e.actor_id<>? AND e.kind IN ?", a.UserID, []string{"message_created", "call_started", eventCallMissed, eventMeetingReminder, eventMeetingLobby, eventMeetingInvitation}).
			Order("e.created_at DESC, e.id").Limit(notificationCenterScan).Scan(&rows).Error; e != nil {
			return e
		}
		rooms := map[string]bool{}
		messageIDs, missedIDs := []string{}, []string{}
		for _, row := range rows {
			rooms[row.ConversationID] = rooms[row.ConversationID] || row.Member
			if row.Kind == "message_created" && row.MessageID != "" {
				messageIDs = append(messageIDs, row.MessageID)
			}
			if row.Kind == eventCallMissed {
				missedIDs = append(missedIDs, row.CallID)
			}
		}
		missed, e := missedCallsOf(tx, a.CompanyID, a.UserID, missedIDs)
		if e != nil {
			return e
		}
		levels, e := notificationLevels(tx, a.CompanyID, a.UserID, rooms)
		if e != nil {
			return e
		}
		messages := map[string]Message{}
		for start := 0; start < len(messageIDs); start += 500 {
			var part []Message
			if e := tx.Select("id", "conversation_id", "sender_id", "reply_to_id", "mention_ids", "mention_all", "sequence", "format").
				Where("company_id=? AND removed=? AND id IN ?", a.CompanyID, false, messageIDs[start:min(start+500, len(messageIDs))]).Find(&part).Error; e != nil {
				return e
			}
			for _, m := range part {
				messages[m.ID] = m
			}
		}
		automations := messageAutomations(tx, a.CompanyID, messageIDs)
		roots := map[string][]string{}
		for _, m := range messages {
			if m.ReplyToID != "" {
				roots[m.ConversationID] = append(roots[m.ConversationID], m.ReplyToID)
			}
		}
		followed := map[string]map[string]int64{}
		for room, ids := range roots {
			if followed[room], e = followedThreads(tx, a.CompanyID, room, a.UserID, ids); e != nil {
				return e
			}
		}
		for _, row := range rows {
			if len(items) == notificationCenterLimit {
				break
			}
			item := notificationItem{EventID: row.EventID, ConversationID: row.ConversationID, Kind: row.Kind, CreatedAt: row.CreatedAt,
				Read: row.Read || row.MessageSequence > 0 && row.MessageSequence <= row.ReadSequence}
			switch row.Kind {
			case "call_started":
				item.Reason, item.CallID = reasonCall, row.CallID
			case eventCallMissed:
				if !missed[row.CallID] {
					continue // the caller, or somebody who declined it
				}
				item.Reason, item.CallID = reasonCallMissed, row.CallID
			case eventMeetingInvitation:
				target, current, e := meetingInvitationCurrent(tx, a.CompanyID, row.EventID, a.UserID, now)
				if e != nil {
					return e
				}
				if !current {
					continue
				}
				item.Reason, item.MeetingID, item.OccurrenceID = reasonMeetingInvitation, target.MeetingID, target.OccurrenceID
			case eventMeetingReminder:
				target, current, e := meetingReminderCurrent(tx, CommunicationEvent{ID: row.EventID, CompanyID: a.CompanyID}, a.UserID, now)
				if e != nil {
					return e
				}
				if !current {
					continue // cancelled, moved, over, declined or uninvited
				}
				item.Reason, item.MeetingID, item.OccurrenceID = reasonMeetingReminder, target.MeetingID, target.OccurrenceID
			case eventMeetingLobby:
				target, current, e := meetingLobbyNoticeCurrent(tx, a.CompanyID, row.EventID, a.UserID)
				if e != nil {
					return e
				}
				if !current {
					continue // decided, withdrawn, or no longer the host's
				}
				item.Reason, item.MeetingID, item.OccurrenceID = reasonMeetingLobby, target.MeetingID, target.OccurrenceID
			default:
				m, found := messages[row.MessageID]
				if !found || m.SenderID == a.UserID {
					continue // removed, or written by the caller
				}
				item.Reason = classifyMessage(m, a.UserID, row.ConversationKind == "dm", followedReply(followed[row.ConversationID], m.ReplyToID, m.Sequence))
				item.MessageID = m.ID
				item.Automated = automations[m.ID] != nil
				if !item.Automated {
					item.SenderID = m.SenderID
				}
				if m.ReplyToID != "" {
					item.ThreadRootID = m.ReplyToID
				}
			}
			if decideNotification(levels[row.ConversationID], item.Reason).Center {
				items = append(items, item)
			}
		}
		if summary, e = notificationBadge(tx, a.CompanyID, a.UserID); e != nil {
			return e
		}
		if summary.Total, e = notificationBadgeTotal(tx, a.UserID); e != nil {
			return e
		}
		setting, e = loadNotificationSetting(tx, a.CompanyID, a.UserID)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"items": items, "summary": summary, "dnd": viewDND(setting, time.Now().UTC())})
}

// notificationSummary: GET the caller's badge only (cheap refresh).
func (s *Server) notificationSummary(w http.ResponseWriter, r *http.Request) error {
	var summary notifySummary
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var e error
		if summary, e = notificationBadge(tx, a.CompanyID, a.UserID); e != nil {
			return e
		}
		summary.Total, e = notificationBadgeTotal(tx, a.UserID)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, summary)
}

// markNotificationsRead: POST {eventIds} or {all: true}. It only ever marks the
// caller's own current inbox rows read.
func (s *Server) markNotificationsRead(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		EventIDs []string `json:"eventIds"`
		All      bool     `json:"all"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.All == (len(input.EventIDs) > 0) || len(input.EventIDs) > notificationCenterLimit {
		return invalid("Choose up to 100 notifications, or all of them.")
	}
	var marked int64
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		q := tx.Model(&CommunicationInbox{}).Where("company_id=? AND user_id=? AND read=? AND membership_epoch=?", a.CompanyID, a.UserID, false, a.AccessEpoch)
		if !input.All {
			q = q.Where("event_id IN ?", input.EventIDs)
		}
		row := q.Update("read", true)
		marked = row.RowsAffected
		return row.Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"marked": marked})
}

// notificationEventScope finds the event of a notification route and points
// the request at its room, so the room authority checks the caller. Unknown
// events answer the same 404 as rooms the caller cannot read.
func (s *Server) notificationEventScope(r *http.Request) (CommunicationEvent, error) {
	var event CommunicationEvent
	if e := s.db.WithContext(r.Context()).First(&event, "company_id=? AND id=?", r.PathValue("cid"), r.PathValue("event")).Error; e != nil {
		return event, missing()
	}
	r.SetPathValue("id", event.ConversationID)
	return event, nil
}

// notificationDenial answers every refusal of a notification route that
// concerns the room with the uniform 404: a banned person learns nothing about
// which room an event belongs to. Session and company denials keep their own
// status, which clients use to end the session or the company scope.
func notificationDenial(e error) error {
	var api *apiError
	if errors.As(e, &api) && api.Code == "room_banned" {
		return missing()
	}
	return e
}

// notificationTarget resolves a notification deep link for the current
// session (T026.03). The caller must still be able to read the room, the event
// must be inside the caller's history window, and the caller must hold a
// current inbox row for it; otherwise the answer is the uniform 404. A removed
// message still opens the room, without a message position. An alert about work
// has its own ids (workAlertTarget).
func (s *Server) notificationTarget(w http.ResponseWriter, r *http.Request) error {
	if isWorkAlert(r) {
		return s.workAlertTarget(w, r)
	}
	event, e := s.notificationEventScope(r)
	if e != nil {
		return e
	}
	out := map[string]any{"companyId": event.CompanyID, "conversationId": event.ConversationID, "eventId": event.ID, "kind": event.Kind}
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		// A notification is never addressed to the user whose action caused it,
		// and never opens for someone T020 no longer delivers to (left, from_join
		// non-member).
		if event.MessageSequence != 0 && event.MessageSequence < a.HistoryFromSequence || event.ActorID == a.UserID || !a.receivesNotifications() {
			return missing()
		}
		var current int64
		if e := tx.Model(&CommunicationInbox{}).Where("company_id=? AND user_id=? AND event_id=? AND membership_epoch=? AND recipient_epoch=?", a.CompanyID, a.UserID, event.ID, a.AccessEpoch, a.Epoch).Count(&current).Error; e != nil {
			return e
		}
		if current == 0 {
			return missing()
		}
		if event.Kind == eventMeetingInvitation {
			target, current, e := meetingInvitationCurrent(tx, event.CompanyID, event.ID, a.UserID, time.Now().UTC())
			if e != nil {
				return e
			}
			if !current {
				return missing()
			}
			out["meetingId"], out["occurrenceId"] = target.MeetingID, target.OccurrenceID
		}
		if event.Kind == eventMeetingReminder {
			target, current, e := meetingReminderCurrent(tx, event, a.UserID, time.Now().UTC())
			if e != nil {
				return e
			}
			if !current {
				return missing()
			}
			out["meetingId"], out["occurrenceId"] = target.MeetingID, target.OccurrenceID
		}
		if event.Kind == eventMeetingLobby {
			target, current, e := meetingLobbyNoticeCurrent(tx, event.CompanyID, event.ID, a.UserID)
			if e != nil {
				return e
			}
			if !current {
				return missing()
			}
			out["meetingId"], out["occurrenceId"] = target.MeetingID, target.OccurrenceID
		}
		if event.Kind == eventCallMissed {
			out["callId"] = event.CallID
		}
		if event.Kind == "message_created" && event.MessageID != "" {
			m, e := scopedMessage(tx, a, event.MessageID)
			if e == nil && !m.Removed {
				out["messageId"] = m.ID
				if m.ReplyToID != "" {
					out["threadRootId"] = m.ReplyToID
				}
			}
		}
		return nil
	})
	if e != nil {
		return notificationDenial(e)
	}
	return respond(w, 200, out)
}

// Device delivery states (T026.04). A provider accepting a hint says nothing
// about display: a device reports "displayed" when it showed the notification
// and "opened" when the user opened it. Each is stored separately.
const (
	pushOutcomeAccepted    = "accepted"
	pushOutcomeDND         = "suppressed_dnd"
	pushOutcomePolicy      = "suppressed_policy"
	pushOutcomeSuperseded  = "superseded"
	pushOutcomeRead        = "read"
	pushOutcomeSelf        = "self"
	pushOutcomeDenied      = "denied"
	pushOutcomeGone        = "gone"
	pushOutcomeUnavailable = "unavailable"
	pushOutcomeDeadLetter  = "dead_letter"
	pushOutcomeExpired     = "expired"
)

// notificationReceipt: POST {deviceId, state: displayed|opened}. The device
// must be the caller's own, active and bound to this session. Opening also
// acknowledges the inbox row, so other devices see it as read.
func (s *Server) notificationReceipt(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		DeviceID string `json:"deviceId"`
		State    string `json:"state"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !in(input.State, "displayed", "opened") || !clean(input.DeviceID, 80) {
		return invalid("Report a device and whether the notification was displayed or opened.")
	}
	event, e := s.notificationEventScope(r)
	if e != nil {
		return e
	}
	e = s.communicationTransactionLocked(r, nil, false, "SHARE", func(tx *gorm.DB, a *conversationScope) error {
		if event.MessageSequence != 0 && event.MessageSequence < a.HistoryFromSequence || !a.receivesNotifications() {
			return missing()
		}
		var device CommunicationDevice
		if e := tx.First(&device, "id=? AND user_id=? AND session_hash=? AND active=?", input.DeviceID, a.UserID, a.sessionHash, true).Error; e != nil {
			return missing()
		}
		now := time.Now().UTC()
		updates := map[string]any{"displayed_at": gorm.Expr("COALESCE(displayed_at, ?)", now)}
		if input.State == "opened" {
			updates["opened_at"] = gorm.Expr("COALESCE(opened_at, ?)", now)
		}
		row := tx.Model(&CommunicationPush{}).Where("event_id=? AND device_id=? AND user_id=? AND company_id=?", event.ID, device.ID, a.UserID, a.CompanyID).Updates(updates)
		if row.Error != nil {
			return row.Error
		}
		if row.RowsAffected == 0 {
			return missing()
		}
		if input.State == "opened" {
			return tx.Model(&CommunicationInbox{}).Where("company_id=? AND user_id=? AND event_id=? AND membership_epoch=? AND recipient_epoch=?", a.CompanyID, a.UserID, event.ID, a.AccessEpoch, a.Epoch).Update("read", true).Error
		}
		return nil
	})
	if e != nil {
		return notificationDenial(e)
	}
	return ok(w, "")
}

type deliveryView struct {
	DeviceID    string     `json:"deviceId"`
	Platform    string     `json:"platform"`
	Name        string     `json:"name"`
	State       string     `json:"state"`
	Outcome     string     `json:"outcome,omitempty"`
	AcceptedAt  *time.Time `json:"acceptedAt,omitempty"`
	DisplayedAt *time.Time `json:"displayedAt,omitempty"`
	OpenedAt    *time.Time `json:"openedAt,omitempty"`
}

// pushDeliveryState folds the stored columns into one display state. Provider
// acceptance is never reported as displayed.
func pushDeliveryState(p CommunicationPush) string {
	switch {
	case p.OpenedAt != nil:
		return "opened"
	case p.DisplayedAt != nil:
		return "displayed"
	case p.AcceptedAt != nil:
		return "accepted"
	case p.DeadLetteredAt != nil:
		return "failed"
	case p.Done:
		return "not_sent"
	}
	return "queued"
}

// notificationDelivery: GET the per-device states of one notification for
// the caller's own devices (cross-device acknowledgment visibility).
func (s *Server) notificationDelivery(w http.ResponseWriter, r *http.Request) error {
	event, e := s.notificationEventScope(r)
	if e != nil {
		return e
	}
	out := []deliveryView{}
	var read bool
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if event.MessageSequence != 0 && event.MessageSequence < a.HistoryFromSequence || event.ActorID == a.UserID || !a.receivesNotifications() {
			return missing()
		}
		var inbox CommunicationInbox
		if e := tx.First(&inbox, "company_id=? AND user_id=? AND event_id=? AND membership_epoch=? AND recipient_epoch=?", a.CompanyID, a.UserID, event.ID, a.AccessEpoch, a.Epoch).Error; e != nil {
			return missing()
		}
		read = inbox.Read
		var pushes []CommunicationPush
		if e := tx.Where("event_id=? AND user_id=? AND company_id=?", event.ID, a.UserID, a.CompanyID).Order("device_id").Find(&pushes).Error; e != nil {
			return e
		}
		ids := []string{}
		for _, p := range pushes {
			ids = append(ids, p.DeviceID)
		}
		devices := map[string]CommunicationDevice{}
		if len(ids) > 0 {
			var rows []CommunicationDevice
			if e := tx.Where("id IN ? AND user_id=?", ids, a.UserID).Find(&rows).Error; e != nil {
				return e
			}
			for _, d := range rows {
				devices[d.ID] = d
			}
		}
		for _, p := range pushes {
			d := devices[p.DeviceID]
			out = append(out, deliveryView{DeviceID: p.DeviceID, Platform: d.Platform, Name: d.Name, State: pushDeliveryState(p), Outcome: p.Outcome, AcceptedAt: p.AcceptedAt, DisplayedAt: p.DisplayedAt, OpenedAt: p.OpenedAt})
		}
		return nil
	})
	if e != nil {
		return notificationDenial(e)
	}
	return respond(w, 200, map[string]any{"eventId": event.ID, "read": read, "devices": out})
}

// webPushConfig tells a signed-in browser whether Web Push is available and
// which application server key to subscribe with. The key is public.
func (s *Server) webPushConfig(w http.ResponseWriter, r *http.Request) error {
	if _, _, e := s.authenticate(r); e != nil {
		return e
	}
	w.Header().Set("Cache-Control", "no-store")
	if s.opts.WebPush == nil {
		return respond(w, 200, map[string]any{"enabled": false, "reason": readinessNotConfigured})
	}
	return respond(w, 200, map[string]any{"enabled": true, "publicKey": s.opts.WebPush.PublicKey()})
}

func (s *Server) notificationRoutes() {
	base := "/api/companies/{cid}/communication/notifications"
	s.route("GET "+base, s.notificationCenter)
	s.route("GET "+base+"/summary", s.notificationSummary)
	s.route("POST "+base+"/read", s.markNotificationsRead)
	s.route("GET "+base+"/settings", s.notificationSettings)
	s.route("PUT "+base+"/dnd", s.setNotificationDND)
	s.route("GET "+base+"/{event}/target", s.notificationTarget)
	s.route("GET "+base+"/{event}/preview", s.notificationPreview)
	s.route("POST "+base+"/{event}/receipt", s.notificationReceipt)
	s.route("GET "+base+"/{event}/delivery", s.notificationDelivery)
	s.route("GET /api/companies/{cid}/conversations/{id}/notifications", s.roomNotificationLevel)
	s.route("PUT /api/companies/{cid}/conversations/{id}/notifications", s.setRoomNotificationLevel)
	s.route("GET /api/communication/web-push", s.webPushConfig)
}
