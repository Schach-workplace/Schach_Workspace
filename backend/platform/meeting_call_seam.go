package platform

import (
	"errors"
	"slices"
	"time"

	"gorm.io/gorm"
)

// startMeetingCall is the ONLY place where the meeting scheduler (T036)
// starts or joins a call. Everything before it (who may start, the join
// window, cancelled meetings and occurrences) is decided by the scheduler;
// everything after it (ringing, invitations, participants, tokens) belongs to
// the call runtime.
//
// T028 SEAM: T036 was built before T028 (canonical call invitation and
// participant lifecycle) merged. Until then this seam reproduces exactly what
// POST /conversations/{id}/calls does inside its transaction (createCall in
// communication_calls.go, left untouched): a CommunicationCall row in the
// meeting's conversation and its call_started event, which is the existing
// ring/invitation path. At merge, rewire the body of this one function to
// T028's call start (and its invitation/participant records); callers rely
// only on the contract below.
//
// Contract:
//   - runs inside the caller's room transaction (a is the authorized scope of
//     the meeting's conversation, a.can(roomCall) already checked);
//   - if occurrence.CallID names a call that is still active, it returns that
//     call (join): concurrent starts are serialized by the room row lock, so
//     an occurrence never gets two live calls;
//   - otherwise it starts a new call of kind ("audio" or "video") and returns
//     its ID; the caller stores it on the occurrence;
//   - it never changes the meeting or occurrence state: the calendar and the
//     call runtime are separate (an ended call leaves the occurrence
//     scheduled, and a later start creates a new call).
func startMeetingCall(tx *gorm.DB, a *conversationScope, occurrence *ConnectMeetingOccurrence, kind string) (string, error) {
	if occurrence.CallID != "" {
		var call CommunicationCall
		e := tx.First(&call, "company_id=? AND conversation_id=? AND id=?", a.CompanyID, a.Conversation.ID, occurrence.CallID).Error
		if e == nil && call.State == "active" {
			return call.ID, nil
		}
		if e != nil && e != gorm.ErrRecordNotFound {
			return "", e
		}
	}
	// A fresh retry key: idempotency comes from occurrence.CallID under the
	// room lock, and an ended call must not be returned for a new start.
	call := CommunicationCall{ID: newID("call"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, CreatedBy: a.UserID, RetryKey: "meeting:" + newID("mcall"),
		Kind: kind, Room: newID("room"), State: "active", Version: 1, CreatedAt: nowString()}
	if e := tx.Create(&call).Error; e != nil {
		return "", e
	}
	if e := appendCommunicationEventWithCall(tx, a, eventCallStarted, "", 0, call.ID); e != nil {
		return "", e
	}
	occurrence.CallID = call.ID
	return call.ID, nil
}

// meetingCallForGuest is the ONLY place where a meeting guest (T037) reaches
// a call: the sibling of startMeetingCall for a principal that is not a
// member. Everything before it (the guest's credential, its lobby admission,
// its link, the meeting, the occurrence and the organizer's current right to
// host calls in the room) is decided by meeting_guests.go; everything after
// it (the guest's own, separate grant and transport) too.
//
// T028 SEAM: rewire together with startMeetingCall. Contract:
//   - runs inside a guest transaction (grant issue, the guest's lobby view,
//     every guest transport authorization and the guest revocation job all
//     call it; none reads a call state anywhere else);
//   - a guest never starts a call: it returns the occurrence's call only
//     while that call is in guestCallStates, otherwise meeting_not_started;
//   - it never changes the meeting, the occurrence or the call.
func meetingCallForGuest(tx *gorm.DB, occurrence ConnectMeetingOccurrence) (CommunicationCall, error) {
	var call CommunicationCall
	if occurrence.CallID == "" {
		return call, meetingNotStartedError()
	}
	e := tx.First(&call, "company_id=? AND conversation_id=? AND id=?", occurrence.CompanyID, occurrence.ConversationID, occurrence.CallID).Error
	if e == gorm.ErrRecordNotFound || (e == nil && !slices.Contains(guestCallStates, call.State)) {
		return CommunicationCall{}, meetingNotStartedError()
	}
	return call, e
}

// meetingCallAdmission is the ONLY place where the member call path asks the
// meeting lobby (T038) whether a member may get media: no LiveKit grant
// before admission. callToken calls it inside its room transaction, before it
// writes a grant.
//
// T028 SEAM: rewire together with startMeetingCall (T028's join/token path
// calls this with the call it is about to grant). Contract:
//   - a call that no meeting occurrence's lobby is bound to (through
//     connect_meeting_lobbies.call_id, bound by POST /start) is not gated;
//   - a bound call is gated for as long as it is bound, also after the
//     occurrence is over: never a fall back to "any room member". For each
//     bound occurrence the member's request to enter is made
//     (requestMeetingEntry, the same as POST /lobby/join): a host or an
//     admitted member passes; a new request after the occurrence end is
//     refused (meeting_not_open); a refusal (locked, full, rate limited, not
//     open, cancelled) is returned as err and nothing is written;
//   - a bound occurrence that cannot be found (deleted, moved) refuses: it is
//     never a reason to grant ungated;
//   - a call bound to several occurrences passes when the member passes in
//     any of them (contract item for the T028 rewire: T028 should bind one
//     call to one occurrence);
//   - a member who now waits gets pending (409 meeting_lobby_waiting): the
//     caller must commit (the request and the host notice persist) and then
//     answer pending, without a grant.
func meetingCallAdmission(tx *gorm.DB, a *conversationScope, call CommunicationCall, now time.Time) (pending error, err error) {
	var bound []ConnectMeetingLobby
	if e := tx.Where("company_id=? AND call_id=? AND conversation_id=?", a.CompanyID, call.ID, a.Conversation.ID).Order("occurrence_id").Find(&bound).Error; e != nil {
		return nil, e
	}
	var refusal error
	for _, b := range bound {
		m, o, l, e := lockAdmission(tx, a, b.MeetingID, b.OccurrenceID)
		var api *apiError
		if errors.As(e, &api) && api.Status == 404 {
			// Bound but gone: refuse, never grant ungated.
			if refusal == nil {
				refusal = meetingNotOpenError()
			}
			continue
		}
		if e != nil {
			return nil, e
		}
		res, e := requestMeetingEntry(tx, a, m, o, l, now)
		if e != nil {
			if !errors.As(e, &api) {
				return nil, e
			}
			if refusal == nil {
				refusal = e
			}
			continue
		}
		if res.admitted() {
			if res.Changed {
				return nil, appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0)
			}
			return nil, nil
		}
		pending = meetingLobbyWaitingError()
	}
	if pending != nil {
		return pending, nil
	}
	return nil, refusal
}

// meetingCallMediaAllowed is the read-only sibling of meetingCallAdmission for
// a member's existing grant (the transport's per-second check and the call
// revocation job, through withAuthorizedCallGrant). scope is the grant
// holder's current access to the call's room. While any meeting occurrence's
// lobby is bound to callID (also after the occurrence is over), the member
// must be its host (isMeetingHost: the same rule as the token path) or
// admitted; a bound occurrence that cannot be found admits nobody. A removed
// or departed member therefore loses media within about a second.
// T028 SEAM: rewire with the grant re-authorization.
func meetingCallMediaAllowed(tx *gorm.DB, scope *conversationScope, callID string, now time.Time) (bool, error) {
	var bound []ConnectMeetingLobby
	if e := tx.Where("company_id=? AND call_id=?", scope.CompanyID, callID).Find(&bound).Error; e != nil {
		return false, e
	}
	for _, b := range bound {
		var m ConnectMeeting
		if e := tx.Where("company_id=? AND id=? AND conversation_id=?", scope.CompanyID, b.MeetingID, scope.Conversation.ID).Limit(1).Find(&m).Error; e != nil {
			return false, e
		}
		if m.ID == "" {
			continue
		}
		if isMeetingHost(scope, m) {
			return true, nil
		}
		var admitted int64
		if e := tx.Model(&ConnectMeetingLobbyEntry{}).Where("company_id=? AND occurrence_id=? AND user_id=? AND state=?", scope.CompanyID, b.OccurrenceID, scope.UserID, lobbyAdmitted).Count(&admitted).Error; e != nil {
			return false, e
		}
		if admitted > 0 {
			return true, nil
		}
	}
	return len(bound) == 0, nil
}

// guestCallStates are the call states in which a meeting guest may be given
// or keep media: "active" today. It is the one definition (read only by
// meetingCallForGuest); when T028 merges, list its joinable states here.
var guestCallStates = []string{"active"}
