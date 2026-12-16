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
	// callReconnectGrace: a reconnecting device keeps the reservation this long.
	callReconnectGrace = 30 * time.Second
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
var participantReportReasons = []string{"", "user_left", "disconnected", "network_lost", "app_closed", "error", "permission_denied", "call_ended",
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
	Version          int64  `gorm:"not null;default:1"`
	ReservedAt       *time.Time
	SignalingAt      *time.Time
	MediaActiveAt    *time.Time
	FirstAudioAt     *time.Time
	FirstVideoAt     *time.Time
	LeftAt           *time.Time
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

func participantHistory(tx *gorm.DB, p CommunicationCallParticipant, event, from, reason, source string, now time.Time) error {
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
	if event == "" {
		event = to
	}
	return true, participantHistory(tx, *p, event, from, reason, source, now)
}

// participantPresent: the person is in, or is joining, the call. Accepted
// counts only while the answer is inside the connect window.
func participantPresent(p CommunicationCallParticipant, now time.Time) bool {
	switch p.State {
	case participantConnecting, participantMediaActive, participantReconnecting, participantAdmitted:
		return true
	case participantAccepted:
		return p.DeviceID != "" && p.ReservedAt != nil && now.Sub(*p.ReservedAt) < callConnectWindow
	}
	return false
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
		return since(p.ReservedAt, p.SignalingAt) < callConnectWindow, nil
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
// pass allowEnd=false: only explicit leaves or the occupancy reconciliation
// end a call. It returns the event kind to append ("" for none).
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
		phase, reason := callPhaseEnded, "last_leave"
		if call.AnsweredAt == nil {
			phase, reason = callPhaseCancelled, "caller_left"
		}
		if callPhaseTransitionAllowed(current, phase) {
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
	if e := setCallPhase(call, next, now); e != nil {
		return "", e
	}
	return eventCallStateChanged, saveCallLifecycle(tx, call)
}

// reserveCallParticipant takes, keeps or refuses the per-user answer
// reservation for one device (T028.01). It runs under the room row lock
// (FOR UPDATE on PostgreSQL) and the participant row lock, so of concurrent
// answers from one person's devices exactly one wins; the others get
// answered_elsewhere. It returns the event kind to append ("" for none).
func reserveCallParticipant(tx *gorm.DB, a *conversationScope, call *CommunicationCall, device CommunicationDevice, now time.Time) (*CommunicationCallParticipant, string, error) {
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
		// The same device again (retry, refreshed token): idempotent.
		if p.State == participantAccepted {
			p.ReservedAt = &now
			if e := tx.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", p.CallID, p.UserID).Update("reserved_at", now).Error; e != nil {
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
		return nil, "", callExpired()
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
		var old []CommunicationCallGrant
		if e := tx.Where("company_id=? AND call_id=? AND user_id=? AND device_id=? AND active=?", a.CompanyID, call.ID, a.UserID, p.DeviceID, true).Order("id").Find(&old).Error; e != nil {
			return nil, "", e
		}
		for _, g := range old {
			if e := tx.Model(&CommunicationCallGrant{}).Where("id=?", g.ID).Update("active", false).Error; e != nil {
				return nil, "", e
			}
			if e := enqueueCallJob(tx, *call, "RemoveParticipant", g.Identity); e != nil {
				return nil, "", e
			}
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
	assignCallReservation(&p, device, a.Epoch, reason, now)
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
	if e := connectAudit(tx, a.CompanyID, a.UserID, "call:"+call.ID, action, map[string]any{"state": previous, "takeover": takeover}, map[string]any{"state": participantAccepted, "deviceId": device.ID}); e != nil {
		return nil, "", e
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
	// migration 80 has no stored phase and derives it from answered_at.
	if phase == callPhaseRinging {
		if e := setCallPhase(call, callPhaseConnecting, now); e != nil {
			return nil, "", e
		}
		kind = eventCallStateChanged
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
	if p.State == participantAccepted {
		_, e := moveParticipant(tx, &p, participantConnecting, "signaling", "", source, now)
		return e
	}
	if p.SignalingAt == nil && in(p.State, liveParticipantStates...) {
		p.SignalingAt = &now
		if e := tx.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", p.CallID, p.UserID).Update("signaling_at", now).Error; e != nil {
			return e
		}
		return participantHistory(tx, p, "signaling", p.State, "", source, now)
	}
	return nil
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
	// T033: only the grant of the current reservation releases it. A grant of
	// an older device epoch (the device left and answered again, renewed or
	// handed off) is denied by the epoch alone and must not end the fresh
	// reservation.
	if !callGrantCurrent(p, grant) {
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
	if !s.callsConfigured() {
		return &apiError{503, "calls_unconfigured", "Calling is not configured.", nil}
	}
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var input struct {
		DeviceID string `json:"deviceId"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var participant *CommunicationCallParticipant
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
		now := time.Now().UTC()
		p, kind, e := reserveCallParticipant(tx, a, &call, device, now)
		if e != nil {
			return e
		}
		participant = p
		if kind != "" {
			return appendCommunicationEventWithCall(tx, a, kind, "", 0, call.ID)
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"call": call, "participant": participantView(*participant, true)})
}

// reportCallParticipant applies one client observation of the reserved
// device (T028.02/.03). Reports are sequenced per reservation: a duplicate or
// older sequence is acknowledged without effect, and a transition the state
// machine does not allow is ignored.
func (s *Server) reportCallParticipant(w http.ResponseWriter, r *http.Request) error {
	if !s.callsConfigured() {
		return &apiError{503, "calls_unconfigured", "Calling is not configured.", nil}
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
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if e := participantReportFence(tx, a, &call, &participant, input.DeviceID, input.ReservationID, true); e != nil {
			return e
		}
		if input.Seq <= participant.ReportSeq {
			duplicate = true
			return nil
		}
		if e := tx.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=?", call.ID, a.UserID).Update("report_seq", input.Seq).Error; e != nil {
			return e
		}
		participant.ReportSeq = input.Seq
		now := time.Now().UTC()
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
		// T033.04: media is back on this reservation after a renewal or handoff.
		if e := noteCallResumed(tx, call, participant, now); e != nil {
			return e
		}
		if failed, e := failCallForConnectivity(tx, a, &call, participant, input.Event, input.Reason, now); e != nil || failed {
			return e
		}
		kind, e := settleCallPhase(tx, a, &call, true, "client", now)
		if e != nil || kind == "" {
			return e
		}
		return appendCommunicationEventWithCall(tx, a, kind, "", 0, call.ID)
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
		if p.State == participantAccepted {
			return moveParticipant(tx, p, participantConnecting, "signaling", reason, "client", now)
		}
		if p.SignalingAt == nil && in(p.State, liveParticipantStates...) {
			p.SignalingAt = &now
			if e := tx.Save(p).Error; e != nil {
				return false, e
			}
			return true, participantHistory(tx, *p, "signaling", p.State, reason, "client", now)
		}
		return false, nil
	case "media_active":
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

// getCall returns the canonical call state and its participants to a person
// who may take part in the call (the room's call capability).
func (s *Server) getCall(w http.ResponseWriter, r *http.Request) error {
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	participants := []map[string]any{}
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		if e := tx.First(&call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil {
			return missing()
		}
		var rows []CommunicationCallParticipant
		if e := tx.Where("call_id=?", call.ID).Order("created_at,user_id").Find(&rows).Error; e != nil {
			return e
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
	return respond(w, 200, map[string]any{"call": call, "participants": participants})
}
