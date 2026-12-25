package platform

import (
	"context"
	"errors"
	"log/slog"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T027.01: the scheduled-send worker (claim, dispatch, fail, retry, purge).
// The handlers and the model are in connect_schedule.go.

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

// scheduledKeepFor is how long a finished row is kept: 30 days, or the
// message retention period when that is shorter (a failed row keeps the
// sender's text so they can copy it, never longer than a message would).
func (s *Server) scheduledKeepFor() time.Duration {
	keep := scheduledKeepFinished
	if days := s.opts.MessageRetentionDays; days > 0 && time.Duration(days)*24*time.Hour < keep {
		keep = time.Duration(days) * 24 * time.Hour
	}
	return keep
}

// RunScheduledMessagePurge deletes finished rows past scheduledKeepFor, in
// batches of at most 500 ids (a bounded subquery on the finished_at index;
// GORM ignores Limit on Delete). It runs every minute, not every second.
// T051: rows under a retention hold stay. Each room's rows go in one
// transaction that takes the locks a hold takes (room, then company policy)
// and checks the holds again, so a hold that answered success always wins.
func (s *Server) RunScheduledMessagePurge(ctx context.Context, now time.Time) (int, error) {
	cutoff := now.UTC().Add(-s.scheduledKeepFor())
	free, args := scheduledRetentionSource().notHeld("")
	var rows []ConnectScheduledMessage
	if e := s.db.WithContext(ctx).Select("id", "company_id", "conversation_id").Where("status <> ? AND finished_at IS NOT NULL AND finished_at < ?", scheduleScheduled, cutoff).Where(free, args...).Order("finished_at").Limit(500).Find(&rows).Error; e != nil {
		return 0, e
	}
	type room struct{ company, conversation string }
	order, ids := []room{}, map[room][]string{}
	for _, row := range rows {
		key := room{row.CompanyID, row.ConversationID}
		if ids[key] == nil {
			order = append(order, key)
		}
		ids[key] = append(ids[key], row.ID)
	}
	deleted := 0
	var failures []error
	for _, key := range order {
		if ctx.Err() != nil {
			break
		}
		n := 0
		item, cancel := context.WithTimeout(context.WithoutCancel(ctx), communicationJobItemDeadline)
		e := s.db.WithContext(item).Transaction(func(tx *gorm.DB) error {
			if e := lockCompanyReference(tx, key.company); e != nil {
				return e
			}
			var c []Conversation
			if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND id=?", key.company, key.conversation).Limit(1).Find(&c).Error; e != nil {
				return e
			}
			if e := shareCompanyPolicy(tx, key.company); e != nil {
				return e
			}
			res := tx.Where("company_id=? AND id IN ? AND status <> ?", key.company, ids[key], scheduleScheduled).Where(free, args...).Delete(&ConnectScheduledMessage{})
			n = int(res.RowsAffected)
			return res.Error
		})
		cancel()
		if e != nil {
			failures = append(failures, e)
			continue
		}
		deleted += n
	}
	return deleted, errors.Join(failures...)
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
	case api.Code == "mention_rate":
		// The group-mention rate clears within minutes: retry with backoff.
		return nil
	case isMentionRejection(api):
		return &scheduleVerdict{scheduleReasonMention}
	case api.Status == 422 || api.Status == 400:
		// Any other refusal of the content: permanent, but not a mention.
		return &scheduleVerdict{scheduleReasonRejected}
	case api.Status == 404:
		return &scheduleVerdict{scheduleReasonReply}
	case api.Status == 409:
		return &scheduleVerdict{scheduleReasonConflict}
	}
	return nil
}

// isMentionRejection reports verifyMentions' refusals (the only content
// checks that can change between scheduling and dispatch besides the reply).
func isMentionRejection(api *apiError) bool {
	return api.Status == 422 && strings.HasPrefix(api.Message, "Mention")
}

// scheduledDispatchHook runs between the unlocked read of a row and its
// locked re-read (tests use it to commit a concurrent edit there).
var scheduledDispatchHook func(tx *gorm.DB, id string)

// dispatchScheduledMessage posts one claimed row if it is still due, pending,
// leased by token and allowed. Lock order matches every audited room write:
// the company reference, sender and mentioned memberships and users (share),
// the room (update), then the row.
func (s *Server) dispatchScheduledMessage(ctx context.Context, id, token string, now time.Time) (bool, error) {
	var posted *conversationScope
	var version int64
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var row ConnectScheduledMessage
		if e := tx.First(&row, "id = ?", id).Error; e != nil {
			return e
		}
		version = row.Version
		mentions := append([]string{}, row.MentionIDs...)
		ids := append([]string{row.SenderID}, mentions...)
		sort.Strings(ids)
		if e := lockCompanyReference(tx, row.CompanyID); e != nil {
			return e
		}
		var members []Membership
		if e := lockCommunicationRow(tx, "SHARE").Where("company_id = ? AND user_id IN ?", row.CompanyID, ids).Order("user_id").Find(&members).Error; e != nil {
			return e
		}
		var users []User
		if e := lockCommunicationRow(tx, "SHARE").Where("id IN ?", ids).Order("id").Find(&users).Error; e != nil {
			return e
		}
		if scheduledDispatchHook != nil {
			scheduledDispatchHook(tx, id)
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
		if !sameMembers(mentions, row.MentionIDs) {
			// An edit changed the mentions after the unlocked read, so the
			// people locked above are not the ones to check: give the claim
			// back without spending an attempt; the next run locks the right
			// set. (Never a permanent mention_unavailable from a stale read.)
			return tx.Model(&ConnectScheduledMessage{}).Where("id = ? AND lease_token = ?", id, token).Updates(map[string]any{"lease_token": "", "lease_until": nil, "attempts": gorm.Expr("attempts-1")}).Error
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
		if !row.ExternalSeen {
			// T052: written for members only, so not posted to outsiders.
			shared, e := s.externalSharedRooms(tx, row.CompanyID, []string{row.ConversationID})
			if e != nil {
				return e
			}
			if shared[row.ConversationID] {
				return scheduleVerdict{scheduleReasonExternal}
			}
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

// lockScheduledForAudit locks a row whose change is audited: the company
// reference first (a row never changes its company), then the row.
func lockScheduledForAudit(tx *gorm.DB, id string) (ConnectScheduledMessage, error) {
	var at, row ConnectScheduledMessage
	if e := tx.Select("company_id").First(&at, "id = ?", id).Error; e != nil {
		return row, e
	}
	if e := lockCompanyReference(tx, at.CompanyID); e != nil {
		return row, e
	}
	return row, lockCommunicationRow(tx, "UPDATE").First(&row, "id = ?", id).Error
}

// failScheduledMessage records a permanent failure, unless the row changed
// since the verdict (an edit or cancel won; the next run decides again).
func (s *Server) failScheduledMessage(ctx context.Context, id, token string, version int64, reason string, now time.Time) error {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	return s.db.WithContext(finish).Transaction(func(tx *gorm.DB) error {
		row, e := lockScheduledForAudit(tx, id)
		if e != nil {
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
		row, e := lockScheduledForAudit(tx, id)
		if e != nil {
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

// sameMembers reports whether two id lists hold the same set.
func sameMembers(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	x, y := append([]string{}, a...), append([]string{}, b...)
	sort.Strings(x)
	sort.Strings(y)
	for i := range x {
		if x[i] != y[i] {
			return false
		}
	}
	return true
}
