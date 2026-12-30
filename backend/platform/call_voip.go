package platform

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T031: the server side of iOS CallKit and PushKit.
//
// An iOS build registers a PushKit VoIP token for its device registration
// (separate from the regular APNs alert token). For every call that rings a
// person, the VoIP worker sends each of their iOS devices with a VoIP token
// one "ring" push; the app reports the call to CallKit at once and revalidates
// it with the server (T028's call state) in parallel. When the invitation
// ends for that person before the ring expires (answered or declined on
// another device, the caller cancelled or ended it, access was lost), the
// device that was rung gets one "cancel" push. The ring and the cancel share
// an APNs collapse id, so an offline device that comes back receives only the
// latest of the two.
//
// The payload carries opaque ids, the call kind, the caller's display name
// (CallKit shows it on the lock screen) and the ring expiry; never message
// content or secrets. A call of a group also says so: with the name of the
// group only when the person shows details on the lock screen of this phone,
// otherwise with a general name.

const (
	voipPushMaxAttempts = 3
	voipPushRetention   = 24 * time.Hour
	voipCallerNameMax   = 64
)

var voipTokenPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)

// Ring outcomes (fixed classes, CHECK-constrained in migration 86).
const (
	voipOutcomeAccepted    = "accepted"
	voipOutcomeDenied      = "denied"
	voipOutcomeDND         = "suppressed_dnd"
	voipOutcomePolicy      = "suppressed_policy"
	voipOutcomeQuiet       = "quiet"
	voipOutcomeExpired     = "expired"
	voipOutcomeGone        = "gone"
	voipOutcomeFailed      = "failed"
	voipOutcomeUnavailable = "unavailable"
	voipOutcomeSkipped     = "skipped"
)

// Cancel reasons the client maps to CXCallEndedReason.
const (
	voipCancelAnsweredElsewhere = "answered_elsewhere"
	voipCancelDeclinedElsewhere = "declined_elsewhere"
	voipCancelEnded             = "ended"
)

// CommunicationVoIPToken is one PushKit VoIP registration (migration 86).
type CommunicationVoIPToken struct {
	DeviceID    string `gorm:"primaryKey;size:80"`
	UserID      string `gorm:"size:80;not null;index:communication_voip_tokens_user,priority:1"`
	SessionHash string `gorm:"size:64;not null;index:communication_voip_tokens_user,priority:2"`
	Token       string `gorm:"size:64;not null;uniqueIndex:communication_voip_tokens_token"`
	Environment string `gorm:"size:12;not null"`
	// Status is voipTokenActive, voipTokenSuspect or voipTokenRetired.
	Status        string    `gorm:"size:12;not null;default:active"`
	BadTokenCount int       `gorm:"not null;default:0"`
	CreatedAt     time.Time `gorm:"not null"`
	UpdatedAt     time.Time `gorm:"not null"`
}

// VoIP token states (migration 86). Only APNs Unregistered (410) or a second
// consecutive BadDeviceToken retires a token; one BadDeviceToken (often an
// environment mismatch) only makes it suspect.
const (
	voipTokenActive  = "active"
	voipTokenSuspect = "suspect"
	voipTokenRetired = "retired"
)

func (CommunicationVoIPToken) TableName() string { return "communication_voip_tokens" }

// CommunicationCallVoIPPush is the ring (and optional cancel) of one call on
// one device (migration 86).
type CommunicationCallVoIPPush struct {
	CallID         string    `gorm:"primaryKey;size:80"`
	DeviceID       string    `gorm:"primaryKey;size:80"`
	CompanyID      string    `gorm:"size:80;not null"`
	UserID         string    `gorm:"size:80;not null"`
	ExpiresAt      time.Time `gorm:"not null"`
	RingOutcome    string    `gorm:"size:24;not null;default:''"`
	RingAttempts   int       `gorm:"not null;default:0"`
	RungAt         *time.Time
	CancelReason   string `gorm:"size:24;not null;default:''"`
	CancelOutcome  string `gorm:"size:24;not null;default:''"`
	CancelAttempts int    `gorm:"not null;default:0"`
	CancelledAt    *time.Time
	LeaseUntil     *time.Time
	LeaseToken     string    `gorm:"size:80;not null;default:''"`
	CreatedAt      time.Time `gorm:"not null"`
}

func (CommunicationCallVoIPPush) TableName() string { return "communication_call_voip_pushes" }

// VoIPPush is what one VoIP push says. Type is "ring" or "cancel".
type VoIPPush struct {
	Type           string
	CallID         string
	CompanyID      string
	ConversationID string
	DeviceID       string
	Kind           string // ring: audio or video
	CallerName     string // ring: display name for CallKit
	GroupName      string // ring: the group, or a general name; empty between two people
	Reason         string // cancel: voipCancel*
	ExpiresAt      time.Time
}

// Payload is the complete provider-visible body of a VoIP push.
func (p VoIPPush) Payload() map[string]any {
	out := map[string]any{"v": 1, "type": p.Type, "callId": p.CallID, "companyId": p.CompanyID, "deviceId": p.DeviceID, "expiresAt": p.ExpiresAt.UnixMilli()}
	if p.Type == "ring" {
		out["conversationId"] = p.ConversationID
		out["kind"] = p.Kind
		out["callerName"] = p.CallerName
		if p.GroupName != "" {
			out["groupName"] = p.GroupName
		}
	} else {
		out["reason"] = p.Reason
	}
	return out
}

// VoIPSender delivers one VoIP push to one PushKit token. It returns
// ErrPushDeviceGone for a token the provider reports unregistered (410),
// ErrVoIPBadDeviceToken for a token the provider calls invalid for the
// environment it was sent to, errVoIPTopicRejected for an explicit rejection
// of the VoIP topic, and ErrPushExpired when the ring ended before the send.
type VoIPSender interface {
	SendVoIP(ctx context.Context, token CommunicationVoIPToken, push VoIPPush) error
}

// ErrVoIPBadDeviceToken is APNs BadDeviceToken. It usually means the token
// was sent to the wrong environment (sandbox vs production), so it never
// deletes a token on first sight.
var ErrVoIPBadDeviceToken = errors.New("VoIP push token rejected for this environment")

var errVoIPTopicRejected = errors.New("APNs rejected the VoIP topic")

// voipEnvironments is implemented by senders that know which APNs
// environments they can reach; the worker retries a BadDeviceToken once
// against the other environment only when the sender can reach it.
type voipEnvironments interface {
	HasVoIPEnvironment(environment string) bool
}

func otherVoIPEnvironment(environment string) string {
	if environment == "sandbox" {
		return "production"
	}
	return "sandbox"
}

// isUniqueViolation reports a unique index conflict (PostgreSQL or SQLite).
func isUniqueViolation(e error) bool {
	if e == nil {
		return false
	}
	text := e.Error()
	return errors.Is(e, gorm.ErrDuplicatedKey) || strings.Contains(text, "SQLSTATE 23505") || strings.Contains(text, "UNIQUE constraint failed")
}

func (s *Server) voipRoutes() {
	s.route("PUT /api/devices/{device}/voip", s.registerVoIPToken)
	s.route("DELETE /api/devices/{device}/voip", s.unregisterVoIPToken)
}

// voipDevice locks the caller's session and returns their device registration
// bound to that session (any other device, or another person's, is 404).
func voipDevice(tx *gorm.DB, userID, hash, deviceID string) (CommunicationDevice, error) {
	var device CommunicationDevice
	var session SessionRecord
	if e := lockCommunicationRow(tx, "SHARE").First(&session, "token_hash=? AND expires_at>?", hash, time.Now().UTC()).Error; e != nil {
		return device, sessionLookupFailure(e)
	}
	if _, e := fenceSessionUser(tx, session, "SHARE"); e != nil {
		return device, e
	}
	if e := lockCommunicationRow(tx, "UPDATE").First(&device, "id=? AND user_id=? AND session_hash=? AND active=?", deviceID, userID, hash, true).Error; e != nil {
		return device, missing()
	}
	return device, nil
}

// registerVoIPToken stores (or rotates) this iOS device's PushKit token.
func (s *Server) registerVoIPToken(w http.ResponseWriter, r *http.Request) error {
	u, hash, e := s.authenticate(r)
	if e != nil {
		return e
	}
	var input struct {
		Token       string `json:"token"`
		Environment string `json:"environment"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	token := strings.ToLower(strings.TrimSpace(input.Token))
	if !voipTokenPattern.MatchString(token) || !in(input.Environment, "sandbox", "production") {
		return invalid("Send a PushKit VoIP token (64 hexadecimal characters) and its APNs environment.")
	}
	// Fail closed: without VoIP credentials nothing could reach the token, so
	// the device keeps its ordinary call notifications instead.
	if s.opts.VoIPSender == nil {
		return &apiError{Status: 503, Code: "voip_unavailable", Message: "Call alerts through the iPhone call screen are not set up on this server."}
	}
	register := func() error {
		return s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
			device, e := voipDevice(tx, u.ID, hash, r.PathValue("device"))
			if e != nil {
				return e
			}
			if device.Platform != "ios" {
				return invalid("VoIP call alerts are only for iOS devices.")
			}
			// APNs said this token is unregistered: the app must ask PushKit
			// for its current token instead of registering the dead one again.
			var retired int64
			if e := tx.Model(&CommunicationVoIPToken{}).Where("token=? AND status=?", token, voipTokenRetired).Count(&retired).Error; e != nil {
				return e
			}
			if retired > 0 {
				return &apiError{Status: 410, Code: "voip_token_retired", Message: "This call alert registration is no longer valid. The app requests a new one."}
			}
			// A token belongs to one registration: a reinstall, another account on
			// the same phone or a rotation retires every other holder at once.
			if e := tx.Where("token=? AND device_id<>?", token, device.ID).Delete(&CommunicationVoIPToken{}).Error; e != nil {
				return e
			}
			now := time.Now().UTC()
			row := CommunicationVoIPToken{DeviceID: device.ID, UserID: u.ID, SessionHash: hash, Token: token, Environment: input.Environment, Status: voipTokenActive, CreatedAt: now, UpdatedAt: now}
			var existing CommunicationVoIPToken
			if e := tx.First(&existing, "device_id=?", device.ID).Error; e == nil {
				row.CreatedAt = existing.CreatedAt
				// The same token in the same environment keeps its delivery
				// record (a suspect token stays suspect until a push succeeds).
				if existing.Token == token && existing.Environment == input.Environment && existing.SessionHash == hash {
					row.Status, row.BadTokenCount = existing.Status, existing.BadTokenCount
				}
			} else if e != gorm.ErrRecordNotFound {
				return e
			}
			return tx.Save(&row).Error
		})
	}
	// Two devices registering the same token at once (account switch on one
	// phone) race on the unique token index: the loser retries once, then
	// answers 409, never 500.
	e = register()
	if isUniqueViolation(e) {
		e = register()
	}
	if isUniqueViolation(e) {
		return constraintConflict(e)
	}
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"enabled": true})
}

// unregisterVoIPToken removes this device's PushKit token (sign-out, the user
// turning call alerts off, or PushKit invalidating the token). Idempotent.
func (s *Server) unregisterVoIPToken(w http.ResponseWriter, r *http.Request) error {
	u, hash, e := s.authenticate(r)
	if e != nil {
		return e
	}
	e = s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error {
		device, e := voipDevice(tx, u.ID, hash, r.PathValue("device"))
		if e != nil {
			return e
		}
		// A retired token stays as a tombstone: deleting it and registering
		// the same dead token again must not reactivate it.
		return tx.Where("device_id=? AND user_id=? AND status<>?", device.ID, u.ID, voipTokenRetired).Delete(&CommunicationVoIPToken{}).Error
	})
	if e != nil {
		return e
	}
	return ok(w, r.PathValue("device"))
}

// revokeVoIPTokens deletes the VoIP registrations of revoked sessions. It is
// called wherever a session's capabilities are revoked (permission_revocation).
func revokeVoIPTokens(tx *gorm.DB, userID string, hashes []string) error {
	if len(hashes) == 0 {
		return nil
	}
	return tx.Where("user_id=? AND session_hash IN ?", userID, hashes).Delete(&CommunicationVoIPToken{}).Error
}

// ordinaryVoIPCallAlert waits for the durable VoIP decision before allowing
// an ordinary APNs call alert. A registration alone is not provider acceptance.
// An ambiguous delivery failure can still have rung the phone, so only a
// definite rejection without an earlier attempt allows fallback.
func (s *Server) ordinaryVoIPCallAlert(tx *gorm.DB, device CommunicationDevice, hint PushHint, now time.Time) (outcome string, pending bool, err error) {
	if s.opts.VoIPSender == nil || device.Platform != "ios" {
		return "", false, nil
	}
	var ring CommunicationCallVoIPPush
	err = tx.Select("ring_outcome", "ring_attempts").First(&ring, "call_id=? AND device_id=? AND company_id=? AND user_id=?", hint.CallID, device.ID, hint.CompanyID, device.UserID).Error
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		var tokens int64
		err := tx.Model(&CommunicationVoIPToken{}).
			Where("device_id=? AND user_id=? AND session_hash=? AND status<>?", device.ID, device.UserID, device.SessionHash, voipTokenRetired).
			Count(&tokens).Error
		if err != nil || tokens != 0 {
			return "", tokens != 0, err
		}
		// If the phone registers its first VoIP token during this call, the
		// native worker must not add a ring after the ordinary alert was chosen.
		res := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&CommunicationCallVoIPPush{
			CallID: hint.CallID, DeviceID: device.ID, CompanyID: hint.CompanyID, UserID: device.UserID,
			ExpiresAt: hint.callExpires, RingOutcome: voipOutcomeUnavailable, CreatedAt: now,
		})
		return "", res.RowsAffected == 0, res.Error
	case err != nil:
		return "", false, err
	}
	switch ring.RingOutcome {
	case "":
		return "", true, nil
	case voipOutcomeAccepted:
		return pushOutcomeSuperseded, false, nil
	case voipOutcomeGone, voipOutcomeUnavailable:
		if ring.RingAttempts <= 1 {
			return "", false, nil
		}
	case voipOutcomeDenied:
		return pushOutcomeDenied, false, nil
	case voipOutcomeDND:
		return pushOutcomeDND, false, nil
	case voipOutcomePolicy, voipOutcomeQuiet:
		return pushOutcomePolicy, false, nil
	case voipOutcomeExpired:
		return pushOutcomeExpired, false, nil
	}
	return pushOutcomeUnavailable, false, nil
}

// RunCallVoIPPush queues and sends VoIP rings for ringing calls, sends the
// cancels for invitations that ended early and prunes old rows. Every item is
// authorized in its own short transaction right before its provider call; no
// lock is held across a send.
func (s *Server) RunCallVoIPPush(ctx context.Context, now time.Time) (int, error) {
	if s.opts.VoIPSender == nil {
		return 0, nil
	}
	now = now.UTC()
	if e := s.queueVoIPRings(ctx, now); e != nil {
		return 0, e
	}
	rings, ringErr := s.sendVoIPRings(ctx, now)
	cancels, cancelErr := s.sendVoIPCancels(ctx, now)
	var stale []string
	pruneErr := s.db.WithContext(ctx).Model(&CommunicationCallVoIPPush{}).Where("created_at<?", now.Add(-voipPushRetention)).Order("created_at").Limit(500).Pluck("call_id", &stale).Error
	if pruneErr == nil && len(stale) > 0 {
		pruneErr = s.db.WithContext(ctx).Where("call_id IN ? AND created_at<?", stale, now.Add(-voipPushRetention)).Delete(&CommunicationCallVoIPPush{}).Error
	}
	return rings + cancels, errors.Join(ringErr, cancelErr, pruneErr)
}

// queueVoIPRings creates one ring row per ringing call and iOS device with a
// VoIP token of a valid session, for everyone in the call's audience except
// the caller. Eligibility is decided later, per row, at send time.
func (s *Server) queueVoIPRings(ctx context.Context, now time.Time) error {
	var candidates []struct {
		CallID    string
		CompanyID string
		CreatedAt string
		DeviceID  string
		UserID    string
	}
	cutoff := now.Add(-callRingWindow).Format(time.RFC3339Nano)
	e := s.db.WithContext(ctx).Table("communication_calls c").
		Select("c.id AS call_id, c.company_id AS company_id, c.created_at AS created_at, v.device_id AS device_id, ca.user_id AS user_id").
		Joins("JOIN communication_events e ON e.company_id=c.company_id AND e.call_id=c.id AND e.kind='call_started'").
		Joins("JOIN communication_audiences ca ON ca.event_id=e.id AND ca.user_id<>c.created_by").
		Joins("JOIN communication_voip_tokens v ON v.user_id=ca.user_id AND v.status<>?", voipTokenRetired).
		Joins("JOIN communication_devices d ON d.id=v.device_id AND d.user_id=v.user_id AND d.session_hash=v.session_hash AND d.active=? AND d.platform='ios'", true).
		Joins("JOIN sessions ss ON ss.token_hash=d.session_hash AND ss.user_id=d.user_id AND ss.expires_at>?", now).
		Joins("LEFT JOIN communication_call_voip_pushes p ON p.call_id=c.id AND p.device_id=v.device_id").
		Where("c.state='active' AND c.created_at>? AND p.call_id IS NULL", cutoff).
		Order("c.created_at,v.device_id").Limit(100).Scan(&candidates).Error
	if e != nil || len(candidates) == 0 {
		return e
	}
	rows := make([]CommunicationCallVoIPPush, 0, len(candidates))
	for _, c := range candidates {
		created, e := time.Parse(time.RFC3339Nano, c.CreatedAt)
		if e != nil {
			continue
		}
		rows = append(rows, CommunicationCallVoIPPush{CallID: c.CallID, DeviceID: c.DeviceID, CompanyID: c.CompanyID, UserID: c.UserID, ExpiresAt: created.Add(callRingWindow).UTC(), CreatedAt: now})
	}
	if len(rows) == 0 {
		return nil
	}
	return s.db.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(&rows, 100).Error
}

type voipSend struct {
	token CommunicationVoIPToken
	push  VoIPPush
}

func (s *Server) sendVoIPRings(ctx context.Context, now time.Time) (int, error) {
	lease := newID("lease")
	var claimed []CommunicationCallVoIPPush
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		q := tx.Where("ring_outcome='' AND (lease_until IS NULL OR lease_until<?)", now).Order("created_at,call_id,device_id").Limit(100)
		if tx.Dialector.Name() == "postgres" {
			q = q.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"})
		}
		if e := q.Find(&claimed).Error; e != nil {
			return e
		}
		for _, job := range claimed {
			if e := tx.Model(&CommunicationCallVoIPPush{}).Where("call_id=? AND device_id=?", job.CallID, job.DeviceID).Updates(map[string]any{"lease_until": now.Add(time.Minute), "lease_token": lease}).Error; e != nil {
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
			s.releaseVoIPLease(ctx, job, lease)
			continue
		}
		if !job.ExpiresAt.After(now) {
			failures = append(failures, s.finishVoIPRing(ctx, job, lease, voipOutcomeExpired))
			continue
		}
		item, cancel := context.WithTimeout(context.WithoutCancel(ctx), communicationPushSendTimeout)
		send, ok, e := s.authorizeVoIPRing(item, job, lease, now)
		cancel()
		if e != nil {
			failures = append(failures, e)
			s.retryVoIPRing(ctx, job, lease, e)
			continue
		}
		if !ok {
			continue
		}
		e = s.sendVoIP(ctx, send.token, send.push)
		switch {
		case e == nil:
			failures = append(failures, s.finishVoIPRing(ctx, job, lease, voipOutcomeAccepted))
			sent++
		case errors.Is(e, ErrPushDeviceGone):
			failures = append(failures, s.retireVoIPToken(ctx, send.token), s.finishVoIPRing(ctx, job, lease, voipOutcomeGone))
		case errors.Is(e, ErrVoIPBadDeviceToken):
			retired, markErr := s.markVoIPTokenBad(ctx, send.token)
			outcome := voipOutcomeUnavailable
			if retired {
				outcome = voipOutcomeGone
			}
			failures = append(failures, markErr, s.finishVoIPRing(ctx, job, lease, outcome))
		case errors.Is(e, errVoIPTopicRejected):
			failures = append(failures, e, s.finishVoIPRing(ctx, job, lease, voipOutcomeUnavailable))
		case errors.Is(e, ErrPushExpired):
			failures = append(failures, s.finishVoIPRing(ctx, job, lease, voipOutcomeExpired))
		default:
			failures = append(failures, e)
			s.retryVoIPRing(ctx, job, lease, e)
		}
	}
	return sent, errors.Join(failures...)
}

// authorizeVoIPRing re-checks one ring right before it is sent: the device,
// its session and VoIP token, the company membership, the room (T020: a
// person who left, was removed or banned receives nothing; announcement
// channels ring only those allowed to join), the invitation (T028: not
// answered, declined or expired), DND (T026), the device's quiet hours and
// mute, and the room notification level. Denials are finished here.
func (s *Server) authorizeVoIPRing(ctx context.Context, job CommunicationCallVoIPPush, lease string, now time.Time) (voipSend, bool, error) {
	var out voipSend
	send := false
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		finish := func(outcome string) error { return finishVoIPRingTx(tx, job, lease, outcome, now) }
		var device CommunicationDevice
		if e := tx.First(&device, "id=? AND user_id=? AND active=?", job.DeviceID, job.UserID, true).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return finish(voipOutcomeDenied)
			}
			return e
		}
		var token CommunicationVoIPToken
		if e := tx.First(&token, "device_id=? AND user_id=? AND session_hash=? AND status<>?", device.ID, job.UserID, device.SessionHash, voipTokenRetired).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return finish(voipOutcomeGone)
			}
			return e
		}
		if device.Platform != "ios" {
			return finish(voipOutcomeUnavailable)
		}
		var session SessionRecord
		if e := lockCommunicationRow(tx, "SHARE").First(&session, "user_id=? AND token_hash=? AND expires_at>?", job.UserID, device.SessionHash, now).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return finish(voipOutcomeDenied)
			}
			return e
		}
		var member Membership
		if e := lockCommunicationRow(tx, "SHARE").First(&member, "company_id=? AND user_id=? AND active=?", job.CompanyID, job.UserID, true).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return finish(voipOutcomeDenied)
			}
			return e
		}
		if _, e := fenceSessionUser(tx, session, "SHARE"); e != nil {
			return finish(voipOutcomeDenied)
		}
		var call CommunicationCall
		if e := tx.First(&call, "company_id=? AND id=?", job.CompanyID, job.CallID).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return finish(voipOutcomeDenied)
			}
			return e
		}
		scope, e := conversationAccess(tx, job.UserID, job.CompanyID, call.ConversationID)
		if e != nil {
			var api *apiError
			if errors.As(e, &api) {
				return finish(voipOutcomeDenied)
			}
			return e
		}
		if !scope.receivesNotifications() {
			return finish(voipOutcomeDenied)
		}
		if callRingRemaining(call, now) <= 0 {
			return finish(voipOutcomeExpired)
		}
		eligible, e := incomingCallEligible(tx, scope, call, now)
		if e != nil {
			return e
		}
		if !eligible {
			return finish(voipOutcomeDenied)
		}
		setting, e := loadNotificationSetting(tx, job.CompanyID, job.UserID)
		if e != nil {
			return e
		}
		if setting.dndActive(now) {
			return finish(voipOutcomeDND)
		}
		var pref CommunicationPreference
		if e := tx.First(&pref, "company_id=? AND device_id=?", job.CompanyID, job.DeviceID).Error; e != nil && e != gorm.ErrRecordNotFound {
			return e
		}
		// A ring cannot wait for the end of quiet hours: a quiet or muted
		// device is not rung at all (its ordinary alert defers as before).
		if quietAttention(pref, now) {
			return finish(voipOutcomeQuiet)
		}
		// Calls are off on this phone: it does not ring, but it still gets the
		// alert of the missed call.
		if pref.CallsOff {
			return finish(voipOutcomePolicy)
		}
		levels, e := notificationLevels(tx, job.CompanyID, job.UserID, map[string]bool{call.ConversationID: scope.Epoch != 0})
		if e != nil {
			return e
		}
		level := levels[call.ConversationID]
		if pref.MentionsOnly {
			level = stricterNotifyLevel(level, notifyMentions)
		}
		if !decideNotification(level, reasonCall).Push {
			return finish(voipOutcomePolicy)
		}
		var caller User
		if e := tx.Select("id", "name").First(&caller, "id=?", call.CreatedBy).Error; e != nil && e != gorm.ErrRecordNotFound {
			return e
		}
		res := tx.Model(&CommunicationCallVoIPPush{}).Where("call_id=? AND device_id=? AND lease_token=? AND ring_outcome=''", job.CallID, job.DeviceID, lease).
			Updates(map[string]any{"ring_attempts": job.RingAttempts + 1, "lease_until": time.Now().UTC().Add(communicationPushSendTimeout + time.Minute)})
		if res.Error != nil || res.RowsAffected == 0 {
			return res.Error
		}
		kind := call.Kind
		if kind != "video" {
			kind = "audio"
		}
		out = voipSend{token: token, push: VoIPPush{Type: "ring", CallID: call.ID, CompanyID: job.CompanyID, ConversationID: call.ConversationID, DeviceID: device.ID, Kind: kind, CallerName: voipCallerName(caller.Name), GroupName: voipGroupName(scope.Conversation, pref.ShowDetails), ExpiresAt: job.ExpiresAt}}
		send = true
		return nil
	})
	return out, send && e == nil, e
}

// voipCallerName bounds the display name; an empty one gets neutral copy.
func voipCallerName(name string) string {
	return voipName(name, appName+" call")
}

// voipGroupName is what a ring says about the room of the call. The name of a
// group is private, so it goes to Apple only when the person shows details.
func voipGroupName(c Conversation, showDetails bool) string {
	const general = "Group call"
	switch {
	case c.Kind == "dm":
		return ""
	case !showDetails:
		return general
	}
	return voipName(c.Title, general)
}

func voipName(name, fallback string) string {
	name = strings.TrimSpace(strings.ToValidUTF8(name, ""))
	if name == "" {
		return fallback
	}
	if utf8.RuneCountInString(name) > voipCallerNameMax {
		name = string([]rune(name)[:voipCallerNameMax])
	}
	return name
}

func finishVoIPRingTx(tx *gorm.DB, job CommunicationCallVoIPPush, lease, outcome string, now time.Time) error {
	updates := map[string]any{"ring_outcome": outcome, "lease_until": nil, "lease_token": ""}
	if outcome == voipOutcomeAccepted {
		updates["rung_at"] = now
	}
	return tx.Model(&CommunicationCallVoIPPush{}).Where("call_id=? AND device_id=? AND lease_token=?", job.CallID, job.DeviceID, lease).Updates(updates).Error
}

func (s *Server) finishVoIPRing(ctx context.Context, job CommunicationCallVoIPPush, lease, outcome string) error {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	return finishVoIPRingTx(s.db.WithContext(finish), job, lease, outcome, time.Now().UTC())
}

// retryVoIPRing releases a failed ring for the next tick (rings are urgent;
// the ring window bounds them anyway) or fails it at the attempt cap.
func (s *Server) retryVoIPRing(ctx context.Context, job CommunicationCallVoIPPush, lease string, failure error) {
	attempts := job.RingAttempts + 1
	updates := map[string]any{"ring_attempts": attempts, "lease_until": nil, "lease_token": ""}
	if attempts >= voipPushMaxAttempts {
		updates["ring_outcome"] = voipOutcomeFailed
		slog.Warn("VoIP ring failed", "call", job.CallID, "device", job.DeviceID, "class", workerErrorClass(failure, "provider"))
	}
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	_ = s.db.WithContext(finish).Model(&CommunicationCallVoIPPush{}).Where("call_id=? AND device_id=? AND lease_token=?", job.CallID, job.DeviceID, lease).Updates(updates).Error
}

func (s *Server) releaseVoIPLease(ctx context.Context, job CommunicationCallVoIPPush, lease string) {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	_ = s.db.WithContext(finish).Model(&CommunicationCallVoIPPush{}).Where("call_id=? AND device_id=? AND lease_token=?", job.CallID, job.DeviceID, lease).Updates(map[string]any{"lease_until": nil, "lease_token": ""}).Error
}

// sendVoIP sends one push. A BadDeviceToken is retried once against the
// other APNs environment when the sender can reach it (a development build
// registered as production, or the reverse); when that succeeds, the token's
// environment is corrected. Any success clears a suspect mark.
func (s *Server) sendVoIP(ctx context.Context, token CommunicationVoIPToken, push VoIPPush) error {
	bounded, cancel := context.WithTimeout(ctx, communicationPushSendTimeout)
	e := s.opts.VoIPSender.SendVoIP(bounded, token, push)
	cancel()
	used := token
	if errors.Is(e, ErrVoIPBadDeviceToken) {
		if envs, ok := s.opts.VoIPSender.(voipEnvironments); ok && envs.HasVoIPEnvironment(otherVoIPEnvironment(token.Environment)) {
			used.Environment = otherVoIPEnvironment(token.Environment)
			bounded, cancel := context.WithTimeout(ctx, communicationPushSendTimeout)
			e = s.opts.VoIPSender.SendVoIP(bounded, used, push)
			cancel()
		}
	}
	if e == nil && (token.Status != voipTokenActive || token.BadTokenCount != 0 || used.Environment != token.Environment) {
		finish, cancel := workerFinishContext(ctx)
		defer cancel()
		if err := s.db.WithContext(finish).Model(&CommunicationVoIPToken{}).Where("device_id=? AND token=? AND session_hash=? AND status<>?", token.DeviceID, token.Token, token.SessionHash, voipTokenRetired).
			Updates(map[string]any{"status": voipTokenActive, "bad_token_count": 0, "environment": used.Environment, "updated_at": time.Now().UTC()}).Error; err != nil {
			slog.Warn("VoIP token state not updated", "device", token.DeviceID, "class", workerErrorClass(err, "database"))
		}
	}
	return e
}

// markVoIPTokenBad records a BadDeviceToken: the first makes the token
// suspect (its device gets its ordinary call alert again), a second
// consecutive one retires it. It reports whether the token is now retired.
func (s *Server) markVoIPTokenBad(ctx context.Context, token CommunicationVoIPToken) (bool, error) {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	// Each step is one conditional UPDATE, and only for the registration the
	// push was sent to (same token, session and environment): a result for
	// another token, session or environment changes nothing. suspect ->
	// retired is tried first, so one bad result moves the state by at most
	// one step. A late BadDeviceToken from a push sent while the token was
	// active is not ignored, even when a newer push succeeded since: it still
	// moves the token from active to suspect. That is the safe direction (the
	// device is still rung and gets its ordinary call alert again), and the
	// next success clears it. It never retires the token.
	step := func(from, to string) (bool, error) {
		res := s.db.WithContext(finish).Model(&CommunicationVoIPToken{}).
			Where("device_id=? AND token=? AND session_hash=? AND environment=? AND status=?", token.DeviceID, token.Token, token.SessionHash, token.Environment, from).
			Updates(map[string]any{
				"status":          to,
				"bad_token_count": gorm.Expr("CASE WHEN bad_token_count < 10 THEN bad_token_count + 1 ELSE 10 END"),
				"updated_at":      time.Now().UTC(),
			})
		return res.RowsAffected == 1, res.Error
	}
	// Only a token that was suspect when this push was attempted retires.
	if token.Status == voipTokenSuspect {
		retired, e := step(voipTokenSuspect, voipTokenRetired)
		if e != nil || retired {
			return retired, e
		}
	}
	_, e := step(voipTokenActive, voipTokenSuspect)
	return false, e
}

// retireVoIPToken marks a token APNs reported unregistered (410), only if it
// is still the same token (a newer registration is never touched by an old
// answer). The row stays so that registering the dead token again answers 410
// and the app asks PushKit for its current token.
func (s *Server) retireVoIPToken(ctx context.Context, token CommunicationVoIPToken) error {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	return s.db.WithContext(finish).Model(&CommunicationVoIPToken{}).Where("device_id=? AND token=? AND session_hash=?", token.DeviceID, token.Token, token.SessionHash).
		Updates(map[string]any{"status": voipTokenRetired, "updated_at": time.Now().UTC()}).Error
}

// voipCancelDecision says whether a rung device must stop ringing now: ""
// while the invitation is live for it, voipOutcomeSkipped when nothing must
// be sent (this device answered, or the ring simply timed out, which the
// device ends by itself), otherwise the cancel reason.
func voipCancelDecision(tx *gorm.DB, job CommunicationCallVoIPPush) (string, error) {
	var call CommunicationCall
	if e := tx.First(&call, "company_id=? AND id=?", job.CompanyID, job.CallID).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return voipOutcomeSkipped, nil
		}
		return "", e
	}
	var p CommunicationCallParticipant
	found := true
	if e := tx.First(&p, "call_id=? AND user_id=?", job.CallID, job.UserID).Error; e == gorm.ErrRecordNotFound {
		found = false
	} else if e != nil {
		return "", e
	}
	// The device that took the person's reservation manages its own CallKit
	// call from then on; a cancel would end it.
	if found && p.DeviceID != "" && p.DeviceID == job.DeviceID {
		return voipOutcomeSkipped, nil
	}
	if call.State != "active" {
		switch callPhase(call) {
		case callPhaseMissed:
			return voipOutcomeSkipped, nil
		case callPhaseDeclined:
			if found && p.State == participantDeclined {
				return voipCancelDeclinedElsewhere, nil
			}
		}
		return voipCancelEnded, nil
	}
	if found {
		switch p.State {
		case participantAccepted, participantAdmitted, participantConnecting, participantMediaActive, participantReconnecting:
			return voipCancelAnsweredElsewhere, nil
		case participantDeclined:
			return voipCancelDeclinedElsewhere, nil
		case participantLeft, participantMissed, participantKicked:
			return voipCancelEnded, nil
		}
	}
	// Still invited: stop ringing a person who lost access to the room.
	scope, e := conversationAccess(tx, job.UserID, job.CompanyID, call.ConversationID)
	if e != nil {
		var api *apiError
		if errors.As(e, &api) {
			return voipCancelEnded, nil
		}
		return "", e
	}
	if !scope.receivesNotifications() || !scope.can(roomCall) {
		return voipCancelEnded, nil
	}
	return "", nil
}

func (s *Server) sendVoIPCancels(ctx context.Context, now time.Time) (int, error) {
	var rows []CommunicationCallVoIPPush
	if e := s.db.WithContext(ctx).Where("ring_outcome=? AND cancel_outcome='' AND (lease_until IS NULL OR lease_until<?)", voipOutcomeAccepted, now).
		Order("created_at,call_id,device_id").Limit(200).Find(&rows).Error; e != nil {
		return 0, e
	}
	sent := 0
	var failures []error
	for _, job := range rows {
		if ctx.Err() != nil {
			break
		}
		set := func(updates map[string]any, lease string) (bool, error) {
			finish, cancel := workerFinishContext(ctx)
			defer cancel()
			q := s.db.WithContext(finish).Model(&CommunicationCallVoIPPush{}).Where("call_id=? AND device_id=? AND cancel_outcome=''", job.CallID, job.DeviceID)
			if lease == "" {
				q = q.Where("(lease_until IS NULL OR lease_until<?)", now)
			} else {
				q = q.Where("lease_token=?", lease)
			}
			res := q.Updates(updates)
			return res.RowsAffected == 1, res.Error
		}
		// The device ended the ring by itself at its expiry.
		if !job.ExpiresAt.After(now) {
			_, e := set(map[string]any{"cancel_outcome": voipOutcomeExpired}, "")
			failures = append(failures, e)
			continue
		}
		var reason string
		var token CommunicationVoIPToken
		hasToken := false
		read, cancel := context.WithTimeout(context.WithoutCancel(ctx), communicationPushSendTimeout)
		e := s.db.WithContext(read).Transaction(func(tx *gorm.DB) error {
			var e error
			if reason, e = voipCancelDecision(tx, job); e != nil || reason == "" || reason == voipOutcomeSkipped {
				return e
			}
			var device CommunicationDevice
			if e := tx.First(&device, "id=? AND user_id=? AND active=?", job.DeviceID, job.UserID, true).Error; e != nil {
				if e == gorm.ErrRecordNotFound {
					return nil
				}
				return e
			}
			var session SessionRecord
			if e := tx.First(&session, "user_id=? AND token_hash=? AND expires_at>?", job.UserID, device.SessionHash, now).Error; e != nil {
				if e == gorm.ErrRecordNotFound {
					return nil
				}
				return e
			}
			if e := tx.First(&token, "device_id=? AND user_id=? AND session_hash=? AND status<>?", device.ID, job.UserID, device.SessionHash, voipTokenRetired).Error; e != nil {
				if e == gorm.ErrRecordNotFound {
					return nil
				}
				return e
			}
			hasToken = true
			return nil
		})
		cancel()
		if e != nil {
			failures = append(failures, e)
			continue
		}
		if reason == "" {
			continue // still ringing for this person
		}
		// Nothing to send: this device answered, the ring timed out, or the
		// registration is gone (signed out: the app already ended CallKit).
		if reason == voipOutcomeSkipped || !hasToken {
			_, e := set(map[string]any{"cancel_outcome": voipOutcomeSkipped}, "")
			failures = append(failures, e)
			continue
		}
		lease := newID("lease")
		claimed, e := set(map[string]any{"cancel_reason": reason, "cancel_attempts": job.CancelAttempts + 1, "lease_until": now.Add(communicationPushSendTimeout + time.Minute), "lease_token": lease}, "")
		if e != nil || !claimed {
			failures = append(failures, e)
			continue
		}
		e = s.sendVoIP(ctx, token, VoIPPush{Type: "cancel", CallID: job.CallID, CompanyID: job.CompanyID, DeviceID: job.DeviceID, Reason: reason, ExpiresAt: job.ExpiresAt})
		if errors.Is(e, ErrVoIPBadDeviceToken) {
			retired, markErr := s.markVoIPTokenBad(ctx, token)
			failures = append(failures, markErr)
			if retired {
				e = ErrPushDeviceGone
			}
		}
		switch {
		case e == nil:
			_, e = set(map[string]any{"cancel_outcome": voipOutcomeAccepted, "cancelled_at": time.Now().UTC(), "lease_until": nil, "lease_token": ""}, lease)
			failures = append(failures, e)
			sent++
		case errors.Is(e, ErrPushDeviceGone):
			failures = append(failures, s.retireVoIPToken(ctx, token))
			_, e = set(map[string]any{"cancel_outcome": voipOutcomeGone, "lease_until": nil, "lease_token": ""}, lease)
			failures = append(failures, e)
		case errors.Is(e, ErrPushExpired):
			_, e = set(map[string]any{"cancel_outcome": voipOutcomeExpired, "lease_until": nil, "lease_token": ""}, lease)
			failures = append(failures, e)
		default:
			failures = append(failures, e)
			updates := map[string]any{"lease_until": nil, "lease_token": ""}
			if job.CancelAttempts+1 >= voipPushMaxAttempts {
				updates["cancel_outcome"] = voipOutcomeFailed
			}
			_, e = set(updates, lease)
			failures = append(failures, e)
		}
	}
	return sent, errors.Join(failures...)
}
