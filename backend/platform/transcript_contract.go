package platform

import (
	"crypto/sha256"
	"encoding/hex"
	"time"
)

// The T045 transcript types T046 reads. c2/t045 owns this file: its version
// declares the same constants, types and hash, plus readTranscript and the
// viewer rule. At the merge take T045's file whole; nothing here is extra.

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

// TranscriptSnapshot is a whole transcript at one Revision. Complete is true
// once no further segment can be added: recaps start from a complete one.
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

// TranscriptRef pins one exact source text.
type TranscriptRef struct {
	SegmentID string `json:"segmentId"`
	Revision  int64  `json:"revision"`
	TextHash  string `json:"textHash"`
}

func transcriptTextHash(text string) string {
	sum := sha256.Sum256([]byte(text))
	return hex.EncodeToString(sum[:])
}
