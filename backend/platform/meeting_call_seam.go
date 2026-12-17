package platform

import (
	"errors"
	"time"

	"gorm.io/gorm"
)

// roomCallBusyError: the room's running call belongs to another meeting
// occurrence that has not ended.
func roomCallBusyError() error {
	return &apiError{409, "room_call_busy", "A call is already in progress in this room.", nil}
}

// meetingCallLive: the call is still running in T028's lifecycle (legacy
// state active and a phase that is not terminal), so a meeting can join it.
func meetingCallLive(call CommunicationCall) bool {
	return call.State == "active" && !callPhaseTerminal(callPhase(call))
}

// startMeetingCall is the ONLY place where the meeting scheduler (T036)
// starts or joins a call. Everything before it (who may start, the join
// window, cancelled meetings and occurrences) is decided by the scheduler;
// everything after it (ringing, invitations, answer reservations,
// participants, join grants and tokens) belongs to the call runtime.
//
// T028 seam (rewired at the M4 integration): a new call is started through
// beginCall, the same T028 start as POST /conversations/{id}/calls: phase
// ringing in the lifecycle state machine, the starter an accepted
// participant (initiator) with its history row, and call_started, which
// rings the room through T028's invitations. Joining is not done here: the
// client opens the room and joins through T028's answer/token path (answer
// reservation, join grant, participant reports), like any other call.
//
// Contract:
//   - runs inside the caller's room transaction (a is the authorized scope of
//     the meeting's conversation, a.can(roomCall) already checked);
//   - if occurrence.CallID names a call that is still live (meetingCallLive),
//     it returns that call (join): concurrent starts are serialized by the
//     room row lock, so an occurrence never gets two live calls;
//   - otherwise, if a call is live in the meeting's room, it returns that
//     call only when it belongs to no meeting that is still on: it was
//     started without a meeting (from the room with POST
//     /conversations/{id}/calls) or every occurrence linked to it has ended
//     (end_at <= now) or was cancelled. The caller links it to the
//     occurrence, so the meeting never splits across two calls. The running
//     call keeps its own kind;
//   - a huddle or voice room session (T034, callSession) is never joined,
//     linked or bound: its people joined the room's own open session, and
//     linking it would put them behind the meeting's lobby. The meeting gets
//     its own call next to the running session, which stays as it was;
//   - a call live in the room for another occurrence that has not ended
//     (back-to-back meetings) is never linked (the link would make the second
//     occurrence history): 409 room_call_busy;
//   - otherwise it starts a new call of the requested kind ("audio" or
//     "video") and returns its ID; the caller stores it on the occurrence;
//   - it never changes the meeting or occurrence state: the calendar and the
//     call runtime are separate (an ended call leaves the occurrence
//     scheduled, and a later start creates a new call).
//
// now is the scheduler clock (it decides which occurrences have ended); the
// call lifecycle keeps its own wall clock.
func startMeetingCall(tx *gorm.DB, a *conversationScope, occurrence *ConnectMeetingOccurrence, kind string, now time.Time) (string, error) {
	if occurrence.CallID != "" {
		var call CommunicationCall
		e := tx.First(&call, "company_id=? AND conversation_id=? AND id=?", a.CompanyID, a.Conversation.ID, occurrence.CallID).Error
		if e == nil && meetingCallLive(call) {
			return call.ID, nil
		}
		if e != nil && e != gorm.ErrRecordNotFound {
			return "", e
		}
	}
	// The most recent live call of the room (state active is the legacy
	// projection of every non-terminal phase; mode "" leaves out sessions).
	var candidates []CommunicationCall
	if e := tx.Where("company_id=? AND conversation_id=? AND state=? AND mode=?", a.CompanyID, a.Conversation.ID, "active", "").Order("created_at DESC, id DESC").Find(&candidates).Error; e != nil {
		return "", e
	}
	for _, running := range candidates {
		if !meetingCallLive(running) {
			continue
		}
		var busy int64
		if e := tx.Model(&ConnectMeetingOccurrence{}).Where("company_id=? AND call_id=? AND id<>? AND state=? AND end_at>?", a.CompanyID, running.ID, occurrence.ID, meetingScheduled, now).Count(&busy).Error; e != nil {
			return "", e
		}
		if busy > 0 {
			return "", roomCallBusyError()
		}
		occurrence.CallID = running.ID
		return running.ID, nil
	}
	// A fresh retry key: idempotency comes from occurrence.CallID under the
	// room lock, and an ended call must not be returned for a new start.
	call, e := beginCall(tx, a, kind, "meeting:"+newID("mcall"))
	if e != nil {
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
// Contract (rewired onto T028 at the batch 3 integration):
//   - runs inside a guest transaction (grant issue, the guest's lobby view,
//     every guest transport authorization and the guest revocation job all
//     call it; none reads a call state anywhere else);
//   - a guest never starts a call: it returns the occurrence's call only
//     while guestCallUsable holds for it (T028's meetingCallLive: legacy
//     state active and a non-terminal lifecycle phase), otherwise
//     meeting_not_started;
//   - a call that now runs for another occurrence (bindMeetingLobbyCall
//     moved it) is not this occurrence's call any more;
//   - it never changes the meeting, the occurrence or the call.
func meetingCallForGuest(tx *gorm.DB, occurrence ConnectMeetingOccurrence) (CommunicationCall, error) {
	var call CommunicationCall
	if occurrence.CallID == "" {
		return call, meetingNotStartedError()
	}
	e := tx.First(&call, "company_id=? AND conversation_id=? AND id=?", occurrence.CompanyID, occurrence.ConversationID, occurrence.CallID).Error
	if e == gorm.ErrRecordNotFound || (e == nil && !guestCallUsable(call)) {
		return CommunicationCall{}, meetingNotStartedError()
	}
	if e != nil {
		return call, e
	}
	if bound, ok, e := meetingCallBinding(tx, occurrence.CompanyID, call.ID); e != nil {
		return call, e
	} else if ok && bound.OccurrenceID != occurrence.ID {
		return CommunicationCall{}, meetingNotStartedError()
	}
	return call, nil
}

// guestCallUsable decides whether a meeting guest may be given or keep media
// in a call. It is the one definition (read only by meetingCallForGuest) and
// is T028's lifecycle rule, the same one a meeting start joins by.
var guestCallUsable = meetingCallLive

// meetingCallBinding returns the one occurrence lobby a call is bound to
// (connect_meeting_lobbies.call_id; a unique index allows at most one).
func meetingCallBinding(tx *gorm.DB, companyID, callID string) (ConnectMeetingLobby, bool, error) {
	var bound ConnectMeetingLobby
	if callID == "" {
		return bound, false, nil
	}
	e := tx.Where("company_id=? AND call_id=?", companyID, callID).Limit(1).Find(&bound).Error
	return bound, bound.OccurrenceID != "", e
}

// bindMeetingLobbyCall binds the call startMeetingCall returned to the
// occurrence, so the call token path finds the occurrence of a call through
// an index. Only a live call (meetingCallLive) is bound, never a huddle or
// voice room session (sessions stay ungated), and one call is
// bound to one occurrence: a room call reused after another occurrence ended
// moves to the new occurrence, whose lobby alone gates it from then on (the
// people of the old occurrence, guests included, need admission again). The
// caller holds the room, meeting and occurrence locks.
func bindMeetingLobbyCall(tx *gorm.DB, m ConnectMeeting, o ConnectMeetingOccurrence, callID string, now time.Time) error {
	var call CommunicationCall
	if e := tx.First(&call, "company_id=? AND conversation_id=? AND id=?", o.CompanyID, o.ConversationID, callID).Error; e != nil {
		return e
	}
	if !meetingCallLive(call) {
		return callEnded()
	}
	if callSession(call) {
		return conflict()
	}
	if bound, ok, e := meetingCallBinding(tx, o.CompanyID, callID); e != nil {
		return e
	} else if ok && bound.OccurrenceID == o.ID {
		return nil
	} else if ok {
		bound.CallID = ""
		if e := saveMeetingLobby(tx, &bound, now); e != nil {
			return e
		}
	}
	l, e := loadMeetingLobby(tx, m, o)
	if e != nil {
		return e
	}
	l.CallID = callID
	return saveMeetingLobby(tx, &l, now)
}

// meetingCallAdmission is the ONLY place where the member call path asks the
// meeting lobby (T038) whether a member may get media: no reservation and no
// LiveKit grant before admission. T028's POST /answer and /token call it
// inside their room transaction before they write anything.
//
// Contract:
//   - a call that no occurrence's lobby is bound to (meetingCallBinding,
//     bound by POST /start) is not gated;
//   - a bound call is gated for as long as it is bound, also after the
//     occurrence is over: never a fall back to "any room member". The
//     member's request to enter is made (requestMeetingEntry, the same as
//     POST /lobby/join): a host or an admitted member passes; a new request
//     after the occurrence end is refused (meeting_not_open); a refusal
//     (locked, full, rate limited, not open, cancelled) is returned as err
//     and nothing is written;
//   - a bound call that is no longer live (meetingCallLive) grants nothing;
//   - a bound occurrence that cannot be found (deleted, moved) refuses: it is
//     never a reason to grant ungated;
//   - a member who now waits gets pending (409 meeting_lobby_waiting): the
//     caller must commit (the request and the host notice persist) and then
//     answer pending, without a reservation or grant.
func meetingCallAdmission(tx *gorm.DB, a *conversationScope, call CommunicationCall, now time.Time) (pending error, err error) {
	bound, ok, e := meetingCallBinding(tx, a.CompanyID, call.ID)
	if e != nil || !ok {
		return nil, e
	}
	if !meetingCallLive(call) {
		return nil, callEnded()
	}
	m, o, l, e := lockAdmission(tx, a, bound.MeetingID, bound.OccurrenceID)
	var api *apiError
	if errors.As(e, &api) && api.Status == 404 {
		// Bound but gone: refuse, never grant ungated.
		return nil, meetingNotOpenError()
	}
	if e != nil {
		return nil, e
	}
	res, e := requestMeetingEntry(tx, a, m, o, l, now)
	if e != nil {
		return nil, e
	}
	if !res.admitted() {
		return meetingLobbyWaitingError(), nil
	}
	if res.Changed {
		return nil, appendCommunicationEvent(tx, a, eventMeetingUpdated, "", 0)
	}
	return nil, nil
}

// meetingCallMediaAllowed is the read-only sibling of meetingCallAdmission for
// a member's existing grant (the transport's per-second check and the call
// revocation job, through withAuthorizedCallGrant). scope is the grant
// holder's current access to the call's room. While an occurrence's lobby is
// bound to the call (also after the occurrence is over), the call must be
// live and the member its host (isMeetingHost: the same rule as the token
// path) or admitted; a bound occurrence that cannot be found admits nobody. A
// removed or departed member therefore loses media within about a second.
func meetingCallMediaAllowed(tx *gorm.DB, scope *conversationScope, call CommunicationCall) (bool, error) {
	bound, ok, e := meetingCallBinding(tx, scope.CompanyID, call.ID)
	if e != nil || !ok {
		return e == nil, e
	}
	if !meetingCallLive(call) {
		return false, nil
	}
	var m ConnectMeeting
	if e := tx.Where("company_id=? AND id=? AND conversation_id=?", scope.CompanyID, bound.MeetingID, scope.Conversation.ID).Limit(1).Find(&m).Error; e != nil || m.ID == "" {
		return false, e
	}
	if isMeetingHost(scope, m) {
		return true, nil
	}
	var admitted int64
	e = tx.Model(&ConnectMeetingLobbyEntry{}).Where("company_id=? AND occurrence_id=? AND user_id=? AND state=?", scope.CompanyID, bound.OccurrenceID, scope.UserID, lobbyAdmitted).Count(&admitted).Error
	return admitted > 0, e
}
