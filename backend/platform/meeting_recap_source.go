package platform

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
)

// T046.01: the transcript seam and the exact source selection of a recap.

// recapSelectionKind is the intelligence source kind of a recap selection.
const recapSelectionKind = "meeting_recap_selection"

// Why a recap went stale. The client shows one sentence per reason.
const (
	recapSourceCorrected  = "source_corrected"
	recapSourceDeleted    = "source_deleted"
	recapSourceExpired    = "source_expired"
	recapConsentWithdrawn = "consent_withdrawn"
	recapAccessChanged    = "access_changed"
	recapDraftExpired     = "draft_expired"
)

// TranscriptSource is how recaps reach the transcript store of T045. T046
// uses T045's types (transcript_contract.go) and never reads its tables.
//
//   - All methods read through the given transaction. The caller holds the
//     room row FOR UPDATE, as every transcript writer does, so a correction,
//     deletion, expiry or withdrawal cannot interleave with an approval or a
//     publication.
//   - ForCall lists the call's transcripts that the scope's user may read,
//     newest first, without segments.
//   - CanRead applies T045's viewer rule (transcriptViewer) to the scope's
//     user, company admins included. Any refusal, also for an unknown ID, is
//     false.
//   - Participants is the audit signal: the people who may read the transcript
//     for their own part in the call (who started it, or consented and was
//     there), and the room sequence it belongs to. Anyone else who can read
//     it reads as a company admin, and T046 records every such read. It does
//     not check room access; T046 does, for all of them at once.
//   - For a company admin, also one who is not in the room, T046 passes a
//     scope of the call's room with the whole history and the company role.
//   - Current is the stored transcript whoever asks, so a lost reader is never
//     mistaken for a lost source. reason is source_deleted or source_expired
//     when the transcript is gone, and "" otherwise. Withdrawn segments stay
//     listed with consent "withdrawn" and no text.
//   - AuditRead is T045's auditTranscriptRead: it re-checks the reader rule
//     for the scope (uniform 404) and records a company admin's read, also
//     one who took part. It runs in the request's writing transaction before
//     any transcript text, or text made from it, is returned (liveRecap,
//     recapSources).
//   - A writer that corrects, deletes, expires or withdraws segments calls the
//     hook of recapTranscriptHook in the same transaction, after its change.
//     Every use re-checks the source anyway, so a missed call delays the scrub
//     but never lets a stale recap through.
type TranscriptSource interface {
	ForCall(tx *gorm.DB, a *conversationScope, callID string) ([]TranscriptSnapshot, error)
	CanRead(tx *gorm.DB, a *conversationScope, transcriptID string) (bool, error)
	Participants(tx *gorm.DB, companyID, transcriptID string) (userIDs []string, historySequence int64, e error)
	Current(tx *gorm.DB, companyID, transcriptID string) (snapshot TranscriptSnapshot, reason string, e error)
	AuditRead(tx *gorm.DB, a *conversationScope, transcriptID string) error
}

// TranscriptRef pins one exact source text.
type TranscriptRef struct {
	SegmentID string `json:"segmentId"`
	Revision  int64  `json:"revision"`
	TextHash  string `json:"textHash"`
}

// recapSegment is a selected segment with the speaker's directory name, which
// is for display only and never part of a hash.
type recapSegment struct {
	TranscriptSegment
	SpeakerName string
}

func recapError(status int, code, message string) error {
	return &apiError{Status: status, Code: code, Message: message}
}
func transcriptUnavailable() error {
	return recapError(503, "transcript_unavailable", "Meeting transcripts are not available on this server.")
}

// transcriptSegmentProblem says why a segment cannot be used now ("" if it can).
func transcriptSegmentProblem(seg TranscriptSegment) string {
	switch {
	case seg.ConsentState != transcriptConsentGranted:
		return recapConsentWithdrawn
	case seg.Text == "" || seg.TextHash != transcriptTextHash(seg.Text):
		// A store whose hash does not match its text proves nothing.
		return recapSourceCorrected
	}
	return ""
}

// currentTranscript loads a transcript whoever asks. reason is "" only while
// it exists, belongs to this call and is within its retention.
func (s *Server) currentTranscript(tx *gorm.DB, companyID, callID, transcriptID string) (TranscriptSnapshot, string, error) {
	return currentTranscript(tx, s.opts.Transcripts, companyID, callID, transcriptID)
}
func currentTranscript(tx *gorm.DB, source TranscriptSource, companyID, callID, transcriptID string) (TranscriptSnapshot, string, error) {
	if source == nil {
		return TranscriptSnapshot{}, "", transcriptUnavailable()
	}
	snapshot, reason, e := source.Current(tx, companyID, transcriptID)
	if e != nil || reason != "" {
		return snapshot, reason, e
	}
	if snapshot.ID != transcriptID || snapshot.CallID != callID {
		return snapshot, recapSourceDeleted, nil
	}
	if snapshot.ExpiresAt != nil && !snapshot.ExpiresAt.After(time.Now()) {
		return snapshot, recapSourceExpired, nil
	}
	return snapshot, "", nil
}

func withSpeakerNames(tx *gorm.DB, segments []TranscriptSegment) ([]recapSegment, error) {
	ids := []string{}
	for _, seg := range segments {
		if !containsString(ids, seg.SpeakerID) {
			ids = append(ids, seg.SpeakerID)
		}
	}
	var users []User
	if e := tx.Select("id", "name").Where("id IN ?", ids).Find(&users).Error; e != nil {
		return nil, e
	}
	names := map[string]string{}
	for _, u := range users {
		names[u.ID] = u.Name
	}
	out := make([]recapSegment, len(segments))
	for i, seg := range segments {
		out[i] = recapSegment{seg, names[seg.SpeakerID]}
	}
	return out, nil
}

// recapSegments loads a recap's stored selection and compares every segment
// with the transcript now. reason is "" only when each one is unchanged,
// unexpired and consented; the segments then come back in stored order.
func (s *Server) recapSegments(tx *gorm.DB, recap ConnectMeetingRecap) ([]recapSegment, TranscriptSnapshot, string, error) {
	return recapSegments(tx, s.opts.Transcripts, recap)
}
func recapSegments(tx *gorm.DB, source TranscriptSource, recap ConnectMeetingRecap) (segments []recapSegment, snapshot TranscriptSnapshot, reason string, e error) {
	snapshot, reason, e = currentTranscript(tx, source, recap.CompanyID, recap.CallID, recap.TranscriptID)
	if e != nil || reason != "" {
		return nil, snapshot, reason, e
	}
	var refs []ConnectMeetingRecapSource
	if e := tx.Where("company_id=? AND recap_id=?", recap.CompanyID, recap.ID).Order("position").Find(&refs).Error; e != nil {
		return nil, snapshot, "", e
	}
	byID := map[string]TranscriptSegment{}
	for _, seg := range snapshot.Segments {
		byID[seg.SegmentID] = seg
	}
	if len(refs) == 0 {
		return nil, snapshot, recapSourceDeleted, nil
	}
	chosen := []TranscriptSegment{}
	for _, ref := range refs {
		seg, ok := byID[ref.SegmentID]
		if !ok {
			return nil, snapshot, recapSourceDeleted, nil
		}
		if problem := transcriptSegmentProblem(seg); problem != "" {
			return nil, snapshot, problem, nil
		}
		if seg.Revision != ref.SegmentRevision || seg.TextHash != ref.TextHash || seg.SpeakerID != ref.SpeakerID || seg.StartMS != ref.StartMS || seg.EndMS != ref.EndMS || snapshot.OccurrenceID != recap.OccurrenceID {
			return nil, snapshot, recapSourceCorrected, nil
		}
		chosen = append(chosen, seg)
	}
	segments, e = withSpeakerNames(tx, chosen)
	return segments, snapshot, "", e
}

// recapSegmentSetHash binds the exact selection: which call, occurrence and
// transcript, and each segment's revision, text hash, speaker and times.
func recapSegmentSetHash(companyID, callID, occurrenceID, transcriptID string, segments []recapSegment) (string, error) {
	parts := []any{}
	for _, seg := range segments {
		parts = append(parts, []any{seg.SegmentID, seg.Revision, seg.TextHash, seg.SpeakerID, seg.StartMS, seg.EndMS})
	}
	return intelligenceHash([]any{"meeting-recap-sources-v1", companyID, callID, occurrenceID, transcriptID, parts})
}

// captureRecapSelection binds a recap's selection as one intelligence source,
// so the runtime's lease, fence, gate and scrub rules all apply to it.
func (s *Server) captureRecapSelection(tx *gorm.DB, a *access, r IntelligenceSourceRequest, b BoundIntelligenceSource) (BoundIntelligenceSource, error) {
	if r.ParentID == "" || r.ConversationID == "" || s.opts.Transcripts == nil {
		return b, missing()
	}
	var call CommunicationCall
	if e := lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND conversation_id=? AND id=?", a.Company.ID, r.ConversationID, r.ParentID).Error; e != nil {
		return b, missing()
	}
	var recap ConnectMeetingRecap
	if e := tx.First(&recap, "company_id=? AND call_id=? AND id=? AND created_by=? AND state IN ?", a.Company.ID, call.ID, r.ID, a.User.ID, []string{recapStateDraft, recapStateApproved}).Error; e != nil {
		return b, missing()
	}
	scope, e := conversationAccess(tx, a.User.ID, a.Company.ID, call.ConversationID)
	if e != nil {
		return b, e
	}
	// A company admin's right to read is not a right to make a recap.
	people, e := s.recapPeople(tx, a, &recapScope{call: call, room: scope}, recap.TranscriptID, recap.HistorySequence)
	if e != nil {
		return b, e
	}
	if !people[a.User.ID] {
		return b, missing()
	}
	segments, snapshot, reason, e := s.recapSegments(tx, recap)
	if e != nil {
		return b, e
	}
	if reason != "" {
		return b, missing()
	}
	b.PolicyVersion, b.MemberEpoch, b.HistoryFromSequence = scope.Version, scope.Epoch, scope.HistoryFromSequence
	b.Sequence = recap.HistorySequence
	b.BindingMode = "exact_segments"
	b.Label = "Selected meeting transcript"
	if snapshot.ExpiresAt != nil {
		b.ExpiresAt = *snapshot.ExpiresAt
	}
	text := strings.Builder{}
	for _, seg := range segments {
		text.WriteString(seg.Text + "\n")
		b.Roots = append(b.Roots, IntelligenceRoot{Kind: "transcript_segment", ID: seg.SegmentID, ParentID: recap.TranscriptID, Hash: seg.TextHash})
	}
	b.Text = text.String()
	b.Value = segments
	b.ContentHash, e = recapSegmentSetHash(a.Company.ID, call.ID, recap.OccurrenceID, recap.TranscriptID, segments)
	return b, e
}

// recapCitationKeys are the short keys the model sees ("t1", "t2", …), in the
// stored order. The model never sees a segment, person or company ID.
func recapCitationKey(position int) string { return "t" + strconv.Itoa(position) }

// recapKeyPosition is the position behind a key of recapCitationKey.
func recapKeyPosition(key string) int {
	n, _ := strconv.Atoi(strings.TrimPrefix(key, "t"))
	return n
}

func recapTimestamp(ms int64) string {
	total := ms / 1000
	pad := func(n int64) string {
		if n < 10 {
			return "0" + strconv.FormatInt(n, 10)
		}
		return strconv.FormatInt(n, 10)
	}
	return pad(total/3600) + ":" + pad(total/60%60) + ":" + pad(total%60)
}

// markRecapStale ends a recap: no derived text is kept and nothing more can
// be approved or published from it. Tasks already created are work records
// and stay; the item keeps only its link to the task. When the source was
// deleted or expired, or consent withdrawn, unedited tasks also lose the
// recap's text (scrubRecapTasks); a correction leaves them as they are.
func markRecapStale(tx *gorm.DB, recap *ConnectMeetingRecap, state, reason, actor string) error {
	if state == recapStateStale && reason == recapSourceExpired {
		held, e := recapTranscriptHeld(tx, *recap)
		if e != nil {
			return e
		}
		if held {
			return errRecapHeld
		}
	}
	now := time.Now().UTC()
	updated := tx.Model(&ConnectMeetingRecap{}).Where("company_id=? AND id=? AND state IN ?", recap.CompanyID, recap.ID, []string{recapStateDraft, recapStateApproved}).
		Updates(map[string]any{"state": state, "stale_reason": reason, "summary": "[]", "updated_at": now, "checked_at": now})
	if updated.Error != nil || updated.RowsAffected == 0 {
		return updated.Error
	}
	if state == recapStateStale && in(reason, recapSourceDeleted, recapSourceExpired, recapConsentWithdrawn) {
		if e := scrubRecapTasks(tx, *recap, reason, now); e != nil {
			return e
		}
	}
	if e := tx.Model(&ConnectMeetingRecapItem{}).Where("company_id=? AND recap_id=?", recap.CompanyID, recap.ID).Updates(map[string]any{"title": "", "description": "", "task_text_hash": ""}).Error; e != nil {
		return e
	}
	if recap.JobID != nil {
		code := "source_changed"
		if state == recapStateDiscarded {
			code = "cancelled"
		}
		if e := tx.Model(&IntelligenceJob{}).Where("id=? AND state IN ?", *recap.JobID, []string{"queued", "running", "retry_wait", "ready"}).
			Updates(map[string]any{"state": "invalidated", "reason_code": code, "result_json": "", "lease_token": "", "cancellation_version": gorm.Expr("cancellation_version+1"), "updated_at": now}).Error; e != nil {
			return e
		}
	}
	before := map[string]any{"state": recap.State}
	recap.State, recap.StaleReason, recap.Summary = state, reason, []recapLine{}
	action := "meeting_recap_stale"
	if state == recapStateDiscarded {
		action = "meeting_recap_discarded"
	}
	return connectAudit(tx, recap.CompanyID, actor, "meeting_recap:"+recap.ID, action, before, map[string]any{"state": state, "reason": reason, "callId": recap.CallID})
}

// errRecapHeld: the transcript is past its retention but an audited hold
// keeps it (T051), so the recap is kept too, unchanged, and nobody reads it
// (the uniform 404), exactly like the held transcript. Release lets the
// registry purge the transcript, whose hook then ends the recap.
var errRecapHeld = errors.New("meeting recap kept by a retention hold")

// recapTranscriptHeld: an active hold keeps the recap's transcript. The
// transcripts source is held by holds on transcripts and on recordings
// (HeldWith), or on everything; a recap is derived from that text and
// follows it, so the same holds keep it. Meeting chat holds do not: a recap
// holds no chat.
func recapTranscriptHeld(tx *gorm.DB, recap ConnectMeetingRecap) (bool, error) {
	var n int64
	e := tx.Model(&ConnectRetentionHold{}).Where("company_id=? AND released_at IS NULL AND (conversation_id='' OR conversation_id=?) AND (kind='' OR kind IN ?) AND (item_id='' OR item_id=?)",
		recap.CompanyID, recap.ConversationID, []string{transcriptRetentionSource().Kind, transcriptRetentionSource().HeldWith}, recap.TranscriptID).Count(&n).Error
	return n > 0, e
}

// recapTranscriptHook is what the transcript store (T045) calls in the
// transaction that corrects, deletes, expires or withdraws segments, after
// the change and holding the room row lock. Nil segmentIDs means every recap
// made from the transcript. reason is one of source_corrected,
// source_deleted, source_expired and consent_withdrawn.
func recapTranscriptHook(source TranscriptSource) func(tx *gorm.DB, companyID, transcriptID string, segmentIDs []string, reason string) error {
	return func(tx *gorm.DB, companyID, transcriptID string, segmentIDs []string, reason string) error {
		return markMeetingRecapsStale(tx, source, companyID, transcriptID, segmentIDs, reason)
	}
}

// markMeetingRecapsStale ends the recaps made from the named segments. What a
// person said before withdrawing consent stays usable (product owner,
// 2026-12-17), and the store names all their segments, so on a withdrawal only
// a recap whose own selection really changed ends.
func markMeetingRecapsStale(tx *gorm.DB, source TranscriptSource, companyID, transcriptID string, segmentIDs []string, reason string) error {
	if !in(reason, recapSourceCorrected, recapSourceDeleted, recapSourceExpired, recapConsentWithdrawn) {
		return errors.New("unknown meeting recap stale reason")
	}
	q := tx.Where("company_id=? AND transcript_id=? AND state IN ?", companyID, transcriptID, []string{recapStateDraft, recapStateApproved})
	if segmentIDs != nil {
		q = q.Where("id IN (?)", tx.Model(&ConnectMeetingRecapSource{}).Select("recap_id").Where("company_id=? AND segment_id IN ?", companyID, segmentIDs))
	}
	var recaps []ConnectMeetingRecap
	if e := q.Order("id").Find(&recaps).Error; e != nil {
		return e
	}
	for i := range recaps {
		found := reason
		if reason == recapSourceCorrected && recaps[i].Origin == recapOriginAuto {
			// The minutes of a meeting outlive a corrected word.
			if kept, e := repinMinutes(tx, source, &recaps[i]); e != nil {
				return e
			} else if kept {
				continue
			}
		}
		if reason == recapConsentWithdrawn {
			var e error
			if _, _, found, e = recapSegments(tx, source, recaps[i]); e != nil {
				return e
			}
			if found == "" {
				continue
			}
		}
		if e := markRecapStale(tx, &recaps[i], recapStateStale, found, ""); e != nil && !errors.Is(e, errRecapHeld) {
			return e
		}
	}
	return nil
}

// RunMeetingRecapMaintenance re-checks the recaps that were checked longest
// ago, so derived text does not outlive its transcript when nobody opens it.
// Each recap has its own transaction and deadline. One that cannot be checked
// is reported and goes to the back of the queue, so it never holds up the
// others; it keeps its state until a check succeeds.
func (s *Server) RunMeetingRecapMaintenance(ctx context.Context, limit int) (int, error) {
	if s.opts.Transcripts == nil {
		return 0, nil
	}
	if limit < 1 || limit > 100 {
		limit = 100
	}
	var rows []ConnectMeetingRecap
	if e := s.db.WithContext(ctx).Where("state IN ?", []string{recapStateDraft, recapStateApproved}).Order("checked_at, id").Limit(limit).Find(&rows).Error; e != nil {
		return 0, e
	}
	stale := 0
	var failures []error
	for _, row := range rows {
		if ctx.Err() != nil {
			break
		}
		item, cancel := context.WithTimeout(ctx, communicationJobItemDeadline)
		ended := false
		e := s.db.WithContext(item).Transaction(func(tx *gorm.DB) error {
			if e := lockCompanyReference(tx, row.CompanyID); e != nil {
				return e
			}
			if e := lockRecapCall(tx, row.CompanyID, row.ConversationID, row.CallID); e != nil {
				return e
			}
			var recap ConnectMeetingRecap
			if e := lockCommunicationRow(tx, "UPDATE").First(&recap, "company_id=? AND id=?", row.CompanyID, row.ID).Error; e != nil {
				return e
			}
			if !in(recap.State, recapStateDraft, recapStateApproved) {
				return nil
			}
			_, _, reason, e := s.recapSegments(tx, recap)
			if e != nil {
				return e
			}
			if reason == "" && recap.State == recapStateDraft {
				if reason, e = recapDeadJob(tx, recap); e != nil {
					return e
				}
			}
			if reason != "" {
				e := markRecapStale(tx, &recap, recapStateStale, reason, "")
				if !errors.Is(e, errRecapHeld) {
					ended = true
					return e
				}
			}
			return tx.Model(&ConnectMeetingRecap{}).Where("id=?", recap.ID).Update("checked_at", time.Now().UTC()).Error
		})
		cancel()
		if e != nil {
			failures = append(failures, fmt.Errorf("recap %s: %w", row.ID, e))
			if e := s.db.WithContext(ctx).Model(&ConnectMeetingRecap{}).Where("id=?", row.ID).Update("checked_at", time.Now().UTC()).Error; e != nil {
				failures = append(failures, e)
			}
		} else if ended {
			stale++
		}
	}
	return stale, errors.Join(failures...)
}

func (s *Server) sweepMeetingRecaps(ctx context.Context) {
	if _, e := s.RunMeetingRecapMaintenance(ctx, 100); e != nil && ctx.Err() == nil {
		slog.Error("some meeting recaps could not be checked", "error", e)
	}
}

// lockRecapCall takes the room row, then the call row: the order every call
// and transcript writer uses.
func lockRecapCall(tx *gorm.DB, companyID, conversationID, callID string) error {
	var room Conversation
	if e := lockCommunicationRow(tx, "UPDATE").First(&room, "company_id=? AND id=?", companyID, conversationID).Error; e != nil {
		return e
	}
	var call CommunicationCall
	return lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND id=?", companyID, callID).Error
}

// recapDeadJob says why a draft's generation job can no longer be used, or ""
// while it is waiting, running, ready or failed (a failed job stays visible,
// with its reason, until the user discards it or the selection goes stale).
func recapDeadJob(tx *gorm.DB, recap ConnectMeetingRecap) (string, error) {
	if recap.Origin == recapOriginAuto {
		return "", nil // the server wrote it itself: there never was a job
	}
	if recap.JobID == nil {
		return recapDraftExpired, nil
	}
	var job IntelligenceJob
	if e := tx.Omit("result_json").First(&job, "id=? AND company_id=?", *recap.JobID, recap.CompanyID).Error; errors.Is(e, gorm.ErrRecordNotFound) {
		return recapDraftExpired, nil
	} else if e != nil {
		return "", e
	}
	switch {
	case in(job.State, "expired", "cancelled") || !job.ExpiresAt.After(time.Now()):
		return recapDraftExpired, nil
	case job.State == "invalidated":
		return recapAccessChanged, nil
	}
	return "", nil
}

// recapTaskScrubbedTitle replaces the title of an unedited task whose recap
// lost its source.
const recapTaskScrubbedTitle = "Action item from a meeting recap (source removed)"

func recapTaskTextHash(title, description string) string {
	sum := sha256.Sum256([]byte("meeting-recap-task-text-v1\x00" + title + "\x00" + description))
	return hex.EncodeToString(sum[:])
}

// scrubRecapTasks (product owner, 2026-12-17): when a recap ends because its
// transcript was deleted or expired, or a person withdrew consent, a task its
// items created loses the recap-derived text, unless someone edited the
// title or description since. The task, its assignee, status and dates
// stay: it is a work record. It runs inside markRecapStale, so in the
// transcript writer's transaction under the room lock. Each scrub is a
// normal task update (version, report fact, task_updated activity) and gets
// a connect: audit row without any text.
func scrubRecapTasks(tx *gorm.DB, recap ConnectMeetingRecap, reason string, now time.Time) error {
	var items []ConnectMeetingRecapItem
	if e := tx.Where("company_id=? AND recap_id=? AND task_id IS NOT NULL AND task_outcome=? AND task_text_hash<>''", recap.CompanyID, recap.ID, "created").Order("position").Find(&items).Error; e != nil {
		return e
	}
	for _, item := range items {
		var old Task
		e := lockCommunicationRow(tx, "UPDATE").First(&old, "company_id=? AND id=?", recap.CompanyID, *item.TaskID).Error
		if errors.Is(e, gorm.ErrRecordNotFound) {
			continue
		}
		if e != nil {
			return e
		}
		if recapTaskTextHash(old.Title, old.Description) != item.TaskTextHash {
			continue // a person edited it: theirs now
		}
		next := old
		next.Title, next.Description, next.Version, next.UpdatedAt = recapTaskScrubbedTitle, "", old.Version+1, nowString()
		updated := tx.Model(&Task{}).Where("company_id=? AND id=? AND version=?", old.CompanyID, old.ID, old.Version).
			Updates(map[string]any{"title": next.Title, "description": next.Description, "version": next.Version, "updated_at": next.UpdatedAt})
		if updated.Error != nil {
			return updated.Error
		}
		if updated.RowsAffected != 1 {
			return conflict()
		}
		if e := appendTaskFact(tx, &old, next, ReportFactActor{Kind: "system"}, "patch", now); e != nil {
			return e
		}
		if e := audit(tx, old.CompanyID, old.ID, "system", "task_updated", "Title and description removed: the meeting recap they came from lost its source."); e != nil {
			return e
		}
		if e := connectAudit(tx, recap.CompanyID, "system", "task:"+old.ID, "meeting_recap_task_scrubbed", nil, map[string]any{"recapId": recap.ID, "itemId": item.ID, "callId": recap.CallID, "reason": reason}); e != nil {
			return e
		}
	}
	return nil
}
