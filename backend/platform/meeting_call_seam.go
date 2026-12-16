package platform

import (
	"slices"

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

// guestCallStates are the call states in which a meeting guest may be given
// or keep media: "active" today. It is the one definition (read only by
// meetingCallForGuest); when T028 merges, list its joinable states here.
var guestCallStates = []string{"active"}
