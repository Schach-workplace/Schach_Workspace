package platform

import (
	"context"
	"errors"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"log/slog"
	"net/http"
	"sort"
	"time"
)

// PushHint carries only opaque identifiers. Exactly one of ConversationID
// (communication inbox) or AttentionID (Inbox attention item) is set.
type PushHint struct {
	EventID        string `json:"eventId"`
	CompanyID      string `json:"companyId"`
	ConversationID string `json:"conversationId,omitempty"`
	AttentionID    string `json:"attentionId,omitempty"`
	CallID         string `json:"callId,omitempty"`
	// Badge is the recipient's app icon badge (notificationBadgeTotal) when
	// the hint was sent (T026.03); a count, never content. Nil when unknown,
	// and then providers leave the icon as it is.
	Badge       *int `json:"badge,omitempty"`
	callExpires time.Time
	alertKind   string // Selects fixed display copy and is never serialized.
	// T030: callKind is audio/video for an incoming call; callCancel is the
	// fixed reason class of a ring-stop hint (RunCallPushCancels). Both only
	// shape the native data message of a device with a native call bridge.
	callKind   string
	callCancel string
	// Only for a device that adds the words itself (alertDeliveryPreview): the
	// call that was missed and the number of unread messages of the chat.
	missedCallID string
	count        int
	// The settings of the device (CommunicationPreference).
	silent      bool
	showDetails bool
}
type PushSender interface {
	Send(context.Context, CommunicationDevice, PushHint) error
}

var ErrPushDeviceGone = errors.New("push registration expired")

// ErrPushExpired: the hint expired before it could be sent (a call whose ring
// time ended); the intent is finished as expired, never as accepted.
var ErrPushExpired = errors.New("push hint expired before sending")

const communicationPushMaxAttempts = 5

// communicationPushSendTimeout bounds one provider call (the per-item
// deadline of the push worker). Tests shorten it.
var communicationPushSendTimeout = 10 * time.Second

// Compare the full registration used by the worker. A response for an older
// session or an older registration must not clear the token that replaced it.
func retirePushRegistration(tx *gorm.DB, device CommunicationDevice) error {
	return tx.Model(&CommunicationDevice{}).
		Where("id=? AND user_id=? AND session_hash=? AND push_provider=? AND push_token=? AND last_seen_at=? AND active=?",
			device.ID, device.UserID, device.SessionHash, device.PushProvider, device.PushToken, device.LastSeenAt, true).
		Update("push_token", "").Error
}

type CommunicationPush struct {
	EventID    string `gorm:"primaryKey;size:80"`
	DeviceID   string `gorm:"primaryKey;size:80"`
	CompanyID  string
	UserID     string
	Attempts   int
	Done       bool
	LeaseUntil *time.Time
	LeaseToken string
	// DeadLetteredAt is set when retries are exhausted; LastError is a fixed
	// class, never provider text.
	DeadLetteredAt *time.Time
	LastError      string `gorm:"size:40;not null;default:''"`
	// T026.04: Outcome is the fixed class the intent finished with
	// (pushOutcome*). AcceptedAt is when the provider accepted the hint;
	// DisplayedAt and OpenedAt are reported by the device itself. A provider
	// acceptance never implies display.
	Outcome     string `gorm:"size:24;not null;default:''"`
	AcceptedAt  *time.Time
	DisplayedAt *time.Time
	OpenedAt    *time.Time
}

// pushProviders lists the providers this server can deliver to. Intents are
// only created for devices registered with one of them.
func (s *Server) pushProviders() []string {
	out := []string{}
	if s.opts.PushSender != nil {
		out = append(out, "fcm", "apns")
	}
	if s.opts.WebPush != nil {
		out = append(out, "webpush")
	}
	return out
}

// sendPush hands one authorized hint to the provider of the device.
func (s *Server) sendPush(ctx context.Context, device CommunicationDevice, hint PushHint) error {
	if device.PushProvider == "webpush" {
		if s.opts.WebPush == nil {
			return errors.New("web push is not configured")
		}
		return s.opts.WebPush.Send(ctx, device, hint)
	}
	if s.opts.PushSender == nil {
		return errors.New("native push is not configured")
	}
	return s.opts.PushSender.Send(ctx, device, hint)
}

func quietAttention(p CommunicationPreference, now time.Time) bool {
	if p.Muted {
		return true
	}
	if p.QuietStart == "" || p.QuietEnd == "" {
		return false
	}
	zone, e := time.LoadLocation(p.Timezone)
	if e != nil {
		return true
	}
	clock := now.In(zone).Format("15:04")
	if p.QuietStart == p.QuietEnd {
		return true
	}
	if p.QuietStart < p.QuietEnd {
		return clock >= p.QuietStart && clock < p.QuietEnd
	}
	return clock >= p.QuietStart || clock < p.QuietEnd
}

// RunCommunicationPush turns unread inbox rows into per-device intents, claims
// a bounded batch and sends opaque hints.
//
// T014: candidates are filtered in SQL before the batch limit (the sender of
// the event, read rows, inactive devices, expired sessions, suspended users
// and stale memberships never take a slot) and inserted in one statement.
// Every intent is re-authorized in its own short transaction right before its
// provider call (T014.04). A failing intent backs off with jitter and is
// dead-lettered after communicationPushMaxAttempts; it never aborts the batch.
// On shutdown unprocessed claims are released.
func (s *Server) RunCommunicationPush(ctx context.Context, now time.Time) (int, error) {
	providers := s.pushProviders()
	if len(providers) == 0 {
		return 0, nil
	}
	now = now.UTC()
	// Populate bounded deduplicated device intents. No message body leaves this process.
	var candidates []CommunicationPush
	if e := s.db.WithContext(ctx).Table("communication_inboxes i").Select("i.event_id,d.id AS device_id,i.company_id,i.user_id").Joins("JOIN communication_devices d ON d.user_id=i.user_id AND d.active=? AND d.push_provider IN ? AND d.push_token<>''", true, providers).Joins("JOIN sessions ss ON ss.token_hash=d.session_hash AND ss.user_id=d.user_id AND ss.expires_at>?", now).Joins("JOIN users pu ON pu.id=ss.user_id AND pu.suspended=false AND pu.session_epoch=ss.session_epoch AND pu.session_epoch>0").Joins("JOIN memberships pm ON pm.user_id=i.user_id AND pm.company_id=i.company_id AND pm.active=true AND pm.access_epoch=i.membership_epoch").Joins("LEFT JOIN communication_pushes p ON p.event_id=i.event_id AND p.device_id=d.id").Joins("JOIN communication_events ev ON ev.id=i.event_id AND ev.actor_id<>i.user_id").Where("i.read=? AND p.event_id IS NULL AND (ev.kind<>? OR ev.created_at>?)", false, eventMeetingInvitation, now.Add(-inboxNoticeFreshness).Format(time.RFC3339Nano)).Order("ev.created_at,ev.sequence,d.id").Limit(100).Scan(&candidates).Error; e != nil {
		return 0, e
	}
	if len(candidates) > 0 {
		if e := s.db.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(&candidates, 100).Error; e != nil {
			return 0, e
		}
	}
	claimed := []CommunicationPush{}
	token := newID("lease")
	until := now.Add(time.Minute)
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		q := tx.Where("done=? AND dead_lettered_at IS NULL AND (lease_until IS NULL OR lease_until<?)", false, now).Order("event_id,device_id").Limit(100)
		if tx.Dialector.Name() == "postgres" {
			q = q.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"})
		}
		if e := q.Find(&claimed).Error; e != nil {
			return e
		}
		for _, job := range claimed {
			if e := tx.Model(&CommunicationPush{}).Where("event_id=? AND device_id=?", job.EventID, job.DeviceID).Updates(map[string]any{"lease_until": until, "lease_token": token}).Error; e != nil {
				return e
			}
		}
		return nil
	})
	if e != nil {
		return 0, e
	}
	all := claimed
	claimed, e = collapseClaimedPushes(s.db.WithContext(ctx), claimed, token)
	if e != nil {
		s.releasePushClaims(ctx, all, token)
		return 0, e
	}
	sent := 0
	var failures []error
	badges := map[string]*int{}
	for i, job := range claimed {
		if ctx.Err() != nil {
			s.releasePushClaims(ctx, claimed[i:], token)
			break
		}
		item, cancel := context.WithTimeout(context.WithoutCancel(ctx), communicationPushSendTimeout)
		push, e := s.authorizeCommunicationPush(item, job, token, now)
		cancel()
		if e != nil {
			// Nothing was sent and the authorization rolled back: count the attempt here.
			failures = append(failures, e)
			s.retryPush(ctx, job, token, job.Attempts+1, e, "failed", now)
			continue
		}
		if !push.send {
			continue
		}
		// The icon badge is read after the authorizing commit, without any row
		// lock, once per user per batch (T026.03).
		if badge, e := s.batchBadge(ctx, badges, job.UserID); e == nil {
			push.hint.Badge = badge
		}
		// No transaction or row lock is held across the provider call (T013.04).
		// The lease was renewed when the intent was authorized and outlasts the
		// bounded send, so another worker cannot reclaim it meanwhile. Delivery
		// is still at-least-once: if the finish transaction below fails after a
		// successful send, the intent is retried after its lease expires with
		// the same event and collapse key, which providers and devices dedup.
		bounded, cancel := context.WithTimeout(ctx, communicationPushSendTimeout)
		e = s.sendPush(bounded, push.device, push.hint)
		cancel()
		if e != nil && !errors.Is(e, ErrPushDeviceGone) && ctx.Err() != nil {
			// Shutdown interrupted the send: hand it back without counting it.
			finish, cancel := workerFinishContext(ctx)
			_ = s.db.WithContext(finish).Model(&CommunicationPush{}).Where("event_id=? AND device_id=? AND lease_token=?", job.EventID, job.DeviceID, token).
				Updates(map[string]any{"lease_until": nil, "lease_token": "", "attempts": gorm.Expr("CASE WHEN attempts > 0 THEN attempts-1 ELSE 0 END")}).Error
			cancel()
			s.releasePushClaims(ctx, claimed[i+1:], token)
			break
		}
		switch {
		case errors.Is(e, ErrPushExpired):
			// The ring ended before the send: nothing reached a provider.
			finish, cancel := workerFinishContext(ctx)
			e = finishPush(s.db.WithContext(finish), job, token, pushOutcomeExpired)
			cancel()
			if e != nil {
				failures = append(failures, e)
			}
		case e != nil && !errors.Is(e, ErrPushDeviceGone):
			failures = append(failures, e)
			s.retryPush(ctx, job, token, push.attempts, e, "provider", now)
		default:
			finish, cancel := workerFinishContext(ctx)
			gone := e != nil
			e = s.db.WithContext(finish).Transaction(func(tx *gorm.DB) error {
				if gone {
					if e := retirePushRegistration(tx, push.device); e != nil {
						return e
					}
					return finishPush(tx, job, token, pushOutcomeGone)
				}
				return finishPush(tx, job, token, pushOutcomeAccepted)
			})
			cancel()
			if e != nil {
				failures = append(failures, e)
				continue
			}
			if !gone {
				sent++
			}
		}
	}
	return sent, errors.Join(failures...)
}

// batchBadge returns userID's icon badge, computed once per push batch in a
// plain read outside the authorizing transaction. On a read error the hint is
// sent without a badge (nil) rather than with a wrong one.
func (s *Server) batchBadge(ctx context.Context, cache map[string]*int, userID string) (*int, error) {
	if badge, ok := cache[userID]; ok {
		return badge, nil
	}
	read, cancel := context.WithTimeout(context.WithoutCancel(ctx), communicationPushSendTimeout)
	defer cancel()
	total, e := notificationBadgeTotal(s.db.WithContext(read), userID)
	if e != nil {
		return nil, e
	}
	cache[userID] = &total
	return &total, nil
}

// retryPush records a failed attempt: the lease is released until a jittered
// exponential backoff passes, or the intent is dead-lettered at the cap.
func (s *Server) retryPush(ctx context.Context, job CommunicationPush, token string, attempts int, failure error, class string, now time.Time) {
	updates := map[string]any{"attempts": attempts, "lease_token": "", "last_error": workerErrorClass(failure, class)}
	if attempts >= communicationPushMaxAttempts {
		updates["dead_lettered_at"], updates["lease_until"], updates["outcome"] = time.Now().UTC(), nil, pushOutcomeDeadLetter
		slog.Warn("communication push intent dead-lettered", "event", job.EventID, "device", job.DeviceID, "attempts", attempts, "class", updates["last_error"])
	} else {
		updates["lease_until"] = now.Add(workerRetryDelay(attempts, 30*time.Second, 15*time.Minute))
	}
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	_ = s.db.WithContext(finish).Model(&CommunicationPush{}).Where("event_id=? AND device_id=? AND lease_token=? AND done=?", job.EventID, job.DeviceID, token, false).Updates(updates).Error
}

// releasePushClaims hands unprocessed claims back immediately (shutdown).
func (s *Server) releasePushClaims(ctx context.Context, jobs []CommunicationPush, token string) {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	for _, job := range jobs {
		_ = s.db.WithContext(finish).Model(&CommunicationPush{}).Where("event_id=? AND device_id=? AND lease_token=? AND done=?", job.EventID, job.DeviceID, token, false).
			Updates(map[string]any{"lease_until": nil, "lease_token": ""}).Error
	}
}

type authorizedPush struct {
	device   CommunicationDevice
	hint     PushHint
	attempts int
	send     bool
}

// authorizeCommunicationPush re-authorizes one leased intent in a short
// transaction and commits before any provider call. Denied, read, stale or
// quiet-hour intents are finished or deferred here and report send=false.
func (s *Server) authorizeCommunicationPush(ctx context.Context, job CommunicationPush, token string, now time.Time) (authorizedPush, error) {
	var out authorizedPush
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var device CommunicationDevice
		if e := tx.First(&device, "id=? AND user_id=? AND active=?", job.DeviceID, job.UserID, true).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return finishPush(tx, job, token, pushOutcomeDenied)
			}
			return e
		}
		if device.PushProvider == "" || device.PushToken == "" {
			return finishPush(tx, job, token, pushOutcomeGone)
		}
		if !in(device.PushProvider, s.pushProviders()...) {
			return finishPush(tx, job, token, pushOutcomeUnavailable)
		}
		var session SessionRecord
		if e := lockCommunicationRow(tx, "SHARE").First(&session, "user_id=? AND token_hash=? AND expires_at>?", job.UserID, device.SessionHash, now).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return finishPush(tx, job, token, pushOutcomeDenied)
			}
			return e
		}
		var member Membership
		if e := lockCommunicationRow(tx, "SHARE").First(&member, "company_id=? AND user_id=? AND active=?", job.CompanyID, job.UserID, true).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return finishPush(tx, job, token, pushOutcomeDenied)
			}
			return e
		}
		if _, e := fenceSessionUser(tx, session, "SHARE"); e != nil {
			return finishPush(tx, job, token, pushOutcomeDenied)
		}
		var event CommunicationEvent
		if e := tx.First(&event, "id=? AND company_id=?", job.EventID, job.CompanyID).Error; e != nil {
			return e
		}
		// The sender never gets a push for their own action (T014.04). Their
		// other devices still sync from the inbox row.
		if event.ActorID != "" && event.ActorID == job.UserID {
			return finishPush(tx, job, token, pushOutcomeSelf)
		}
		var c Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&c, "company_id=? AND id=?", job.CompanyID, event.ConversationID).Error; e != nil {
			return e
		}
		scope, e := conversationAccess(tx, job.UserID, job.CompanyID, c.ID)
		if e != nil {
			var api *apiError
			if errors.As(e, &api) {
				return finishPush(tx, job, token, pushOutcomeDenied)
			}
			return e
		}
		// T020: a person who left the room (or reads a from_join channel without
		// joining it) receives nothing, even for an intent queued earlier.
		if event.MessageSequence != 0 && event.MessageSequence < scope.HistoryFromSequence || !scope.receivesNotifications() {
			return finishPush(tx, job, token, pushOutcomeDenied)
		}
		var inbox CommunicationInbox
		if e := tx.First(&inbox, "event_id=? AND user_id=?", job.EventID, job.UserID).Error; e != nil {
			return e
		}
		if inbox.Read {
			return finishPush(tx, job, token, pushOutcomeRead)
		}
		if inbox.MembershipEpoch != member.AccessEpoch || inbox.RecipientEpoch != scope.Epoch {
			return finishPush(tx, job, token, pushOutcomeDenied)
		}
		// T026.01: the user's do-not-disturb silences every alert. The inbox
		// row, the center and the badge are unaffected.
		setting, e := loadNotificationSetting(tx, job.CompanyID, job.UserID)
		if e != nil {
			return e
		}
		if setting.dndActive(now) {
			return finishPush(tx, job, token, pushOutcomeDND)
		}
		var pref CommunicationPreference
		e = tx.First(&pref, "company_id=? AND device_id=?", job.CompanyID, job.DeviceID).Error
		if e != nil && e != gorm.ErrRecordNotFound {
			return e
		}
		if quietAttention(pref, now) {
			return tx.Model(&CommunicationPush{}).Where("event_id=? AND device_id=? AND lease_token=?", job.EventID, job.DeviceID, token).Updates(map[string]any{"lease_until": now.Add(time.Minute), "lease_token": ""}).Error
		}
		levels, e := notificationLevels(tx, job.CompanyID, job.UserID, map[string]bool{c.ID: scope.Epoch != 0})
		if e != nil {
			return e
		}
		level := levels[c.ID]
		if pref.MentionsOnly {
			level = stricterNotifyLevel(level, notifyMentions)
		}
		alertKind := event.Kind
		reason := reasonActivity
		hint := PushHint{EventID: event.ID, CompanyID: job.CompanyID, ConversationID: c.ID}
		if event.Kind == "call_started" && event.CallID != "" {
			var call CommunicationCall
			if e := tx.First(&call, "company_id=? AND conversation_id=? AND id=?", job.CompanyID, c.ID, event.CallID).Error; e != nil {
				return e
			}
			eligible, e := incomingCallEligible(tx, scope, call, now)
			if e != nil {
				return e
			}
			if !eligible {
				return finishPush(tx, job, token, pushOutcomeDenied)
			}
			// Calls are off on this phone: it does not ring. The alert of the
			// missed call is another event and still comes.
			if pref.CallsOff {
				return finishPush(tx, job, token, pushOutcomePolicy)
			}
			reason = reasonCall
			alertKind = "incoming_" + call.Kind + "_call"
			hint.CallID = call.ID
			// T030: a native bridge rings a video call as video (Telecom call
			// type, camera prejoin before the answer).
			hint.callKind = call.Kind
			hint.callExpires = now.Add(callRingRemaining(call, now))
		} else if event.Kind == eventCallMissed {
			reason = reasonCallMissed
			missed, e := missedCallsOf(tx, job.CompanyID, job.UserID, []string{event.CallID})
			if e != nil {
				return e
			}
			if !missed[event.CallID] {
				return finishPush(tx, job, token, pushOutcomeSelf)
			}
			hint.missedCallID = event.CallID
		} else if pref.MeetingsOff && in(event.Kind, eventMeetingInvitation, eventMeetingReminder, eventMeetingLobby) {
			return finishPush(tx, job, token, pushOutcomePolicy)
		} else if event.Kind == eventMeetingInvitation {
			_, current, e := meetingInvitationCurrent(tx, job.CompanyID, event.ID, job.UserID, now)
			if e != nil {
				return e
			}
			if !current || !scope.can(roomCall) {
				return finishPush(tx, job, token, pushOutcomePolicy)
			}
			reason, alertKind = reasonMeetingInvitation, "meeting_invitation"
		} else if event.Kind == eventMeetingReminder {
			_, current, e := meetingReminderCurrent(tx, event, job.UserID, now)
			if e != nil {
				return e
			}
			if !current || !scope.can(roomCall) {
				return finishPush(tx, job, token, pushOutcomeSuperseded)
			}
			reason, alertKind = reasonMeetingReminder, "meeting_reminder"
		} else if event.Kind == eventMeetingLobby {
			_, current, e := meetingLobbyNoticeCurrent(tx, job.CompanyID, event.ID, job.UserID)
			if e != nil {
				return e
			}
			if !current || !scope.can(roomCall) {
				return finishPush(tx, job, token, pushOutcomeSuperseded)
			}
			reason, alertKind = reasonMeetingLobby, "meeting_lobby"
		} else if event.Kind == "message_created" {
			if event.MessageID == "" {
				return finishPush(tx, job, token, pushOutcomeDenied)
			}
			m, e := scopedMessage(tx, scope, event.MessageID)
			// Events written before actor_id existed fall back to the author.
			if e != nil || m.Removed || event.ActorID == "" && m.SenderID == job.UserID {
				return finishPush(tx, job, token, pushOutcomeDenied)
			}
			if told, e := isMinutesReadyLine(tx, m); e != nil {
				return e
			} else if told {
				return finishPush(tx, job, token, pushOutcomePolicy)
			}
			followed := false
			if m.ReplyToID != "" {
				threads, e := followedThreads(tx, job.CompanyID, c.ID, job.UserID, []string{m.ReplyToID})
				if e != nil {
					return e
				}
				followed = followedReply(threads, m.ReplyToID, m.Sequence)
			}
			reason = classifyMessage(m, job.UserID, c.Kind == "dm", followed)
			switch reason {
			case reasonMention, reasonMentionAll:
				alertKind = "message_mention"
			case reasonThread:
				alertKind = "thread_reply"
			default:
				// T050: never announce a workflow's message as a person's.
				if messageAutomations(tx, job.CompanyID, []string{m.ID})[m.ID] != nil {
					alertKind = "message_automated"
				}
			}
		}
		if !decideNotification(level, reason).Push || pref.MentionsOff && in(reason, reasonMention, reasonMentionAll) {
			return finishPush(tx, job, token, pushOutcomePolicy)
		}
		if hint.CallID != "" {
			outcome, pending, e := s.ordinaryVoIPCallAlert(tx, device, hint, now)
			if e != nil {
				return e
			}
			if outcome != "" {
				return finishPush(tx, job, token, outcome)
			}
			if pending {
				return tx.Model(&CommunicationPush{}).Where("event_id=? AND device_id=? AND lease_token=?", job.EventID, job.DeviceID, token).
					Updates(map[string]any{"lease_until": now.Add(time.Second), "lease_token": ""}).Error
			}
		}
		// An ordinary alert is stale once a newer event was handled for this
		// device. A mention, a followed thread reply, a missed call or a meeting
		// alert remains relevant even if a later ordinary event was retired, and
		// an event the policy kept silent never makes an older one stale.
		if !in(alertKind, "message_mention", "thread_reply", eventCallMissed, "meeting_reminder", "meeting_lobby", "meeting_invitation") && hint.CallID == "" {
			var newer int64
			if e := tx.Table("communication_pushes p").Joins("JOIN communication_events ev ON ev.id=p.event_id").Where("p.device_id=? AND p.done=? AND p.outcome NOT IN ? AND p.event_id<>? AND ev.company_id=? AND ev.conversation_id=? AND ev.sequence>?", job.DeviceID, true, []string{pushOutcomePolicy, pushOutcomeDND}, job.EventID, job.CompanyID, event.ConversationID, event.Sequence).Count(&newer).Error; e != nil {
				return e
			}
			if newer > 0 {
				return finishPush(tx, job, token, pushOutcomeSuperseded)
			}
		}
		var intent CommunicationPush
		if e := lockCommunicationRow(tx, "UPDATE").First(&intent, "event_id=? AND device_id=? AND lease_token=? AND done=?",
			job.EventID, job.DeviceID, token, false).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return nil
			}
			return e
		}
		attempts := intent.Attempts + 1
		// Renew the lease for this send: the batch can outlast the claim lease,
		// and a lapsed lease lets another worker reclaim and send it again.
		lease := time.Now().UTC()
		if now.After(lease) {
			lease = now
		}
		if e := tx.Model(&intent).Updates(map[string]any{"attempts": attempts, "lease_until": lease.Add(communicationPushSendTimeout + time.Minute)}).Error; e != nil {
			return e
		}
		hint.alertKind, hint.silent, hint.showDetails = alertKind, pref.SoundOff, pref.ShowDetails
		if previewDevice(device) && event.Kind == "message_created" {
			if hint.count, e = unreadInRoom(tx, job.CompanyID, job.UserID, c.ID); e != nil {
				return e
			}
		}
		out = authorizedPush{device: device, hint: hint, attempts: attempts, send: true}
		return nil
	})
	return out, e
}

// finishPush ends a leased intent with a fixed outcome class. Only a provider
// acceptance records accepted_at; display and open come from the device.
func finishPush(tx *gorm.DB, job CommunicationPush, token, outcome string) error {
	updates := map[string]any{"done": true, "lease_until": nil, "lease_token": "", "outcome": outcome}
	if outcome == pushOutcomeAccepted {
		updates["accepted_at"] = time.Now().UTC()
	}
	return tx.Model(&CommunicationPush{}).Where("event_id=? AND device_id=? AND lease_token=?", job.EventID, job.DeviceID, token).Updates(updates).Error
}
func (s *Server) ackCommunicationInbox(w http.ResponseWriter, r *http.Request) error {
	var event CommunicationEvent
	if e := s.db.First(&event, "company_id=? AND id=?", r.PathValue("cid"), r.PathValue("event")).Error; e != nil {
		return missing()
	}
	r.SetPathValue("id", event.ConversationID)
	e := s.withChatTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if event.MessageSequence != 0 && event.MessageSequence < a.HistoryFromSequence {
			return missing()
		}
		var member Membership
		if e := tx.First(&member, "company_id=? AND user_id=?", a.CompanyID, a.UserID).Error; e != nil {
			return e
		}
		row := tx.Model(&CommunicationInbox{}).Where("membership_epoch=? AND recipient_epoch=?", member.AccessEpoch, a.Epoch).Where("company_id=? AND user_id=? AND event_id=?", a.CompanyID, a.UserID, event.ID).Update("read", true)
		if row.Error != nil {
			return row.Error
		}
		if row.RowsAffected == 0 {
			return missing()
		}
		return nil
	})
	if e != nil {
		return e
	}
	return ok(w, "")
}

// collapseClaimedPushes keeps the latest mention for the recipient when a
// burst contains one, otherwise it keeps the newest claimed event.
// The returned jobs are ordered oldest conversation activity first.
func collapseClaimedPushes(db *gorm.DB, claimed []CommunicationPush, token string) ([]CommunicationPush, error) {
	if len(claimed) == 0 {
		return claimed, nil
	}
	ids := make([]string, 0, len(claimed))
	for _, job := range claimed {
		ids = append(ids, job.EventID)
	}
	var events []CommunicationEvent
	if e := db.Select("id", "conversation_id", "sequence", "created_at", "kind", "message_id", "call_id").Where("id IN ?", ids).Find(&events).Error; e != nil {
		return nil, e
	}
	byID := map[string]CommunicationEvent{}
	var messageIDs []string
	for _, ev := range events {
		byID[ev.ID] = ev
		if ev.Kind == "message_created" && ev.MessageID != "" {
			messageIDs = append(messageIDs, ev.MessageID)
		}
	}
	byMessage := map[string]Message{}
	if len(messageIDs) > 0 {
		var messages []Message
		if e := db.Select("id", "mention_all", "mention_ids", "reply_to_id", "format").Where("removed=false AND id IN ?", messageIDs).Find(&messages).Error; e != nil {
			return nil, e
		}
		for _, message := range messages {
			byMessage[message.ID] = message
		}
	}
	// A personal mention outranks a mention of everyone, which outranks an
	// ordinary event: a muted room still alerts a personal mention (T026).
	mention := func(job CommunicationPush) int {
		event := byID[job.EventID]
		message := byMessage[event.MessageID]
		switch {
		case event.Kind != "message_created":
			return 0
		case in(job.UserID, message.MentionIDs...):
			return 2
		case message.MentionAll:
			return 1
		}
		return 0
	}
	// A phone without alerts for mentions keeps those for ordinary messages, so
	// a mention may not take their place.
	var quiet []CommunicationPreference
	devices := make([]string, 0, len(claimed))
	for _, job := range claimed {
		devices = append(devices, job.DeviceID)
	}
	if e := db.Select("company_id", "device_id").Where("device_id IN ? AND mentions_off=?", devices, true).Find(&quiet).Error; e != nil {
		return nil, e
	}
	mentionsOff := map[[2]string]bool{}
	for _, pref := range quiet {
		mentionsOff[[2]string{pref.CompanyID, pref.DeviceID}] = true
	}
	// T026: a thread's replies collapse only with each other, so a room
	// message the policy keeps silent can never swallow a followed reply.
	type key struct{ device, conversation, thread string }
	newest := map[key]CommunicationPush{}
	keep := []CommunicationPush{}
	for _, job := range claimed {
		ev, ok := byID[job.EventID]
		if !ok {
			keep = append(keep, job) // The send step reports the missing event.
			continue
		}
		if ev.Kind == "call_started" && ev.CallID != "" || in(ev.Kind, eventCallMissed, eventMeetingReminder, eventMeetingLobby, eventMeetingInvitation) {
			keep = append(keep, job) // T036: a reminder is never collapsed away.
			continue
		}
		if ev.Kind != "message_created" || byMessage[ev.MessageID].Format == meetingInvitationMessage || mention(job) > 0 && mentionsOff[[2]string{job.CompanyID, job.DeviceID}] {
			// Never an alert on this phone: a reaction, an edit, a pin and other
			// room events, the chat card of an invitation (the invitation itself
			// alerts), or a mention that is switched off. It ends here, so that
			// it cannot replace a message that does alert.
			if e := finishPush(db, job, token, pushOutcomePolicy); e != nil {
				return nil, e
			}
			continue
		}
		k := key{job.DeviceID, ev.ConversationID, byMessage[ev.MessageID].ReplyToID}
		prior, exists := newest[k]
		currentMention, priorMention := mention(job), mention(prior)
		if !exists || currentMention > priorMention ||
			currentMention == priorMention && byID[prior.EventID].Sequence < ev.Sequence {
			if exists {
				if e := finishPush(db, prior, token, pushOutcomeSuperseded); e != nil {
					return nil, e
				}
			}
			newest[k] = job
		} else if e := finishPush(db, job, token, pushOutcomeSuperseded); e != nil {
			return nil, e
		}
	}
	for _, job := range newest {
		keep = append(keep, job)
	}
	sort.SliceStable(keep, func(i, j int) bool {
		a, b := byID[keep[i].EventID], byID[keep[j].EventID]
		if a.CreatedAt != b.CreatedAt {
			return a.CreatedAt < b.CreatedAt
		}
		return keep[i].DeviceID < keep[j].DeviceID
	})
	return keep, nil
}
