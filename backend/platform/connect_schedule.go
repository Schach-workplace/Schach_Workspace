package platform

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"sort"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T027.01–02: scheduled send.
//
// A scheduled message is the sender's private row until it is dispatched:
// nobody else lists or reads it. The sender picks a local wall time in an
// IANA zone; the server resolves it to one UTC instant (a DST gap is refused,
// a repeated local hour needs the chosen instant) and stores both.
//
// Dispatch is a leased worker job (RunScheduledMessages, every second, on the
// T014 worker schedule): due rows are claimed with SKIP LOCKED and a lease
// token, the attempt is counted at claim time, transient failures back off
// with jitter and give up after scheduledMaxAttempts ("delivery_failed",
// listed as dead letters). Each dispatch commits the message and the row's
// "sent" state in ONE transaction, after a compare-and-set on (status,
// lease token, version), so two workers, a lease that expired mid-dispatch
// or a retry can never post twice.
//
// At dispatch the sender is authorized again from scratch, without a session
// (signing out does not cancel a schedule): active company membership and
// account, the same company access epoch and room membership epoch as when
// the message was scheduled or last edited, the room's access rule
// (conversationAccess: bans, left state, history window) and the posting
// policy (canPost: announcement rule, archive, viewer, blocks), then the
// mentions and reply target through the normal send path (postMessage). A
// sender who is no longer allowed gets no message; the row turns "failed"
// with a fixed reason the sender sees.
//
// Cancel and edit are compare-and-set on the row version. The dispatch takes
// the room lock, then the row lock; edit takes the same locks in the same
// order and cancel takes only the row lock, so whichever commits first wins
// and the loser reports it: a cancel or edit after the dispatch answers 409
// scheduled_already_sent with the message ID.

const (
	scheduleScheduled = "scheduled"
	scheduleSent      = "sent"
	scheduleCancelled = "cancelled"
	scheduleFailed    = "failed"

	scheduledMaxAttempts  = 10
	scheduledLease        = time.Minute
	scheduledMinLead      = time.Minute
	scheduledMaxLead      = 366 * 24 * time.Hour
	scheduledMaxPending   = 100
	scheduledKeepFinished = 30 * 24 * time.Hour
)

// Failure reasons are fixed tokens the clients translate.
const (
	scheduleReasonNotAllowed     = "not_allowed"
	scheduleReasonRoomGone       = "room_unavailable"
	scheduleReasonAccount        = "account_inactive"
	scheduleReasonAccessChanged  = "access_changed"
	scheduleReasonReply          = "reply_unavailable"
	scheduleReasonMention        = "mention_unavailable"
	scheduleReasonConflict       = "conflict"
	scheduleReasonDeliveryFailed = "delivery_failed"
)

// ConnectScheduledMessage is one scheduled send (migration 79).
type ConnectScheduledMessage struct {
	ID              string    `json:"id" gorm:"primaryKey;size:80"`
	CompanyID       string    `json:"-" gorm:"size:80;not null;uniqueIndex:connect_scheduled_messages_client,priority:1;index:connect_scheduled_messages_sender,priority:1"`
	ConversationID  string    `json:"conversationId" gorm:"size:80;not null"`
	SenderID        string    `json:"-" gorm:"size:80;not null;uniqueIndex:connect_scheduled_messages_client,priority:2;index:connect_scheduled_messages_sender,priority:2"`
	ClientMessageID string    `json:"clientMessageId" gorm:"size:100;not null;uniqueIndex:connect_scheduled_messages_client,priority:3"`
	RequestHash     string    `json:"-" gorm:"not null;default:''"`
	Body            string    `json:"body" gorm:"not null;default:''"`
	Format          string    `json:"format,omitempty" gorm:"not null;default:''"`
	MentionIDs      []string  `json:"mentionIds" gorm:"serializer:json;type:jsonb"`
	MentionAll      bool      `json:"mentionAll" gorm:"not null;default:false"`
	ReplyToID       string    `json:"replyToId" gorm:"size:80;not null;default:''"`
	SendAt          time.Time `json:"sendAt" gorm:"not null;index:connect_scheduled_messages_due"`
	TimeZone        string    `json:"timeZone" gorm:"size:64;not null"`
	LocalTime       string    `json:"localTime" gorm:"size:16;not null"`
	Status          string    `json:"status" gorm:"size:20;not null;index:connect_scheduled_messages_sender,priority:3"`
	Version         int64     `json:"version" gorm:"not null;default:1"`
	FailureReason   string    `json:"failureReason,omitempty" gorm:"size:40;not null;default:''"`
	MessageID       string    `json:"messageId,omitempty" gorm:"size:80;not null;default:''"`
	Dismissed       bool      `json:"-" gorm:"not null;default:false"`
	MembershipEpoch int64     `json:"-" gorm:"not null;default:0"`
	// AccessEpochGranted is a snapshot of the sender's company access epoch
	// when scheduled or last edited (a read of memberships.access_epoch,
	// never a write to it): dispatch fails if it moved.
	AccessEpochGranted int64      `json:"-" gorm:"column:access_epoch;not null;default:0"`
	LeaseToken         string     `json:"-" gorm:"size:80;not null;default:''"`
	LeaseUntil         *time.Time `json:"-"`
	Attempts           int        `json:"-" gorm:"not null;default:0"`
	DeadLetteredAt     *time.Time `json:"-"`
	LastError          string     `json:"-" gorm:"size:40;not null;default:''"`
	CreatedAt          time.Time  `json:"createdAt" gorm:"not null"`
	UpdatedAt          time.Time  `json:"updatedAt" gorm:"not null"`
	FinishedAt         *time.Time `json:"finishedAt,omitempty"`
}

// resolveScheduleTime turns a local wall time ("2006-01-02T15:04") in an IANA
// zone into one UTC instant. Every instant whose wall clock in the zone is the
// requested one is a candidate: none is a DST gap (refused); two is a
// repeated hour, and chosen (an RFC3339 instant) must name one of them. A
// single candidate must match chosen when chosen is given.
func resolveScheduleTime(local, zone, chosen string) (time.Time, error) {
	if zone == "" || zone == "Local" || len(zone) > 64 {
		return time.Time{}, invalid("Choose an IANA time zone.")
	}
	loc, e := time.LoadLocation(zone)
	if e != nil {
		return time.Time{}, invalid("Choose an IANA time zone.")
	}
	anchor, e := time.Parse("2006-01-02T15:04", local)
	if e != nil {
		return time.Time{}, invalid("Choose a date and time (YYYY-MM-DDTHH:MM).")
	}
	candidates := []time.Time{}
	for minutes := -15 * 60; minutes <= 15*60; minutes += 15 {
		instant := anchor.Add(time.Duration(minutes) * time.Minute)
		if instant.In(loc).Format("2006-01-02T15:04") == local {
			candidates = append(candidates, instant.UTC())
		}
	}
	var picked *time.Time
	if chosen != "" {
		at, e := time.Parse(time.RFC3339Nano, chosen)
		if e != nil {
			return time.Time{}, invalid("sendAt must be an RFC3339 instant.")
		}
		for i := range candidates {
			if candidates[i].Equal(at) {
				picked = &candidates[i]
			}
		}
		if picked == nil {
			return time.Time{}, &apiError{Status: 422, Code: "schedule_time_mismatch", Message: "The chosen instant is not that local time in the selected time zone."}
		}
		return *picked, nil
	}
	switch len(candidates) {
	case 0:
		return time.Time{}, &apiError{Status: 422, Code: "schedule_time_gap", Message: "That local time does not exist in the selected time zone (the clocks skip it). Choose another time."}
	case 1:
		return candidates[0], nil
	}
	return time.Time{}, &apiError{Status: 422, Code: "schedule_time_ambiguous", Message: "That local time happens twice in the selected time zone. Choose which one."}
}

func checkScheduleWindow(at, now time.Time) error {
	if at.Before(now.Add(scheduledMinLead)) {
		return invalid("Pick a time at least one minute from now.")
	}
	if at.After(now.Add(scheduledMaxLead)) {
		return invalid("Pick a time within the next year.")
	}
	return nil
}

func scheduledAlreadySent(row ConnectScheduledMessage) error {
	return &apiError{Status: 409, Code: "scheduled_already_sent", Message: "This message was already sent.", Rows: nil}
}

func scheduledNotPending(row ConnectScheduledMessage) error {
	if row.Status == scheduleSent {
		return scheduledAlreadySent(row)
	}
	return &apiError{Status: 409, Code: "scheduled_not_pending", Message: "This scheduled message is no longer pending."}
}

// scheduleConflict answers a lost race with the current row, so the client
// can show what happened (sent, cancelled, failed or edited elsewhere).
func scheduleConflict(w http.ResponseWriter, e error, row *ConnectScheduledMessage) error {
	var api *apiError
	if row == nil || !errors.As(e, &api) || api.Status != 409 {
		return e
	}
	return respond(w, 409, map[string]any{"error": map[string]any{"code": api.Code, "message": api.Message}, "scheduledMessage": row})
}

type scheduleInput struct {
	ClientMessageID string   `json:"clientMessageId"`
	Body            string   `json:"body"`
	Format          string   `json:"format,omitempty"`
	MentionIDs      []string `json:"mentionIds"`
	MentionAll      bool     `json:"mentionAll"`
	ReplyToID       string   `json:"replyToId"`
	MediaIDs        []string `json:"mediaIds"`
	LocalTime       string   `json:"localTime"`
	TimeZone        string   `json:"timeZone"`
	SendAt          string   `json:"sendAt"`
}

// checkScheduledContent validates the message part of a schedule the way a
// send does, except the group-mention rate (checked at dispatch).
func checkScheduledContent(tx *gorm.DB, a *conversationScope, row *ConnectScheduledMessage) error {
	if e := verifyMentions(tx, a, SendMessageInput{MentionIDs: row.MentionIDs}); e != nil {
		return e
	}
	if row.MentionAll && !a.canManage() {
		return denied()
	}
	if row.ReplyToID != "" {
		parent, e := scopedMessage(tx, a, row.ReplyToID)
		if e != nil {
			return e
		}
		if parent.Removed {
			return missing()
		}
	}
	return nil
}

// createScheduledMessage (POST .../conversations/{id}/scheduled-messages).
func (s *Server) createScheduledMessage(w http.ResponseWriter, r *http.Request) error {
	var input scheduleInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !clean(input.ClientMessageID, 100) {
		return invalid("A durable client message ID up to 100 characters is required.")
	}
	if len(input.MediaIDs) > 0 {
		return invalid("Scheduled messages cannot include attachments. Send the attachment now or schedule text only.")
	}
	if input.MentionIDs == nil {
		input.MentionIDs = []string{}
	}
	input.MediaIDs = nil
	if len(input.MentionIDs) > 100 {
		return invalid("Mention at most 100 current participants.")
	}
	if e := validateMessageContent(input.Format, input.Body); e != nil {
		return e
	}
	if !clean(input.ReplyToID, 80) && input.ReplyToID != "" {
		return invalid("Choose a message to reply to.")
	}
	now := time.Now().UTC()
	at, e := resolveScheduleTime(input.LocalTime, input.TimeZone, input.SendAt)
	if e != nil {
		return e
	}
	hash := payloadHash(map[string]any{"message": input, "sendAt": at})
	var result ConnectScheduledMessage
	e = s.withCommunicationTransaction(r, input.MentionIDs, func(tx *gorm.DB, a *conversationScope) error {
		if !a.canPost() {
			return denied()
		}
		var old ConnectScheduledMessage
		e := tx.Where("company_id = ? AND sender_id = ? AND client_message_id = ?", a.CompanyID, a.UserID, input.ClientMessageID).First(&old).Error
		if e == nil {
			if old.RequestHash != hash || old.ConversationID != a.Conversation.ID {
				return conflict()
			}
			result = old
			return nil
		}
		if e != gorm.ErrRecordNotFound {
			return e
		}
		if e := checkScheduleWindow(at, now); e != nil {
			return e
		}
		var sent int64
		if e := tx.Model(&Message{}).Where("company_id = ? AND conversation_id = ? AND sender_id = ? AND client_message_id = ?", a.CompanyID, a.Conversation.ID, a.UserID, input.ClientMessageID).Count(&sent).Error; e != nil {
			return e
		}
		if sent > 0 {
			return conflict()
		}
		var pending int64
		if e := tx.Model(&ConnectScheduledMessage{}).Where("company_id = ? AND sender_id = ? AND status = ?", a.CompanyID, a.UserID, scheduleScheduled).Count(&pending).Error; e != nil {
			return e
		}
		if pending >= scheduledMaxPending {
			return invalid("You can have at most 100 scheduled messages. Send or cancel some first.")
		}
		loc, _ := time.LoadLocation(input.TimeZone)
		result = ConnectScheduledMessage{ID: newID("sch"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, SenderID: a.UserID, ClientMessageID: input.ClientMessageID, RequestHash: hash, Body: input.Body, Format: input.Format, MentionIDs: input.MentionIDs, MentionAll: input.MentionAll, ReplyToID: input.ReplyToID, SendAt: at, TimeZone: input.TimeZone, LocalTime: at.In(loc).Format("2006-01-02T15:04"), Status: scheduleScheduled, Version: 1, MembershipEpoch: a.Epoch, AccessEpochGranted: a.AccessEpoch, CreatedAt: now, UpdatedAt: now}
		if e := checkScheduledContent(tx, a, &result); e != nil {
			return e
		}
		if e := tx.Create(&result).Error; e != nil {
			return e
		}
		return connectAudit(tx, a.CompanyID, a.UserID, "scheduled:"+result.ID, "scheduled_message_created", nil, scheduleAudit(result))
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"scheduledMessage": result})
}

func scheduleAudit(row ConnectScheduledMessage) map[string]any {
	out := map[string]any{"conversationId": row.ConversationID, "status": row.Status, "version": row.Version, "sendAt": row.SendAt.UTC().Format(time.RFC3339), "timeZone": row.TimeZone}
	if row.FailureReason != "" {
		out["reason"] = row.FailureReason
	}
	if row.MessageID != "" {
		out["messageId"] = row.MessageID
	}
	return out
}

// listScheduledMessages (GET /api/companies/{cid}/connect/v2/scheduled-messages)
// lists the caller's own pending and failed (not dismissed) schedules, and
// recently finished ones with ?include=finished. Optional ?conversationId=.
func (s *Server) listScheduledMessages(w http.ResponseWriter, r *http.Request) error {
	w.Header().Set("Cache-Control", "no-store")
	query := r.URL.Query()
	rows := []ConnectScheduledMessage{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		q := tx.Where("company_id = ? AND sender_id = ?", a.CompanyID, a.UserID)
		if room := query.Get("conversationId"); room != "" {
			q = q.Where("conversation_id = ?", room)
		}
		if query.Get("include") == "finished" {
			q = q.Where("dismissed = ?", false)
		} else {
			q = q.Where("dismissed = ? AND status IN ?", false, []string{scheduleScheduled, scheduleFailed})
		}
		return q.Order("send_at, id").Limit(200).Find(&rows).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"scheduledMessages": rows})
}

type scheduleEditInput struct {
	ExpectedVersion int64     `json:"expectedVersion"`
	Body            *string   `json:"body"`
	Format          *string   `json:"format"`
	MentionIDs      *[]string `json:"mentionIds"`
	MentionAll      *bool     `json:"mentionAll"`
	LocalTime       *string   `json:"localTime"`
	TimeZone        *string   `json:"timeZone"`
	SendAt          *string   `json:"sendAt"`
}

// editScheduledMessage (PATCH .../conversations/{id}/scheduled-messages/{sid})
// changes the text, mentions or time of a pending schedule. The editor must
// still be allowed to post in the room; the edit re-records the current
// access epochs (the sender confirmed the message under them).
func (s *Server) editScheduledMessage(w http.ResponseWriter, r *http.Request) error {
	var input scheduleEditInput
	if e := decode(w, r, &input); e != nil {
		return e
	}
	extra := []string{}
	if input.MentionIDs != nil {
		extra = *input.MentionIDs
	}
	now := time.Now().UTC()
	var result ConnectScheduledMessage
	var current *ConnectScheduledMessage
	e := s.withCommunicationTransaction(r, extra, func(tx *gorm.DB, a *conversationScope) error {
		var row ConnectScheduledMessage
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id = ? AND sender_id = ? AND id = ? AND conversation_id = ?", a.CompanyID, a.UserID, r.PathValue("sid"), a.Conversation.ID).First(&row).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return missing()
			}
			return e
		}
		if row.Status != scheduleScheduled {
			current = &row
			return scheduledNotPending(row)
		}
		if row.Version != input.ExpectedVersion {
			current = &row
			return conflict()
		}
		if !a.canPost() {
			return denied()
		}
		next := row
		if input.Body != nil {
			next.Body = *input.Body
		}
		if input.Format != nil {
			next.Format = *input.Format
		}
		if e := validateMessageContent(next.Format, next.Body); e != nil {
			return e
		}
		if input.MentionIDs != nil {
			next.MentionIDs = *input.MentionIDs
		}
		if input.MentionAll != nil {
			next.MentionAll = *input.MentionAll
		}
		if len(next.MentionIDs) > 100 {
			return invalid("Mention at most 100 current participants.")
		}
		if input.LocalTime != nil || input.TimeZone != nil || input.SendAt != nil {
			local, zone, chosen := next.LocalTime, next.TimeZone, ""
			if input.LocalTime != nil {
				local = *input.LocalTime
			}
			if input.TimeZone != nil {
				zone = *input.TimeZone
			}
			if input.SendAt != nil {
				chosen = *input.SendAt
			}
			at, e := resolveScheduleTime(local, zone, chosen)
			if e != nil {
				return e
			}
			if e := checkScheduleWindow(at, now); e != nil {
				return e
			}
			loc, _ := time.LoadLocation(zone)
			next.SendAt, next.TimeZone, next.LocalTime = at, zone, at.In(loc).Format("2006-01-02T15:04")
		}
		if e := checkScheduledContent(tx, a, &next); e != nil {
			return e
		}
		next.Version, next.UpdatedAt, next.MembershipEpoch, next.AccessEpochGranted = row.Version+1, now, a.Epoch, a.AccessEpoch
		res := tx.Model(&ConnectScheduledMessage{}).Where("id = ? AND status = ? AND version = ?", row.ID, scheduleScheduled, row.Version).Select("body", "format", "mention_ids", "mention_all", "send_at", "time_zone", "local_time", "version", "updated_at", "membership_epoch", "access_epoch").Updates(&next)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return conflict()
		}
		result = next
		return connectAudit(tx, a.CompanyID, a.UserID, "scheduled:"+row.ID, "scheduled_message_edited", scheduleAudit(row), scheduleAudit(next))
	})
	if e != nil {
		return scheduleConflict(w, e, current)
	}
	return respond(w, 200, map[string]any{"scheduledMessage": result})
}

// cancelScheduledMessage (POST /api/companies/{cid}/connect/v2/scheduled-messages/{sid}/cancel)
// works without room access, so a sender who lost the room can still stop a
// schedule. ?dismiss also hides a finished (failed, sent, cancelled) row.
func (s *Server) cancelScheduledMessage(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ExpectedVersion int64 `json:"expectedVersion"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	now := time.Now().UTC()
	var result ConnectScheduledMessage
	var current *ConnectScheduledMessage
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		var row ConnectScheduledMessage
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id = ? AND sender_id = ? AND id = ?", a.CompanyID, a.UserID, r.PathValue("sid")).First(&row).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return missing()
			}
			return e
		}
		if row.Status != scheduleScheduled {
			current = &row
			return scheduledNotPending(row)
		}
		if row.Version != input.ExpectedVersion {
			current = &row
			return conflict()
		}
		// Compare-and-set: under PostgreSQL a dispatch holding the row lock
		// commits first and this matches nothing.
		res := tx.Model(&ConnectScheduledMessage{}).Where("id = ? AND status = ? AND version = ?", row.ID, scheduleScheduled, row.Version).Updates(map[string]any{"status": scheduleCancelled, "version": row.Version + 1, "updated_at": now, "finished_at": now, "body": "", "lease_token": "", "lease_until": nil})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			var fresh ConnectScheduledMessage
			if e := tx.First(&fresh, "id = ?", row.ID).Error; e != nil {
				return e
			}
			current = &fresh
			return scheduledNotPending(fresh)
		}
		before := row
		row.Status, row.Version, row.UpdatedAt, row.FinishedAt, row.Body = scheduleCancelled, row.Version+1, now, &now, ""
		result = row
		return connectAudit(tx, a.CompanyID, a.UserID, "scheduled:"+row.ID, "scheduled_message_cancelled", scheduleAudit(before), scheduleAudit(row))
	})
	if e != nil {
		return scheduleConflict(w, e, current)
	}
	return respond(w, 200, map[string]any{"scheduledMessage": result})
}

// dismissScheduledMessage (POST .../scheduled-messages/{sid}/dismiss) hides a
// finished row from the default list and drops its stored text.
func (s *Server) dismissScheduledMessage(w http.ResponseWriter, r *http.Request) error {
	e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		res := tx.Model(&ConnectScheduledMessage{}).Where("company_id = ? AND sender_id = ? AND id = ? AND status <> ?", a.CompanyID, a.UserID, r.PathValue("sid"), scheduleScheduled).Updates(map[string]any{"dismissed": true, "body": ""})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return missing()
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"ok": true})
}

// RunScheduledMessages claims due scheduled messages and dispatches each in
// its own transaction. It returns how many were posted.
func (s *Server) RunScheduledMessages(ctx context.Context, now time.Time, limit int) (int, error) {
	if limit < 1 || limit > 500 {
		limit = 100
	}
	now = now.UTC()
	claimed := []ConnectScheduledMessage{}
	token := newID("lease")
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		query := tx.Select("id").Where("status = ? AND send_at <= ? AND (lease_until IS NULL OR lease_until < ?)", scheduleScheduled, now, now).Order("send_at, id").Limit(limit)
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
			ids = append(ids, row.ID)
		}
		until := now.Add(scheduledLease)
		return tx.Model(&ConnectScheduledMessage{}).Where("id IN ? AND status = ? AND (lease_until IS NULL OR lease_until < ?)", ids, scheduleScheduled, now).Updates(map[string]any{"lease_token": token, "lease_until": until, "attempts": gorm.Expr("attempts+1")}).Error
	})
	if e != nil {
		return 0, e
	}
	sent := 0
	var failures []error
	for i, row := range claimed {
		if ctx.Err() != nil {
			s.releaseScheduledClaims(ctx, claimed[i:], token)
			break
		}
		item, cancel := context.WithTimeout(context.WithoutCancel(ctx), communicationJobItemDeadline)
		ok, e := s.dispatchScheduledMessage(item, row.ID, token, now)
		cancel()
		if ok {
			sent++
		}
		if e != nil {
			failures = append(failures, e)
		}
	}
	if e := s.purgeFinishedSchedules(ctx, now); e != nil {
		failures = append(failures, e)
	}
	return sent, errors.Join(failures...)
}

func (s *Server) releaseScheduledClaims(ctx context.Context, rows []ConnectScheduledMessage, token string) {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	ids := []string{}
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	_ = s.db.WithContext(finish).Model(&ConnectScheduledMessage{}).Where("id IN ? AND lease_token = ?", ids, token).Updates(map[string]any{"lease_token": "", "lease_until": nil, "attempts": gorm.Expr("attempts-1")}).Error
}

// purgeFinishedSchedules drops rows finished more than 30 days ago (their
// text was already cleared when sent or cancelled; failed rows keep theirs
// until then so the sender can copy it).
func (s *Server) purgeFinishedSchedules(ctx context.Context, now time.Time) error {
	return s.db.WithContext(ctx).Where("status <> ? AND finished_at IS NOT NULL AND finished_at < ?", scheduleScheduled, now.Add(-scheduledKeepFinished)).Limit(500).Delete(&ConnectScheduledMessage{}).Error
}

// scheduleVerdict is a permanent dispatch outcome: the row fails with reason.
type scheduleVerdict struct{ reason string }

func (v scheduleVerdict) Error() string { return "scheduled message failed: " + v.reason }

// dispatchVerdict maps a send-path error to a permanent reason, or nil for a
// transient error that should be retried.
func dispatchVerdict(e error) *scheduleVerdict {
	var verdict scheduleVerdict
	if errors.As(e, &verdict) {
		return &verdict
	}
	var api *apiError
	if !errors.As(e, &api) {
		return nil
	}
	switch {
	case api.Code == "room_banned" || api.Status == 403:
		return &scheduleVerdict{scheduleReasonNotAllowed}
	case api.Code == "mention_rate" || api.Status == 422:
		return &scheduleVerdict{scheduleReasonMention}
	case api.Status == 404:
		return &scheduleVerdict{scheduleReasonReply}
	case api.Status == 409:
		return &scheduleVerdict{scheduleReasonConflict}
	}
	return nil
}

// dispatchScheduledMessage posts one claimed row if it is still due, pending,
// leased by token and allowed. Lock order matches the send path: sender and
// mentioned memberships and users (share), the room (update), then the row.
func (s *Server) dispatchScheduledMessage(ctx context.Context, id, token string, now time.Time) (bool, error) {
	var posted *conversationScope
	var version int64
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var row ConnectScheduledMessage
		if e := tx.First(&row, "id = ?", id).Error; e != nil {
			return e
		}
		version = row.Version
		ids := append([]string{row.SenderID}, row.MentionIDs...)
		sort.Strings(ids)
		var members []Membership
		if e := lockCommunicationRow(tx, "SHARE").Where("company_id = ? AND user_id IN ?", row.CompanyID, ids).Order("user_id").Find(&members).Error; e != nil {
			return e
		}
		var users []User
		if e := lockCommunicationRow(tx, "SHARE").Where("id IN ?", ids).Order("id").Find(&users).Error; e != nil {
			return e
		}
		var room Conversation
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id = ? AND id = ?", row.CompanyID, row.ConversationID).First(&room).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return scheduleVerdict{scheduleReasonRoomGone}
			}
			return e
		}
		// The row lock comes after the room lock, as in edit; re-read the
		// row under it: an edit or cancel that committed first is seen here.
		if e := lockCommunicationRow(tx, "UPDATE").First(&row, "id = ?", id).Error; e != nil {
			return e
		}
		version = row.Version
		if row.Status != scheduleScheduled || row.LeaseToken != token {
			return nil
		}
		if row.SendAt.After(now) {
			// Edited to a later time: give the lease back, keep the attempt
			// count unchanged.
			return tx.Model(&ConnectScheduledMessage{}).Where("id = ? AND lease_token = ?", id, token).Updates(map[string]any{"lease_token": "", "lease_until": nil, "attempts": gorm.Expr("attempts-1")}).Error
		}
		active, current := map[string]Membership{}, map[string]User{}
		for _, m := range members {
			active[m.UserID] = m
		}
		for _, u := range users {
			current[u.ID] = u
		}
		sender := active[row.SenderID]
		if !sender.Active || current[row.SenderID].ID == "" || current[row.SenderID].Suspended {
			return scheduleVerdict{scheduleReasonAccount}
		}
		scope, e := conversationAccess(tx, row.SenderID, row.CompanyID, row.ConversationID)
		if e != nil {
			if verdict := dispatchVerdict(e); verdict != nil {
				if verdict.reason == scheduleReasonReply {
					verdict.reason = scheduleReasonRoomGone
				}
				return *verdict
			}
			return e
		}
		if scope.AccessEpoch != row.AccessEpochGranted || scope.Epoch != row.MembershipEpoch {
			return scheduleVerdict{scheduleReasonAccessChanged}
		}
		if !scope.canPost() {
			return scheduleVerdict{scheduleReasonNotAllowed}
		}
		for _, uid := range row.MentionIDs {
			if !active[uid].Active || current[uid].ID == "" || current[uid].Suspended {
				return scheduleVerdict{scheduleReasonMention}
			}
		}
		if e := validateMessageContent(row.Format, row.Body); e != nil {
			return scheduleVerdict{scheduleReasonConflict}
		}
		// Compare-and-set the row first: this commit is the only one that
		// can turn it from scheduled to sent.
		res := tx.Model(&ConnectScheduledMessage{}).Where("id = ? AND status = ? AND lease_token = ? AND version = ?", id, scheduleScheduled, token, row.Version).Updates(map[string]any{"status": scheduleSent, "version": row.Version + 1, "updated_at": now, "finished_at": now, "lease_token": "", "lease_until": nil})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return nil
		}
		input := SendMessageInput{MentionIDs: row.MentionIDs, MentionAll: row.MentionAll, MediaIDs: []string{}, ClientMessageID: row.ClientMessageID, Body: row.Body, Format: row.Format, ReplyToID: row.ReplyToID}
		if input.MentionIDs == nil {
			input.MentionIDs = []string{}
		}
		message, _, e := s.postMessage(tx, scope, outgoingMessage{Input: input, Hash: payloadHash(input)})
		if e != nil {
			return e
		}
		// The sent row keeps no copy of the text: the message is the record.
		if e := tx.Model(&ConnectScheduledMessage{}).Where("id = ?", id).Updates(map[string]any{"message_id": message.ID, "body": ""}).Error; e != nil {
			return e
		}
		row.Status, row.Version, row.MessageID = scheduleSent, row.Version+1, message.ID
		if e := connectAudit(tx, row.CompanyID, row.SenderID, "scheduled:"+row.ID, "scheduled_message_sent", nil, scheduleAudit(row)); e != nil {
			return e
		}
		posted = scope
		return nil
	})
	if e == nil {
		if posted != nil {
			s.realtime.publish(posted.CompanyID, posted.Conversation.ID)
			return true, nil
		}
		return false, nil
	}
	if verdict := dispatchVerdict(e); verdict != nil {
		return false, s.failScheduledMessage(ctx, id, token, version, verdict.reason, now)
	}
	return false, s.retryScheduledMessage(ctx, id, token, e, now)
}

// failScheduledMessage records a permanent failure, unless the row changed
// since the verdict (an edit or cancel won; the next run decides again).
func (s *Server) failScheduledMessage(ctx context.Context, id, token string, version int64, reason string, now time.Time) error {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	return s.db.WithContext(finish).Transaction(func(tx *gorm.DB) error {
		var row ConnectScheduledMessage
		if e := lockCommunicationRow(tx, "UPDATE").First(&row, "id = ?", id).Error; e != nil {
			return e
		}
		if row.Status != scheduleScheduled || row.LeaseToken != token {
			return nil
		}
		if row.Version != version {
			return tx.Model(&ConnectScheduledMessage{}).Where("id = ? AND lease_token = ?", id, token).Updates(map[string]any{"lease_token": "", "lease_until": nil}).Error
		}
		res := tx.Model(&ConnectScheduledMessage{}).Where("id = ? AND status = ? AND version = ? AND lease_token = ?", id, scheduleScheduled, version, token).Updates(map[string]any{"status": scheduleFailed, "failure_reason": reason, "version": version + 1, "updated_at": now, "finished_at": now, "lease_token": "", "lease_until": nil})
		if res.Error != nil || res.RowsAffected != 1 {
			return res.Error
		}
		slog.Info("scheduled message not sent", "scheduled", id, "reason", reason)
		row.Status, row.FailureReason, row.Version = scheduleFailed, reason, version+1
		return connectAudit(tx, row.CompanyID, row.SenderID, "scheduled:"+row.ID, "scheduled_message_failed", nil, scheduleAudit(row))
	})
}

// retryScheduledMessage backs off a transient failure; at the attempt cap the
// row fails with delivery_failed and is listed as a dead letter.
func (s *Server) retryScheduledMessage(ctx context.Context, id, token string, failure error, now time.Time) error {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	class := workerErrorClass(failure, "failed")
	e := s.db.WithContext(finish).Transaction(func(tx *gorm.DB) error {
		var row ConnectScheduledMessage
		if e := lockCommunicationRow(tx, "UPDATE").First(&row, "id = ?", id).Error; e != nil {
			return e
		}
		if row.Status != scheduleScheduled || row.LeaseToken != token {
			return nil
		}
		if row.Attempts >= scheduledMaxAttempts {
			at := now
			if e := tx.Model(&ConnectScheduledMessage{}).Where("id = ? AND lease_token = ?", id, token).Updates(map[string]any{"status": scheduleFailed, "failure_reason": scheduleReasonDeliveryFailed, "version": row.Version + 1, "updated_at": now, "finished_at": now, "dead_lettered_at": at, "last_error": class, "lease_token": "", "lease_until": nil}).Error; e != nil {
				return e
			}
			slog.Warn("scheduled message dead-lettered", "scheduled", id, "attempts", row.Attempts, "class", class)
			row.Status, row.FailureReason, row.Version = scheduleFailed, scheduleReasonDeliveryFailed, row.Version+1
			return connectAudit(tx, row.CompanyID, row.SenderID, "scheduled:"+row.ID, "scheduled_message_failed", nil, scheduleAudit(row))
		}
		retry := now.Add(workerRetryDelay(row.Attempts, 5*time.Second, 10*time.Minute))
		return tx.Model(&ConnectScheduledMessage{}).Where("id = ? AND lease_token = ?", id, token).Updates(map[string]any{"lease_token": "", "lease_until": retry, "last_error": class}).Error
	})
	if e != nil {
		return e
	}
	return failure
}

func (s *Server) scheduledMessageRoutes() {
	s.route("POST /api/companies/{cid}/conversations/{id}/scheduled-messages", s.createScheduledMessage)
	s.route("PATCH /api/companies/{cid}/conversations/{id}/scheduled-messages/{sid}", s.editScheduledMessage)
	s.route("GET /api/companies/{cid}/connect/v2/scheduled-messages", s.listScheduledMessages)
	s.route("POST /api/companies/{cid}/connect/v2/scheduled-messages/{sid}/cancel", s.cancelScheduledMessage)
	s.route("POST /api/companies/{cid}/connect/v2/scheduled-messages/{sid}/dismiss", s.dismissScheduledMessage)
	s.route("POST /api/companies/{cid}/conversations/{id}/forwards", s.forwardMessage)
	s.route("GET /api/companies/{cid}/conversations/{id}/forwards/preview", s.previewForward)
}
