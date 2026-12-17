package platform

import (
	"strings"

	"gorm.io/gorm"
)

// Meeting recaps (T046) on the transcript store (T045).

// T045 reports every change to a transcript in the same transaction. Recaps
// made from the changed text then end.
//
// Retention (T051 registry): a recap has no retention of its own and no
// registry source of its own; it follows its transcript's. The registry's
// "transcripts" source (connect_retention_line.go) purges an expired
// transcript through closeTranscript, which fires this hook
// (source_expired): the recap keeps no text and unedited tasks are scrubbed.
// Holds: whatever keeps the transcript keeps its recaps (holds on
// transcripts, on recordings through HeldWith, or on everything;
// recapTranscriptHeld). While held past retention, the transcript and its
// recaps are kept unchanged and unreadable (errRecapHeld, uniform 404);
// read-time expiry and the maintenance loop never end a held recap.
func init() { transcriptSourceChanged = recapTranscriptHook(transcriptStore{}) }

// captionHostExpr is the current host of a caption session's call, the same
// expression captionReaderSQL compares the reader with (recordingHostSQL on
// connect_caption_sessions), here on the alias s.
var captionHostExpr = func() string {
	expr, ok := strings.CutPrefix(captionHostSQL, "(? = ")
	if !ok || !strings.HasSuffix(expr, ")") {
		panic("captionHostSQL changed shape: update captionHostExpr")
	}
	return strings.ReplaceAll(strings.TrimSuffix(expr, ")"), "connect_caption_sessions.", "s.")
}()

// Participants lists everyone captionReaderSQL admits for their own part:
// who started the captions, the call's current host, and who consented, was
// captured while captions ran (captured_at) and really was in the call. Like
// that rule it leaves room access to the caller, and gives the room sequence
// the transcript belongs to. TestTranscriptParticipantsMatchTheReaderRule
// keeps the two in step; AuditRead re-checks T045's own rule anyway before
// any text is shown.
func (transcriptStore) Participants(tx *gorm.DB, companyID, transcriptID string) ([]string, int64, error) {
	var session ConnectCaptionSession
	if e := tx.Limit(1).Find(&session, "company_id=? AND id=?", companyID, transcriptID).Error; e != nil || session.ID == "" {
		return nil, 0, e
	}
	var ids []string
	e := tx.Raw(`SELECT s.requested_by FROM connect_caption_sessions s WHERE s.id=?
		UNION SELECT COALESCE(`+captionHostExpr+`, '') FROM connect_caption_sessions s WHERE s.id=?
		UNION SELECT c.user_id FROM connect_caption_consents c WHERE c.session_id=? AND c.decision='granted' AND c.captured_at IS NOT NULL
			AND EXISTS (SELECT 1 FROM communication_call_grants g WHERE g.company_id=? AND g.call_id=? AND g.user_id=c.user_id AND g.joined_at IS NOT NULL)`,
		session.ID, session.ID, session.ID, companyID, session.CallID).Scan(&ids).Error
	people := ids[:0]
	for _, id := range ids {
		if id != "" {
			people = append(people, id)
		}
	}
	return people, session.HistorySequence, e
}

// AuditRead is T045's auditTranscriptRead (transcript_contract.go).
func (transcriptStore) AuditRead(tx *gorm.DB, a *conversationScope, transcriptID string) error {
	return auditTranscriptRead(tx, a, transcriptID)
}
