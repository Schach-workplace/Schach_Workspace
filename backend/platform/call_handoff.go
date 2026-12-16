package platform

import (
	"context"
	"encoding/json"
	"net/http"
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
//     device_epoch. The old device's grants are fenced and its provider
//     participant removed; its later reports and renewals answer
//     410 handed_off (a terminal reason, not a failure). Audited.
//   - Measurement (T033.04): communication_call_transitions records every
//     renewal and handoff with the time until media resumed on the
//     reservation, the provider room generation before and after, and the
//     last packet loss the client saw before the drop.

const (
	transitionRenewal = "renewal"
	transitionHandoff = "handoff"
	// callRenewalLimit bounds grant renewals per reservation (and so the
	// grants and transition rows one device can create in one call).
	callRenewalLimit = 60
	// callTransitionRetention: transition measurements are deleted after it.
	callTransitionRetention = 30 * 24 * time.Hour
)

// Fixed renewal causes a client may send; "explicit" is the handoff cause.
var callRenewalCauses = []string{"network_change", "signal_lost", "media_lost", "relay_expired", "removed", "unknown"}

// CommunicationCallTransition is one renewal or handoff (migration 90).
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

// callGrantCurrent: the grant was issued to the device that holds the
// person's reservation, under the reservation's current device epoch.
func callGrantCurrent(p CommunicationCallParticipant, g CommunicationCallGrant) bool {
	return p.DeviceID == g.DeviceID && p.DeviceEpoch == g.DeviceEpoch
}

// staleOrHandedOff answers a report or renewal naming a reservation the
// person no longer holds: handed_off when that reservation was explicitly
// transferred to another device, stale_reservation otherwise.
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
// removal of their provider participants (one publisher per person).
func closeDeviceGrants(tx *gorm.DB, call CommunicationCall, userID, deviceID string) error {
	var old []CommunicationCallGrant
	if e := tx.Where("company_id=? AND call_id=? AND user_id=? AND device_id=? AND active=?", call.CompanyID, call.ID, userID, deviceID, true).Order("id").Find(&old).Error; e != nil {
		return e
	}
	for _, g := range old {
		if e := tx.Model(&CommunicationCallGrant{}).Where("id=?", g.ID).Update("active", false).Error; e != nil {
			return e
		}
		if e := enqueueCallJob(tx, call, "RemoveParticipant", g.Identity); e != nil {
			return e
		}
	}
	return nil
}

// issueCallGrant mints a join grant for the reserving device in the caller's
// transaction (after the access check and the reservation): the device's
// older grants end, the provider token names an immutable grant identity and
// the reservation's device epoch, and T029 relay credentials ride along.
func (s *Server) issueCallGrant(tx *gorm.DB, a *conversationScope, call CommunicationCall, device CommunicationDevice, sessionHash string, p CommunicationCallParticipant) (CommunicationCallGrant, string, callRTCGrant, error) {
	now := time.Now().UTC()
	grant := CommunicationCallGrant{CheckedAt: now, ID: newID("grant"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, CallID: call.ID, UserID: a.UserID, DeviceID: device.ID, SessionHash: sessionHash, MemberEpoch: a.Epoch, DeviceEpoch: p.DeviceEpoch, Active: true, ExpiresAt: now.Add(2 * time.Minute)}
	// Provider cleanup addresses an immutable grant identity, so old leased
	// jobs cannot remove a later authorized rejoin on the same device.
	grant.Identity = a.UserID + "." + device.ID + "." + grant.ID
	if e := closeDeviceGrants(tx, call, a.UserID, device.ID); e != nil {
		return grant, "", callRTCGrant{}, e
	}
	if e := tx.Create(&grant).Error; e != nil {
		return grant, "", callRTCGrant{}, e
	}
	metadata, _ := json.Marshal(map[string]string{"schachGrant": grant.ID})
	sources := []string{"microphone"}
	if call.Kind == "video" {
		sources = append(sources, "camera", "screen_share", "screen_share_audio")
	}
	token, e := signCallToken(liveKitClaims{Issuer: s.opts.LiveKitAPIKey, Subject: grant.Identity, JWTID: grant.ID, NotBefore: now.Unix() - 1, Expires: grant.ExpiresAt.Unix(), Metadata: string(metadata), Video: map[string]any{"roomJoin": true, "room": call.Room, "canPublish": true, "canPublishSources": sources, "canSubscribe": true, "canPublishData": false, "canUpdateOwnMetadata": false}}, s.opts.LiveKitAPISecret)
	if e != nil {
		return grant, "", callRTCGrant{}, e
	}
	// T029.01: ICE routes, with relay credentials minted only here, after
	// the access check and the reservation, in the same commit. A renewal
	// therefore also renews an expired relay credential.
	rtc, e := issueCallRTC(tx, s.opts.CallRTC, a, call, grant)
	return grant, token, rtc, e
}

// callJoinAnswer is the join answer shared by /token, /renew and /handoff.
func callJoinAnswer(r *http.Request, secure bool, call CommunicationCall, grant CommunicationCallGrant, token string, canEnd bool, p CommunicationCallParticipant, rtc callRTCGrant) map[string]any {
	scheme := "ws"
	if r.TLS != nil || secure {
		scheme = "wss"
	}
	gateway := scheme + "://" + r.Host + "/api/companies/" + call.CompanyID + "/calls/" + call.ID + "/transport"
	return map[string]any{"token": token, "url": gateway, "expiresAt": grant.ExpiresAt, "call": call, "canEnd": canEnd, "participant": participantView(p, true), "rtc": rtc}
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
	var answer map[string]any
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		var p CommunicationCallParticipant
		if e := participantReportFence(tx, a, &call, &p, input.DeviceID, input.ReservationID, true); e != nil {
			return e
		}
		now := time.Now().UTC()
		if !in(p.State, liveParticipantStates...) {
			return staleReservation()
		}
		if p.State == participantReconnecting && now.Sub(p.UpdatedAt) >= callReconnectGrace {
			return reconnectExpired()
		}
		if p.State == participantAccepted && (p.ReservedAt == nil || now.Sub(*p.ReservedAt) >= callConnectWindow) {
			return reconnectExpired()
		}
		var renewals int64
		if e := tx.Model(&CommunicationCallTransition{}).Where("call_id=? AND user_id=? AND kind=? AND reservation_id=?", call.ID, a.UserID, transitionRenewal, p.ReservationID).Count(&renewals).Error; e != nil {
			return e
		}
		if renewals >= callRenewalLimit {
			return renewalLimit()
		}
		device, e := callDevice(tx, a, input.DeviceID)
		if e != nil {
			return e
		}
		from := p.State
		if in(p.State, participantConnecting, participantMediaActive) {
			if _, e := moveParticipant(tx, &p, participantReconnecting, "", "grant_renewal", "server", now); e != nil {
				return e
			}
			kind, e := settleCallPhase(tx, a, &call, false, "server", now)
			if e != nil {
				return e
			}
			if kind != "" {
				if e := appendCommunicationEventWithCall(tx, a, kind, "", 0, call.ID); e != nil {
					return e
				}
			}
		}
		if e := participantHistory(tx, p, "grant_renewed", from, input.Cause, "server", now); e != nil {
			return e
		}
		grant, token, rtc, e := s.issueCallGrant(tx, a, call, device, a.sessionHash, p)
		if e != nil {
			return e
		}
		if e := tx.Create(&CommunicationCallTransition{ID: newID("ctr"), CompanyID: a.CompanyID, CallID: call.ID, UserID: a.UserID, Kind: transitionRenewal, Cause: input.Cause,
			FromDeviceID: device.ID, ToDeviceID: device.ID, FromReservationID: p.ReservationID, ReservationID: p.ReservationID, DeviceEpoch: p.DeviceEpoch, FromState: from,
			GenerationBefore: call.ProviderGeneration, LossPermille: input.LossPermille, StartedAt: now}).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "call:"+call.ID, "connect_call_grant_renewed", map[string]any{"state": from, "deviceId": device.ID, "deviceEpoch": p.DeviceEpoch},
			map[string]any{"state": p.State, "grant": grant.ID, "cause": input.Cause, "generation": call.ProviderGeneration}); e != nil {
			return e
		}
		answer = callJoinAnswer(r, s.opts.SecureCookies, call, grant, token, call.CreatedBy == a.UserID || a.canManage(), p, rtc)
		answer["renewed"] = true
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, answer)
}

// handoffCall (T033.03) moves the person's live reservation to another of
// their active devices (phone to web, web to phone). The new device claims
// it with a bumped device epoch; the old device's grants end in this commit
// and its provider participant is removed by the durable job. Nobody is rung
// and no invitation event is written. The same device asking again (a retry
// after the handoff succeeded) gets a fresh grant for its reservation.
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
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var answer map[string]any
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
		var p CommunicationCallParticipant
		if e := lockCommunicationRow(tx, "UPDATE").First(&p, "call_id=? AND user_id=?", call.ID, a.UserID).Error; e == gorm.ErrRecordNotFound {
			return handoffUnavailable()
		} else if e != nil {
			return e
		}
		if p.DeviceID == "" || !in(p.State, liveParticipantStates...) || p.ReservationEpoch != a.Epoch {
			return handoffUnavailable()
		}
		now := time.Now().UTC()
		moved := p.DeviceID != device.ID
		from := p.State
		if moved {
			fromDevice, fromReservation, fromEpoch := p.DeviceID, p.ReservationID, p.DeviceEpoch
			if e := closeDeviceGrants(tx, call, a.UserID, fromDevice); e != nil {
				return e
			}
			p.State, p.Reason = participantAccepted, "handoff"
			p.DeviceID, p.ReservationID, p.ReportSeq = device.ID, newID("rsv"), 0
			p.DeviceEpoch++
			p.ReservedAt, p.SignalingAt, p.MediaActiveAt, p.FirstAudioAt, p.FirstVideoAt, p.LeftAt = &now, nil, nil, nil, nil, nil
			p.UpdatedAt = now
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
		}
		grant, token, rtc, e := s.issueCallGrant(tx, a, call, device, a.sessionHash, p)
		if e != nil {
			return e
		}
		answer = callJoinAnswer(r, s.opts.SecureCookies, call, grant, token, call.CreatedBy == a.UserID || a.canManage(), p, rtc)
		answer["handedOff"] = moved
		return nil
	})
	if e != nil {
		return e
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
