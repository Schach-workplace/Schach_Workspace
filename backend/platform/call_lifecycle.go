package platform

import (
	"fmt"
	"net/http"
	"time"

	"gorm.io/gorm"
)

// Canonical call lifecycle (Connect 2.0 T028). This file is the single source
// of truth for call phases, participant states, the per-user answer
// reservation and terminal outcomes. Every path that changes a call (answer,
// token, decline, end, client reports, the transport gateway, provider
// webhooks and the sweepers) goes through these functions.
//
// The legacy state column (active/ended/missed) is a projection kept for
// older clients; version keeps its meaning as the End precondition, and
// lifecycle_version moves on every phase change.

const (
	callPhaseRinging      = "ringing"
	callPhaseConnecting   = "connecting"
	callPhaseActive       = "active"
	callPhaseReconnecting = "reconnecting"
	callPhaseEnded        = "ended"
	callPhaseMissed       = "missed"
	callPhaseCancelled    = "cancelled"
	callPhaseDeclined     = "declined"
	callPhaseFailed       = "failed"
)

const (
	participantInvited      = "invited"
	participantRinging      = "ringing"
	participantAccepted     = "accepted"
	participantAdmitted     = "admitted"
	participantConnecting   = "connecting"
	participantMediaActive  = "media_active"
	participantReconnecting = "reconnecting"
	participantLeft         = "left"
	participantDeclined     = "declined"
	participantMissed       = "missed"
	participantKicked       = "kicked"
)

const (
	// callConnectWindow: an answer that has not reached provider signaling
	// within this window no longer holds the reservation or keeps an
	// unanswered call open (architecture: grace 30 s, ring 60 s).
	callConnectWindow = 30 * time.Second
	// callReconnectGrace: a reconnecting device keeps the reservation, and
	// counts as present, this long; then the sweeper marks it left.
	callReconnectGrace = 30 * time.Second
	// callProviderClockSkew bounds the client-report fence of provider leaves:
	// a leave of the current session is held back only when the provider
	// stamped it at most this long before the last client report (server
	// time). A held-back leave still arms the reconnect check.
	callProviderClockSkew = 2 * time.Second
	// callParticipantHistoryCap bounds the history rows of one person in one
	// call: past it, repeated media/reconnect flips are no longer recorded.
	// Reservations and terminal changes are still recorded, but the history
	// never holds more than callParticipantHistoryMax rows: past it the oldest
	// rows after the first callParticipantHistoryHead are dropped, so the
	// history keeps how the person first joined and the most recent changes.
	callParticipantHistoryCap  = 64
	callParticipantHistoryMax  = 96
	callParticipantHistoryHead = 16
)

// callPhaseTransitions is the call state machine (02_ARCHITECTURE "Call/meeting
// control state"). Terminal phases have no outgoing transitions.
var callPhaseTransitions = map[string][]string{
	callPhaseRinging:      {callPhaseConnecting, callPhaseMissed, callPhaseCancelled, callPhaseDeclined, callPhaseEnded, callPhaseFailed},
	callPhaseConnecting:   {callPhaseActive, callPhaseFailed, callPhaseEnded, callPhaseMissed},
	callPhaseActive:       {callPhaseReconnecting, callPhaseEnded, callPhaseFailed},
	callPhaseReconnecting: {callPhaseActive, callPhaseEnded, callPhaseFailed},
}

// participantTransitions is the participant state machine. "" is a person
// without a row (invited implicitly by the call_started audience).
var participantTransitions = map[string][]string{
	"":                      {participantAccepted, participantDeclined, participantMissed, participantAdmitted},
	participantInvited:      {participantAccepted, participantDeclined, participantMissed, participantAdmitted},
	participantRinging:      {participantAccepted, participantDeclined, participantMissed, participantAdmitted},
	participantAccepted:     {participantConnecting, participantMediaActive, participantLeft},
	participantAdmitted:     {participantConnecting, participantMediaActive, participantLeft},
	participantConnecting:   {participantMediaActive, participantReconnecting, participantLeft},
	participantMediaActive:  {participantReconnecting, participantLeft},
	participantReconnecting: {participantConnecting, participantMediaActive, participantLeft},
	participantLeft:         {participantAccepted},
	participantDeclined:     {participantAccepted},
}

// liveParticipantStates hold (or may hold) the person's answer reservation.
var liveParticipantStates = []string{participantAccepted, participantAdmitted, participantConnecting, participantMediaActive, participantReconnecting}

// Fixed reason classes a client may report; never free text.
// listen_only marks a media_active of a device that publishes nothing and has
// not (yet) received a remote track: connected for LISTEN_ONLY_MEDIA_MS.
var participantReportReasons = []string{"", "user_left", "disconnected", "network_lost", "app_closed", "error", "permission_denied", "call_ended", "listen_only",
	// T029: the device could not reach media (no direct or relay route).
	"connectivity_failed"}

func callPhaseTransitionAllowed(from, to string) bool { return in(to, callPhaseTransitions[from]...) }
func participantTransitionAllowed(from, to string) bool {
	return in(to, participantTransitions[from]...)
}
func callPhaseTerminal(phase string) bool {
	return in(phase, callPhaseEnded, callPhaseMissed, callPhaseCancelled, callPhaseDeclined, callPhaseFailed)
}

// legacyCallState projects a phase onto the state older clients read:
// nonterminal phases are active, missed stays missed, every other end is ended.
func legacyCallState(phase string) string {
	switch {
	case phase == callPhaseMissed:
		return "missed"
	case callPhaseTerminal(phase):
		return "ended"
	}
	return "active"
}

// callPhase is the canonical phase; calls written before T028 derive it.
func callPhase(call CommunicationCall) string {
	if call.Phase != "" {
		return call.Phase
	}
	switch call.State {
	case "missed":
		return callPhaseMissed
	case "ended":
		return callPhaseEnded
	}
	if call.AnsweredAt != nil {
		return callPhaseConnecting
	}
	return callPhaseRinging
}

// CommunicationCallParticipant is one person's state in one call. DeviceID
// and ReservationID are the per-user answer reservation (T028.01).
type CommunicationCallParticipant struct {
	CallID           string `gorm:"primaryKey;size:80"`
	UserID           string `gorm:"primaryKey;size:80"`
	CompanyID        string `gorm:"size:80;not null"`
	ConversationID   string `gorm:"size:80;not null"`
	State            string `gorm:"size:20;not null"`
	Reason           string `gorm:"size:40;not null;default:''"`
	DeviceID         string `gorm:"size:80;not null;default:''"`
	ReservationID    string `gorm:"size:80;not null;default:''"`
	ReservationEpoch int64  `gorm:"not null;default:0"`
	ReportSeq        int64  `gorm:"not null;default:0"`
	ProviderEventAt  int64  `gorm:"not null;default:0"`
	ProviderSID      string `gorm:"column:provider_sid;size:80;not null;default:''"`
	ProviderJoinedMs int64  `gorm:"not null;default:0"`
	LifecycleReports bool   `gorm:"not null;default:false"`
	ProviderLeftFrom string `gorm:"size:20;not null;default:''"`
	Version          int64  `gorm:"not null;default:1"`
	ReservedAt       *time.Time
	SignalingAt      *time.Time
	MediaActiveAt    *time.Time
	FirstAudioAt     *time.Time
	FirstVideoAt     *time.Time
	LeftAt           *time.Time
	ClientReportAt   *time.Time
	ProviderLeftAt   *time.Time
	CreatedAt        time.Time `gorm:"not null"`
	UpdatedAt        time.Time `gorm:"not null"`

	// T033: the active-device fence. It moves on every new reservation,
	// takeover and handoff; grants carry the epoch they were issued under.
	DeviceEpoch int64 `gorm:"not null;default:0"`
}

// CommunicationCallParticipantEvent is the append-only participant history
// (T028.02). It holds fixed classes only, never media or provider payloads.
type CommunicationCallParticipantEvent struct {
	ID        string    `gorm:"primaryKey;size:80"`
	CompanyID string    `gorm:"size:80;not null"`
	CallID    string    `gorm:"size:80;not null;index:communication_call_participant_events_call,priority:1"`
	UserID    string    `gorm:"size:80;not null"`
	DeviceID  string    `gorm:"size:80;not null;default:''"`
	Event     string    `gorm:"size:30;not null"`
	FromState string    `gorm:"size:20;not null;default:''"`
	ToState   string    `gorm:"size:20;not null;default:''"`
	Reason    string    `gorm:"size:40;not null;default:''"`
	Source    string    `gorm:"size:20;not null"`
	CreatedAt time.Time `gorm:"not null;index:communication_call_participant_events_call,priority:2"`
}

func answeredElsewhere() error {
	return &apiError{409, "answered_elsewhere", "This call was answered on another of your devices.", nil}
}
func callEnded() error { return &apiError{410, "call_ended", "This call has ended.", nil} }
func callExpired() error {
	return &apiError{410, "call_expired", "This call stopped ringing before it was answered.", nil}
}
func staleReservation() error {
	return &apiError{409, "stale_reservation", "This device no longer holds the call.", nil}
}

// participantHistory appends one history row. Past callParticipantHistoryCap
// rows for the person in the call, only reservations (handoffs too) and
// terminal changes are still recorded, and past callParticipantHistoryMax those replace the oldest
// rows after the first callParticipantHistoryHead. A flapping network or
// repeated answer/leave cycles cannot grow the table without bound.
func participantHistory(tx *gorm.DB, p CommunicationCallParticipant, event, from, reason, source string, now time.Time) error {
	var n int64
	if e := tx.Model(&CommunicationCallParticipantEvent{}).Where("call_id=? AND user_id=?", p.CallID, p.UserID).Count(&n).Error; e != nil {
		return e
	}
	if !in(event, "accepted", "handoff", participantLeft, participantDeclined, participantMissed, participantKicked) {
		if n >= callParticipantHistoryCap {
			return nil
		}
	} else if n >= callParticipantHistoryMax {
		var drop []string
		if e := tx.Model(&CommunicationCallParticipantEvent{}).Where("call_id=? AND user_id=?", p.CallID, p.UserID).
			Order("created_at, id").Offset(callParticipantHistoryHead).Limit(int(n-callParticipantHistoryMax+1)).Pluck("id", &drop).Error; e != nil {
			return e
		}
		if len(drop) > 0 {
			if e := tx.Where("id IN ?", drop).Delete(&CommunicationCallParticipantEvent{}).Error; e != nil {
				return e
			}
		}
	}
	return tx.Create(&CommunicationCallParticipantEvent{ID: newID("cpe"), CompanyID: p.CompanyID, CallID: p.CallID, UserID: p.UserID, DeviceID: p.DeviceID,
		Event: event, FromState: from, ToState: p.State, Reason: reason, Source: source, CreatedAt: now}).Error
}

// moveParticipant applies one participant transition with its timestamps and
// history. A transition the state machine does not allow is ignored (false):
// late and out-of-order observations never move a participant backwards.
func moveParticipant(tx *gorm.DB, p *CommunicationCallParticipant, to, event, reason, source string, now time.Time) (bool, error) {
	from := p.State
	if from == to || !participantTransitionAllowed(from, to) {
		return false, nil
	}
	p.State, p.Reason, p.UpdatedAt = to, reason, now
	p.Version++
	switch to {
	case participantConnecting:
		if p.SignalingAt == nil {
			p.SignalingAt = &now
		}
	case participantMediaActive:
		if p.MediaActiveAt == nil {
			p.MediaActiveAt = &now
		}
	case participantLeft:
		p.LeftAt = &now
	}
	if e := tx.Save(p).Error; e != nil {
		return false, e
	}
	if to == participantLeft {
		// M8-T15: a person who left does not present any more.
		if e := presenterLeft(tx, p.CallID, p.UserID, now); e != nil {
			return false, e
		}
	}
	if event == "" {
		event = to
	}
	return true, participantHistory(tx, *p, event, from, reason, source, now)
}

// participantPresent: the person is in, or is joining, the call. Every
// transient state is bounded: accepted and connecting count only inside the
// connect window, reconnecting only inside the reconnect grace (measured from
// the last state change). A connecting device whose client never declared
// lifecycle reports (a client older than T028: no lifecycleReports flag on
// /answer or /token, and no report) is left to the provider occupancy
// reconciliation, which sees whether it is really in the room. A client that
// declared reports and then crashed before its first one is bounded.
func participantPresent(p CommunicationCallParticipant, now time.Time) bool {
	switch p.State {
	case participantMediaActive:
		return p.ProviderLeftAt == nil || now.Sub(*p.ProviderLeftAt) < callReconnectGrace
	case participantAdmitted:
		return true
	case participantReconnecting:
		return now.Sub(p.UpdatedAt) < callReconnectGrace
	case participantConnecting:
		return !participantReports(p) || now.Sub(p.UpdatedAt) < callConnectWindow
	case participantAccepted:
		return p.DeviceID != "" && p.ReservedAt != nil && now.Sub(*p.ReservedAt) < callConnectWindow
	}
	return false
}

// participantExpiry is the reason the sweeper marks a participant left, or
// "" while the participant is still present or is not the sweeper's to end.
func participantExpiry(p CommunicationCallParticipant, now time.Time) string {
	switch {
	case p.State == participantReconnecting && now.Sub(p.UpdatedAt) >= callReconnectGrace:
		return "reconnect_timeout"
	case p.State == participantConnecting && participantReports(p) && now.Sub(p.UpdatedAt) >= callConnectWindow:
		return "connect_timeout"
	case in(p.State, participantMediaActive, participantConnecting) && p.ProviderLeftAt != nil && now.Sub(*p.ProviderLeftAt) >= callReconnectGrace:
		// A provider leave held back by the client-report fence, and neither
		// a client report nor a provider join since: the device is gone.
		return "reconnect_timeout"
	}
	return ""
}

// participantReports: the reserving client sends lifecycle reports (it said so
// on /answer or /token, or it has sent one), so its connecting state is
// bounded by the connect window.
func participantReports(p CommunicationCallParticipant) bool {
	return p.LifecycleReports || p.ReportSeq > 0
}

// reservationHeld reports whether another device's reservation still binds
// the person. It fails open only towards the person's own other device, and
// only when the holder is provably gone: its session or device ended, the
// room epoch changed, or it stopped progressing for the connect/reconnect
// window. A media-active device keeps the call until it leaves.
func reservationHeld(tx *gorm.DB, p CommunicationCallParticipant, epoch int64, now time.Time) (bool, error) {
	if p.DeviceID == "" || !in(p.State, liveParticipantStates...) || p.ReservationEpoch != epoch {
		return false, nil
	}
	var device CommunicationDevice
	if e := tx.First(&device, "id=? AND user_id=? AND active=?", p.DeviceID, p.UserID, true).Error; e == gorm.ErrRecordNotFound {
		return false, nil
	} else if e != nil {
		return false, e
	}
	var session SessionRecord
	if e := tx.First(&session, "token_hash=? AND user_id=? AND expires_at>?", device.SessionHash, p.UserID, time.Now().UTC()).Error; e == gorm.ErrRecordNotFound {
		return false, nil
	} else if e != nil {
		return false, e
	}
	var user User
	if e := tx.First(&user, "id=?", p.UserID).Error; e != nil {
		return false, e
	}
	if !validCurrentSession(session, user) {
		return false, nil
	}
	since := func(ts ...*time.Time) time.Duration {
		var latest time.Time
		for _, t := range ts {
			if t != nil && t.After(latest) {
				latest = *t
			}
		}
		return now.Sub(latest)
	}
	switch p.State {
	case participantMediaActive:
		return true, nil
	case participantReconnecting:
		return since(&p.UpdatedAt) < callReconnectGrace, nil
	default:
		return since(p.ReservedAt, p.SignalingAt, &p.UpdatedAt) < callConnectWindow, nil
	}
}

// saveCallLifecycle persists the lifecycle columns of a nonterminal change.
func saveCallLifecycle(tx *gorm.DB, call *CommunicationCall) error {
	return tx.Model(&CommunicationCall{}).Where("id=?", call.ID).Updates(map[string]any{
		"phase": call.Phase, "lifecycle_version": call.LifecycleVersion, "answered_at": call.AnsweredAt, "connected_at": call.ConnectedAt,
	}).Error
}

func setCallPhase(call *CommunicationCall, next string, now time.Time) error {
	current := callPhase(*call)
	if !callPhaseTransitionAllowed(current, next) {
		return fmt.Errorf("call lifecycle: %s cannot move from %s to %s", call.ID, current, next)
	}
	call.Phase = next
	call.LifecycleVersion++
	if next == callPhaseActive && call.ConnectedAt == nil {
		call.ConnectedAt = &now
	}
	return nil
}

// finishCall is the only terminal transition. It is idempotent: a call that
// is already terminal is left unchanged (false). In the same commit it ends
// every grant, queues provider room deletion, closes the participants and
// appends exactly one terminal event (call_missed or call_ended).
func finishCall(tx *gorm.DB, scope *conversationScope, call *CommunicationCall, phase, reason, source string, now time.Time) (bool, error) {
	current := callPhase(*call)
	if call.State != "active" || callPhaseTerminal(current) {
		return false, nil
	}
	if !callPhaseTransitionAllowed(current, phase) {
		return false, fmt.Errorf("call lifecycle: %s cannot finish from %s as %s", call.ID, current, phase)
	}
	call.Phase, call.State, call.EndReason = phase, legacyCallState(phase), reason
	call.EndedAt = now.UTC().Format(time.RFC3339Nano)
	call.Version++
	call.LifecycleVersion++
	call.EmptySince = nil
	if e := tx.Save(call).Error; e != nil {
		return false, e
	}
	if e := tx.Model(&CommunicationCallGrant{}).Where("call_id=?", call.ID).Update("active", false).Error; e != nil {
		return false, e
	}
	if e := enqueueCallJob(tx, *call, "DeleteRoom", ""); e != nil {
		return false, e
	}
	// T044: the call's recording stops (or its request fails) in this commit.
	if e := stopCallRecordingsLocked(tx, scope, *call, source, now); e != nil {
		return false, e
	}
	// T045: so do its captions; the transcript becomes readable.
	if e := endCallCaptionsLocked(tx, scope, *call, source, now); e != nil {
		return false, e
	}
	var rows []CommunicationCallParticipant
	if e := tx.Where("call_id=?", call.ID).Order("user_id").Find(&rows).Error; e != nil {
		return false, e
	}
	for i := range rows {
		to := participantLeft
		if in(rows[i].State, "", participantInvited, participantRinging) {
			to = participantMissed
		}
		if _, e := moveParticipant(tx, &rows[i], to, "", reason, source, now); e != nil {
			return false, e
		}
	}
	// T042: a call's breakout rooms close with it (every end of a call comes
	// through here). A path with a person or a more precise reason closes them
	// first; closing is idempotent.
	if e := closeBreakoutsForCall(tx, call.CompanyID, call.ID, breakoutReasonCallEnded, breakoutSystemActor, now); e != nil {
		return false, e
	}
	kind := "call_ended"
	if phase == callPhaseMissed {
		kind = "call_missed"
	}
	return true, appendCommunicationEventWithCall(tx, scope, kind, "", 0, call.ID)
}

// settleCallPhase derives the call phase from its participants after a
// participant change. Two media-active humans make a call active; a
// reconnecting participant below that makes it reconnecting. With allowEnd,
// a call nobody is present in any more ends deterministically: cancelled when
// nobody else ever answered, ended (last_leave) otherwise. Provider events
// pass allowEnd=false: only explicit leaves, the participant expiry sweeper or
// the occupancy reconciliation end a call. A meeting's call (meetingCallBinding)
// nobody else answered is ended, not cancelled, and while guests are in it the
// last member's leave does not end it: T037's alone rule (a member may come
// back within guestAloneWindow) and the occupancy reconciliation do. It returns the event kind to append
// to the room ("" for none): only the first time the call becomes active.
// Reconnect flips change the phase silently; clients read it with the call.
func settleCallPhase(tx *gorm.DB, scope *conversationScope, call *CommunicationCall, allowEnd bool, source string, now time.Time) (string, error) {
	current := callPhase(*call)
	if call.State != "active" || callPhaseTerminal(current) {
		return "", nil
	}
	var rows []CommunicationCallParticipant
	if e := tx.Where("call_id=?", call.ID).Find(&rows).Error; e != nil {
		return "", e
	}
	present, media, reconnecting, reserved := 0, 0, 0, false
	for _, p := range rows {
		if p.DeviceID != "" {
			reserved = true
		}
		if participantPresent(p, now) {
			present++
		}
		switch p.State {
		case participantMediaActive:
			media++
		case participantReconnecting:
			reconnecting++
		}
	}
	if allowEnd && present == 0 && reserved {
		_, meeting, e := meetingCallBinding(tx, call.CompanyID, call.ID)
		if e != nil {
			return "", e
		}
		guests := int64(0)
		if meeting {
			if guests, e = meetingGuestsInCall(tx, call.ID); e != nil {
				return "", e
			}
			// T042: everyone may be in the call's breakout rooms, which
			// leaves the main room empty. The call goes on; the occupancy
			// reconciliation (RunCallOccupancy, breakoutOccupancy) ends it
			// once the provider has nobody in any of its rooms.
			if guests == 0 {
				if guests, e = breakoutPeopleInRooms(tx, call.CompanyID, call.ID); e != nil {
					return "", e
				}
			}
		}
		phase, reason := callPhaseEnded, "last_leave"
		// T034: a session is never "cancelled": nobody was rung.
		if call.AnsweredAt == nil && !callSession(*call) && !meeting {
			phase, reason = callPhaseCancelled, "caller_left"
		}
		if guests == 0 && callPhaseTransitionAllowed(current, phase) {
			_, e := finishCall(tx, scope, call, phase, reason, source, now)
			return "", e
		}
	}
	next := current
	switch current {
	case callPhaseConnecting, callPhaseReconnecting:
		if media >= 2 {
			next = callPhaseActive
		}
	case callPhaseActive:
		if media < 2 && reconnecting > 0 {
			next = callPhaseReconnecting
		}
	}
	if next == current {
		return "", nil
	}
	firstActive := next == callPhaseActive && call.ConnectedAt == nil
	if e := setCallPhase(call, next, now); e != nil {
		return "", e
	}
	if !firstActive {
		return "", saveCallLifecycle(tx, call)
	}
	return eventCallStateChanged, saveCallLifecycle(tx, call)
}

// reserveCallParticipant takes, keeps or refuses the per-user answer
// reservation for one device (T028.01). It runs under the room row lock
// (FOR UPDATE on PostgreSQL) and the participant row lock, so of concurrent
// answers from one person's devices exactly one wins; the others get
// answered_elsewhere. It returns the event kind to append for the answering
// person only ("" for none): call_invitation_changed, so that person's other
// devices stop ringing. The room hears nothing until the call is active.
//
// reports is the client's lifecycleReports declaration (T028 clients send it):
// the reservation then bounds its connecting state even before a report.
func reserveCallParticipant(tx *gorm.DB, a *conversationScope, call *CommunicationCall, device CommunicationDevice, reports bool, now time.Time) (*CommunicationCallParticipant, string, error) {
	phase := callPhase(*call)
	if call.State != "active" || callPhaseTerminal(phase) {
		return nil, "", callEnded()
	}
	creator := a.UserID == call.CreatedBy
	var p CommunicationCallParticipant
	found := true
	if e := lockCommunicationRow(tx, "UPDATE").First(&p, "call_id=? AND user_id=?", call.ID, a.UserID).Error; e == gorm.ErrRecordNotFound {
		found = false
	} else if e != nil {
		return nil, "", e
	}
	live := found && in(p.State, liveParticipantStates...)
	if live && p.DeviceID == device.ID && p.ReservationEpoch == a.Epoch {
		// The same device again (retry, refreshed token): idempotent. These
		// are bookkeeping columns: updated_at (the state's age) stays.
		columns := map[string]any{}
		if p.State == participantAccepted {
			p.ReservedAt = &now
			columns["reserved_at"] = now
		}
		if reports && !p.LifecycleReports {
			p.LifecycleReports = true
			columns["lifecycle_reports"] = true
		}
		if len(columns) > 0 {
			if e := tx.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", p.CallID, p.UserID).UpdateColumns(columns).Error; e != nil {
				return nil, "", e
			}
		}
		return &p, "", nil
	}
	takeover := false
	if live && p.DeviceID != "" && p.DeviceID != device.ID {
		held, e := reservationHeld(tx, p, a.Epoch, now)
		if e != nil {
			return nil, "", e
		}
		if held {
			return nil, "", answeredElsewhere()
		}
		takeover = true
	}
	if !creator && phase == callPhaseRinging && callRingRemaining(*call, now) <= 0 {
		// A meeting's call does not expire: people join it late.
		if _, bound, e := meetingCallBinding(tx, call.CompanyID, call.ID); e != nil {
			return nil, "", e
		} else if !bound {
			return nil, "", callExpired()
		}
	}
	previous := ""
	if found {
		previous = p.State
	}
	if !live && !participantTransitionAllowed(previous, participantAccepted) {
		return nil, "", callEnded()
	}
	if live && p.DeviceID != "" && p.DeviceID != device.ID {
		// The released device's transport ends in this commit (one device per
		// person); its provider participant is removed by the durable job.
		if _, e := closeDeviceGrants(tx, *call, a.UserID, p.DeviceID); e != nil {
			return nil, "", e
		}
	}
	if !found {
		p = CommunicationCallParticipant{CallID: call.ID, UserID: a.UserID, CompanyID: a.CompanyID, ConversationID: call.ConversationID, CreatedAt: now}
	}
	reason := ""
	if takeover {
		reason = "takeover"
	}
	// T033: the one way a reservation is created (also by a handoff).
	assignCallReservation(&p, device, a.Epoch, reason, reports, now)
	if found {
		p.Version++
		if e := tx.Save(&p).Error; e != nil {
			return nil, "", e
		}
	} else {
		p.Version = 1
		if e := tx.Create(&p).Error; e != nil {
			return nil, "", e
		}
	}
	if e := participantHistory(tx, p, "accepted", previous, p.Reason, "server", now); e != nil {
		return nil, "", e
	}
	action := "connect_call_answered"
	if creator {
		action = "connect_call_joined"
	}
	if callSession(*call) {
		action = "connect_huddle_joined"
	}
	if e := connectAudit(tx, a.CompanyID, a.UserID, "call:"+call.ID, action, map[string]any{"state": previous, "takeover": takeover}, map[string]any{"state": participantAccepted, "deviceId": device.ID}); e != nil {
		return nil, "", e
	}
	if callSession(*call) {
		// T034: joining a huddle or voice room rings and answers nobody; the
		// room hears the roster change (call_session_changed, room audience).
		return &p, eventCallSessionChanged, nil
	}
	if creator {
		return &p, "", nil
	}
	if a.Conversation.Kind != "dm" {
		// A group decliner who joins later is no longer a decliner.
		if e := tx.Where("call_id=? AND user_id=?", call.ID, a.UserID).Delete(&CommunicationCallDecline{}).Error; e != nil {
			return nil, "", e
		}
	}
	kind := eventCallInvitationChanged
	// The phase moves before answered_at is set: a call written before
	// migration 81 has no stored phase and derives it from answered_at.
	if phase == callPhaseRinging {
		if e := setCallPhase(call, callPhaseConnecting, now); e != nil {
			return nil, "", e
		}
	}
	if call.AnsweredAt == nil {
		call.AnsweredAt = &now
	}
	return &p, kind, saveCallLifecycle(tx, call)
}

// markParticipantSignaling records the provider signaling upgrade of the
// reserved device (from the transport gateway or a provider webhook).
func markParticipantSignaling(tx *gorm.DB, grant CommunicationCallGrant, source string, now time.Time) error {
	var p CommunicationCallParticipant
	if e := lockCommunicationRow(tx, "UPDATE").First(&p, "call_id=? AND user_id=?", grant.CallID, grant.UserID).Error; e == gorm.ErrRecordNotFound {
		return nil
	} else if e != nil {
		return e
	}
	// T033: a closed grant or one from an older device epoch (renewed,
	// handed off) never moves the current reservation.
	if !grant.Active || !callGrantCurrent(p, grant) {
		return nil
	}
	_, e := recordSignaling(tx, &p, "", source, now)
	return e
}

// recordSignaling applies one signaling observation (gateway upgrade,
// provider join or client report): an accepted or reconnecting device moves
// to connecting; otherwise only the first signaling time is recorded.
func recordSignaling(tx *gorm.DB, p *CommunicationCallParticipant, reason, source string, now time.Time) (bool, error) {
	if in(p.State, participantAccepted, participantReconnecting) {
		return moveParticipant(tx, p, participantConnecting, "signaling", reason, source, now)
	}
	if p.SignalingAt == nil && in(p.State, liveParticipantStates...) {
		p.SignalingAt = &now
		if e := tx.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", p.CallID, p.UserID).UpdateColumn("signaling_at", now).Error; e != nil {
			return false, e
		}
		return true, participantHistory(tx, *p, "signaling", p.State, reason, source, now)
	}
	return false, nil
}

// releaseParticipantForGrant ends the participation of a grant's device when
// its access was revoked (T018 revocation commit or sweep).
func releaseParticipantForGrant(tx *gorm.DB, grant CommunicationCallGrant, reason string, now time.Time) error {
	var p CommunicationCallParticipant
	if e := tx.First(&p, "call_id=? AND user_id=?", grant.CallID, grant.UserID).Error; e == gorm.ErrRecordNotFound {
		return nil
	} else if e != nil {
		return e
	}
	// One fence (T033 and T034): the grant releases only the reservation it was
	// issued for. A grant of an older device epoch (the device left and answered
	// again, or the call was handed off) or of an older room epoch (the person
	// was re-added and joined again) is denied by its epoch alone and must not
	// end the fresh reservation.
	if !callGrantCurrent(p, grant) || p.ReservationEpoch != grant.MemberEpoch {
		return nil
	}
	_, e := moveParticipant(tx, &p, participantLeft, "", reason, "server", now)
	return e
}

// participantView is the API shape. Device and reservation identifiers are
// included only for the viewer's own row.
func participantView(p CommunicationCallParticipant, self bool) map[string]any {
	out := map[string]any{"userId": p.UserID, "state": p.State, "reason": p.Reason, "version": p.Version,
		"signalingAt": p.SignalingAt, "mediaActiveAt": p.MediaActiveAt, "firstAudioAt": p.FirstAudioAt, "firstVideoAt": p.FirstVideoAt, "leftAt": p.LeftAt}
	if self {
		out["deviceId"], out["reservationId"] = p.DeviceID, p.ReservationID
		out["deviceEpoch"] = p.DeviceEpoch // T033
	}
	return out
}

// callDevice loads the caller's active device bound to this session.
func callDevice(tx *gorm.DB, a *conversationScope, deviceID string) (CommunicationDevice, error) {
	var device CommunicationDevice
	if e := tx.First(&device, "id=? AND user_id=? AND session_hash=? AND active=?", deviceID, a.UserID, a.sessionHash, true).Error; e != nil {
		return device, missing()
	}
	return device, nil
}

// answerCall takes the per-user answer reservation for one device. It is the
// first step of answering; the join token follows on the winning device.
func (s *Server) answerCall(w http.ResponseWriter, r *http.Request) error {
	if e := s.requireCalls(r); e != nil {
		return e
	}
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var input struct {
		DeviceID         string `json:"deviceId"`
		LifecycleReports bool   `json:"lifecycleReports"`
		// T043: the client knows stages (see callToken).
		Stage bool `json:"stage"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	release, e := s.enterCallRoom(w, r, call.CompanyID, call.ConversationID, call.Stage)
	if e != nil {
		return e
	}
	defer release()
	var participant *CommunicationCallParticipant
	var admission error
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil {
			return missing()
		}
		device, e := callDevice(tx, a, input.DeviceID)
		if e != nil {
			return e
		}
		// T038: nobody answers a meeting's call from its lobby: the same gate
		// as the token path, before the reservation is taken.
		if pending, e := meetingCallAdmission(tx, a, call, s.callCapacity(), s.meetingNow()); e != nil {
			return e
		} else if pending != nil {
			admission = pending
			return nil
		}
		var stage ConnectStageParticipant
		now := time.Now().UTC()
		// T043: the stage role, registration and audience cap come first, so
		// the T041 seat check below knows whether this person speaks.
		if call.State == "active" {
			if stage, e = admitToStage(tx, a, call, device.ID, input.Stage, now); e != nil {
				return e
			}
		}
		if e := s.requireCallSeat(tx, call, callSeat{UserID: a.UserID}, now); e != nil {
			return e
		}
		p, kind, e := reserveCallParticipant(tx, a, &call, device, input.LifecycleReports, now)
		if e != nil {
			return e
		}
		participant = p
		if kind = stageRosterEvent(call, stage, a.Epoch, kind); kind != "" {
			return appendCallEvent(tx, a, kind, call.ID)
		}
		return nil
	})
	if e != nil {
		return e
	}
	if admission != nil {
		return admission
	}
	return respond(w, 200, map[string]any{"call": call, "participant": participantView(*participant, true)})
}

// reportCallParticipant applies one client observation of the reserved
// device (T028.02/.03). Reports are sequenced per reservation: a duplicate or
// older sequence is acknowledged without effect, and a transition the state
// machine does not allow is ignored.
func (s *Server) reportCallParticipant(w http.ResponseWriter, r *http.Request) error {
	if e := s.requireCalls(r); e != nil {
		return e
	}
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var input struct {
		DeviceID      string `json:"deviceId"`
		ReservationID string `json:"reservationId"`
		Seq           int64  `json:"seq"`
		Event         string `json:"event"`
		Reason        string `json:"reason"`
		// T029.04: a bounded WebRTC stats sample (event "stats" only).
		Stats *callStatsInput `json:"stats"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !in(input.Event, "signaling", "media_active", "first_audio", "first_video", "reconnecting", "left", "first_audio_decoded", "first_video_decoded", "stats") || !in(input.Reason, participantReportReasons...) || input.Seq <= 0 || !clean(input.ReservationID, 80) {
		return invalid("Report a known participant event with a fixed reason and a positive sequence.")
	}
	if (input.Event == "stats") != (input.Stats != nil) || (input.Stats != nil && !input.Stats.valid()) {
		return invalid("Send a bounded stats sample with, and only with, a stats report.")
	}
	var participant CommunicationCallParticipant
	duplicate, ignored, throttled := false, false, false
	if input.Event == "stats" {
		// T029.04: a sample that would be throttled is answered by an
		// unlocked read, so periodic stats never queue on the call row lock.
		early, p, e := s.callStatsThrottled(r, &call, input.DeviceID, input.ReservationID, input.Seq)
		if e != nil {
			return e
		}
		if early {
			return respond(w, 200, map[string]any{"call": call, "participant": participantView(p, true), "duplicate": false, "ignored": false, "throttled": true})
		}
	}
	release, e := s.enterCallRoom(w, r, call.CompanyID, call.ConversationID, false)
	if e != nil {
		return e
	}
	defer release()
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if e := participantReportFence(tx, a, &call, &participant, input.DeviceID, input.ReservationID, true); e != nil {
			return e
		}
		if input.Seq <= participant.ReportSeq {
			duplicate = true
			return nil
		}
		// Bookkeeping only: updated_at (the age of the state) is not touched.
		now := time.Now().UTC()
		if e := tx.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", call.ID, a.UserID).
			UpdateColumns(map[string]any{"report_seq": input.Seq, "client_report_at": now, "provider_left_at": nil}).Error; e != nil {
			return e
		}
		participant.ReportSeq, participant.ClientReportAt, participant.ProviderLeftAt = input.Seq, &now, nil
		// T029.04: decoded first frames and stats samples are client reports
		// too (they move client_report_at and disarm a held-back provider
		// leave above) but never move the participant state.
		if in(input.Event, callMediaReportEvents...) {
			applied, limited, e := applyCallMediaReport(tx, &participant, input.Event, input.Stats, now)
			ignored, throttled = !applied && !limited, limited
			return e
		}
		applied, e := applyParticipantReport(tx, &participant, input.Event, input.Reason, now)
		if e != nil {
			return e
		}
		ignored = !applied
		if !applied {
			return nil
		}
		// Once both sides have a place in a private call, a deliberate hang-up
		// ends it for both. A device loss or a leave from a shared room still
		// follows the participant and reconnect lifecycle.
		if input.Event == "left" && input.Reason == "user_left" && call.AnsweredAt != nil &&
			a.Conversation.Kind == "dm" && !callSession(call) {
			_, meeting, e := meetingCallBinding(tx, a.CompanyID, call.ID)
			if e != nil {
				return e
			}
			if !meeting {
				_, e = finishCall(tx, a, &call, callPhaseEnded, "participant_hung_up", "client", now)
				return e
			}
		}
		// T033.04: media is back on this reservation after a renewal or handoff.
		if e := noteCallResumed(tx, call, participant, now); e != nil {
			return e
		}
		if failed, e := failCallForConnectivity(tx, a, &call, participant, input.Event, input.Reason, now); e != nil || failed {
			return e
		}
		kind, e := settleCallPhase(tx, a, &call, true, "client", now)
		if e != nil {
			return e
		}
		if kind != "" {
			if e := appendCommunicationEventWithCall(tx, a, kind, "", 0, call.ID); e != nil {
				return e
			}
		}
		// T034: a leave changes a session's roster. The last leave ended it
		// (call_ended already appended).
		if callSession(call) && input.Event == "left" && call.State == "active" {
			if call.Stage {
				// T043: only a speaker's leave is announced to the room.
				stage, e := readStageParticipant(tx, call.ID, a.UserID, "")
				if e != nil || stageRosterEvent(call, stage, a.Epoch, eventCallSessionChanged) == "" {
					return e
				}
			}
			return appendCallEvent(tx, a, eventCallSessionChanged, call.ID)
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"call": call, "participant": participantView(participant, true), "duplicate": duplicate, "ignored": ignored, "throttled": throttled})
}

// participantReportFence is the participant report fence (T028), shared by
// the locked report path and the unlocked stats throttle pre-check (T029):
// room call permission, an active call, the session's active device, and
// the reporting person's current reservation on that device in the current
// room epoch. It loads call and p; with lock, both rows FOR UPDATE.
func participantReportFence(tx *gorm.DB, a *conversationScope, call *CommunicationCall, p *CommunicationCallParticipant, deviceID, reservationID string, lock bool) error {
	read := func() *gorm.DB {
		if lock {
			return lockCommunicationRow(tx, "UPDATE")
		}
		return tx
	}
	if !a.can(roomCall) {
		return denied()
	}
	if e := read().First(call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil {
		return missing()
	}
	if call.State != "active" || callPhaseTerminal(callPhase(*call)) {
		return callEnded()
	}
	if _, e := callDevice(tx, a, deviceID); e != nil {
		return e
	}
	if e := read().First(p, "call_id=? AND user_id=?", call.ID, a.UserID).Error; e != nil {
		return staleReservation()
	}
	if p.DeviceID != deviceID || p.ReservationID != reservationID || p.ReservationEpoch != a.Epoch {
		// T033: a reservation transferred to another device is a terminal
		// handed_off answer, not a failure.
		if p.ReservationID != reservationID {
			return staleOrHandedOff(tx, call.ID, a.UserID, reservationID)
		}
		return staleReservation()
	}
	return nil
}

func applyParticipantReport(tx *gorm.DB, p *CommunicationCallParticipant, event, reason string, now time.Time) (bool, error) {
	switch event {
	case "signaling":
		return recordSignaling(tx, p, reason, "client", now)
	case "media_active":
		if p.State == participantMediaActive && p.Reason == "listen_only" && reason != "listen_only" {
			// Listen-only media became real media (a track flowed).
			return true, upgradeListenOnly(tx, p, "media_active", reason, now)
		}
		return moveParticipant(tx, p, participantMediaActive, "", reason, "client", now)
	case "first_audio", "first_video":
		if p.State != participantMediaActive {
			moved, e := moveParticipant(tx, p, participantMediaActive, "", reason, "client", now)
			if e != nil || !moved {
				return false, e
			}
		}
		field := &p.FirstAudioAt
		if event == "first_video" {
			field = &p.FirstVideoAt
		}
		if *field != nil {
			return false, nil
		}
		*field = &now
		if p.Reason == "listen_only" {
			p.Reason = ""
		}
		if e := tx.Save(p).Error; e != nil {
			return false, e
		}
		return true, participantHistory(tx, *p, event, p.State, reason, "client", now)
	case "reconnecting":
		return moveParticipant(tx, p, participantReconnecting, "", reason, "client", now)
	case "left":
		return moveParticipant(tx, p, participantLeft, "", reason, "client", now)
	}
	return false, nil
}

// upgradeListenOnly clears the listen_only reason of a media_active device
// once real media flows, so the call and its statistics can tell the two
// apart (T028.03).
func upgradeListenOnly(tx *gorm.DB, p *CommunicationCallParticipant, event, reason string, now time.Time) error {
	p.Reason = reason
	p.Version++
	if e := tx.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", p.CallID, p.UserID).
		UpdateColumns(map[string]any{"reason": p.Reason, "version": p.Version}).Error; e != nil {
		return e
	}
	return participantHistory(tx, *p, event, p.State, reason, "client", now)
}

// getCall returns the canonical call state and its participants to a person
// who may take part in the call (the room's call capability).
func (s *Server) getCall(w http.ResponseWriter, r *http.Request) error {
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	participants := []map[string]any{}
	var recording *callRecordingView
	var requests map[string]any
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		if e := tx.First(&call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil {
			return missing()
		}
		// T044: the pending or running recording (additive field).
		var e error
		if recording, e = callRecordingSummary(tx, a, call); e != nil {
			return e
		}
		// M8-T15: what the viewer may ask for, the presenter and the invited
		// people (additive fields, call_requests.go).
		if requests, e = callRequestView(tx, a, call, time.Now().UTC()); e != nil {
			return e
		}
		var rows []CommunicationCallParticipant
		if e := tx.Where("call_id=?", call.ID).Order("created_at,user_id").Find(&rows).Error; e != nil {
			return e
		}
		if call.Stage {
			// T043: who listens is not shown; the stage view has the count.
			stage, e := loadStageView(tx, a, call, time.Now().UTC())
			if e != nil {
				return e
			}
			rows = stageRoster(rows, stage, a.UserID)
		}
		for _, p := range rows {
			participants = append(participants, participantView(p, p.UserID == a.UserID))
		}
		return nil
	})
	if e != nil {
		return e
	}
	if call.Phase == "" {
		call.Phase = callPhase(call)
	}
	answer := map[string]any{"call": call, "participants": participants, "recording": recording}
	for name, value := range requests {
		answer[name] = value
	}
	return respond(w, 200, answer)
}
