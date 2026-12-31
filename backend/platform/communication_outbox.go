package platform

import (
	"context"
	"errors"
	"fmt"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"log/slog"
	"time"
)

type CommunicationEvent struct {
	AudienceCaptured bool   `json:"-" gorm:"not null;default:false"`
	ID               string `json:"id" gorm:"primaryKey;size:80"`
	CompanyID        string `json:"-" gorm:"index"`
	ConversationID   string `json:"conversationId" gorm:"uniqueIndex:event_order"`
	Sequence         int64  `json:"sequence" gorm:"uniqueIndex:event_order"`
	Kind             string `json:"kind"`
	MessageID        string `json:"messageId"`
	CallID           string `json:"-"`
	MessageSequence  int64  `json:"-"`
	CreatedAt        string `json:"createdAt"`
	// ActorID is the user whose action produced the event ("" for system
	// events). Push never targets it (T014.04); it is never serialized.
	ActorID string `json:"-" gorm:"size:80;not null;default:''"`
}
type CommunicationOutbox struct {
	EventID        string `gorm:"primaryKey;size:80"`
	CompanyID      string `gorm:"index"`
	ConversationID string
	LeaseToken     string
	LeaseUntil     *time.Time
	Attempts       int
	Delivered      bool
	DeadLetteredAt *time.Time
	LastError      string `gorm:"size:40;not null;default:''"`
}
type CommunicationAudience struct {
	EventID         string `gorm:"primaryKey;size:80"`
	UserID          string `gorm:"primaryKey;size:80"`
	MembershipEpoch int64
	RecipientEpoch  int64
}
type CommunicationInbox struct {
	MembershipEpoch int64  `json:"-"`
	RecipientEpoch  int64  `json:"-"`
	EventID         string `json:"eventId" gorm:"primaryKey;size:80"`
	UserID          string `json:"-" gorm:"primaryKey;size:80"`
	CompanyID       string `json:"-"`
	ConversationID  string `json:"conversationId"`
	Read            bool   `json:"read"`
}

func appendCommunicationEvent(tx *gorm.DB, a *conversationScope, kind, mid string, messageSequence int64) error {
	return appendCommunicationEventWithCall(tx, a, kind, mid, messageSequence, "")
}

// appendCommunicationEventFor appends a call event whose audience is one
// person (T028): only that person's devices get the hint, and the event is
// left out of every other reader's live stream and replay
// (personalEventFilter). It is used for call_invitation_changed, so an answer
// or decline on one device stops that person's other devices from ringing
// without making the whole room resynchronise.
func appendCommunicationEventFor(tx *gorm.DB, a *conversationScope, kind, callID, userID string) error {
	_, e := appendCommunicationEventTo(tx, a, kind, "", 0, callID, userID)
	return e
}

// communicationPersonalEventKinds reach only their captured audience.
var communicationPersonalEventKinds = []string{eventCallInvitationChanged, eventMeetingLobby, eventMeetingInvitation, eventCallStageChanged}

// personalEventFilter keeps a person-scoped event out of a room event read
// unless the reader is in its audience. table is the events table name or
// alias used by the query.
func personalEventFilter(table, userID string) (string, []any) {
	return "(" + table + ".kind NOT IN ? OR EXISTS (SELECT 1 FROM communication_audiences pa WHERE pa.event_id=" + table + ".id AND pa.user_id=?))", []any{communicationPersonalEventKinds, userID}
}

func appendCommunicationEventWithCall(tx *gorm.DB, a *conversationScope, kind, mid string, messageSequence int64, callID string) error {
	_, e := appendCommunicationEventTo(tx, a, kind, mid, messageSequence, callID)
	return e
}

// appendCommunicationEventTo is the one event primitive: it appends the event
// to the room's log and outbox with its captured audience and returns it.
// only narrows the audience to the named people (T028 invitation changes,
// the T038 lobby notice); a kind used that way must be listed in
// communicationPersonalEventKinds, because room event reads filter on the
// kind, and audience rows alone would not hide it.
func appendCommunicationEventTo(tx *gorm.DB, a *conversationScope, kind, mid string, messageSequence int64, callID string, only ...string) (CommunicationEvent, error) {
	if len(only) > 0 != in(kind, communicationPersonalEventKinds...) {
		return CommunicationEvent{}, fmt.Errorf("event %s: personal kinds, and only they, name their audience", kind)
	}
	if communicationEventInvalidatesIntelligence(kind) {
		if e := invalidateIntelligenceConversation(tx, a.CompanyID, a.Conversation.ID, mid, communicationEventPurgesIntelligence(kind)); e != nil {
			return CommunicationEvent{}, e
		}
	}
	var c Conversation
	if e := tx.Where("company_id = ? AND id = ?", a.CompanyID, a.Conversation.ID).First(&c).Error; e != nil {
		return CommunicationEvent{}, e
	}
	event := CommunicationEvent{AudienceCaptured: true, ID: newID("evt"), CompanyID: a.CompanyID, ConversationID: c.ID, Sequence: c.NextEvent + 1, Kind: kind, MessageID: mid, CallID: callID, MessageSequence: messageSequence, CreatedAt: nowString(), ActorID: a.UserID}
	if e := tx.Create(&event).Error; e != nil {
		return event, e
	}
	if e := captureCommunicationAudience(tx, event, only...); e != nil {
		return event, e
	}
	if e := tx.Create(&CommunicationOutbox{EventID: event.ID, CompanyID: a.CompanyID, ConversationID: c.ID}).Error; e != nil {
		return event, e
	}
	a.appended = true
	updates := map[string]any{"next_event": event.Sequence}
	if kind == "message_created" {
		a.postedMessage = true
		updates["next_sequence"] = messageSequence
	}
	return event, tx.Model(&Conversation{}).Where("company_id = ? AND id = ?", a.CompanyID, c.ID).Updates(updates).Error
}

// RunCommunicationOutbox claims a bounded batch of leases and fans each event
// out to inbox rows. Recipient intents contain no private text and are
// reauthorized at creation and again at read/delivery.
//
// T014: every item has its own deadline and its own failure handling, so a
// poisoned row backs off (exponential with jitter) and is dead-lettered after
// communicationOutboxMaxAttempts instead of aborting the batch. The attempt is
// counted at claim time, so a row that crashes the worker also converges. On
// shutdown the item in flight completes and unprocessed claims are released.
// Delivery is idempotent: the lease token is rechecked under the row lock and
// inbox rows are unique per (event, user).
func (s *Server) RunCommunicationOutbox(ctx context.Context, limit int) (int, error) {
	if limit < 1 || limit > 1000 {
		limit = 100
	}
	claimed := []CommunicationOutbox{}
	token := newID("lease")
	now := time.Now().UTC()
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		query := tx.Where("delivered = ? AND dead_lettered_at IS NULL AND (lease_until IS NULL OR lease_until < ?)", false, now).Order("event_id").Limit(limit)
		if tx.Dialector.Name() == "postgres" {
			query = query.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"})
		}
		if e := query.Find(&claimed).Error; e != nil {
			return e
		}
		if len(claimed) == 0 {
			return nil
		}
		ids := make([]string, 0, len(claimed))
		for _, row := range claimed {
			ids = append(ids, row.EventID)
		}
		return tx.Model(&CommunicationOutbox{}).Where("event_id IN ?", ids).Updates(map[string]any{"lease_token": token, "lease_until": now.Add(time.Minute), "attempts": gorm.Expr("attempts+1")}).Error
	})
	if e != nil {
		return 0, e
	}
	delivered := 0
	var failures []error
	for i, row := range claimed {
		if ctx.Err() != nil {
			s.releaseOutboxClaims(ctx, claimed[i:], token)
			break
		}
		// The item runs to completion during shutdown, bounded by its deadline.
		item, cancel := context.WithTimeout(context.WithoutCancel(ctx), communicationOutboxItemDeadline)
		done, e := s.deliverCommunicationOutbox(item, row, token)
		cancel()
		if e == nil {
			if done {
				delivered++
				// T015: wake gateways for events committed outside a request
				// (workers) and on other replicas; duplicates are harmless.
				s.realtime.publish(row.CompanyID, row.ConversationID)
			}
			continue
		}
		failures = append(failures, e)
		attempts := row.Attempts + 1
		updates := map[string]any{"lease_token": "", "last_error": workerErrorClass(e, "failed")}
		if attempts >= communicationOutboxMaxAttempts {
			updates["dead_lettered_at"], updates["lease_until"] = time.Now().UTC(), nil
			slog.Warn("communication outbox event dead-lettered", "event", row.EventID, "attempts", attempts, "class", updates["last_error"])
		} else {
			updates["lease_until"] = time.Now().UTC().Add(workerRetryDelay(attempts, communicationOutboxRetryBase, communicationOutboxRetryLimit))
		}
		finish, cancel := workerFinishContext(ctx)
		_ = s.db.WithContext(finish).Model(&CommunicationOutbox{}).Where("event_id = ? AND lease_token = ? AND delivered = ?", row.EventID, token, false).Updates(updates).Error
		cancel()
	}
	return delivered, errors.Join(failures...)
}

// releaseOutboxClaims hands unprocessed claims back on shutdown: the lease is
// cleared and the attempt counted at claim time is returned.
func (s *Server) releaseOutboxClaims(ctx context.Context, rows []CommunicationOutbox, token string) {
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.EventID)
	}
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	_ = s.db.WithContext(finish).Model(&CommunicationOutbox{}).Where("event_id IN ? AND lease_token = ? AND delivered = ?", ids, token, false).
		Updates(map[string]any{"lease_token": "", "lease_until": nil, "attempts": gorm.Expr("CASE WHEN attempts > 0 THEN attempts-1 ELSE 0 END")}).Error
}

// deliverCommunicationOutbox fans one claimed event out in one transaction.
//
// T014.02: the candidates are the audience captured at the event, not every
// company member. Eligibility is checked with set-based reads before any
// limit applies: memberships and users of the audience only (share-locked, in
// the documented lock order), the room members, DM blocks and the call. The
// predicate is unchanged from T013: active company member, not suspended,
// matching access and recipient epochs, inside the history window, and for a
// call invitation a current poster other than the caller.
func (s *Server) deliverCommunicationOutbox(ctx context.Context, row CommunicationOutbox, token string) (bool, error) {
	delivered := false
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Do not lock an outbox row before recipient membership rows.
		var event CommunicationEvent
		if e := tx.First(&event, "id = ?", row.EventID).Error; e != nil {
			return e
		}
		audienceIDs := tx.Model(&CommunicationAudience{}).Select("user_id").Where("event_id = ?", row.EventID)
		var members []Membership
		if e := lockCommunicationRow(tx, "SHARE").Where("company_id = ? AND active = ? AND user_id IN (?)", row.CompanyID, true, audienceIDs).Order("user_id").Find(&members).Error; e != nil {
			return e
		}
		var users []User
		if e := lockCommunicationRow(tx, "SHARE").Where("id IN (?)", audienceIDs).Order("id").Find(&users).Error; e != nil {
			return e
		}
		eligible := map[string]bool{}
		for _, u := range users {
			eligible[u.ID] = !u.Suspended
		}
		var c Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&c, "company_id = ? AND id = ?", row.CompanyID, row.ConversationID).Error; e != nil {
			return e
		}
		var current CommunicationOutbox
		if e := lockCommunicationRow(tx, "UPDATE").First(&current, "event_id = ?", row.EventID).Error; e != nil {
			return e
		}
		if current.Delivered || current.LeaseToken != token {
			return nil
		}
		var call CommunicationCall
		if event.Kind == "call_started" && event.CallID != "" {
			if e := tx.First(&call, "company_id=? AND id=?", row.CompanyID, event.CallID).Error; e != nil {
				return e
			}
		}
		var joined []ConversationMember
		if e := tx.Where("company_id = ? AND conversation_id = ? AND active = ? AND user_id IN (?)", row.CompanyID, row.ConversationID, true, audienceIDs).Find(&joined).Error; e != nil {
			return e
		}
		roomMembers := map[string]ConversationMember{}
		for _, cm := range joined {
			roomMembers[cm.UserID] = cm
		}
		bans, leftMembers, e := roomDeliveryState(tx, c)
		if e != nil {
			return e
		}
		blocked := false
		if c.Kind == "dm" {
			var blocks int64
			if e := tx.Model(&CommunicationBlock{}).Where("company_id=? AND user_id IN (SELECT user_id FROM conversation_members WHERE company_id=? AND conversation_id=?) AND blocked_user_id IN (SELECT user_id FROM conversation_members WHERE company_id=? AND conversation_id=?)", row.CompanyID, row.CompanyID, c.ID, row.CompanyID, c.ID).Count(&blocks).Error; e != nil {
				return e
			}
			blocked = blocks > 0
		}
		var captured []CommunicationAudience
		if e := tx.Where("event_id=?", event.ID).Find(&captured).Error; e != nil {
			return e
		}
		audience := map[string]CommunicationAudience{}
		for _, a := range captured {
			audience[a.UserID] = a
		}
		inbox := []CommunicationInbox{}
		for _, m := range members {
			if !eligible[m.UserID] {
				continue
			}
			// memberRow, not row: row is the outbox row used below.
			var memberRow *ConversationMember
			cm, member := roomMembers[m.UserID]
			if member {
				memberRow = &cm
			} else if gone, wasMember := leftMembers[m.UserID]; wasMember {
				memberRow = &gone
			}
			window := resolveRoomWindow(c, memberRow, bans[m.UserID])
			if !window.Allowed || !window.Deliver {
				continue
			}
			role, from, epoch := "member", window.From, window.Epoch
			if window.Joined {
				role = cm.Role
			}
			if m.Role == "viewer" {
				role = "viewer"
			}
			canPost := role != "viewer" && !c.Archived && !blocked
			if call.ID != "" && (m.UserID == call.CreatedBy || !canPost || epoch == 0) {
				continue
			}
			if a, ok := audience[m.UserID]; !ok || a.MembershipEpoch != m.AccessEpoch || a.RecipientEpoch != epoch {
				continue
			}
			if event.MessageSequence != 0 && event.MessageSequence < from {
				continue
			}
			inbox = append(inbox, CommunicationInbox{MembershipEpoch: m.AccessEpoch, RecipientEpoch: epoch, EventID: event.ID, UserID: m.UserID, CompanyID: row.CompanyID, ConversationID: row.ConversationID})
		}
		if communicationEventControlOnly(event.Kind) {
			// T028: call control events are hints, not notifications.
			inbox = nil
		}
		if len(inbox) > 0 {
			if e := tx.Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(&inbox, 500).Error; e != nil {
				return e
			}
		}
		if e := tx.Model(&current).Updates(map[string]any{"delivered": true, "lease_until": nil, "lease_token": "", "last_error": ""}).Error; e != nil {
			return e
		}
		delivered = true
		return nil
	})
	if e != nil {
		return false, e
	}
	return delivered, nil
}

// Capture recipient identity at the source event, so a delayed worker cannot
// create a prior-membership or prior-private-interval episode after rejoin.
//
// The set is computed with three bounded reads instead of a per-member access
// check (T013.02): it runs while the room row lock is held, so its cost is the
// lock span of every message, edit and reaction. The predicate is the same as
// conversationAccess per active company member: an active conversation member
// row, or any active company member for a public room; history starts at the
// member's window (1 for public rooms).
//
// Restrict personal notices before reading and inserting their audience. A
// waiting guest notifies the hosts while holding the room lock. Writing a row
// for every other member and deleting it again serializes needless work.
func captureCommunicationAudience(tx *gorm.DB, event CommunicationEvent, only ...string) error {
	var c Conversation
	if e := tx.Where("company_id = ? AND id = ?", event.CompanyID, event.ConversationID).First(&c).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return nil
		}
		return e
	}
	var members []Membership
	membersQuery := tx.Where("company_id=? AND active=?", event.CompanyID, true)
	roomQuery := tx.Where("company_id = ? AND conversation_id = ? AND active = ?", event.CompanyID, event.ConversationID, true)
	if len(only) > 0 {
		membersQuery = membersQuery.Where("user_id IN ?", only)
		roomQuery = roomQuery.Where("user_id IN ?", only)
	}
	if e := membersQuery.Order("user_id").Find(&members).Error; e != nil {
		return e
	}
	var rows []ConversationMember
	if e := roomQuery.Find(&rows).Error; e != nil {
		return e
	}
	joined := map[string]ConversationMember{}
	for _, row := range rows {
		joined[row.UserID] = row
	}
	// T020: banned users and public readers who left get nothing.
	bans, left, e := roomDeliveryState(tx, c)
	if e != nil {
		return e
	}
	audience := []CommunicationAudience{}
	for _, m := range members {
		var row *ConversationMember
		if cm, member := joined[m.UserID]; member {
			row = &cm
		} else if cm, gone := left[m.UserID]; gone {
			row = &cm
		}
		window := resolveRoomWindow(c, row, bans[m.UserID])
		if !window.Allowed || !window.Deliver {
			continue
		}
		if event.MessageSequence != 0 && event.MessageSequence < window.From {
			continue
		}
		audience = append(audience, CommunicationAudience{EventID: event.ID, UserID: m.UserID, MembershipEpoch: m.AccessEpoch, RecipientEpoch: window.Epoch})
	}
	if len(audience) == 0 {
		return nil
	}
	return tx.Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(&audience, 500).Error
}
func migrateCommunicationAudience(db *gorm.DB) error {
	return db.Transaction(func(tx *gorm.DB) error {
		if e := tx.Exec(`UPDATE communication_inboxes SET membership_epoch=COALESCE((SELECT access_epoch FROM memberships m WHERE m.company_id=communication_inboxes.company_id AND m.user_id=communication_inboxes.user_id),1),recipient_epoch=COALESCE((SELECT epoch FROM conversation_members cm WHERE cm.company_id=communication_inboxes.company_id AND cm.conversation_id=communication_inboxes.conversation_id AND cm.user_id=communication_inboxes.user_id AND cm.active=true),0) WHERE membership_epoch=0`).Error; e != nil {
			return e
		}
		for {
			var events []CommunicationEvent
			if e := tx.Where("audience_captured=?", false).Order("id").Limit(100).Find(&events).Error; e != nil {
				return e
			}
			if len(events) == 0 {
				return nil
			}
			for _, event := range events {
				if e := captureCommunicationAudience(tx, event); e != nil {
					return e
				}
				if e := tx.Model(&event).Update("audience_captured", true).Error; e != nil {
					return e
				}
			}
		}
	})
}
