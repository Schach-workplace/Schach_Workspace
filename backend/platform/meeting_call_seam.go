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
//   - otherwise, if a call is already active in the meeting's room, it returns
//     that call only when it belongs to no meeting that is still on: it was
//     started without a meeting (from the room with POST
//     /conversations/{id}/calls) or every occurrence linked to it has ended
//     (end_at <= now) or was cancelled. The caller links it to the occurrence, so the meeting
//     never splits across two calls. The running call keeps its own kind;
//   - a call active in the room for another occurrence that has not ended
//     (back-to-back meetings) is never linked (the link would make the second
//     occurrence history): 409 room_call_busy;
//   - otherwise it starts a new call of the requested kind ("audio" or
//     "video") and returns its ID; the caller stores it on the occurrence;
//   - it never changes the meeting or occurrence state: the calendar and the
//     call runtime are separate (an ended call leaves the occurrence
//     scheduled, and a later start creates a new call).
func startMeetingCall(tx *gorm.DB, a *conversationScope, occurrence *ConnectMeetingOccurrence, kind string, now time.Time) (string, error) {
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
	var running CommunicationCall
	e := tx.Where("company_id=? AND conversation_id=? AND state=?", a.CompanyID, a.Conversation.ID, "active").Order("created_at DESC, id DESC").First(&running).Error
	if e == nil {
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
	if e != gorm.ErrRecordNotFound {
		return "", e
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
