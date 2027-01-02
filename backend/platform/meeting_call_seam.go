package platform

import (
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// roomCallBusyError: the room's running call belongs to another meeting
// occurrence that has not ended.
func roomCallBusyError() error {
	return &apiError{409, "room_call_busy", "A call is already in progress in this room. Start the meeting from that call, or wait until it ends.", nil}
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
// participant (initiator) with its history row. A meeting starts with a room
// state update so its attendees enter through the meeting lobby. Joining
// still uses T028's join grant and participant reports.
//
// Contract:
//   - runs inside the caller's room transaction (a is the authorized scope of
//     the meeting's conversation, a.can(roomCall) already checked);
//   - if occurrence.CallID names a call that is still live (meetingCallLive)
//     and runs for this occurrence, it returns that call (join): concurrent
//     starts are serialized by the room row lock, so an occurrence never gets
//     two live calls;
//   - a live call of the room that runs for another occurrence
//     (meetingCallBinding) is never taken over while that occurrence is still
//     on (back-to-back meetings; the link would also make the second
//     occurrence history). Once it has ended or was cancelled, only a host of
//     that occurrence moves the call to this one; nobody else can put the
//     people of an overrunning meeting into a lobby of their own. Otherwise
//     409 room_call_busy;
//   - a live ordinary call (POST /conversations/{id}/calls) becomes the
//     meeting's call only when the caller is in it, and everyone in it is
//     admitted in this commit (admitCallPeople); otherwise 409
//     room_call_busy. The running call keeps its own kind;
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
func startMeetingCall(tx *gorm.DB, a *conversationScope, m ConnectMeeting, occurrence *ConnectMeetingOccurrence, kind string, now time.Time) (string, error) {
	if occurrence.CallID != "" {
		var call CommunicationCall
		e := tx.First(&call, "company_id=? AND conversation_id=? AND id=?", a.CompanyID, a.Conversation.ID, occurrence.CallID).Error
		if e != nil && e != gorm.ErrRecordNotFound {
			return "", e
		}
		if e == nil && meetingCallLive(call) {
			bound, ok, e := meetingCallBinding(tx, a.CompanyID, call.ID)
			if e != nil {
				return "", e
			}
			if !ok || bound.OccurrenceID == occurrence.ID {
				return call.ID, nil
			}
		}
	}
	// The live calls of the room, newest first (state active is the legacy
	// projection of every non-terminal phase; mode "" leaves out sessions).
	var candidates []CommunicationCall
	if e := tx.Where("company_id=? AND conversation_id=? AND state=? AND mode=?", a.CompanyID, a.Conversation.ID, "active", "").Order("created_at DESC, id DESC").Find(&candidates).Error; e != nil {
		return "", e
	}
	var refusal error
	for _, running := range candidates {
		if !meetingCallLive(running) {
			continue
		}
		e := takeRunningCall(tx, a, m, *occurrence, running, now)
		if e == nil {
			occurrence.CallID = running.ID
			return running.ID, nil
		}
		var api *apiError
		if !errors.As(e, &api) {
			return "", e
		}
		if refusal == nil {
			refusal = e
		}
	}
	if refusal != nil {
		return "", refusal
	}
	// A fresh retry key: idempotency comes from occurrence.CallID under the
	// room lock, and an ended call must not be returned for a new start.
	call, e := beginCall(tx, a, kind, "meeting:"+newID("mcall"), eventCallStateChanged)
	if e != nil {
		return "", e
	}
	occurrence.CallID = call.ID
	return call.ID, nil
}

// takeRunningCall decides whether the running call of the room becomes the
// occurrence's call (see startMeetingCall) and, for an ordinary call, admits
// the people in it. A refusal is an apiError and writes nothing (the caller
// rolls back).
func takeRunningCall(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, running CommunicationCall, now time.Time) error {
	var on int64
	if e := tx.Model(&ConnectMeetingOccurrence{}).Where("company_id=? AND call_id=? AND id<>? AND state=? AND end_at>?", a.CompanyID, running.ID, o.ID, meetingScheduled, now).Count(&on).Error; e != nil {
		return e
	}
	if on > 0 {
		return roomCallBusyError()
	}
	bound, ok, e := meetingCallBinding(tx, a.CompanyID, running.ID)
	if e != nil {
		return e
	}
	if !ok {
		return admitCallPeople(tx, a, m, o, running, now)
	}
	if bound.OccurrenceID == o.ID {
		return nil
	}
	var previous ConnectMeeting
	if e := tx.Where("company_id=? AND id=? AND conversation_id=?", a.CompanyID, bound.MeetingID, a.Conversation.ID).Limit(1).Find(&previous).Error; e != nil {
		return e
	}
	var previousOccurrence ConnectMeetingOccurrence
	if e := tx.Where("company_id=? AND meeting_id=? AND id=?", a.CompanyID, bound.MeetingID, bound.OccurrenceID).Limit(1).Find(&previousOccurrence).Error; e != nil {
		return e
	}
	if previous.ID == "" || previousOccurrence.ID == "" {
		return roomCallBusyError()
	}
	// T039: a host or co-host of the occurrence the call runs for.
	if host, e := isMeetingHost(tx, a, previous, previousOccurrence); e != nil || !host {
		if e != nil {
			return e
		}
		return roomCallBusyError()
	}
	// The people admitted to the previous occurrence who are in the call
	// come along (product owner, 2026-12-17), so moving the call cuts nobody.
	// The same rules as adopting an ordinary call apply, except that the host
	// who moves it need not be in it.
	return admitCallPeopleFor(tx, a, m, o, running, now, false)
}

// admitCallPeople admits everyone in an ordinary running call to the
// occurrence it becomes the call of, so the start cuts nobody: the caller
// must be in the call, and they must all fit (409 meeting_full, nothing
// changes). What the host already decided for this occurrence stands: someone
// the host turned away is not admitted, and under the lock or "everyone
// waits" an attendee cannot bring people past the host (409 room_call_busy;
// the host starts the meeting from the call instead). Presence is measured on
// the call runtime's wall clock. The caller of startMeetingCall holds the
// room, meeting and occurrence locks and has been admitted.
func admitCallPeople(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, call CommunicationCall, now time.Time) error {
	return admitCallPeopleFor(tx, a, m, o, call, now, true)
}

// admitCallPeopleFor is admitCallPeople; callerInCall says whether the caller
// must be in the call (adopting an ordinary call) or not (a host moving the
// call of an earlier occurrence).
func admitCallPeopleFor(tx *gorm.DB, a *conversationScope, m ConnectMeeting, o ConnectMeetingOccurrence, call CommunicationCall, now time.Time, callerInCall bool) error {
	var rows []CommunicationCallParticipant
	if e := tx.Where("call_id=?", call.ID).Order("user_id").Find(&rows).Error; e != nil {
		return e
	}
	wall := time.Now().UTC()
	inCall, people := false, []string{}
	for _, p := range rows {
		if !participantPresent(p, wall) {
			continue
		}
		if p.UserID == a.UserID {
			inCall = true
			continue
		}
		people = append(people, p.UserID)
	}
	if callerInCall && !inCall {
		return roomCallBusyError()
	}
	l, e := loadMeetingLobby(tx, m, o)
	if e != nil {
		return e
	}
	entrants, e := meetingLobbyEntrants(tx, m, o, people)
	if e != nil {
		return e
	}
	held := l.Locked || l.LobbyMode != lobbyModeGuests
	hosts, e := meetingHostIDs(tx, m, o)
	if e != nil {
		return e
	}
	host, e := isMeetingHost(tx, a, m, o)
	if e != nil {
		return e
	}
	// Decided for everyone before anything is written.
	admit := []*ConnectMeetingLobbyEntry{}
	for _, user := range people {
		if in(user, hosts...) {
			continue
		}
		entry, e := lockMemberEntry(tx, o.ID, user)
		if e != nil {
			return e
		}
		if entry.State == lobbyAdmitted || entry.TurnedAway {
			continue
		}
		if held && !entrants[user] && !host {
			return roomCallBusyError()
		}
		entry.UserID = user
		admit = append(admit, &entry)
	}
	taken, e := meetingSeatsTaken(tx, l.CompanyID, l.OccurrenceID)
	if e != nil {
		return e
	}
	if taken+int64(len(admit)) > int64(l.Capacity-1) {
		return &apiError{409, "meeting_full", "The running call has more people than this meeting has seats. Raise the limit, or wait until the call ends.", nil}
	}
	for _, entry := range admit {
		if e := admitFromCall(tx, a, m, o, entry, call.ID, now); e != nil {
			return e
		}
	}
	return nil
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
	// call_id<>'' lets the planner use the partial unique index: this runs
	// every second for every call grant.
	e := tx.Where("company_id=? AND call_id=? AND call_id<>''", companyID, callID).Limit(1).Find(&bound).Error
	return bound, bound.OccurrenceID != "", e
}

// meetingGuestsInCall counts the guests with live media in a call.
func meetingGuestsInCall(tx *gorm.DB, callID string) (int64, error) {
	var n int64
	e := tx.Model(&ConnectMeetingGuestGrant{}).Where("call_id=? AND active=? AND joined_at IS NOT NULL", callID, true).Count(&n).Error
	return n, e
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
	// Record the durable session identity inside the same transaction as
	// the lobby binding. Repeated starts and return to the same call never
	// create a duplicate or change the original association.
	boundAt := time.Now().UTC()
	if e := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&ConnectMeetingOccurrenceCall{OccurrenceID: o.ID, CallID: callID, CompanyID: o.CompanyID, ConversationID: o.ConversationID, BoundAt: boundAt}).Error; e != nil {
		return e
	}
	if bound, ok, e := meetingCallBinding(tx, o.CompanyID, callID); e != nil {
		return e
	} else if ok && bound.OccurrenceID == o.ID {
		return nil
	} else if ok {
		if e := endMovedMinutes(tx, o.CompanyID, callID, bound.OccurrenceID, now); e != nil {
			return e
		}
		bound.CallID = ""
		if e := saveMeetingLobby(tx, &bound, now); e != nil {
			return e
		}
	}
	l, e := loadMeetingLobby(tx, m, o)
	if e != nil {
		return e
	}
	// T039: "away" (meetingHostAway) counts from the bind, never from the
	// creation of an older call the meeting adopted.
	l.CallID, l.BoundAt = callID, &boundAt
	if e := saveMeetingLobby(tx, &l, now); e != nil {
		return e
	}
	return seedMeetingParticipants(tx, m, o, call, boundAt)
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
func meetingCallAdmission(tx *gorm.DB, a *conversationScope, call CommunicationCall, callSeats int, now time.Time) (pending error, err error) {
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
	// T039: ended for everyone, or removed from this occurrence: no media
	// (the lobby route is the way to ask again).
	if e := meetingOccurrenceEndedForAll(tx, a.CompanyID, o.ID); e != nil {
		return nil, e
	}
	if p, e := readParticipant(tx, a.CompanyID, o.ID, a.UserID, false); e != nil {
		return nil, e
	} else if p.Removed {
		return nil, meetingRemovedError()
	}
	res, e := requestMeetingEntry(tx, a, m, o, l, callSeats, now)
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
// revocation job, through withAuthorizedCallGrant) and for /renew and
// /handoff. scope is the grant holder's current access to the call's room.
// While an occurrence's lobby is bound to the call (also after the occurrence
// is over), the call must be live, the occurrence not ended for everyone
// (T039), the member not removed from it (T039) and its host or co-host
// (isMeetingHost: the same rule as the token path) or admitted; a bound
// occurrence that cannot be found admits nobody. A removed or departed member
// therefore loses media within about a second.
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
	var o ConnectMeetingOccurrence
	if e := tx.Where("company_id=? AND meeting_id=? AND id=?", scope.CompanyID, m.ID, bound.OccurrenceID).Limit(1).Find(&o).Error; e != nil || o.ID == "" {
		return false, e
	}
	c, e := readMeetingControl(tx, m, o)
	if e != nil || c.EndedAt != nil {
		return false, e
	}
	p, e := readParticipant(tx, scope.CompanyID, o.ID, scope.UserID, false)
	if e != nil || p.Removed {
		return false, e
	}
	if moderatorRole(meetingRoleOf(scope, m, c, lapseCohost(p, scope.Epoch))) {
		return true, nil
	}
	var admitted int64
	e = tx.Model(&ConnectMeetingLobbyEntry{}).Where("company_id=? AND occurrence_id=? AND user_id=? AND state=?", scope.CompanyID, bound.OccurrenceID, scope.UserID, lobbyAdmitted).Count(&admitted).Error
	return admitted > 0, e
}
