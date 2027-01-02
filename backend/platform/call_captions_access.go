package platform

import (
	"strings"
	"time"

	"gorm.io/gorm"
)

// Who may control captions and read transcripts (T002.03, confirmed by the
// product owner on 2026-12-17). Captions follow the recording rules of T044
// exactly as merged (call_recording_policy.go); this file is the whole seam
// and every rule below is a call into T044:
//
//	captionMayControl     = recordingMayControl  (the host, or a company admin in the call)
//	captionStarterAllowed = recordingHostAllowed (re-checked while captions run)
//	captionAdminReader    = recordingAdminReader (admins read; reads are audited)
//	captionGuestInCall    = recordingGuestInCall (guests cannot consent yet)
//	the host in captionReaderSQL = recordingHostSQL on this table
//
// Subjects: unlike a recording, captions capture only the microphone of a
// person who consented (captionTargets); nobody else's speech reaches the
// engine. On a stage only speakers can be captured (recordingStageListener,
// product owner 2026-12-17). captured_at on connect_caption_consents has
// T044's meaning: the person was a capture target while captions ran.

func captionMayControl(tx *gorm.DB, a *conversationScope, call CommunicationCall) (bool, error) {
	return recordingMayControl(tx, a, call)
}

func captionStarterAllowed(tx *gorm.DB, call CommunicationCall, session ConnectCaptionSession) (bool, error) {
	return recordingHostAllowed(tx, call, ConnectCallRecording{CompanyID: session.CompanyID, ConversationID: session.ConversationID, RequestedBy: session.RequestedBy})
}

func captionAdminReader(a *conversationScope) bool { return recordingAdminReader(a) }

// Company admins read transcripts of meetings and group calls, never of
// direct-message calls (product owner, 2026-12-17): there only the people
// captured, the host and the starter read, as anywhere else.
const captionAdminRoomSQL = "connect_caption_sessions.conversation_id NOT IN (SELECT id FROM conversations WHERE company_id=connect_caption_sessions.company_id AND kind='dm')"

// captionAdminRoom reports whether admin access applies to a session's room.
func captionAdminRoom(tx *gorm.DB, session ConnectCaptionSession) (bool, error) {
	var n int64
	e := tx.Model(&ConnectCaptionSession{}).Where("connect_caption_sessions.id=?", session.ID).Where(captionAdminRoomSQL).Count(&n).Error
	return n > 0, e
}

func captionGuestInCall(tx *gorm.DB, companyID, callID string) (bool, error) {
	return recordingGuestInCall(tx, companyID, callID)
}

// captionHostSQL is recordingHostSQL (the call's current host) as a filter
// on connect_caption_sessions.
//
// Minutes belong to one meeting and not to the call: their host is the one of
// that meeting, also when the call runs for another meeting now.
var captionHostSQL = strings.Replace(strings.ReplaceAll(recordingHostSQL, "connect_call_recordings.", "connect_caption_sessions."),
	"CASE WHEN ", `CASE WHEN connect_caption_sessions.purpose='minutes' AND connect_caption_sessions.occurrence_id<>''
	THEN (SELECT COALESCE(NULLIF(mc.host_id,''), m.organizer_id) FROM connect_meeting_occurrences o
		JOIN connect_meetings m ON m.company_id=o.company_id AND m.id=o.meeting_id
		LEFT JOIN connect_meeting_controls mc ON mc.company_id=o.company_id AND mc.occurrence_id=o.id
		WHERE o.company_id=connect_caption_sessions.company_id AND o.id=connect_caption_sessions.occurrence_id)
	WHEN `, 1)

// captionReaderSQL filters connect_caption_sessions to those a person may
// read for their own part: who started them, the host, or a person who
// consented, was captured while captions ran (captured_at) and really was in
// the call. Consenting alone never buys access (T044's reader rule).
func captionReaderSQL(a *conversationScope) (string, []any) {
	return `(connect_caption_sessions.requested_by=? OR ` + captionHostSQL + ` OR (
		EXISTS (SELECT 1 FROM connect_caption_consents c WHERE c.session_id=connect_caption_sessions.id AND c.user_id=? AND c.decision='granted' AND c.captured_at IS NOT NULL)
		AND EXISTS (SELECT 1 FROM communication_call_grants g WHERE g.company_id=connect_caption_sessions.company_id AND g.call_id=connect_caption_sessions.call_id AND g.user_id=? AND g.joined_at IS NOT NULL)))`,
		[]any{a.UserID, a.UserID, a.UserID, a.UserID}
}

// captionsGuestRefusal refuses a guest's token or transport upgrade while the
// call's captions run (recordingGuestRefusal calls it).
func captionsGuestRefusal(tx *gorm.DB, companyID, callID string) error {
	session, e := activeCaptions(tx, companyID, callID, false)
	if e != nil {
		return e
	}
	if session != nil {
		return &apiError{409, "captions_no_guests", "This call has live captions. Guests cannot join while captions are on.", nil}
	}
	return nil
}

// markCaptionsCaptured stamps captured_at on the consent of people who just
// became capture targets (granted, never stamped before).
func markCaptionsCaptured(tx *gorm.DB, sessionID string, users []string, now time.Time) error {
	if len(users) == 0 {
		return nil
	}
	return tx.Model(&ConnectCaptionConsent{}).Where("session_id=? AND user_id IN ? AND decision=? AND captured_at IS NULL", sessionID, users, transcriptConsentGranted).
		UpdateColumn("captured_at", now).Error
}
