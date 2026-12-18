package platform

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// AttentionPush is the per-item, per-device native push intent for an Inbox
// attention item. It is separate from CommunicationPush because that worker
// resolves every claimed row as a CommunicationEvent.
type AttentionPush struct {
	ItemID     string `gorm:"primaryKey;size:80"`
	DeviceID   string `gorm:"primaryKey;size:80"`
	EventID    string `gorm:"size:80"`
	CompanyID  string
	UserID     string
	Attempts   int
	Done       bool
	LeaseUntil *time.Time
	LeaseToken string
	CreatedAt  time.Time
}

// Locally delivered items older than this never start a native push, so a new
// device or this feature's rollout cannot replay an old Inbox backlog.
const attentionPushFreshness = 24 * time.Hour

// A provider error (other than an expired registration) retries at most this many attempts.
const attentionPushMaxAttempts = 5

// RunAttentionPush sends {eventId, companyId, attentionId} hints with fixed alert copy for
// open Inbox items after RunAttention has locally delivered them, i.e. after the
// recipient's attention working/quiet-hour, due and snooze policy allowed it.
// Every send re-authorizes the recipient exactly as GET /attention does.
func (s *Server) RunAttentionPush(ctx context.Context, now time.Time) (int, error) {
	providers := s.pushProviders()
	if len(providers) == 0 {
		return 0, nil
	}
	now = now.UTC()
	var candidates []AttentionPush
	if e := s.db.WithContext(ctx).Table("attention_items i").Distinct("i.id AS item_id", "dv.id AS device_id", "i.company_id", "i.recipient_id AS user_id").
		Joins("JOIN attention_deliveries ad ON ad.company_id=i.company_id AND ad.item_id=i.id AND ad.recipient_id=i.recipient_id AND ad.created_at>?", now.Add(-attentionPushFreshness)).
		Joins("JOIN communication_devices dv ON dv.user_id=i.recipient_id AND dv.active=? AND dv.push_provider IN ? AND dv.push_token<>''", true, providers).
		Joins("JOIN sessions ss ON ss.token_hash=dv.session_hash AND ss.user_id=dv.user_id AND ss.expires_at>?", now).
		Joins("JOIN users pu ON pu.id=ss.user_id AND pu.suspended=false AND pu.session_epoch=ss.session_epoch AND pu.session_epoch>0").
		Joins("JOIN memberships pm ON pm.user_id=i.recipient_id AND pm.company_id=i.company_id AND pm.active=true AND pm.access_epoch=i.membership_epoch").
		Joins("LEFT JOIN attention_pushes p ON p.item_id=i.id AND p.device_id=dv.id").
		Where("i.state=? AND p.item_id IS NULL", "open").Order("item_id,device_id").Limit(100).Scan(&candidates).Error; e != nil {
		return 0, e
	}
	for _, job := range candidates {
		job.EventID = newID("attnpush")
		job.CreatedAt = now
		if e := s.db.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).Create(&job).Error; e != nil {
			return 0, e
		}
	}
	// An intent whose last counted attempt never finished (worker crash) is
	// dropped once its lease has expired, like any exhausted intent.
	if e := s.db.WithContext(ctx).Model(&AttentionPush{}).Where("done=? AND attempts>=? AND (lease_until IS NULL OR lease_until<?)", false, attentionPushMaxAttempts, now).Updates(map[string]any{"done": true, "lease_until": nil, "lease_token": ""}); e.Error != nil {
		return 0, e.Error
	} else if e.RowsAffected > 0 {
		slog.Warn("attention push intents dropped after an unfinished final attempt", "count", e.RowsAffected)
	}
	claimed := []AttentionPush{}
	token := newID("lease")
	until := now.Add(time.Minute)
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		q := tx.Where("done=? AND attempts<? AND (lease_until IS NULL OR lease_until<?)", false, attentionPushMaxAttempts, now).Order("item_id,device_id").Limit(100)
		if tx.Dialector.Name() == "postgres" {
			q = q.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"})
		}
		if e := q.Find(&claimed).Error; e != nil {
			return e
		}
		for _, job := range claimed {
			if e := tx.Model(&AttentionPush{}).Where("item_id=? AND device_id=?", job.ItemID, job.DeviceID).Updates(map[string]any{"lease_until": until, "lease_token": token, "attempts": gorm.Expr("attempts+1")}).Error; e != nil {
				return e
			}
		}
		return nil
	})
	if e != nil {
		return 0, e
	}
	sent := 0
	var failures []error
	// T014: every intent has its own deadline and failure handling. A failing
	// intent backs off with jitter (attempts were counted at claim time) and
	// never aborts the batch; shutdown releases the unprocessed claims.
	retry := func(job AttentionPush) {
		finish, cancel := workerFinishContext(ctx)
		defer cancel()
		delay := workerRetryDelay(job.Attempts+1, 30*time.Second, 15*time.Minute)
		_ = s.db.WithContext(finish).Model(&AttentionPush{}).Where("item_id=? AND device_id=? AND lease_token=?", job.ItemID, job.DeviceID, token).Updates(map[string]any{"lease_until": now.Add(delay), "lease_token": ""}).Error
	}
	// drop finishes an intent that exhausted its attempts and logs it with
	// identifiers and an error class only.
	drop := func(job AttentionPush, failure error, class string) {
		finish, cancel := workerFinishContext(ctx)
		defer cancel()
		if e := finishAttentionPush(s.db.WithContext(finish), job, token); e != nil {
			failures = append(failures, e)
			return
		}
		slog.Warn("attention push intent dropped", "item", job.ItemID, "device", job.DeviceID, "attempts", job.Attempts+1, "class", workerErrorClass(failure, class))
	}
	release := func(jobs []AttentionPush) {
		finish, cancel := workerFinishContext(ctx)
		defer cancel()
		for _, job := range jobs {
			_ = s.db.WithContext(finish).Model(&AttentionPush{}).Where("item_id=? AND device_id=? AND lease_token=? AND done=?", job.ItemID, job.DeviceID, token, false).
				Updates(map[string]any{"lease_until": nil, "lease_token": "", "attempts": gorm.Expr("CASE WHEN attempts > 0 THEN attempts-1 ELSE 0 END")}).Error
		}
	}
	for i, job := range claimed {
		if ctx.Err() != nil {
			release(claimed[i:])
			break
		}
		item, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		device, hint, send, e := s.authorizeAttentionPush(item, job, token, now)
		cancel()
		if e != nil {
			failures = append(failures, e)
			if job.Attempts+1 < attentionPushMaxAttempts {
				retry(job)
				continue
			}
			drop(job, e, "failed")
			continue
		}
		if !send {
			continue
		}
		// No transaction or lock is held across the provider call.
		bounded, cancel := context.WithTimeout(ctx, 10*time.Second)
		e = s.sendPush(bounded, device, hint)
		cancel()
		if e != nil && !errors.Is(e, ErrPushDeviceGone) && ctx.Err() != nil {
			release(claimed[i:])
			break
		}
		if e != nil && !errors.Is(e, ErrPushDeviceGone) {
			failures = append(failures, e)
			if job.Attempts+1 < attentionPushMaxAttempts {
				retry(job)
				continue
			}
			drop(job, e, "provider")
			continue
		}
		finish, cancel := workerFinishContext(ctx)
		gone := errors.Is(e, ErrPushDeviceGone)
		delivered := e == nil
		e = s.db.WithContext(finish).Transaction(func(tx *gorm.DB) error {
			if gone {
				if e := retirePushRegistration(tx, device); e != nil {
					return e
				}
			}
			return finishAttentionPush(tx, job, token)
		})
		cancel()
		if e != nil {
			failures = append(failures, e)
			continue
		}
		if delivered {
			sent++
		}
	}
	return sent, errors.Join(failures...)
}

// authorizeAttentionPush re-authorizes one leased intent in a short transaction
// and commits before any provider call. It retires denied/stale intents, defers
// quiet ones, and otherwise returns the device and opaque hint to send.
func (s *Server) authorizeAttentionPush(ctx context.Context, job AttentionPush, token string, now time.Time) (CommunicationDevice, PushHint, bool, error) {
	var device CommunicationDevice
	var hint PushHint
	send := false
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		retire := func() error { return finishAttentionPush(tx, job, token) }
		// A deferral is not a provider attempt: restore the pre-claim count so
		// long quiet hours cannot exhaust the retry budget.
		later := func() error {
			return tx.Model(&AttentionPush{}).Where("item_id=? AND device_id=? AND lease_token=?", job.ItemID, job.DeviceID, token).Updates(map[string]any{"lease_until": now.Add(time.Minute), "lease_token": "", "attempts": job.Attempts}).Error
		}
		// Deferred intents never outlive the delivery freshness window.
		if job.CreatedAt.Before(now.Add(-attentionPushFreshness)) {
			return retire()
		}
		if e := tx.First(&device, "id=? AND user_id=? AND active=?", job.DeviceID, job.UserID, true).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return retire()
			}
			return e
		}
		if device.PushProvider == "" || device.PushToken == "" {
			return retire()
		}
		// Lock order matches HTTP access fences (session, sorted memberships,
		// users, then private source rows) without the company write fence.
		var session SessionRecord
		if e := lockCommunicationRow(tx, "SHARE").First(&session, "user_id=? AND token_hash=? AND expires_at>?", job.UserID, device.SessionHash, now).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return retire()
			}
			return e
		}
		a, e := currentAttentionActorLocked(tx, job.CompanyID, job.UserID)
		if e != nil {
			if attentionMissing(e) {
				return retire()
			}
			return e
		}
		// Retire only on a definite session denial; transient errors retry.
		var u User
		if e := lockCommunicationRow(tx, "SHARE").First(&u, "id=?", session.UserID).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return retire()
			}
			return e
		}
		if !validCurrentSession(session, u) {
			return retire()
		}
		var item AttentionItem
		if e := tx.First(&item, "company_id=? AND recipient_id=? AND id=?", job.CompanyID, job.UserID, job.ItemID).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return retire()
			}
			return e
		}
		if item.State != "open" {
			return retire()
		}
		// Same live SQL scope and source projection as GET /attention.
		var visible int64
		if e := attentionCandidates(tx, a).Where("id=?", item.ID).Count(&visible).Error; e != nil {
			return e
		}
		if visible == 0 {
			return retire()
		}
		if _, e := attentionSource(tx, a, item); e != nil {
			if attentionMissing(e) {
				return retire()
			}
			return e
		}
		var devicePref CommunicationPreference
		e = tx.First(&devicePref, "company_id=? AND device_id=?", job.CompanyID, job.DeviceID).Error
		if e != nil && e != gorm.ErrRecordNotFound {
			return e
		}
		if devicePref.Muted {
			return retire()
		}
		// T026: do not disturb is one setting for every alert. The Inbox still
		// lists the item; only the interruption is suppressed (retired, like a
		// muted device, so ending DND does not replay a backlog of alerts).
		setting, e := loadNotificationSetting(tx, job.CompanyID, job.UserID)
		if e != nil {
			return e
		}
		if setting.dndActive(now) {
			return retire()
		}
		if item.SnoozedUntil != nil && item.SnoozedUntil.After(now) {
			return later()
		}
		pref, e := attentionPreference(tx, item.CompanyID, item.RecipientID)
		if e != nil {
			return e
		}
		at, e := nextAttentionWindow(pref, a.Company.Timezone, now)
		if e != nil {
			return retire()
		}
		if at.After(now) || quietAttention(devicePref, now) {
			return later()
		}
		// Keep the lease for the send; extend it in case earlier sends were slow.
		until := now
		if real := time.Now().UTC(); real.After(until) {
			until = real
		}
		r := tx.Model(&AttentionPush{}).Where("item_id=? AND device_id=? AND lease_token=? AND done=?", job.ItemID, job.DeviceID, token, false).Update("lease_until", until.Add(time.Minute))
		if r.Error != nil {
			return r.Error
		}
		send = r.RowsAffected == 1
		alertKind := item.SourceKind + ":" + item.Kind
		if alertKind == "task:update" && strings.HasPrefix(item.OccurrenceKey, "task:") {
			alertKind = "task:assignment"
		}
		hint = PushHint{EventID: job.EventID, CompanyID: job.CompanyID, AttentionID: item.ID, alertKind: alertKind}
		return nil
	})
	return device, hint, send, e
}
func finishAttentionPush(tx *gorm.DB, job AttentionPush, token string) error {
	return tx.Model(&AttentionPush{}).Where("item_id=? AND device_id=? AND lease_token=?", job.ItemID, job.DeviceID, token).Updates(map[string]any{"done": true, "lease_until": nil, "lease_token": ""}).Error
}
