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
//     room row lock, by every writer that corrects, withdraws, deletes or
//     expires text. T046 hooks markMeetingRecapsStale there. (Appending a
//     caption does not call it, and does not lock the room: it changes no
//     existing segment, and only until the transcript is Complete.)
//
// Stability: SegmentID and Sequence never change. Revision starts at 1 and
// grows by one per correction. TextHash is transcriptTextHash(Text). A
// withdrawn segment stays in the list with ConsentState "withdrawn", an
// empty Text and an empty TextHash, so its text can never be used again.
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
	session, e := readableTranscript(tx, a, id)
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
	if e := tx.Where("company_id=? AND conversation_id=? AND call_id=?", a.CompanyID, a.Conversation.ID, callID).Order("started_at DESC, id").Limit(50).Find(&rows).Error; e != nil {
		return nil, e
	}
	out, now := []TranscriptSnapshot{}, time.Now().UTC()
	for _, session := range rows {
		allowed, e := transcriptViewer(tx, a, session, now)
		if e != nil {
			return nil, e
		}
		if allowed {
			out = append(out, transcriptSnapshot(session))
		}
	}
	return out, nil
}

func (transcriptStore) CanRead(tx *gorm.DB, a *conversationScope, transcriptID string) (bool, error) {
	_, e := readableTranscript(tx, a, transcriptID)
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
	switch {
	case session.ID == "" || session.State == captionDeleted:
		return TranscriptSnapshot{}, transcriptDeleted, nil
	case session.State == captionExpired || session.ExpiresAt != nil && !time.Now().Before(*session.ExpiresAt):
		return TranscriptSnapshot{}, transcriptExpired, nil
	}
	snapshot, e := fullTranscript(tx, session)
	return snapshot, "", e
}

// readableTranscript re-reads a transcript in the authorized room and
// applies the viewer rule; any refusal is the uniform not found.
func readableTranscript(tx *gorm.DB, a *conversationScope, id string) (ConnectCaptionSession, error) {
	var session ConnectCaptionSession
	if a == nil || !clean(id, 80) {
		return session, missing()
	}
	if e := tx.First(&session, "company_id=? AND conversation_id=? AND id=?", a.CompanyID, a.Conversation.ID, id).Error; e == gorm.ErrRecordNotFound {
		return session, missing()
	} else if e != nil {
		return session, e
	}
	allowed, e := transcriptViewer(tx, a, session, time.Now().UTC())
	if e != nil {
		return session, e
	}
	if !allowed {
		return session, missing()
	}
	return session, nil
}

// transcriptViewer is the recording viewer rule of T044 applied to
// transcripts: the host, or a person who consented and really was in the
// call, within the reader's room history window and the retention. A person
// who withdrew consent loses the transcript.
func transcriptViewer(tx *gorm.DB, a *conversationScope, session ConnectCaptionSession, now time.Time) (bool, error) {
	if session.CompanyID != a.CompanyID || session.ConversationID != a.Conversation.ID || session.HistorySequence < a.HistoryFromSequence ||
		!in(session.State, captionActive, captionEnded) || session.ExpiresAt != nil && !now.Before(*session.ExpiresAt) {
		return false, nil
	}
	if session.RequestedBy == a.UserID {
		return true, nil
	}
	var consent ConnectCaptionConsent
	if e := tx.First(&consent, "session_id=? AND user_id=?", session.ID, a.UserID).Error; e == gorm.ErrRecordNotFound {
		return false, nil
	} else if e != nil {
		return false, e
	}
	if consent.Decision != transcriptConsentGranted {
		return false, nil
	}
	var joined int64
	e := tx.Model(&CommunicationCallGrant{}).Where("company_id=? AND call_id=? AND user_id=? AND joined_at IS NOT NULL", a.CompanyID, session.CallID, a.UserID).Count(&joined).Error
	return joined > 0, e
}

// transcriptComplete: ended, and the capturing process has stored or dropped
// everything it still held (it releases its lease last).
func transcriptComplete(session ConnectCaptionSession) bool {
	return session.State == captionEnded && session.LeaseToken == ""
}
