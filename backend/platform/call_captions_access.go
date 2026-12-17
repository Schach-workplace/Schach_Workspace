package platform

import (
	"errors"
	"time"

	"gorm.io/gorm"
)

// Who may control captions and read transcripts (T002.03, confirmed by the
// product owner on 2026-12-17). Captions follow the recording rules of T044;
// this file is the whole seam. c2/t044 has these rules in
// call_recording_policy.go, which this branch does not have yet: until the
// merge the bodies below state the same rules, and then each becomes a call:
//
//	captionMayControl     -> recordingMayControl
//	captionStarterAllowed -> recordingHostAllowed
//	captionAdminReader    -> recordingAdminReader
//	captionGuestInCall    -> recordingGuestInCall
//	the host in captionReaderSQL -> recordingHostSQL (on this table)

// captionMayControl: the host, or a company admin who is in the call.
func captionMayControl(tx *gorm.DB, a *conversationScope, call CommunicationCall) (bool, error) {
	host, e := meetingCanRecord(tx, a, call)
	if e != nil || host {
		return host, e
	}
	if a == nil || !leadership(a.CompanyRole) || !a.can(roomCall) {
		return false, nil
	}
	var present int64
	e = tx.Model(&CommunicationCallParticipant{}).Where("call_id=? AND user_id=? AND state IN ?", call.ID, a.UserID, recordingSubjectStates).Count(&present).Error
	return present > 0, e
}

// captionStarterAllowed re-checks, without a session, that the person who
// started the captions is still the host, or still an admin, with the room's
// call right. An admin need not stay in the call for captions to go on.
func captionStarterAllowed(tx *gorm.DB, call CommunicationCall, session ConnectCaptionSession) (bool, error) {
	host, e := recordingHostAllowed(tx, call, ConnectCallRecording{CompanyID: session.CompanyID, ConversationID: session.ConversationID, RequestedBy: session.RequestedBy})
	if e != nil || host {
		return host, e
	}
	var user User
	if e := tx.Limit(1).Find(&user, "id=?", session.RequestedBy).Error; e != nil || user.ID == "" || user.Suspended {
		return false, e
	}
	scope, e := conversationAccess(tx, session.RequestedBy, session.CompanyID, session.ConversationID)
	var api *apiError
	if errors.As(e, &api) {
		return false, nil
	}
	if e != nil {
		return false, e
	}
	return leadership(scope.CompanyRole) && scope.can(roomCall), nil
}

// captionAdminReader: a company admin reads every transcript of their own
// company, also of rooms and calls they were not in. Reading only.
func captionAdminReader(a *conversationScope) bool {
	return a != nil && a.CompanyID != "" && leadership(a.CompanyRole)
}

// captionGuestInCall: a guest (T037) holds a call grant or held one within
// the reconnect grace. Their table arrives with T037; without it there are
// no guests. Its grants have no end time, so the last time they were swept
// as active stands in for it.
func captionGuestInCall(tx *gorm.DB, companyID, callID string) (bool, error) {
	if !tx.Migrator().HasTable("connect_meeting_guest_grants") {
		return false, nil
	}
	since := time.Now().UTC().Add(-callReconnectGrace)
	var n int64
	e := tx.Table("connect_meeting_guest_grants").Where("company_id=? AND call_id=? AND (active=? OR checked_at>? OR created_at>?)", companyID, callID, true, since, since).Count(&n).Error
	return n > 0, e
}

// captionReaderSQL filters connect_caption_sessions to those a person may
// read for their own part: who started them, the host, or a person who
// consented and really was in the call (consenting alone never buys access).
func captionReaderSQL(a *conversationScope) (string, []any) {
	return `(connect_caption_sessions.requested_by=?
		OR ? = COALESCE(
			(SELECT m.organizer_id FROM connect_meeting_occurrences o JOIN connect_meetings m ON m.company_id=o.company_id AND m.id=o.meeting_id
			 WHERE o.company_id=connect_caption_sessions.company_id AND o.call_id=connect_caption_sessions.call_id ORDER BY o.start_at DESC, o.id LIMIT 1),
			(SELECT c.created_by FROM communication_calls c WHERE c.id=connect_caption_sessions.call_id))
		OR (EXISTS (SELECT 1 FROM connect_caption_consents c WHERE c.session_id=connect_caption_sessions.id AND c.user_id=? AND c.decision='granted')
			AND EXISTS (SELECT 1 FROM communication_call_grants g WHERE g.company_id=connect_caption_sessions.company_id AND g.call_id=connect_caption_sessions.call_id AND g.user_id=? AND g.joined_at IS NOT NULL)))`,
		[]any{a.UserID, a.UserID, a.UserID, a.UserID}
}
