package platform

import (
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
	// projection of every non-terminal phase).
	var candidates []CommunicationCall
	if e := tx.Where("company_id=? AND conversation_id=? AND state=?", a.CompanyID, a.Conversation.ID, "active").Order("created_at DESC, id DESC").Find(&candidates).Error; e != nil {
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
	return call, e
}

// guestCallUsable decides whether a meeting guest may be given or keep media
// in a call. It is the one definition (read only by meetingCallForGuest) and
// is T028's lifecycle rule, the same one a meeting start joins by.
var guestCallUsable = meetingCallLive
