package platform

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"sync"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T030: Android native call delivery.
//
// An Android build with the native Telecom bridge registers its device with
// callDelivery "android_telecom_v1". For such a device an incoming call is
// an FCM data message (high priority, no notification block), so the app's
// own messaging service can ring through the OS call surface instead of the
// system tray showing a plain notification. The message carries opaque ids
// and fixed classes only: no title, body, caller or room name and no secret.
// The device re-validates the invitation with the server (GET
// /calls/incoming and /calls/{call}, T028) before anything it shows is
// authoritative, and answering always goes through T028's /answer.
//
// When the person's invitation stops ringing (answered on another device,
// cancelled, declined, missed, ended, or access withdrawn), every native
// device that was sent the invitation gets one call_cancel data message.
// The person-scoped call_invitation_changed event (T028) still reaches a
// running app first; the cancel covers a backgrounded or locked phone.
// Older builds and other platforms keep the previous notification message.

const callDeliveryAndroidTelecom = "android_telecom_v1"

// callPushCancelHorizon bounds how long after an accepted invitation a ring
// stop is still sent: past the ring window the device's own expiry
// (expiresAt in the invitation) has already dismissed it.
const callPushCancelHorizon = callRingWindow + time.Minute

const callPushCancelMaxAttempts = 3

// Ring-stop reasons, a closed vocabulary (CHECK in migration 85).
const (
	callCancelAnsweredElsewhere = "answered_elsewhere"
	callCancelAnsweredHere      = "answered_here"
	callCancelCancelled         = "cancelled"
	callCancelDeclined          = "declined"
	callCancelMissed            = "missed"
	callCancelEnded             = "ended"
	callCancelUnavailable       = "unavailable"
)

// CommunicationCallPushCancel is one ring-stop for one invitation push to one
// native device. Outcome is a fixed class; provider text is never stored.
type CommunicationCallPushCancel struct {
	EventID    string `gorm:"primaryKey;size:80"`
	DeviceID   string `gorm:"primaryKey;size:80"`
	CompanyID  string `gorm:"size:80;not null"`
	UserID     string `gorm:"size:80;not null"`
	CallID     string `gorm:"size:80;not null"`
	Reason     string `gorm:"size:24;not null"`
	Outcome    string `gorm:"size:24;not null;default:''"`
	Attempts   int64  `gorm:"not null;default:0"`
	Done       bool   `gorm:"not null;default:false"`
	LeaseUntil *time.Time
	LeaseToken string    `gorm:"size:80;not null;default:''"`
	CreatedAt  time.Time `gorm:"not null"`
	SentAt     *time.Time
}

func (CommunicationCallPushCancel) TableName() string { return "communication_call_push_cancels" }

// validCallDelivery: the capability is optional (nil keeps the stored value),
// ” clears it, and only an Android device may declare the Telecom bridge.
func validCallDelivery(platform string, value *string) bool {
	if value == nil || *value == "" {
		return true
	}
	return *value == callDeliveryAndroidTelecom && platform == "android"
}

// nativeCallDevice reports whether incoming calls reach this device as FCM
// data messages for the native call bridge.
func nativeCallDevice(device CommunicationDevice) bool {
	return device.Platform == "android" && device.PushProvider == "fcm" && device.CallDelivery == callDeliveryAndroidTelecom
}

// nativeCallFCMMessage is the complete FCM v1 message of a call hint for a
// native device, or nil when the device keeps the notification message.
// Every value is an opaque id or a fixed class. The collapse key is the call,
// so a ring stop replaces an invitation still waiting at FCM for an offline
// phone instead of being delivered after it.
func nativeCallFCMMessage(device CommunicationDevice, hint PushHint, expiration time.Time) map[string]any {
	if hint.CallID == "" || !nativeCallDevice(device) {
		return nil
	}
	android := map[string]any{"priority": "HIGH", "collapse_key": hint.CallID}
	var data map[string]string
	if hint.callCancel != "" {
		data = map[string]string{"type": "call_cancel", "v": "1", "companyId": hint.CompanyID, "callId": hint.CallID, "reason": hint.callCancel}
		android["ttl"] = "60s"
	} else {
		kind := "audio"
		if hint.callKind == "video" {
			kind = "video"
		}
		data = map[string]string{"type": "call_invite", "v": "1", "eventId": hint.EventID, "companyId": hint.CompanyID, "callId": hint.CallID, "kind": kind, "expiresAt": strconv.FormatInt(expiration.UnixMilli(), 10)}
		android["ttl"] = fmt.Sprintf("%ds", max(0, int(time.Until(expiration).Seconds())))
	}
	return map[string]any{"token": device.PushToken, "data": data, "android": android}
}

type callPushCancelCandidate struct {
	EventID    string
	DeviceID   string
	CompanyID  string
	UserID     string
	CallID     string
	AcceptedAt time.Time
}

// callPushCancelScanLimit bounds one decision pass (a variable for tests).
var callPushCancelScanLimit = 100

// callPushCancelCursor walks the candidates in (accepted_at, event, device)
// order across passes, so invitations that still ring at the head never
// starve newer ones; it starts over once a pass reaches the end.
type callPushCancelCursor struct {
	mu         sync.Mutex
	acceptedAt time.Time
	eventID    string
	deviceID   string
}

// RunCallPushCancels decides and sends ring stops. Phase one finds accepted
// invitation pushes to native devices (within callPushCancelHorizon) whose
// invitation no longer rings for that person and records one cancel each;
// phase two leases pending cancels and sends them, each re-authorized in its
// own short transaction (active device, its session still valid) with no
// transaction held across the provider call. Delivery is at-least-once.
func (s *Server) RunCallPushCancels(ctx context.Context, now time.Time) (int, error) {
	if s.opts.PushSender == nil {
		return 0, nil
	}
	now = now.UTC()
	cursor := &s.callPushCancelScan
	cursor.mu.Lock()
	afterAt, afterEvent, afterDevice := cursor.acceptedAt, cursor.eventID, cursor.deviceID
	cursor.mu.Unlock()
	var candidates []callPushCancelCandidate
	q := s.db.WithContext(ctx).Table("communication_pushes p").
		Select("p.event_id, p.device_id, p.company_id, p.user_id, ev.call_id, p.accepted_at").
		Joins("JOIN communication_events ev ON ev.id=p.event_id").
		Joins("JOIN communication_devices d ON d.id=p.device_id").
		Joins("LEFT JOIN communication_call_push_cancels c ON c.event_id=p.event_id AND c.device_id=p.device_id").
		Where("ev.kind=? AND ev.call_id<>'' AND d.call_delivery=? AND d.push_provider=? AND p.outcome=? AND p.accepted_at>? AND c.event_id IS NULL",
			"call_started", callDeliveryAndroidTelecom, "fcm", pushOutcomeAccepted, now.Add(-callPushCancelHorizon))
	if !afterAt.IsZero() {
		q = q.Where("(p.accepted_at>? OR (p.accepted_at=? AND (p.event_id>? OR (p.event_id=? AND p.device_id>?))))",
			afterAt, afterAt, afterEvent, afterEvent, afterDevice)
	}
	if e := q.Order("p.accepted_at, p.event_id, p.device_id").Limit(callPushCancelScanLimit).Scan(&candidates).Error; e != nil {
		return 0, e
	}
	cursor.mu.Lock()
	if len(candidates) < callPushCancelScanLimit {
		cursor.acceptedAt, cursor.eventID, cursor.deviceID = time.Time{}, "", ""
	} else {
		last := candidates[len(candidates)-1]
		cursor.acceptedAt, cursor.eventID, cursor.deviceID = last.AcceptedAt, last.EventID, last.DeviceID
	}
	cursor.mu.Unlock()
	var failures []error
	for _, c := range candidates {
		if ctx.Err() != nil {
			break
		}
		if e := s.decideCallPushCancel(ctx, c, now); e != nil {
			failures = append(failures, e)
		}
	}
	sent, e := s.sendCallPushCancels(ctx, now)
	if e != nil {
		failures = append(failures, e)
	}
	return sent, errors.Join(failures...)
}

func (s *Server) decideCallPushCancel(ctx context.Context, c callPushCancelCandidate, now time.Time) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		reason, e := callPushCancelReason(tx, c, now)
		if e != nil || reason == "" {
			return e
		}
		row := CommunicationCallPushCancel{EventID: c.EventID, DeviceID: c.DeviceID, CompanyID: c.CompanyID, UserID: c.UserID, CallID: c.CallID, Reason: reason, CreatedAt: now}
		// The device that holds the reservation is not told to stop ringing:
		// its native call is the one being answered.
		if reason == callCancelAnsweredHere {
			row.Done, row.Outcome = true, "skipped"
		}
		return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error
	})
}

// callPushCancelReason returns why the invitation no longer rings for this
// person on this device, or "" while it still does. It reads T028's
// canonical phase and the person's participant row; while the row still
// says invited/ringing, the person's current access and the ring window
// decide (the same eligibility as the incoming-call list).
func callPushCancelReason(tx *gorm.DB, c callPushCancelCandidate, now time.Time) (string, error) {
	var call CommunicationCall
	if e := tx.First(&call, "company_id=? AND id=?", c.CompanyID, c.CallID).Error; e != nil {
		if errors.Is(e, gorm.ErrRecordNotFound) {
			return callCancelUnavailable, nil
		}
		return "", e
	}
	phase := callPhase(call)
	if callPhaseTerminal(phase) {
		switch phase {
		case callPhaseMissed:
			return callCancelMissed, nil
		case callPhaseCancelled:
			return callCancelCancelled, nil
		case callPhaseDeclined:
			return callCancelDeclined, nil
		}
		return callCancelEnded, nil
	}
	var p CommunicationCallParticipant
	e := tx.First(&p, "call_id=? AND user_id=?", c.CallID, c.UserID).Error
	if e != nil && !errors.Is(e, gorm.ErrRecordNotFound) {
		return "", e
	}
	if e == nil {
		switch p.State {
		case participantAccepted, participantAdmitted, participantConnecting, participantMediaActive, participantReconnecting:
			if p.DeviceID == c.DeviceID {
				return callCancelAnsweredHere, nil
			}
			return callCancelAnsweredElsewhere, nil
		case participantDeclined:
			return callCancelDeclined, nil
		case participantMissed:
			return callCancelMissed, nil
		case participantLeft, participantKicked:
			return callCancelEnded, nil
		}
	}
	scope, e := conversationAccess(tx, c.UserID, c.CompanyID, call.ConversationID)
	if e != nil {
		var api *apiError
		if errors.As(e, &api) {
			return callCancelUnavailable, nil
		}
		return "", e
	}
	if callRingRemaining(call, now) <= 0 {
		return callCancelMissed, nil
	}
	if !scope.receivesNotifications() {
		return callCancelUnavailable, nil
	}
	eligible, e := incomingCallEligible(tx, scope, call, now)
	if e != nil {
		return "", e
	}
	if !eligible {
		// Declined before T028 rows existed, or answered by an older build.
		return callCancelUnavailable, nil
	}
	return "", nil
}

func (s *Server) sendCallPushCancels(ctx context.Context, now time.Time) (int, error) {
	claimed := []CommunicationCallPushCancel{}
	token := newID("lease")
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		q := tx.Where("done=? AND (lease_until IS NULL OR lease_until<?)", false, now).Order("created_at, event_id, device_id").Limit(100)
		if tx.Dialector.Name() == "postgres" {
			q = q.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"})
		}
		if e := q.Find(&claimed).Error; e != nil {
			return e
		}
		for _, job := range claimed {
			if e := tx.Model(&CommunicationCallPushCancel{}).Where("event_id=? AND device_id=?", job.EventID, job.DeviceID).
				Updates(map[string]any{"lease_until": now.Add(communicationPushSendTimeout + time.Minute), "lease_token": token}).Error; e != nil {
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
	for _, job := range claimed {
		if ctx.Err() != nil {
			s.finishCallPushCancel(ctx, job, token, map[string]any{"lease_until": nil, "lease_token": ""})
			continue
		}
		device, ok, e := s.authorizeCallPushCancel(ctx, job, now)
		if e != nil {
			failures = append(failures, e)
			s.retryCallPushCancel(ctx, job, token, now)
			continue
		}
		if !ok {
			s.finishCallPushCancel(ctx, job, token, map[string]any{"done": true, "outcome": pushOutcomeDenied, "lease_until": nil, "lease_token": ""})
			continue
		}
		hint := PushHint{EventID: job.EventID, CompanyID: job.CompanyID, CallID: job.CallID, callCancel: job.Reason, callExpires: now.Add(time.Minute)}
		bounded, cancel := context.WithTimeout(ctx, communicationPushSendTimeout)
		e = s.sendPush(bounded, device, hint)
		cancel()
		switch {
		case e == nil:
			sent++
			s.finishCallPushCancel(ctx, job, token, map[string]any{"done": true, "outcome": pushOutcomeAccepted, "sent_at": time.Now().UTC(), "attempts": job.Attempts + 1, "lease_until": nil, "lease_token": ""})
		case errors.Is(e, ErrPushDeviceGone):
			finish, cancel := workerFinishContext(ctx)
			_ = s.db.WithContext(finish).Transaction(func(tx *gorm.DB) error {
				if e := retirePushRegistration(tx, device); e != nil {
					return e
				}
				return tx.Model(&CommunicationCallPushCancel{}).Where("event_id=? AND device_id=? AND lease_token=?", job.EventID, job.DeviceID, token).
					Updates(map[string]any{"done": true, "outcome": pushOutcomeGone, "lease_until": nil, "lease_token": ""}).Error
			})
			cancel()
		default:
			failures = append(failures, e)
			s.retryCallPushCancel(ctx, job, token, now)
		}
	}
	return sent, errors.Join(failures...)
}

// authorizeCallPushCancel: only an active native device whose session is
// still valid receives a ring stop. A signed-out device receives nothing
// (its native call state was reset at sign-out). Room access is not required:
// the stop carries only the ids that device was already sent and reason
// "unavailable" when access was withdrawn, and it ends a ring that would
// otherwise continue until the invitation expires.
func (s *Server) authorizeCallPushCancel(ctx context.Context, job CommunicationCallPushCancel, now time.Time) (CommunicationDevice, bool, error) {
	var device CommunicationDevice
	ok := false
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if e := tx.First(&device, "id=? AND user_id=? AND active=?", job.DeviceID, job.UserID, true).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return nil
			}
			return e
		}
		if !nativeCallDevice(device) || device.PushToken == "" {
			return nil
		}
		var session SessionRecord
		if e := lockCommunicationRow(tx, "SHARE").First(&session, "user_id=? AND token_hash=? AND expires_at>?", job.UserID, device.SessionHash, now).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return nil
			}
			return e
		}
		if _, e := fenceSessionUser(tx, session, "SHARE"); e != nil {
			return nil
		}
		ok = true
		return nil
	})
	return device, ok, e
}

func (s *Server) finishCallPushCancel(ctx context.Context, job CommunicationCallPushCancel, token string, updates map[string]any) {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	_ = s.db.WithContext(finish).Model(&CommunicationCallPushCancel{}).Where("event_id=? AND device_id=? AND lease_token=?", job.EventID, job.DeviceID, token).Updates(updates).Error
}

func (s *Server) retryCallPushCancel(ctx context.Context, job CommunicationCallPushCancel, token string, now time.Time) {
	attempts := job.Attempts + 1
	updates := map[string]any{"attempts": attempts, "lease_token": ""}
	if attempts >= callPushCancelMaxAttempts {
		updates["done"], updates["outcome"], updates["lease_until"] = true, pushOutcomeDeadLetter, nil
	} else {
		// A ring stop is only useful within seconds: retry quickly.
		updates["lease_until"] = now.Add(time.Duration(attempts) * 2 * time.Second)
	}
	s.finishCallPushCancel(ctx, job, token, updates)
}
