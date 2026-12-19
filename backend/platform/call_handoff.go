package platform

import (
	"context"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"gorm.io/gorm"
)

// Reconnect and device handoff (Connect 2.0 T033), built on the T028 answer
// reservation and the T029 join grant.
//
//   - Grant renewal (T033.01): POST /calls/{call}/renew. A device whose
//     provider session dropped (network change, signal loss, relay credential
//     expiry) fetches a new join grant for the SAME reservation through the
//     auth gateway. Nothing is reserved again and nobody rings again. The old
//     grants of the device are closed and their provider participants
//     removed, so the device never publishes twice.
//   - Reconnect grace and active-device fence (T033.02): renewal is accepted
//     only while the reservation is live and, when reconnecting, inside T028's
//     reconnect grace (callReconnectGrace). Every reservation carries a
//     device_epoch; a grant is admitted by the transport gateway only while
//     its epoch and device match the reservation (callGrantCurrent).
//   - Explicit transfer (T033.03): POST /calls/{call}/handoff. Another active
//     device of the same person claims the live reservation with a bumped
//     device_epoch. The old device's grants are fenced in the commit; after
//     it, its provider participant is removed at once (best effort, the
//     durable job stays the fallback) and the person's own sockets get a
//     call_moved frame, so the old device ends quietly. Its later reports and
//     renewals answer 410 handed_off (a terminal reason, not a failure).
//     A reservation that arrived by handoff is held for the connect window
//     (like a fresh answer), so of concurrent handoffs exactly one wins, and
//     handoffs per person and call are rate limited. The same device asking
//     again is a renewal, with every renewal bound. Audited.
//   - Measurement (T033.04): communication_call_transitions records every
//     renewal and handoff with the time until media resumed on the
//     reservation, the provider room generation before and after, and the
//     last packet loss the client saw before the drop.

const (
	transitionRenewal = "renewal"
	transitionHandoff = "handoff"
	// callRenewalLimit bounds the grant renewals of one person in one call
	// within callRenewalWindow, across reservations: a handoff (a new
	// reservation) does not reset it.
	callRenewalLimit  = 60
	callRenewalWindow = time.Hour
	// callHandoffLimit bounds the handoffs of one person in one call within
	// callHandoffWindow (each one closes grants and removes a publisher).
	callHandoffLimit  = 10
	callHandoffWindow = 10 * time.Minute
	// callMovedRemoveBudget bounds the direct provider removal after a
	// handoff; the durable RemoveParticipant job covers a slow provider.
	callMovedRemoveBudget = 2 * time.Second
	// callTransitionRetention: transition measurements are deleted after it.
	callTransitionRetention = 30 * 24 * time.Hour
)

// Fixed renewal causes a client may send; "explicit" is the handoff cause.
var callRenewalCauses = []string{"network_change", "signal_lost", "media_lost", "relay_expired", "removed", "unknown"}

// CommunicationCallTransition is one renewal or handoff (migration 88).
type CommunicationCallTransition struct {
	ID                string `gorm:"primaryKey;size:80"`
	CompanyID         string `gorm:"size:80;not null"`
	CallID            string `gorm:"size:80;not null;index:communication_call_transitions_person,priority:1"`
	UserID            string `gorm:"size:80;not null;index:communication_call_transitions_person,priority:2"`
	Kind              string `gorm:"size:10;not null"`
	Cause             string `gorm:"size:20;not null"`
	FromDeviceID      string `gorm:"size:80;not null;default:''"`
	ToDeviceID        string `gorm:"size:80;not null"`
	FromReservationID string `gorm:"size:80;not null;default:''"`
	ReservationID     string `gorm:"size:80;not null"`
	DeviceEpoch       int64  `gorm:"not null"`
	FromState         string `gorm:"size:20;not null;default:''"`
	GenerationBefore  int64  `gorm:"not null;default:0"`
	GenerationAfter   *int64
	LossPermille      *int64
	StartedAt         time.Time `gorm:"not null;index:communication_call_transitions_person,priority:3;index:communication_call_transitions_started"`
	ResumedAt         *time.Time
	ResumeMs          *int64
}

func handedOff() error {
	return &apiError{410, "handed_off", "This call moved to another of your devices.", nil}
}
func reconnectExpired() error {
	return &apiError{410, "reconnect_expired", "This device was away from the call for too long.", nil}
}
func handoffUnavailable() error {
	return &apiError{409, "handoff_unavailable", "You are not in this call on another device.", nil}
}
func renewalLimit() error {
	return &apiError{429, "renewal_limit", "This device reconnected too many times. Join the call again.", nil}
}
func handoffLimit() error {
	return &apiError{429, "handoff_limit", "This call moved between your devices too often. Try again in a few minutes.", nil}
}

// callGrantCurrent: the grant was issued to the device that holds the
// person's reservation, under the reservation's current device epoch.
func callGrantCurrent(p CommunicationCallParticipant, g CommunicationCallGrant) bool {
	return p.DeviceID == g.DeviceID && p.DeviceEpoch == g.DeviceEpoch
}

// staleOrHandedOff answers a report or renewal naming a reservation the
// person no longer holds: handed_off when that reservation was explicitly
// transferred to another device, stale_reservation otherwise. It reads the
// handoff measurement, which is kept for callTransitionRetention (30 days):
// a device that comes back after that learns stale_reservation instead, which
// clients treat as an expired reconnect rather than the quiet "moved" end.
func staleOrHandedOff(tx *gorm.DB, callID, userID, reservationID string) error {
	if reservationID == "" {
		return staleReservation()
	}
	var n int64
	if e := tx.Model(&CommunicationCallTransition{}).Where("call_id=? AND user_id=? AND kind=? AND from_reservation_id=?", callID, userID, transitionHandoff, reservationID).Count(&n).Error; e != nil {
		return e
	}
	if n > 0 {
		return handedOff()
	}
	return staleReservation()
}

// closeDeviceGrants ends a device's active grants for a call and queues the
// removal of their provider participants (one publisher per person). It
// returns the closed provider identities.
func closeDeviceGrants(tx *gorm.DB, call CommunicationCall, userID, deviceID string) ([]string, error) {
	var old []CommunicationCallGrant
	if e := tx.Where("company_id=? AND call_id=? AND user_id=? AND device_id=? AND active=?", call.CompanyID, call.ID, userID, deviceID, true).Order("id").Find(&old).Error; e != nil {
		return nil, e
	}
	identities := make([]string, 0, len(old))
	for _, g := range old {
		if e := tx.Model(&CommunicationCallGrant{}).Where("id=?", g.ID).Update("active", false).Error; e != nil {
			return nil, e
		}
		if e := enqueueCallJob(tx, call, "RemoveParticipant", g.Identity); e != nil {
			return nil, e
		}
		identities = append(identities, g.Identity)
	}
	return identities, nil
}

// removeMovedParticipants removes a handed-off device's provider
// participants right after the commit, within callMovedRemoveBudget. Best
// effort: the RemoveParticipant jobs queued in the commit stay pending and
// repeat the removal (a provider that no longer knows the participant
// answers not_found, which counts as done).
func (s *Server) removeMovedParticipants(ctx context.Context, room string, identities []string) {
	if len(identities) == 0 {
		return
	}
	budget, cancel := context.WithTimeout(context.WithoutCancel(ctx), callMovedRemoveBudget)
	defer cancel()
	for _, identity := range identities {
		if e := s.liveKitAdmin(budget, "RemoveParticipant", map[string]string{"room": room, "identity": identity}); e != nil {
			slog.Debug("call handoff: direct provider removal failed; the job retries", "class", workerErrorClass(e, "provider"))
			return
		}
	}
}

// assignCallReservation gives the person's call reservation to a device: a
// new reservation id in the room epoch, a bumped device epoch (every older
// grant is fenced), and the report sequence, the per-reservation timestamps
// and T028's client-report and provider-session bookkeeping reset. Every path
// that creates a reservation (answer, takeover, handoff) goes through it, so
// no value of the previous device survives. reports is the client's
// lifecycleReports declaration: a handoff client always reports.
func assignCallReservation(p *CommunicationCallParticipant, device CommunicationDevice, epoch int64, reason string, reports bool, now time.Time) {
	p.State, p.Reason = participantAccepted, reason
	p.DeviceID, p.ReservationID, p.ReservationEpoch, p.ReportSeq = device.ID, newID("rsv"), epoch, 0
	p.DeviceEpoch++
	p.ReservedAt, p.SignalingAt, p.MediaActiveAt, p.FirstAudioAt, p.FirstVideoAt, p.LeftAt = &now, nil, nil, nil, nil, nil
	p.LifecycleReports, p.ClientReportAt, p.ProviderEventAt, p.ProviderSID, p.ProviderJoinedMs = reports, nil, 0, "", 0
	p.ProviderLeftFrom, p.ProviderLeftAt = "", nil
	p.UpdatedAt = now
}

// callMayEnd: who may end the call for everyone. A ringing call: its caller
// and the room's owners and moderators. A huddle or voice room (T034): only
// the latter; its first joiner does not own it.
func callMayEnd(tx *gorm.DB, a *conversationScope, call CommunicationCall) (bool, error) {
	bound, meeting, e := meetingCallBinding(tx, a.CompanyID, call.ID)
	if e != nil {
		return false, e
	}
	if !meeting {
		return a.canManage() || (call.CreatedBy == a.UserID && !callSession(call)), nil
	}
	var m ConnectMeeting
	if e := tx.First(&m, "company_id=? AND id=?", a.CompanyID, bound.MeetingID).Error; e != nil {
		return false, e
	}
	var o ConnectMeetingOccurrence
	if e := tx.First(&o, "company_id=? AND meeting_id=? AND id=?", a.CompanyID, m.ID, bound.OccurrenceID).Error; e != nil {
		return false, e
	}
	control, e := readMeetingControl(tx, m, o)
	if e != nil || control.EndedAt != nil {
		return false, e
	}
	self, e := readParticipant(tx, a.CompanyID, o.ID, a.UserID, false)
	if e != nil {
		return false, e
	}
	return meetingRoleOf(a, m, control, self) == meetingRoleHost, nil
}

// callGrantIssue is a freshly minted join grant with what its client needs.
type callGrantIssue struct {
	grant   CommunicationCallGrant
	token   string
	rtc     callRTCGrant
	sources []string
	// meeting (T039) names the meeting occurrence the call is bound to and
	// what this grant may publish in it; nil outside a meeting.
	meeting map[string]any
	// recording (T044) is the call's pending or running recording as this
	// person sees it; nil when there is none.
	recording *callRecordingView
}

// issueCallGrant mints a join grant for the reserving device in the caller's
// transaction (after the access check and the reservation): the device's
// older grants end, the provider token names an immutable grant identity and
// the reservation's device epoch, the publishable sources follow the room
// policy (T032) narrowed by meeting moderation (T039, callGrantSources), and
// T029 relay credentials ride along.
//
// T042: it is also the one gate that keeps a person out of the main room
// and a breakout room at once (breakoutMainJoin): breakouts says the client
// asking can follow its person into a breakout room. A person whose place is
// a room gets breakout_assigned, and one the provider has not taken out of a
// room yet breakout_moving, both without a grant (callToken asks earlier and
// commits those answers; /renew and /handoff roll back).
func (s *Server) issueCallGrant(tx *gorm.DB, a *conversationScope, call CommunicationCall, device CommunicationDevice, sessionHash string, p CommunicationCallParticipant, breakouts bool) (callGrantIssue, error) {
	now := time.Now().UTC()
	if pending, e := breakoutMainJoin(tx, a.CompanyID, call.ID, breakoutPrincipal{principalMember, a.UserID, a.Epoch}, breakouts, now); e != nil {
		return callGrantIssue{}, e
	} else if pending != nil {
		return callGrantIssue{}, pending
	}
	// T044: no media grant (/token, /renew, /handoff) before consent to the
	// call's pending or running recording; the caller's transaction rolls
	// back, so a refused renewal or handoff moves nothing. After the T042
	// gate: someone whose place is a breakout room is told so first.
	if e := recordingJoinRefusal(tx, a.CompanyID, call.ID, a.UserID); e != nil {
		return callGrantIssue{}, e
	}
	recording, e := callRecordingSummary(tx, a, call)
	if e != nil {
		return callGrantIssue{}, e
	}
	grant := CommunicationCallGrant{Breakouts: breakouts, CheckedAt: now, ID: newID("grant"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, CallID: call.ID, UserID: a.UserID, DeviceID: device.ID, SessionHash: sessionHash, MemberEpoch: a.Epoch, DeviceEpoch: p.DeviceEpoch, Active: true, ExpiresAt: now.Add(2 * time.Minute)}
	// Provider cleanup addresses an immutable grant identity, so old leased
	// jobs cannot remove a later authorized rejoin on the same device. It is
	// opaque (T037: meeting guests see it), see call_identity.go.
	grant.Identity = newMemberCallIdentity()
	name, e := memberCallDisplayName(tx, a.UserID)
	if e != nil {
		return callGrantIssue{}, e
	}
	if _, e := closeDeviceGrants(tx, call, a.UserID, device.ID); e != nil {
		return callGrantIssue{}, e
	}
	if e := tx.Create(&grant).Error; e != nil {
		return callGrantIssue{}, e
	}
	// T037: the display name and no metadata; nothing in the token names a
	// user, device, grant or company to the other participants.
	sources, e := callGrantSources(tx, a, call, a.UserID)
	if e != nil {
		return callGrantIssue{}, e
	}
	var meeting map[string]any
	if _, o, ok, e := meetingOfCall(tx, call); e != nil {
		return callGrantIssue{}, e
	} else if ok {
		meeting = map[string]any{"meetingId": o.MeetingID, "occurrenceId": o.ID, "publishSources": sources}
	}
	token, e := signCallToken(liveKitClaims{Issuer: s.opts.LiveKitAPIKey, Subject: grant.Identity, Name: name, JWTID: grant.ID, NotBefore: now.Unix() - 1, Expires: grant.ExpiresAt.Unix(), Video: map[string]any{"roomJoin": true, "room": call.Room, "canPublish": len(sources) > 0, "canPublishSources": sources, "canSubscribe": true, "canPublishData": false, "canUpdateOwnMetadata": false}}, s.opts.LiveKitAPISecret)
	if e != nil {
		return callGrantIssue{}, e
	}
	// T029.01: ICE routes, with relay credentials minted only here, after
	// the access check and the reservation, in the same commit. A renewal
	// therefore also renews an expired relay credential.
	rtc, e := issueCallRTC(tx, s.opts.CallRTC, a, call, grant)
	return callGrantIssue{grant: grant, token: token, rtc: rtc, sources: sources, meeting: meeting, recording: recording}, e
}

// callJoinAnswer is the join answer shared by /token, /renew and /handoff.
func callJoinAnswer(r *http.Request, secure bool, call CommunicationCall, issued callGrantIssue, canEnd bool, p CommunicationCallParticipant) map[string]any {
	scheme := "ws"
	if r.TLS != nil || secure {
		scheme = "wss"
	}
	gateway := scheme + "://" + r.Host + "/api/companies/" + call.CompanyID + "/calls/" + call.ID + "/transport"
	out := map[string]any{"token": issued.token, "url": gateway, "expiresAt": issued.grant.ExpiresAt, "call": call, "canEnd": canEnd, "participant": participantView(p, true), "rtc": issued.rtc,
		// T032: the sources this grant may publish (older clients ignore it).
		"publish": map[string]any{"sources": issued.sources},
		// T043: names this grant in a later automatic rejoin (rejoinOf).
		"grantId": issued.grant.ID,
		// T044: the pending or running recording (older clients ignore it).
		"recording": issued.recording}
	if issued.meeting != nil {
		// T039: the meeting the call belongs to (clients load its moderation).
		out["meeting"] = issued.meeting
	}
	return out
}

// renewCallGrant (T033.01/.02) issues a new join grant for the device's
// current reservation after its provider session dropped. It requires
// everything a report requires (room call permission now, the session's
// active device, the current reservation in the current room epoch) plus a
// live reservation inside the reconnect grace. A media-active or connecting
// device moves to reconnecting, so the grace runs from the first renewal and
// renewing again cannot extend it.
func (s *Server) renewCallGrant(w http.ResponseWriter, r *http.Request) error {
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
		Cause         string `json:"cause"`
		LossPermille  *int64 `json:"lossPermille"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if input.Cause == "" {
		input.Cause = "unknown"
	}
	if !clean(input.ReservationID, 80) || !in(input.Cause, callRenewalCauses...) || (input.LossPermille != nil && (*input.LossPermille < 0 || *input.LossPermille > 1000)) {
		return invalid("Name the reservation, a known cause and a loss between 0 and 1000 per mille.")
	}
	// T043 join gate: the transaction below takes the room lock.
	release, e := s.enterCallRoom(w, r, call.CompanyID, call.ConversationID, false)
	if e != nil {
		return e
	}
	defer release()
	var answer map[string]any
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		var p CommunicationCallParticipant
		if e := participantReportFence(tx, a, &call, &p, input.DeviceID, input.ReservationID, true); e != nil {
			return e
		}
		device, e := callDevice(tx, a, input.DeviceID)
		if e != nil {
			return e
		}
		answer, e = s.renewReservationLocked(r, tx, a, &call, &p, device, input.Cause, input.LossPermille)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, answer)
}

// renewReservationLocked renews the grant of the device that holds the
// person's reservation. The caller checked access, the device and the
// reservation, and holds the call and participant row locks. Bounds: a live
// reservation, the reconnect grace when reconnecting, the connect window
// when accepted, the reconnect grace since the oldest renewal or handoff that
// has not resumed, and callRenewalLimit per person and call (all
// reservations).
func (s *Server) renewReservationLocked(r *http.Request, tx *gorm.DB, a *conversationScope, call *CommunicationCall, p *CommunicationCallParticipant, device CommunicationDevice, cause string, loss *int64) (map[string]any, error) {
	now := time.Now().UTC()
	if !in(p.State, liveParticipantStates...) {
		return nil, staleReservation()
	}
	if p.State == participantReconnecting && now.Sub(p.UpdatedAt) >= callReconnectGrace {
		return nil, reconnectExpired()
	}
	if p.State == participantAccepted && (p.ReservedAt == nil || now.Sub(*p.ReservedAt) >= callConnectWindow) {
		return nil, reconnectExpired()
	}
	// T043: a stage seat that no longer counts against the audience cap is
	// not renewed into a counted one behind the cap's back: the client joins
	// again and is admitted anew (the same rule as the gateway's
	// call_seat_lapsed).
	if call.Stage && !participantPresent(*p, now) {
		return nil, stageSeatLapsed()
	}
	// The server's bound on one drop, matching the client's: the oldest renewal
	// or handoff of this reservation that has not resumed yet started less than
	// the grace ago. The state's age alone is no bound, because every gateway
	// upgrade of a flapping device moves it to connecting and renews updated_at.
	var open CommunicationCallTransition
	if e := tx.Where("call_id=? AND user_id=? AND reservation_id=? AND resumed_at IS NULL", call.ID, a.UserID, p.ReservationID).Order("started_at,id").Limit(1).Find(&open).Error; e != nil {
		return nil, e
	}
	if open.ID != "" && now.Sub(open.StartedAt) >= callReconnectGrace {
		return nil, reconnectExpired()
	}
	var renewals int64
	if e := tx.Model(&CommunicationCallTransition{}).Where("call_id=? AND user_id=? AND kind=? AND started_at>?", call.ID, a.UserID, transitionRenewal, now.Add(-callRenewalWindow)).Count(&renewals).Error; e != nil {
		return nil, e
	}
	if renewals >= callRenewalLimit {
		return nil, renewalLimit()
	}
	from := p.State
	// T028's provider bookkeeping names the session this renewal replaces: a
	// held-back leave must not expire the renewed device, and the next provider
	// join must not read as a handover that restores media (provider_rejoined).
	p.ProviderLeftAt, p.ProviderLeftFrom = nil, ""
	if p.State == participantReconnecting {
		// Already reconnecting: not a transition, so the state keeps its age
		// (no updated_at change) and the grace still runs from the first drop.
		p.Reason = "grant_renewal"
		if e := updateParticipantColumns(tx, *p, map[string]any{"reason": p.Reason, "provider_left_at": nil, "provider_left_from": ""}); e != nil {
			return nil, e
		}
	}
	if in(p.State, participantConnecting, participantMediaActive) {
		if _, e := moveParticipant(tx, p, participantReconnecting, "", "grant_renewal", "server", now); e != nil {
			return nil, e
		}
		kind, e := settleCallPhase(tx, a, call, false, "server", now)
		if e != nil {
			return nil, e
		}
		if kind != "" {
			if e := appendCommunicationEventWithCall(tx, a, kind, "", 0, call.ID); e != nil {
				return nil, e
			}
		}
	}
	if e := participantHistory(tx, *p, "grant_renewed", from, cause, "server", now); e != nil {
		return nil, e
	}
	// T038: a meeting's call grants media (and relay credentials) only to
	// people the lobby admitted; the transaction rolls back otherwise.
	// T039: nor to someone removed from the occurrence, nor after it was
	// ended for everyone (meetingCallMediaAllowed checks both).
	if ok, e := meetingCallMediaAllowed(tx, a, *call); e != nil {
		return nil, e
	} else if !ok {
		return nil, denied()
	}
	// T042: the renewing client is the one that asked for the grant.
	follows, e := callGrantFollows(tx, call.ID, a.UserID, device.ID)
	if e != nil {
		return nil, e
	}
	issued, e := s.issueCallGrant(tx, a, *call, device, a.sessionHash, *p, follows)
	if e != nil {
		return nil, e
	}
	if e := tx.Create(&CommunicationCallTransition{ID: newID("ctr"), CompanyID: a.CompanyID, CallID: call.ID, UserID: a.UserID, Kind: transitionRenewal, Cause: cause,
		FromDeviceID: device.ID, ToDeviceID: device.ID, FromReservationID: p.ReservationID, ReservationID: p.ReservationID, DeviceEpoch: p.DeviceEpoch, FromState: from,
		GenerationBefore: call.ProviderGeneration, LossPermille: loss, StartedAt: now}).Error; e != nil {
		return nil, e
	}
	if e := connectAudit(tx, a.CompanyID, a.UserID, "call:"+call.ID, "connect_call_grant_renewed", map[string]any{"state": from, "deviceId": device.ID, "deviceEpoch": p.DeviceEpoch},
		map[string]any{"state": p.State, "grant": issued.grant.ID, "cause": cause, "generation": call.ProviderGeneration}); e != nil {
		return nil, e
	}
	canEnd, e := callMayEnd(tx, a, *call)
	if e != nil {
		return nil, e
	}
	answer := callJoinAnswer(r, s.opts.SecureCookies, *call, issued, canEnd, *p)
	answer["renewed"] = true
	return answer, nil
}

// handoffCall (T033.03) moves the person's live reservation to another of
// their active devices (phone to web, web to phone). The new device claims
// it with a bumped device epoch; the old device's grants end in this commit,
// and after it its provider participant is removed and the person's own
// sockets are told (call_moved). Nobody is rung and no invitation event is
// written. A reservation that itself arrived by handoff and has not connected
// yet is held for the connect window (answered_elsewhere), so of concurrent
// handoffs exactly one wins. The same device asking again (a retry after the
// handoff succeeded) is a renewal of its reservation, with the renewal bounds.
func (s *Server) handoffCall(w http.ResponseWriter, r *http.Request) error {
	if !s.callsConfigured() {
		return &apiError{503, "calls_unconfigured", "Calling is not configured.", nil}
	}
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var input struct {
		DeviceID string `json:"deviceId"`
		// T043: the receiving client knows stages (see callToken).
		Stage bool `json:"stage"`
		// T042: the receiving client can follow its person into a breakout
		// room (see CommunicationCallGrant; optional).
		Breakouts bool `json:"breakouts"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	// T043 join gate: the transaction below takes the room lock.
	release, e := s.enterCallRoom(w, r, call.CompanyID, call.ConversationID, false)
	if e != nil {
		return e
	}
	defer release()
	var answer map[string]any
	var removed []string
	var moved CommunicationCallParticipant
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil {
			return missing()
		}
		if call.State != "active" || callPhaseTerminal(callPhase(call)) {
			return callEnded()
		}
		device, e := callDevice(tx, a, input.DeviceID)
		if e != nil {
			return e
		}
		// T043: an older build on the receiving device would open its
		// microphone on a stage. Nothing moves.
		if call.Stage && !input.Stage {
			return stageClientUnsupported()
		}
		var p CommunicationCallParticipant
		if e := lockCommunicationRow(tx, "UPDATE").First(&p, "call_id=? AND user_id=?", call.ID, a.UserID).Error; e == gorm.ErrRecordNotFound {
			return handoffUnavailable()
		} else if e != nil {
			return e
		}
		if p.DeviceID == "" || !in(p.State, liveParticipantStates...) || p.ReservationEpoch != a.Epoch {
			return handoffUnavailable()
		}
		if p.DeviceID == device.ID {
			// A retry on the device that already holds the call: a renewal,
			// bounded like every renewal (grace, connect window, limit).
			answer, e = s.renewReservationLocked(r, tx, a, &call, &p, device, "explicit", nil)
			if answer != nil {
				answer["handedOff"] = false
			}
			return e
		}
		now := time.Now().UTC()
		if p.State == participantAccepted && p.Reason == "handoff" && p.ReservedAt != nil && now.Sub(*p.ReservedAt) < callConnectWindow {
			// Another device's handoff is still connecting: it holds the call.
			return answeredElsewhere()
		}
		var recent int64
		if e := tx.Model(&CommunicationCallTransition{}).Where("call_id=? AND user_id=? AND kind=? AND started_at>?", call.ID, a.UserID, transitionHandoff, now.Add(-callHandoffWindow)).Count(&recent).Error; e != nil {
			return e
		}
		if recent >= callHandoffLimit {
			return handoffLimit()
		}
		// T043: the stage role and audience cap, before the seat moves. A
		// person still present keeps role and seat; one whose seat lapsed is
		// admitted anew against the audience cap like any join.
		if call.Stage {
			if _, e := admitToStage(tx, a, call, device.ID, input.Stage, now); e != nil {
				return e
			}
		}
		from := p.State
		fromDevice, fromReservation, fromEpoch := p.DeviceID, p.ReservationID, p.DeviceEpoch
		if removed, e = closeDeviceGrants(tx, call, a.UserID, fromDevice); e != nil {
			return e
		}
		assignCallReservation(&p, device, a.Epoch, "handoff", true, now)
		p.Version++
		if e := tx.Save(&p).Error; e != nil {
			return e
		}
		if e := participantHistory(tx, p, "handoff", from, "handoff", "server", now); e != nil {
			return e
		}
		if e := tx.Create(&CommunicationCallTransition{ID: newID("ctr"), CompanyID: a.CompanyID, CallID: call.ID, UserID: a.UserID, Kind: transitionHandoff, Cause: "explicit",
			FromDeviceID: fromDevice, ToDeviceID: device.ID, FromReservationID: fromReservation, ReservationID: p.ReservationID, DeviceEpoch: p.DeviceEpoch, FromState: from,
			GenerationBefore: call.ProviderGeneration, StartedAt: now}).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "call:"+call.ID, "connect_call_handed_off", map[string]any{"state": from, "deviceId": fromDevice, "deviceEpoch": fromEpoch},
			map[string]any{"state": p.State, "deviceId": device.ID, "deviceEpoch": p.DeviceEpoch, "generation": call.ProviderGeneration}); e != nil {
			return e
		}
		// The person's media count may drop; never an end (allowEnd=false).
		kind, e := settleCallPhase(tx, a, &call, false, "server", now)
		if e != nil {
			return e
		}
		if kind != "" {
			if e := appendCommunicationEventWithCall(tx, a, kind, "", 0, call.ID); e != nil {
				return e
			}
		}
		// T038: a meeting's call grants media (and relay credentials) only to
		// people the lobby admitted; the transaction rolls back otherwise.
		// T039: nor to someone removed from the occurrence, nor after it was
		// ended for everyone (meetingCallMediaAllowed checks both).
		if ok, e := meetingCallMediaAllowed(tx, a, call); e != nil {
			return e
		} else if !ok {
			return denied()
		}
		issued, e := s.issueCallGrant(tx, a, call, device, a.sessionHash, p, input.Breakouts)
		if e != nil {
			return e
		}
		canEnd, e := callMayEnd(tx, a, call)
		if e != nil {
			return e
		}
		answer = callJoinAnswer(r, s.opts.SecureCookies, call, issued, canEnd, p)
		answer["handedOff"] = true
		moved = p
		return nil
	})
	if e != nil {
		return e
	}
	if moved.DeviceID != "" {
		// After the commit: the old device's media stops now, and its sockets
		// learn that the call moved (it ends quietly instead of reconnecting).
		s.removeMovedParticipants(r.Context(), call.Room, removed)
		if s.realtime != nil {
			s.realtime.callMoved(moved.CompanyID, moved.UserID, moved.CallID, moved.DeviceID, moved.DeviceEpoch)
		}
	}
	return respond(w, 200, answer)
}

// noteCallResumed closes the open renewal/handoff measurements of the
// person's current reservation once the device reports media again.
func noteCallResumed(tx *gorm.DB, call CommunicationCall, p CommunicationCallParticipant, now time.Time) error {
	if p.State != participantMediaActive || p.ReservationID == "" {
		return nil
	}
	var open []CommunicationCallTransition
	if e := tx.Where("call_id=? AND user_id=? AND reservation_id=? AND resumed_at IS NULL", call.ID, p.UserID, p.ReservationID).Order("started_at").Find(&open).Error; e != nil {
		return e
	}
	for _, t := range open {
		ms := now.Sub(t.StartedAt).Milliseconds()
		if ms < 0 {
			ms = 0
		}
		if ms > 86400000 {
			ms = 86400000
		}
		generation := call.ProviderGeneration
		if e := tx.Model(&CommunicationCallTransition{}).Where("id=? AND resumed_at IS NULL", t.ID).Updates(map[string]any{"resumed_at": now, "resume_ms": ms, "generation_after": generation}).Error; e != nil {
			return e
		}
	}
	return nil
}

// RunCallTransitionRetention deletes transition measurements older than the
// retention window in bounded batches. It returns the number of rows deleted.
func (s *Server) RunCallTransitionRetention(ctx context.Context, now time.Time) (int, error) {
	cutoff := now.Add(-callTransitionRetention)
	total := 0
	for ctx.Err() == nil {
		var ids []string
		if e := s.db.WithContext(ctx).Model(&CommunicationCallTransition{}).Where("started_at < ?", cutoff).Order("started_at").Limit(500).Pluck("id", &ids).Error; e != nil {
			return total, e
		}
		if len(ids) == 0 {
			return total, nil
		}
		res := s.db.WithContext(ctx).Where("id IN ?", ids).Delete(&CommunicationCallTransition{})
		if res.Error != nil {
			return total, res.Error
		}
		total += int(res.RowsAffected)
		if len(ids) < 500 {
			return total, nil
		}
	}
	return total, ctx.Err()
}

// callMoved tells the person's own sockets on every replica that their call
// moved to another of their devices (T033):
// {"v":2,"type":"call_moved","callId":…,"deviceId":…,"deviceEpoch":n}. Only
// the person's own sockets get it, and it names only their own device. A
// device that does not hold deviceId at a lower epoch ends its part of the
// call quietly. Ephemeral, like presence: a lost frame is covered by the
// provider removal and the renewal's handed_off answer.
func (g *realtimeGateway) callMoved(company, user, call, device string, epoch int64) {
	g.deliverCallMoved(company, user, call, device, epoch)
	g.broker.publishEphemeral("k", "d", "o", g.replicaID, "c", company, "u", user, "i", call, "d", device, "e", strconv.FormatInt(epoch, 10))
}

func (g *realtimeGateway) deliverCallMoved(company, user, call, device string, epoch int64) {
	if company == "" || user == "" || call == "" || device == "" || epoch <= 0 {
		return
	}
	frame := realtimeFrame(map[string]any{"type": "call_moved", "callId": call, "deviceId": device, "deviceEpoch": epoch})
	g.mu.Lock()
	conns := make([]*gatewayConn, 0, len(g.users[userKey{company, user}]))
	for _, c := range g.users[userKey{company, user}] {
		conns = append(conns, c)
	}
	g.mu.Unlock()
	for _, c := range conns {
		g.enqueue(c, gatewayFrame{data: frame})
	}
}
