package platform

import (
	"context"
	"errors"
	"net/http"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
)

// T045.03 and T045.04: reading, correcting, deleting and expiring
// transcripts. The access rule is transcriptAccess (transcript_contract.go).

const transcriptPage = 200

type transcriptView struct {
	ID             string     `json:"id"`
	CallID         string     `json:"callId"`
	ConversationID string     `json:"conversationId"`
	OccurrenceID   string     `json:"occurrenceId"`
	State          string     `json:"state"`
	Complete       bool       `json:"complete"`
	Revision       int64      `json:"revision"`
	RequestedBy    string     `json:"requestedBy"`
	StartedAt      time.Time  `json:"startedAt"`
	EndedAt        *time.Time `json:"endedAt"`
	ExpiresAt      *time.Time `json:"expiresAt"`
	// Gaps counts utterances that were heard but could not be transcribed.
	Gaps      int64 `json:"gaps"`
	CanDelete bool  `json:"canDelete"`
	// Access is participant, or admin: this reader's reads are recorded.
	Access string `json:"access"`
	// Only in the company list, for rooms an admin may not know.
	RoomTitle    string `json:"roomTitle,omitempty"`
	MeetingTitle string `json:"meetingTitle,omitempty"`
}

func viewTranscript(session ConnectCaptionSession, viewer, access string) transcriptView {
	return transcriptView{ID: session.ID, CallID: session.CallID, ConversationID: session.ConversationID, OccurrenceID: session.OccurrenceID, State: session.State, Complete: transcriptComplete(session), Revision: session.Revision,
		RequestedBy: session.RequestedBy, StartedAt: session.StartedAt, EndedAt: session.EndedAt, ExpiresAt: session.ExpiresAt, Gaps: session.Gaps,
		CanDelete: access == transcriptAccessParticipant && session.RequestedBy == viewer && session.State == captionEnded, Access: access}
}

// transcriptListLimit bounds both lists; the access filter applies before it.
const transcriptListLimit = 50

// listTranscripts is GET /conversations/{id}/transcripts: the transcripts of
// the room the reader may see, newest first; ?occurrence= narrows to one
// meeting occurrence. A company admin sees all of them.
func (s *Server) listTranscripts(w http.ResponseWriter, r *http.Request) error {
	out := []transcriptView{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		q := tx.Where("company_id=? AND conversation_id=?", a.CompanyID, a.Conversation.ID)
		if occurrence := r.URL.Query().Get("occurrence"); occurrence != "" {
			q = q.Where("occurrence_id=?", occurrence)
		}
		if !captionAdminReader(a) || a.Conversation.Kind == "dm" {
			filter, args := captionReaderSQL(a)
			q = q.Where("history_sequence>=?", a.HistoryFromSequence).Where(filter, args...)
		}
		var e error
		out, e = transcriptViews(tx, a, q)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"transcripts": out})
}

// listCompanyTranscripts is GET /companies/{cid}/transcripts: every
// transcript of the company for its admins, also of rooms and calls they
// were not in. It names them; their text is read, and audited, one by one.
func (s *Server) listCompanyTranscripts(w http.ResponseWriter, r *http.Request) error {
	out := []transcriptView{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !captionAdminReader(a) {
			return denied()
		}
		var e error
		if out, e = transcriptViews(tx, a, tx.Where("company_id=?", a.CompanyID).Where(captionAdminRoomSQL)); e != nil {
			return e
		}
		for i := range out {
			titles := []string{}
			if e := tx.Model(&Conversation{}).Where("company_id=? AND id=?", a.CompanyID, out[i].ConversationID).Pluck("title", &titles).Error; e != nil {
				return e
			}
			if len(titles) > 0 {
				out[i].RoomTitle = titles[0]
			}
			titles = []string{}
			if e := tx.Model(&ConnectMeeting{}).Joins("JOIN connect_meeting_occurrences o ON o.company_id=connect_meetings.company_id AND o.meeting_id=connect_meetings.id").
				Where("o.company_id=? AND o.id=?", a.CompanyID, out[i].OccurrenceID).Limit(1).Pluck("connect_meetings.title", &titles).Error; e != nil {
				return e
			}
			if len(titles) > 0 {
				out[i].MeetingTitle = titles[0]
			}
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"transcripts": out})
}

func transcriptViews(tx *gorm.DB, a *conversationScope, q *gorm.DB) ([]transcriptView, error) {
	now := time.Now().UTC()
	var rows []ConnectCaptionSession
	if e := q.Where("state=? AND expires_at>?", captionEnded, now).Order("started_at DESC, id").Limit(transcriptListLimit).Find(&rows).Error; e != nil {
		return nil, e
	}
	out := []transcriptView{}
	for _, session := range rows {
		access, e := transcriptAccess(tx, a, session, now)
		if e != nil {
			return nil, e
		}
		if access != "" {
			out = append(out, viewTranscript(session, a.UserID, access))
		}
	}
	return out, nil
}

// transcriptRoomScope resolves the room of /transcripts/{tid} routes so the
// shared room boundary authorizes them (uniform 404 for an unknown id).
func (s *Server) transcriptRoomScope(r *http.Request) (string, error) {
	id := r.PathValue("tid")
	if !clean(id, 80) {
		return "", missing()
	}
	var session ConnectCaptionSession
	if e := s.db.WithContext(r.Context()).Limit(1).Find(&session, "company_id=? AND id=?", r.PathValue("cid"), id).Error; e != nil {
		return "", e
	}
	if session.ID == "" {
		return "", missing()
	}
	r.SetPathValue("id", session.ConversationID)
	return id, nil
}

type transcriptLine struct {
	TranscriptSegment
	SpeakerName string `json:"speakerName"`
	// A corrected line shows who changed it last and what the engine heard.
	OriginalText string `json:"originalText,omitempty"`
	EditedBy     string `json:"editedBy,omitempty"`
	EditedByName string `json:"editedByName,omitempty"`
	CanCorrect   bool   `json:"canCorrect"`
}

// withTranscriptRead runs fn with the reader's scope of the transcript's
// room or, for a company admin without access to that room, with their
// company scope. Everyone else gets the room's own refusal.
func (s *Server) withTranscriptRead(r *http.Request, fn func(*gorm.DB, *conversationScope) error) error {
	e := s.withCommunicationRead(r, fn)
	var refused *apiError
	if !errors.As(e, &refused) || refused.Status != 403 && refused.Status != 404 {
		return e
	}
	room := r.PathValue("id")
	r.SetPathValue("id", "")
	defer r.SetPathValue("id", room)
	return s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !captionAdminReader(a) {
			return refused
		}
		return fn(tx, a)
	})
}

func mayCorrect(a *conversationScope, session ConnectCaptionSession, row ConnectCaptionSegment) bool {
	return a.canParticipate() && (row.SpeakerID == a.UserID || session.RequestedBy == a.UserID)
}

// getTranscript is GET /transcripts/{tid}?after=: one page of the transcript
// in stored order, re-authorized on every page. next is the next page's
// after, or 0 on the last page.
func (s *Server) getTranscript(w http.ResponseWriter, r *http.Request) error {
	id, e := s.transcriptRoomScope(r)
	if e != nil {
		return e
	}
	after, e := sequenceParameter(r)
	if e != nil {
		return e
	}
	var view transcriptView
	var scope *conversationScope
	lines := []transcriptLine{}
	next := int64(0)
	e = s.withTranscriptRead(r, func(tx *gorm.DB, a *conversationScope) error {
		session, access, e := accessibleTranscript(tx, a, id)
		if e != nil {
			return e
		}
		view, scope = viewTranscript(session, a.UserID, access), a
		var rows []ConnectCaptionSegment
		if e := tx.Where("company_id=? AND session_id=? AND sequence>?", a.CompanyID, session.ID, after).Order("sequence").Limit(transcriptPage + 1).Find(&rows).Error; e != nil {
			return e
		}
		if len(rows) > transcriptPage {
			rows = rows[:transcriptPage]
			next = rows[transcriptPage-1].Sequence
		}
		if e := a.loadCompanyDirectory(tx); e != nil {
			return e
		}
		corrected := []string{}
		for _, row := range rows {
			if row.Revision > 1 && row.ConsentState == transcriptConsentGranted {
				corrected = append(corrected, row.ID)
			}
		}
		history := map[string][]ConnectCaptionRevision{}
		if len(corrected) > 0 {
			var revisions []ConnectCaptionRevision
			if e := tx.Where("company_id=? AND segment_id IN ?", a.CompanyID, corrected).Order("segment_id,revision").Find(&revisions).Error; e != nil {
				return e
			}
			for _, rev := range revisions {
				history[rev.SegmentID] = append(history[rev.SegmentID], rev)
			}
		}
		for _, row := range rows {
			line := transcriptLine{TranscriptSegment: transcriptSegment(session, row), SpeakerName: a.companyUsers[row.SpeakerID].Name, CanCorrect: access == transcriptAccessParticipant && row.ConsentState == transcriptConsentGranted && mayCorrect(a, session, row)}
			if revisions := history[row.ID]; len(revisions) > 1 {
				last := revisions[len(revisions)-1]
				line.OriginalText, line.EditedBy, line.EditedByName = revisions[0].Text, last.EditorID, a.companyUsers[last.EditorID].Name
			}
			lines = append(lines, line)
		}
		return nil
	})
	if e != nil {
		return e
	}
	// An admin's read is recorded (every page) before any text is sent; the
	// read above ran in a read-only snapshot.
	if e := s.db.WithContext(r.Context()).Transaction(func(tx *gorm.DB) error { return auditTranscriptRead(tx, scope, id) }); e != nil {
		return e
	}
	w.Header().Set("Cache-Control", "private, no-store")
	return respond(w, 200, map[string]any{"transcript": view, "segments": lines, "next": next})
}

// correctTranscript is POST /transcripts/{tid}/segments/{seg}/corrections:
// the speaker or the host replaces a segment's text. The previous text stays
// as a revision; the audit row names the editor and the hashes, never text.
func (s *Server) correctTranscript(w http.ResponseWriter, r *http.Request) error {
	id, e := s.transcriptRoomScope(r)
	if e != nil {
		return e
	}
	var input struct {
		Revision int64  `json:"revision"`
		Text     string `json:"text"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	text := captionText(input.Text)
	if text == "" || utf8.RuneCountInString(text) > captionTextLimit {
		return invalid("Write the corrected text (at most 2000 characters).")
	}
	var out TranscriptSegment
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		session, access, e := accessibleTranscript(tx, a, id)
		if e != nil {
			return e
		}
		if access != transcriptAccessParticipant {
			return denied() // an admin's access is for reading only
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&session, "id=?", session.ID).Error; e != nil {
			return e
		}
		var row ConnectCaptionSegment
		if e := lockCommunicationRow(tx, "UPDATE").Limit(1).Find(&row, "company_id=? AND session_id=? AND id=?", a.CompanyID, session.ID, r.PathValue("seg")).Error; e != nil {
			return e
		}
		if row.ID == "" {
			return missing()
		}
		if !mayCorrect(a, session, row) {
			return denied()
		}
		if row.ConsentState != transcriptConsentGranted {
			return &apiError{409, "consent_withdrawn", "This person withdrew their consent, so the text is withheld.", nil}
		}
		if row.Revision != input.Revision {
			return conflict()
		}
		if row.Text == text {
			out = transcriptSegment(session, row)
			return nil
		}
		now := time.Now().UTC()
		before := map[string]any{"revision": row.Revision, "textHash": row.TextHash}
		row.Revision++
		row.Text, row.TextHash, row.UpdatedAt = text, transcriptTextHash(text), now
		if e := tx.Save(&row).Error; e != nil {
			return e
		}
		if e := tx.Create(&ConnectCaptionRevision{SegmentID: row.ID, Revision: row.Revision, CompanyID: a.CompanyID, Source: "correction", EditorID: a.UserID, Text: text, TextHash: row.TextHash, CreatedAt: now}).Error; e != nil {
			return e
		}
		if e := bumpTranscript(tx, &session, now); e != nil {
			return e
		}
		if e := captionAudit(tx, session, a.UserID, "connect_call_caption_corrected", before, map[string]any{"segmentId": row.ID, "speakerId": row.SpeakerID, "revision": row.Revision, "textHash": row.TextHash}); e != nil {
			return e
		}
		if e := transcriptSourceChanged(tx, a.CompanyID, session.ID, []string{row.ID}, transcriptCorrected); e != nil {
			return e
		}
		out = transcriptSegment(session, row)
		return appendCommunicationEventWithCall(tx, a, eventCallCaptionsChanged, "", 0, session.CallID)
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"segment": out})
}

// closeTranscript deletes every stored text of an ended session and gives it
// its terminal state. The session row and the consent ledger stay: they hold
// no speech. Clearing the lease keeps a late transcription from storing.
func closeTranscript(tx *gorm.DB, session *ConnectCaptionSession, to, reason, actor string, now time.Time) error {
	segments := tx.Model(&ConnectCaptionSegment{}).Select("id").Where("company_id=? AND session_id=?", session.CompanyID, session.ID)
	if e := tx.Where("company_id=? AND segment_id IN (?)", session.CompanyID, segments).Delete(&ConnectCaptionRevision{}).Error; e != nil {
		return e
	}
	if e := tx.Where("company_id=? AND session_id=?", session.CompanyID, session.ID).Delete(&ConnectCaptionSegment{}).Error; e != nil {
		return e
	}
	from := session.State
	session.State, session.Reason, session.UpdatedAt, session.LeaseToken, session.LeaseUntil = to, reason, now, "", nil
	session.Version++
	session.Revision++
	if e := tx.Save(session).Error; e != nil {
		return e
	}
	why := transcriptDeleted
	if to == captionExpired {
		why = transcriptExpired
	}
	if e := transcriptSourceChanged(tx, session.CompanyID, session.ID, nil, why); e != nil {
		return e
	}
	return captionAudit(tx, *session, actor, "connect_call_transcript_deleted", map[string]any{"state": from}, map[string]any{"state": to, "reason": reason})
}

// deleteTranscript lets the host remove a transcript before its retention
// ends.
func (s *Server) deleteTranscript(w http.ResponseWriter, r *http.Request) error {
	id, e := s.transcriptRoomScope(r)
	if e != nil {
		return e
	}
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		session, access, e := accessibleTranscript(tx, a, id)
		if e != nil {
			return e
		}
		if access != transcriptAccessParticipant {
			return denied() // an admin's access is for reading only
		}
		if session.RequestedBy != a.UserID {
			return denied()
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&session, "id=?", session.ID).Error; e != nil {
			return e
		}
		if session.State != captionEnded {
			return &apiError{409, "captions_active", "Turn off captions before you delete the transcript.", nil}
		}
		if e := closeTranscript(tx, &session, captionDeleted, "host_deleted", a.UserID, time.Now().UTC()); e != nil {
			return e
		}
		return appendCommunicationEventWithCall(tx, a, eventCallCaptionsChanged, "", 0, session.CallID)
	})
	if e != nil {
		return e
	}
	s.captions.finish(id, false)
	return respond(w, 200, map[string]any{"ok": true})
}

// RunCaptionRetention deletes the text of transcripts whose retention ended
// (T045.04), with an audit row each. It runs in the media cleanup job next
// to the recording retention.
// T051 MARKER: this job moves into T051's retention registry as one
// registered policy next to RunRecordingRetention (the recording retention,
// 90 days, captionRetentionDays). Retention holds are NOT built: every
// transcript expires with its retention whatever hold may be needed; holds
// are deferred to T051. Not built here.
func (s *Server) RunCaptionRetention(ctx context.Context, now time.Time) (int, error) {
	now = now.UTC()
	var rows []ConnectCaptionSession
	if e := s.db.WithContext(ctx).Where("state=? AND expires_at<=?", captionEnded, now).Order("expires_at,id").Limit(100).Find(&rows).Error; e != nil {
		return 0, e
	}
	count := 0
	var failures []error
	for _, row := range rows {
		if ctx.Err() != nil {
			break
		}
		expired := false
		item, cancel := context.WithTimeout(context.WithoutCancel(ctx), communicationJobItemDeadline)
		e := s.withCaptionsLocked(item, row.ID, func(tx *gorm.DB, scope *conversationScope, _ CommunicationCall, session *ConnectCaptionSession) error {
			if session.State != captionEnded || session.ExpiresAt == nil || session.ExpiresAt.After(now) {
				return nil
			}
			expired = true
			if e := closeTranscript(tx, session, captionExpired, "retention", "", now); e != nil {
				return e
			}
			return appendCommunicationEventWithCall(tx, scope, eventCallCaptionsChanged, "", 0, session.CallID)
		})
		cancel()
		if e != nil {
			failures = append(failures, e)
		} else if expired {
			count++
		}
	}
	return count, errors.Join(failures...)
}
