package platform

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"time"

	"gorm.io/gorm"
)

// The transcript read contract (T045 -> T046 recap). T046 reads a transcript
// ONLY through this file; the connect_caption_* tables are private to T045.
//
//   - readTranscript(tx, scope, id) is the authorized read: scope is the
//     room scope of the current request (withCommunicationRead or
//     withCommunicationTransaction), so access is re-checked at read time.
//     Every refusal (unknown id, another room or tenant, a reader who may
//     not see it, an expired or deleted transcript) is the uniform 404.
//   - transcriptStore serves T046's TranscriptSource seam: ForCall (the
//     call's transcripts the reader may see, without segments), CanRead (the
//     viewer rule) and Current (the stored transcript whoever asks, so a lost
//     reader is never mistaken for a lost source; its reason is
//     source_deleted or source_expired when the transcript is gone).
//   - transcriptSourceChanged is called, in the same transaction and under the
//     room row lock, by every writer that corrects, empties, deletes or
//     expires text. T046 hooks markMeetingRecapsStale there. A withdrawal
//     calls it only for segments that lost their text. (Appending a
//     caption does not call it, and does not lock the room: it changes no
//     existing segment, and only until the transcript is Complete.)
//
// Stability: SegmentID and Sequence never change. Revision starts at 1 and
// grows by one per correction. TextHash is transcriptTextHash(Text).
//
// Consent (product owner, 2026-12-17): a withdrawal keeps what the speaker
// said before it: those segments stay "granted", with their text, and may be
// used. Nothing captured from the withdrawal on exists. A segment that had
// been stored and reached past it stays in the list with ConsentState
// "withdrawn", an empty Text and an empty TextHash.
//
// Admins (product owner, 2026-12-17): transcriptAccess says how a reader may
// see a transcript: participant, admin, or not at all. A company admin reads
// every transcript of their own company, also without access to its room.
// Whoever gives a reader a transcript's text must first call
// auditTranscriptRead in a writing transaction and fail if it fails: it
// records every read by a company admin (also one who was in the call) and
// does nothing for any other participant. CanRead and ForCall do not audit.
//
// SpeakerID is the server's user id (from the call grant, never the audio);
// resolve names through the room directory at display time. OccurrenceID is
// the meeting occurrence, or "" for an ordinary room call.

const (
	transcriptConsentGranted   = "granted"
	transcriptConsentWithdrawn = "withdrawn"
)

type TranscriptSegment struct {
	SegmentID    string    `json:"segmentId"`
	Revision     int64     `json:"revision"`
	Sequence     int64     `json:"sequence"`
	SessionID    string    `json:"sessionId"`
	CallID       string    `json:"callId"`
	OccurrenceID string    `json:"occurrenceId"`
	SpeakerID    string    `json:"speakerId"`
	StartMS      int64     `json:"startMs"`
	EndMS        int64     `json:"endMs"`
	StartedAt    time.Time `json:"startedAt"`
	Language     string    `json:"language"`
	Text         string    `json:"text"`
	TextHash     string    `json:"textHash"`
	ConsentState string    `json:"consentState"`
}

// TranscriptSnapshot is a whole transcript at one Revision (it grows with
// every segment, correction and withdrawal). Complete is true once the
// session ended and no further segment can be added: recaps start from a
// complete transcript.
type TranscriptSnapshot struct {
	ID             string              `json:"id"`
	CallID         string              `json:"callId"`
	ConversationID string              `json:"conversationId"`
	OccurrenceID   string              `json:"occurrenceId"`
	RequestedBy    string              `json:"requestedBy"`
	State          string              `json:"state"`
	Complete       bool                `json:"complete"`
	Revision       int64               `json:"revision"`
	StartedAt      time.Time           `json:"startedAt"`
	EndedAt        *time.Time          `json:"endedAt"`
	ExpiresAt      *time.Time          `json:"expiresAt"`
	Segments       []TranscriptSegment `json:"segments"`
}

// Why a transcript source changed (T046's stale reasons).
const (
	transcriptCorrected = "source_corrected"
	transcriptDeleted   = "source_deleted"
	transcriptExpired   = "source_expired"
	transcriptWithdrawn = "consent_withdrawn"
)

// transcriptSourceChanged is the T046 hook (see above). Nil segmentIDs means
// the whole transcript. Until T046 is merged nothing derives from transcripts.
var transcriptSourceChanged = func(tx *gorm.DB, companyID, transcriptID string, segmentIDs []string, reason string) error {
	return nil
}

func transcriptTextHash(text string) string {
	sum := sha256.Sum256([]byte(text))
	return hex.EncodeToString(sum[:])
}

func transcriptSegment(session ConnectCaptionSession, row ConnectCaptionSegment) TranscriptSegment {
	out := TranscriptSegment{SegmentID: row.ID, Revision: row.Revision, Sequence: row.Sequence, SessionID: session.ID, CallID: session.CallID, OccurrenceID: session.OccurrenceID,
		SpeakerID: row.SpeakerID, StartMS: row.StartMS, EndMS: row.EndMS, StartedAt: session.StartedAt.Add(time.Duration(row.StartMS) * time.Millisecond),
		Language: row.Language, Text: row.Text, TextHash: row.TextHash, ConsentState: row.ConsentState}
	if row.ConsentState != transcriptConsentGranted {
		out.Text, out.TextHash, out.ConsentState = "", "", transcriptConsentWithdrawn
	}
	return out
}

func transcriptSnapshot(session ConnectCaptionSession) TranscriptSnapshot {
	return TranscriptSnapshot{ID: session.ID, CallID: session.CallID, ConversationID: session.ConversationID, OccurrenceID: session.OccurrenceID, RequestedBy: session.RequestedBy,
		State: session.State, Complete: transcriptComplete(session), Revision: session.Revision, StartedAt: session.StartedAt, EndedAt: session.EndedAt, ExpiresAt: session.ExpiresAt, Segments: []TranscriptSegment{}}
}

func fullTranscript(tx *gorm.DB, session ConnectCaptionSession) (TranscriptSnapshot, error) {
	var rows []ConnectCaptionSegment
	if e := tx.Where("company_id=? AND session_id=?", session.CompanyID, session.ID).Order("sequence").Find(&rows).Error; e != nil {
		return TranscriptSnapshot{}, e
	}
	out := transcriptSnapshot(session)
	for _, row := range rows {
		out.Segments = append(out.Segments, transcriptSegment(session, row))
	}
	return out, nil
}

func readTranscript(tx *gorm.DB, a *conversationScope, id string) (TranscriptSnapshot, error) {
	session, _, e := accessibleTranscript(tx, a, id)
	if e != nil {
		return TranscriptSnapshot{}, e
	}
	return fullTranscript(tx, session)
}

// transcriptStore implements T046's TranscriptSource over the stored
// transcripts.
type transcriptStore struct{}

func (transcriptStore) ForCall(tx *gorm.DB, a *conversationScope, callID string) ([]TranscriptSnapshot, error) {
	var rows []ConnectCaptionSession
	if e := tx.Where("company_id=? AND call_id=?", a.CompanyID, callID).Order("started_at DESC, id").Limit(50).Find(&rows).Error; e != nil {
		return nil, e
	}
	out, now := []TranscriptSnapshot{}, time.Now().UTC()
	for _, session := range rows {
		session, e := withTranscriptExpiry(tx, session)
		if e != nil {
			return nil, e
		}
		access, e := transcriptAccess(tx, a, session, now)
		if e != nil {
			return nil, e
		}
		if access != "" {
			out = append(out, transcriptSnapshot(session))
		}
	}
	return out, nil
}

func (transcriptStore) CanRead(tx *gorm.DB, a *conversationScope, transcriptID string) (bool, error) {
	_, _, e := accessibleTranscript(tx, a, transcriptID)
	var api *apiError
	if errors.As(e, &api) {
		return false, nil
	}
	return e == nil, e
}

func (transcriptStore) Current(tx *gorm.DB, companyID, transcriptID string) (TranscriptSnapshot, string, error) {
	var session ConnectCaptionSession
	if e := tx.Limit(1).Find(&session, "company_id=? AND id=?", companyID, transcriptID).Error; e != nil {
		return TranscriptSnapshot{}, "", e
	}
	session, e := withTranscriptExpiry(tx, session)
	if e != nil {
		return TranscriptSnapshot{}, "", e
	}
	switch {
	case session.ID == "" || session.State == captionDeleted:
		return TranscriptSnapshot{}, transcriptDeleted, nil
	case session.State == captionExpired || session.ExpiresAt != nil && !time.Now().Before(*session.ExpiresAt):
		return TranscriptSnapshot{}, transcriptExpired, nil
	}
	snapshot, e := fullTranscript(tx, session)
	return snapshot, "", e
}

// How a reader may see a transcript.
const (
	transcriptAccessParticipant = "participant"
	transcriptAccessAdmin       = "admin"
)

// transcriptAccess reports how the scope's user may read a transcript now,
// or "" (T044's recording reader rule). Participants (captionReaderSQL) need
// the room and read nothing from before their history window; an admin's
// access does not depend on the room. A person who withdrew consent loses
// the transcript, as they lose a recording.
func transcriptAccess(tx *gorm.DB, a *conversationScope, session ConnectCaptionSession, now time.Time) (string, error) {
	if a == nil || session.CompanyID != a.CompanyID || !in(session.State, captionActive, captionEnded) || session.ExpiresAt != nil && !now.Before(*session.ExpiresAt) {
		return "", nil
	}
	if session.ConversationID == a.Conversation.ID && session.HistorySequence >= a.HistoryFromSequence {
		filter, args := captionReaderSQL(a)
		var n int64
		if e := tx.Model(&ConnectCaptionSession{}).Where("id=?", session.ID).Where(filter, args...).Count(&n).Error; e != nil {
			return "", e
		}
		if n > 0 {
			return transcriptAccessParticipant, nil
		}
	}
	if captionAdminReader(a) {
		if ok, e := captionAdminRoom(tx, session); e != nil || !ok {
			return "", e
		}
		return transcriptAccessAdmin, nil
	}
	return "", nil
}

// withTranscriptExpiry replaces the stamped expiry of an ended transcript by
// ended_at plus the room's CURRENT recording retention (T051 policy, at most
// the stamp), so a policy change applies both ways at read time. Callers
// read sessions through it before transcriptAccess and every view. The
// T051 retention job (transcriptRetentionSource) deletes by the same rule
// unless a hold keeps the transcript; a hold grants no reading. Minutes of
// meetings never expire.
func withTranscriptExpiry(tx *gorm.DB, session ConnectCaptionSession) (ConnectCaptionSession, error) {
	if session.Purpose == captionPurposeMinutes {
		session.ExpiresAt = nil
		return session, nil
	}
	at, e := recordingClassExpiry(tx, session.CompanyID, session.ConversationID, session.EndedAt, session.ExpiresAt)
	session.ExpiresAt = at
	return session, e
}

// accessibleTranscript re-reads a transcript for a scope; any refusal is the
// uniform not found.
func accessibleTranscript(tx *gorm.DB, a *conversationScope, id string) (ConnectCaptionSession, string, error) {
	var session ConnectCaptionSession
	if a == nil || !clean(id, 80) {
		return session, "", missing()
	}
	if e := tx.Limit(1).Find(&session, "company_id=? AND id=?", a.CompanyID, id).Error; e != nil {
		return session, "", e
	}
	session, e := withTranscriptExpiry(tx, session)
	if e != nil {
		return session, "", e
	}
	access, e := transcriptAccess(tx, a, session, time.Now().UTC())
	if e == nil && (session.ID == "" || access == "") {
		e = missing()
	}
	return session, access, e
}

// auditTranscriptRead records a company admin's read of a transcript's text
// (a connect: audit row), whether they read it as an admin or for their own
// part in the call. It re-checks access, so it also fails with the uniform
// 404 for a reader who lost it. Without its row nothing may be shown.
//
// CONTRACT (T046 and every other reader of transcript text): call
// auditTranscriptRead(tx, scope, transcriptID) in a writing transaction
// BEFORE any transcript text (segments, quotes, a recap built from it) is
// shown or returned, and fail the request if it fails. CanRead and ForCall
// only answer whether; they never audit.
func auditTranscriptRead(tx *gorm.DB, a *conversationScope, transcriptID string) error {
	session, access, e := accessibleTranscript(tx, a, transcriptID)
	if e != nil || (access != transcriptAccessAdmin && !captionAdminReader(a)) {
		return e
	}
	as := "company_admin"
	if access != transcriptAccessAdmin {
		as = "company_admin_participant"
	}
	return captionAudit(tx, session, a.UserID, "connect_call_transcript_read", nil, map[string]any{"as": as, "conversationId": session.ConversationID})
}

// transcriptComplete: ended, and the capturing process has stored or dropped
// everything it still held (it releases its lease last).
func transcriptComplete(session ConnectCaptionSession) bool {
	return session.State == captionEnded && session.LeaseToken == "" && session.Pending == 0
}
