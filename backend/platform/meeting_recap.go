package platform

import (
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
)

// T046: meeting recap and action items.
//
// select segments -> local draft -> human review -> approval -> tasks
//
// Every step re-checks the exact transcript segments, the reader's room and
// transcript access, and (until approval) the local intelligence draft. An
// outsider gets one 404; a stale recap answers 409 and keeps no text.

const (
	recapStateDraft     = "draft"
	recapStateApproved  = "approved"
	recapStateStale     = "stale"
	recapStateDiscarded = "discarded"

	recapTaskOperation = "recap_task"
	recapNotice        = "Only the selected transcript segments are processed, by the configured local model. The draft can be wrong. Nothing is shared and no task is created until you review and approve it."
)

type recapLine struct {
	Text       string   `json:"text"`
	SegmentIDs []string `json:"segmentIds"`
}

type ConnectMeetingRecap struct {
	ID              string  `gorm:"primaryKey;size:80"`
	CompanyID       string  `gorm:"size:80;not null;uniqueIndex:connect_meeting_recaps_retry,priority:1;index:connect_meeting_recaps_call,priority:1;index:connect_meeting_recaps_transcript,priority:1"`
	ConversationID  string  `gorm:"size:80;not null"`
	CallID          string  `gorm:"size:80;not null;index:connect_meeting_recaps_call,priority:2"`
	OccurrenceID    string  `gorm:"size:80;not null;default:''"`
	TranscriptID    string  `gorm:"size:80;not null;index:connect_meeting_recaps_transcript,priority:2"`
	CreatedBy       string  `gorm:"size:80;not null;uniqueIndex:connect_meeting_recaps_retry,priority:2"`
	JobID           *string `gorm:"size:80"`
	RetryKey        string  `gorm:"size:100;not null;uniqueIndex:connect_meeting_recaps_retry,priority:3"`
	RequestHash     string  `gorm:"size:64;not null"`
	SegmentSetHash  string  `gorm:"size:64;not null"`
	HistorySequence int64   `gorm:"not null;default:0"`
	State           string  `gorm:"size:20;not null"`
	StaleReason     string  `gorm:"size:40;not null;default:''"`
	// Summary is the approved text, held only while the recap is approved.
	Summary    []recapLine `gorm:"serializer:json;type:jsonb;not null;default:'[]'"`
	ReviewHash string      `gorm:"size:64;not null;default:''"`
	CreatedAt  time.Time   `gorm:"not null;index:connect_meeting_recaps_call,priority:3"`
	UpdatedAt  time.Time   `gorm:"not null"`
	CheckedAt  time.Time   `gorm:"not null"`
	ApprovedAt *time.Time
}

type ConnectMeetingRecapSource struct {
	RecapID         string `gorm:"primaryKey;size:80;uniqueIndex:connect_meeting_recap_sources_segment,priority:1"`
	Position        int64  `gorm:"primaryKey;autoIncrement:false"`
	CompanyID       string `gorm:"size:80;not null;index:connect_meeting_recap_sources_reverse,priority:1"`
	SegmentID       string `gorm:"size:80;not null;uniqueIndex:connect_meeting_recap_sources_segment,priority:2;index:connect_meeting_recap_sources_reverse,priority:2"`
	SegmentRevision int64  `gorm:"not null"`
	TextHash        string `gorm:"size:64;not null"`
	SpeakerID       string `gorm:"size:80;not null;default:''"`
	StartMS         int64  `gorm:"column:start_ms;not null"`
	EndMS           int64  `gorm:"column:end_ms;not null"`
}

type ConnectMeetingRecapItem struct {
	ID           string   `gorm:"primaryKey;size:80"`
	CompanyID    string   `gorm:"size:80;not null"`
	RecapID      string   `gorm:"size:80;not null;uniqueIndex:connect_meeting_recap_items_position,priority:1;uniqueIndex:connect_meeting_recap_items_source,priority:1"`
	Position     int64    `gorm:"not null;uniqueIndex:connect_meeting_recap_items_position,priority:2"`
	Title        string   `gorm:"not null"`
	Description  string   `gorm:"not null"`
	SegmentIDs   []string `gorm:"column:segment_ids;serializer:json;type:jsonb;not null"`
	OwnerID      string   `gorm:"size:80;not null"`
	ReviewerID   string   `gorm:"size:80;not null;default:''"`
	DepartmentID string   `gorm:"size:80;not null;default:''"`
	DueDate      string   `gorm:"size:10;not null;default:''"`
	Priority     string   `gorm:"size:20;not null;default:'medium'"`
	SourceHash   string   `gorm:"size:64;not null;uniqueIndex:connect_meeting_recap_items_source,priority:2"`
	TaskID       *string  `gorm:"size:80"`
	TaskOutcome  string   `gorm:"size:20;not null;default:''"`
	TaskAt       *time.Time
}

type ConnectMeetingRecapRecipient struct {
	RecapID   string `gorm:"primaryKey;size:80"`
	UserID    string `gorm:"primaryKey;size:80"`
	CompanyID string `gorm:"size:80;not null"`
}

func (s *Server) meetingRecapRoutes() {
	const root = "/api/companies/{cid}/calls/{call}"
	s.route("GET "+root+"/recap-sources", s.recapSources)
	s.route("GET "+root+"/recaps", s.listRecaps)
	s.route("POST "+root+"/recaps", s.createRecap)
	s.route("GET "+root+"/recaps/{recap}", s.readRecap)
	s.route("POST "+root+"/recaps/{recap}/preview", s.previewRecap)
	s.route("POST "+root+"/recaps/{recap}/approve", s.approveRecap)
	s.route("POST "+root+"/recaps/{recap}/discard", s.discardRecap)
	s.route("POST "+root+"/recaps/{recap}/items/{item}/task-preview", s.previewRecapTask)
	s.route("POST "+root+"/recaps/{recap}/items/{item}/task", s.createRecapTask)
}

// --- access ---------------------------------------------------------------

type recapScope struct {
	call    CommunicationCall
	room    *conversationScope
	readers map[string]bool
}

// withRecapCall runs fn under the company, session, membership, room and call
// locks (READ COMMITTED). A caller outside the room gets the uniform 404.
func (s *Server) withRecapCall(w http.ResponseWriter, r *http.Request, fn func(*gorm.DB, *access, *recapScope) error) error {
	w.Header().Set("Cache-Control", "no-store")
	a, e := s.workReadAccess(r)
	if e != nil {
		return e
	}
	return s.withIntelligenceAccessTransaction(r, a, func(tx *gorm.DB) error {
		rc := &recapScope{readers: map[string]bool{}}
		if e := tx.First(&rc.call, "company_id=? AND id=?", a.Company.ID, r.PathValue("call")).Error; errors.Is(e, gorm.ErrRecordNotFound) {
			return missing()
		} else if e != nil {
			return e
		}
		if e := lockRecapCall(tx, a.Company.ID, rc.call.ConversationID, rc.call.ID); e != nil {
			return e
		}
		rc.room, e = conversationAccess(tx, a.User.ID, a.Company.ID, rc.call.ConversationID)
		if isAPIError(e) || e == nil && rc.room.previewOnly() {
			return missing()
		}
		if e != nil {
			return e
		}
		return fn(tx, a, rc)
	})
}

// transcriptReader: may this person read the transcript now? history is the
// room sequence the recap belongs to (0 when there is no recap yet).
func (s *Server) transcriptReader(tx *gorm.DB, rc *recapScope, userID, transcriptID string, history int64) (bool, error) {
	if s.opts.Transcripts == nil {
		return false, transcriptUnavailable()
	}
	if known, ok := rc.readers[userID]; ok {
		return known, nil
	}
	scope, e := conversationAccess(tx, userID, rc.call.CompanyID, rc.call.ConversationID)
	if e != nil && !isAPIError(e) {
		return false, e
	}
	allowed := e == nil && !scope.previewOnly() && (history == 0 || history >= scope.HistoryFromSequence)
	if allowed {
		if allowed, e = s.opts.Transcripts.CanRead(tx, scope, transcriptID); e != nil {
			return false, e
		}
	}
	rc.readers[userID] = allowed
	return allowed, nil
}

// loadRecap finds a recap the caller may see: their own, or one that was
// approved and addressed to them (it may have gone stale since).
func (s *Server) loadRecap(tx *gorm.DB, a *access, rc *recapScope, id string) (ConnectMeetingRecap, error) {
	var recap ConnectMeetingRecap
	e := lockCommunicationRow(tx, "UPDATE").First(&recap, "company_id=? AND call_id=? AND id=?", a.Company.ID, rc.call.ID, id).Error
	if errors.Is(e, gorm.ErrRecordNotFound) {
		return recap, missing()
	}
	if e != nil {
		return recap, e
	}
	if recap.CreatedBy != a.User.ID {
		var addressed int64
		if e := tx.Model(&ConnectMeetingRecapRecipient{}).Where("company_id=? AND recap_id=? AND user_id=?", a.Company.ID, recap.ID, a.User.ID).Count(&addressed).Error; e != nil {
			return recap, e
		}
		if addressed == 0 || recap.State == recapStateDiscarded {
			return recap, missing()
		}
	}
	return recap, s.requireRecapReader(tx, a, rc, recap)
}

// requireRecapReader: a reader needs the transcript. Once it is gone nobody
// can read it, so the recap's own people then still learn that it is stale
// (a stale recap holds no text); everyone else keeps the 404.
func (s *Server) requireRecapReader(tx *gorm.DB, a *access, rc *recapScope, recap ConnectMeetingRecap) error {
	ok, e := s.transcriptReader(tx, rc, a.User.ID, recap.TranscriptID, recap.HistorySequence)
	if e != nil || ok {
		return e
	}
	if recap.HistorySequence < rc.room.HistoryFromSequence {
		return missing()
	}
	if _, reason, e := s.currentTranscript(tx, recap.CompanyID, recap.CallID, recap.TranscriptID); e != nil {
		return e
	} else if reason == "" {
		return missing()
	}
	return nil
}

// ownRecap is loadRecap for a change: only its author may make one, and only
// while they may contribute to the room.
func (s *Server) ownRecap(tx *gorm.DB, a *access, rc *recapScope, id string) (ConnectMeetingRecap, error) {
	recap, e := s.loadRecap(tx, a, rc, id)
	if e != nil {
		return recap, e
	}
	if recap.CreatedBy != a.User.ID || a.Member.Role == "viewer" || !rc.room.canPost() {
		return recap, denied()
	}
	return recap, nil
}

func recapStaleError(reason string) error {
	message := map[string]string{
		recapSourceCorrected:  "The transcript was corrected after this recap was made. Generate it again from the current transcript.",
		recapSourceDeleted:    "Part of the transcript behind this recap was deleted. Generate it again from the current transcript.",
		recapSourceExpired:    "The transcript behind this recap has expired.",
		recapConsentWithdrawn: "Consent for part of the transcript behind this recap was withdrawn.",
		recapAccessChanged:    "Your access or the room changed after this draft was made. Generate it again.",
		recapDraftExpired:     "This draft has expired. Generate it again.",
	}[reason]
	if message == "" {
		message = "This recap is no longer current."
	}
	return recapError(409, "recap_stale", message)
}

// refreshRecap re-checks a live recap against its sources and, for a draft,
// against its author's current authority. A failure marks it stale, so the
// caller must let the transaction commit and report afterwards.
func (s *Server) refreshRecap(tx *gorm.DB, a *access, recap *ConnectMeetingRecap) ([]recapSegment, *IntelligenceJob, error) {
	if !in(recap.State, recapStateDraft, recapStateApproved) {
		return nil, nil, nil
	}
	segments, _, reason, e := s.recapSegments(tx, *recap)
	if e != nil {
		return nil, nil, e
	}
	var job *IntelligenceJob
	if reason == "" && recap.State == recapStateDraft {
		if reason, e = recapDeadJob(tx, *recap); e != nil {
			return nil, nil, e
		}
		if reason == "" {
			job = &IntelligenceJob{}
			if e := tx.First(job, "id=? AND company_id=?", *recap.JobID, recap.CompanyID).Error; e != nil {
				return nil, nil, e
			}
			e := intelligenceOriginalAuthority(tx, a, *job)
			if e == nil {
				var manifest SourceManifest
				if manifest, e = loadIntelligenceManifest(tx, *job); e == nil {
					e = s.authorizeIntelligenceSources(tx, a, manifest, IntelligenceExactCurrent)
				}
			}
			if isAPIError(e) {
				reason = recapAccessChanged
			} else if e != nil {
				return nil, nil, e
			}
		}
	}
	if reason != "" {
		return nil, nil, markRecapStale(tx, recap, recapStateStale, reason, "")
	}
	return segments, job, nil
}

// --- T046.01: selection ---------------------------------------------------

func segmentView(seg recapSegment) map[string]any {
	return map[string]any{"segmentId": seg.SegmentID, "revision": seg.Revision, "textHash": seg.TextHash, "speakerId": seg.SpeakerID, "speakerName": seg.SpeakerName, "startMs": seg.StartMS, "endMs": seg.EndMS, "text": seg.Text}
}

const recapSourcePage = 500

func (s *Server) recapUnavailable() string {
	switch {
	case s.opts.Transcripts == nil:
		return "transcript_unavailable"
	case !s.intelligenceAvailable(meetingRecapOperation):
		return "provider_unavailable"
	}
	return ""
}

// recapSources lists the call's transcripts the reader may use, and one page
// of segments of ?transcript= (by default the newest complete one).
func (s *Server) recapSources(w http.ResponseWriter, r *http.Request) error {
	offset := 0
	if q := r.URL.Query().Get("offset"); q != "" {
		n, e := strconv.Atoi(q)
		if e != nil || n < 0 {
			return invalid("Invalid transcript position.")
		}
		offset = n
	}
	out := map[string]any{"available": true, "policyVersion": intelligencePolicy, "notice": recapNotice, "limits": map[string]int{"segments": maxRecapSegments, "textScalars": 20000}}
	if reason := s.recapUnavailable(); reason != "" {
		out["available"], out["reasonCode"] = false, reason
	}
	segments, transcripts := []map[string]any{}, []map[string]any{}
	e := s.withRecapCall(w, r, func(tx *gorm.DB, a *access, rc *recapScope) error {
		out["canCreate"] = a.Member.Role != "viewer" && rc.room.canPost()
		if s.opts.Transcripts == nil {
			return nil
		}
		listed, e := s.opts.Transcripts.ForCall(tx, rc.room, rc.call.ID)
		if e != nil {
			return e
		}
		chosen := r.URL.Query().Get("transcript")
		readable := false
		for _, t := range listed {
			transcripts = append(transcripts, map[string]any{"id": t.ID, "occurrenceId": t.OccurrenceID, "startedAt": t.StartedAt, "endedAt": t.EndedAt, "expiresAt": t.ExpiresAt, "complete": t.Complete})
			if chosen == "" && t.Complete {
				chosen = t.ID
			}
			readable = readable || t.ID == chosen
		}
		if chosen == "" {
			return nil
		}
		if !readable {
			return missing()
		}
		snapshot, reason, e := s.currentTranscript(tx, a.Company.ID, rc.call.ID, chosen)
		if e != nil {
			return e
		}
		if reason != "" {
			return missing()
		}
		out["transcriptId"], out["complete"] = snapshot.ID, snapshot.Complete
		all := snapshot.Segments
		end := min(offset+recapSourcePage, len(all))
		if offset >= end {
			return nil
		}
		named, e := withSpeakerNames(tx, all[offset:end])
		if e != nil {
			return e
		}
		for _, seg := range named {
			view := segmentView(seg)
			view["selectable"] = true
			if transcriptSegmentProblem(seg.TranscriptSegment) != "" {
				view = map[string]any{"segmentId": seg.SegmentID, "startMs": seg.StartMS, "endMs": seg.EndMS, "selectable": false}
			}
			segments = append(segments, view)
		}
		if end < len(all) {
			out["nextOffset"] = end
		}
		return nil
	})
	if e != nil {
		return e
	}
	out["transcripts"] = transcripts
	out["segments"] = segments
	return respond(w, 200, out)
}

// createRecap stores the exact selection and queues the local draft.
func (s *Server) createRecap(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		RetryKey     string            `json:"retryKey"`
		Language     string            `json:"language"`
		TranscriptID string            `json:"transcriptId"`
		Segments     []TranscriptRef   `json:"segments"`
		OptIn        IntelligenceOptIn `json:"optIn"`
	}
	if e := decodeIntelligence(w, r, &input); e != nil {
		return e
	}
	var out map[string]any
	e := s.withRecapCall(w, r, func(tx *gorm.DB, a *access, rc *recapScope) error {
		if a.Member.Role == "viewer" || !rc.room.canPost() {
			return denied()
		}
		switch s.recapUnavailable() {
		case "transcript_unavailable":
			return transcriptUnavailable()
		case "provider_unavailable":
			return recapError(503, "provider_unavailable", "Recaps need the local model, which is not configured on this server.")
		}
		if ok, e := s.transcriptReader(tx, rc, a.User.ID, input.TranscriptID, 0); e != nil {
			return e
		} else if !ok {
			return missing()
		}
		if !clean(input.RetryKey, 100) || !input.OptIn.Accepted || input.OptIn.PolicyVersion != intelligencePolicy {
			return invalid("Explicit local-processing consent and a stable retry key are required.")
		}
		if len(input.Segments) == 0 || len(input.Segments) > maxRecapSegments {
			return invalid("Choose 1 to 200 transcript segments.")
		}
		ids := []string{}
		want := map[string]TranscriptRef{}
		for _, seg := range input.Segments {
			if _, dup := want[seg.SegmentID]; !clean(seg.SegmentID, 80) || seg.Revision < 1 || !sourceHashPattern.MatchString(seg.TextHash) || dup {
				return invalid("Choose each transcript segment once, by its exact revision.")
			}
			want[seg.SegmentID] = seg
			ids = append(ids, seg.SegmentID)
		}
		sort.Strings(ids)
		ordered := []any{}
		for _, id := range ids {
			ordered = append(ordered, want[id])
		}
		requestHash := payloadHash([]any{rc.call.ID, input.TranscriptID, input.Language, ordered})
		var prior ConnectMeetingRecap
		e := tx.First(&prior, "company_id=? AND created_by=? AND retry_key=?", a.Company.ID, a.User.ID, input.RetryKey).Error
		if e == nil {
			if prior.RequestHash != requestHash || prior.CallID != rc.call.ID {
				return conflict()
			}
			out, e = s.recapView(tx, a, rc, &prior)
			return e
		}
		if !errors.Is(e, gorm.ErrRecordNotFound) {
			return e
		}
		changed := recapError(409, "source_changed", "The transcript changed. Reload it and select the segments again.")
		snapshot, reason, e := s.currentTranscript(tx, a.Company.ID, rc.call.ID, input.TranscriptID)
		if e != nil {
			return e
		}
		if reason != "" {
			return missing()
		}
		if !snapshot.Complete {
			return recapError(409, "transcript_incomplete", "Wait until the captions have ended, then select segments.")
		}
		picked := []TranscriptSegment{}
		for _, seg := range snapshot.Segments {
			asked, ok := want[seg.SegmentID]
			if !ok {
				continue
			}
			if seg.Revision != asked.Revision || seg.TextHash != asked.TextHash || transcriptSegmentProblem(seg) != "" {
				return changed
			}
			picked = append(picked, seg)
		}
		if len(picked) != len(ids) {
			return changed
		}
		segments, e := withSpeakerNames(tx, picked)
		if e != nil {
			return e
		}
		setHash, e := recapSegmentSetHash(a.Company.ID, rc.call.ID, snapshot.OccurrenceID, snapshot.ID, segments)
		if e != nil {
			return e
		}
		stamp := time.Now().UTC()
		recap := ConnectMeetingRecap{ID: newID("rcp"), CompanyID: a.Company.ID, ConversationID: rc.call.ConversationID, CallID: rc.call.ID, OccurrenceID: snapshot.OccurrenceID, TranscriptID: snapshot.ID, CreatedBy: a.User.ID, RetryKey: input.RetryKey, RequestHash: requestHash, SegmentSetHash: setHash, HistorySequence: max(rc.room.Conversation.NextSequence, rc.room.HistoryFromSequence), State: recapStateDraft, Summary: []recapLine{}, CreatedAt: stamp, UpdatedAt: stamp, CheckedAt: stamp}
		if e := tx.Create(&recap).Error; e != nil {
			return constraintConflict(e)
		}
		for i, seg := range segments {
			if e := tx.Create(&ConnectMeetingRecapSource{RecapID: recap.ID, Position: int64(i + 1), CompanyID: recap.CompanyID, SegmentID: seg.SegmentID, SegmentRevision: seg.Revision, TextHash: seg.TextHash, SpeakerID: seg.SpeakerID, StartMS: seg.StartMS, EndMS: seg.EndMS}).Error; e != nil {
				return e
			}
		}
		job, e := s.enqueueRecap(tx, r, a, recap, input.Language, input.OptIn)
		if e != nil {
			return e
		}
		recap.JobID = &job.ID
		if e := tx.Model(&ConnectMeetingRecap{}).Where("id=?", recap.ID).Update("job_id", job.ID).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.Company.ID, a.User.ID, "meeting_recap:"+recap.ID, "meeting_recap_requested", nil, map[string]any{"callId": rc.call.ID, "transcriptId": snapshot.ID, "segments": len(segments), "segmentSetHash": setHash}); e != nil {
			return e
		}
		out, e = s.recapView(tx, a, rc, &recap)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 202, map[string]any{"recap": out})
}

func (s *Server) enqueueRecap(tx *gorm.DB, r *http.Request, a *access, recap ConnectMeetingRecap, language string, optIn IntelligenceOptIn) (IntelligenceJob, error) {
	ref, e := financeSessionRef(r)
	if e != nil {
		return IntelligenceJob{}, e
	}
	selection := IntelligenceSelection{Operation: meetingRecapOperation, Language: language, Sources: []IntelligenceSourceRequest{{Kind: recapSelectionKind, ID: recap.ID, ParentID: recap.CallID, ConversationID: recap.ConversationID, SelectedFieldSet: "segments"}}}
	manifest, e := s.captureIntelligenceSources(tx, a, selection)
	if e != nil {
		return IntelligenceJob{}, e
	}
	input := IntelligenceEnqueue{IntelligenceSelection: selection, RetryKey: recap.ID, SelectionHash: manifest.SourceSetHash, OptIn: optIn}
	client, effective, e := hashIntelligenceIntent(input, s.opts.Intelligence.Identity)
	if e != nil {
		return IntelligenceJob{}, e
	}
	return s.insertIntelligenceJob(tx, a, input, ref, client, effective, manifest)
}

// --- views ----------------------------------------------------------------

func recapSummaryView(recap ConnectMeetingRecap, a *access) map[string]any {
	out := map[string]any{"id": recap.ID, "callId": recap.CallID, "occurrenceId": recap.OccurrenceID, "transcriptId": recap.TranscriptID, "state": recap.State, "createdBy": recap.CreatedBy, "mine": recap.CreatedBy == a.User.ID, "createdAt": recap.CreatedAt}
	if recap.StaleReason != "" {
		out["staleReason"] = recap.StaleReason
	}
	if recap.ApprovedAt != nil {
		out["approvedAt"] = *recap.ApprovedAt
	}
	return out
}

func (s *Server) recapView(tx *gorm.DB, a *access, rc *recapScope, recap *ConnectMeetingRecap) (map[string]any, error) {
	segments, job, e := s.refreshRecap(tx, a, recap)
	if e != nil {
		return nil, e
	}
	mine := recap.CreatedBy == a.User.ID
	out := recapSummaryView(*recap, a)
	var items []ConnectMeetingRecapItem
	if e := tx.Where("company_id=? AND recap_id=?", a.Company.ID, recap.ID).Order("position").Find(&items).Error; e != nil {
		return nil, e
	}
	if recap.State == recapStateStale || recap.State == recapStateDiscarded {
		// Only what became work is left: no source, no derived text.
		tasks := []map[string]any{}
		for _, item := range items {
			if item.TaskID == nil {
				continue
			}
			view, e := recapItemTask(tx, a, item)
			if e != nil {
				return nil, e
			}
			tasks = append(tasks, view)
		}
		out["tasks"] = tasks
		return out, nil
	}
	sources := make([]map[string]any, len(segments))
	for i, seg := range segments {
		sources[i] = segmentView(seg)
	}
	out["sources"], out["segmentSetHash"] = sources, recap.SegmentSetHash
	if recap.State == recapStateApproved {
		out["summary"], out["reviewHash"] = recap.Summary, recap.ReviewHash
		views := []map[string]any{}
		for _, item := range items {
			task, e := recapItemTask(tx, a, item)
			if e != nil {
				return nil, e
			}
			views = append(views, map[string]any{"id": item.ID, "title": item.Title, "description": item.Description, "segmentIds": item.SegmentIDs, "ownerId": item.OwnerID, "reviewerId": item.ReviewerID, "departmentId": item.DepartmentID, "dueDate": item.DueDate, "priority": item.Priority, "sourceHash": item.SourceHash, "task": task})
		}
		out["items"] = views
	}
	if !mine {
		return out, nil
	}
	if recap.State == recapStateApproved {
		recipients := []string{}
		if e := tx.Model(&ConnectMeetingRecapRecipient{}).Where("company_id=? AND recap_id=?", a.Company.ID, recap.ID).Order("user_id").Pluck("user_id", &recipients).Error; e != nil {
			return nil, e
		}
		out["recipientIds"] = recipients
		dead, e := recapDeadJob(tx, *recap)
		if e != nil {
			return nil, e
		}
		out["canCreateTasks"] = dead == "" && a.Member.Role != "viewer" && rc.room.canPost()
		return out, nil
	}
	switch job.State {
	case "ready":
		if out["eligibleUserIds"], e = s.recapEligible(tx, rc, *recap); e != nil {
			return nil, e
		}
		var result IntelligenceResult
		if e := json.Unmarshal([]byte(job.ResultJSON), &result); e != nil {
			return nil, e
		}
		ids := func(keys []string) []string {
			list := []string{}
			for i, seg := range segments {
				if containsString(keys, recapCitationKey(i+1)) {
					list = append(list, seg.SegmentID)
				}
			}
			return list
		}
		summary, actions := []map[string]any{}, []map[string]any{}
		for _, claim := range result.Claims {
			summary = append(summary, map[string]any{"text": claim.Text, "confidence": claim.Confidence, "segmentIds": ids(claim.SourceKeys)})
		}
		for _, item := range result.RecapItems {
			actions = append(actions, map[string]any{"title": item.Title, "description": item.Description, "unresolved": item.Unresolved, "segmentIds": ids(item.SourceKeys)})
		}
		out["draft"] = map[string]any{"summary": summary, "actionItems": actions, "dropped": result.Dropped, "limitations": result.Limitations, "provider": result.ProviderIdentity, "expiresAt": job.ExpiresAt,
			"basis": IntelligenceBasis{JobID: job.ID, ResultHash: job.ResultHash, SourceSetHash: job.SourceSetHash}}
	case "failed":
		out["state"], out["reasonCode"] = "failed", job.ReasonCode
	default:
		out["state"] = "generating"
	}
	return out, nil
}

// recapItemTask links an item to its task, or says only that one exists.
func recapItemTask(tx *gorm.DB, a *access, item ConnectMeetingRecapItem) (map[string]any, error) {
	if item.TaskID == nil {
		return map[string]any{"state": "none"}, nil
	}
	t, e := scopedTask(tx, a, *item.TaskID)
	if ok, e := readable(e); e != nil {
		return nil, e
	} else if !ok {
		return unavailableLink, nil
	}
	view := taskLinkPreview(t)
	view["state"] = linkAvailable
	return view, nil
}

// recapEligible lists the room members who may read the sources now: the only
// people offered as recipients, owners or reviewers. It is a convenience;
// preview, approval and task creation each check the chosen people again.
func (s *Server) recapEligible(tx *gorm.DB, rc *recapScope, recap ConnectMeetingRecap) ([]string, error) {
	members := []string{}
	if e := tx.Model(&ConversationMember{}).Where("company_id=? AND conversation_id=? AND active=?", rc.call.CompanyID, rc.call.ConversationID, true).Order("user_id").Limit(maxRecapReceivers).Pluck("user_id", &members).Error; e != nil {
		return nil, e
	}
	out := []string{}
	for _, id := range members {
		ok, e := s.transcriptReader(tx, rc, id, recap.TranscriptID, recap.HistorySequence)
		if e != nil {
			return nil, e
		}
		if ok {
			out = append(out, id)
		}
	}
	return out, nil
}

func (s *Server) listRecaps(w http.ResponseWriter, r *http.Request) error {
	out := []map[string]any{}
	e := s.withRecapCall(w, r, func(tx *gorm.DB, a *access, rc *recapScope) error {
		if s.opts.Transcripts == nil {
			return nil
		}
		var rows []ConnectMeetingRecap
		addressed := tx.Model(&ConnectMeetingRecapRecipient{}).Select("recap_id").Where("company_id=? AND user_id=?", a.Company.ID, a.User.ID)
		if e := tx.Where("company_id=? AND call_id=? AND state<>? AND history_sequence>=? AND (created_by=? OR id IN (?))", a.Company.ID, rc.call.ID, recapStateDiscarded, rc.room.HistoryFromSequence, a.User.ID, addressed).Order("created_at DESC, id DESC").Limit(50).Find(&rows).Error; e != nil {
			return e
		}
		for _, recap := range rows {
			rc.readers = map[string]bool{} // one entry per person and transcript
			if e := s.requireRecapReader(tx, a, rc, recap); isAPIError(e) {
				continue
			} else if e != nil {
				return e
			}
			out = append(out, recapSummaryView(recap, a))
		}
		return nil
	})
	if e != nil {
		return e
	}
	body := map[string]any{"recaps": out, "available": true}
	if reason := s.recapUnavailable(); reason != "" {
		body["available"], body["reasonCode"] = false, reason
	}
	return respond(w, 200, body)
}

func (s *Server) readRecap(w http.ResponseWriter, r *http.Request) error {
	var out map[string]any
	e := s.withRecapCall(w, r, func(tx *gorm.DB, a *access, rc *recapScope) error {
		recap, e := s.loadRecap(tx, a, rc, r.PathValue("recap"))
		if e != nil {
			return e
		}
		out, e = s.recapView(tx, a, rc, &recap)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"recap": out})
}

// --- T046.03: review and approval -----------------------------------------

type recapItemInput struct {
	Title        string   `json:"title"`
	Description  string   `json:"description"`
	SegmentIDs   []string `json:"segmentIds"`
	OwnerID      string   `json:"ownerId"`
	ReviewerID   string   `json:"reviewerId"`
	DepartmentID string   `json:"departmentId"`
	DueDate      string   `json:"dueDate"`
	Priority     string   `json:"priority"`
}

type recapReview struct {
	IntelligenceBasis *IntelligenceBasis `json:"intelligenceBasis"`
	Summary           []recapLine        `json:"summary"`
	Items             []recapItemInput   `json:"items"`
	RecipientIDs      []string           `json:"recipientIds"`
	Approved          bool               `json:"approved"`
}

// payload is exactly what the reviewer saw; the review hash binds it.
func (v recapReview) payload(recap ConnectMeetingRecap) map[string]any {
	return map[string]any{"callId": recap.CallID, "recapId": recap.ID, "summary": v.Summary, "items": v.Items, "recipientIds": v.RecipientIDs, "intelligenceBasis": v.IntelligenceBasis}
}

func recapItemSourceHash(recap ConnectMeetingRecap, segments []recapSegment, title, description string) (string, error) {
	set, e := recapSegmentSetHash(recap.CompanyID, recap.CallID, recap.OccurrenceID, recap.TranscriptID, segments)
	if e != nil {
		return "", e
	}
	return intelligenceHash([]any{"meeting-action-item-v1", set, title, description})
}

// recapItemFields are the task fields of an approved item. The description
// ends with the source times; no transcript text enters the task.
func recapItemFields(item ConnectMeetingRecapItem, segments []recapSegment) (map[string]json.RawMessage, error) {
	times := []string{}
	for _, seg := range segments {
		times = append(times, recapTimestamp(seg.StartMS)+"-"+recapTimestamp(seg.EndMS))
	}
	description := strings.TrimSpace(item.Description + "\n\nFrom an approved meeting recap. Meeting times: " + strings.Join(times, ", ") + ".")
	fields := map[string]json.RawMessage{}
	for key, value := range map[string]string{"title": item.Title, "description": description, "ownerId": item.OwnerID, "reviewerId": item.ReviewerID, "departmentId": item.DepartmentID, "dueDate": item.DueDate, "priority": item.Priority} {
		if value == "" {
			continue
		}
		raw, e := json.Marshal(value)
		if e != nil {
			return nil, e
		}
		fields[key] = raw
	}
	return fields, nil
}

func pickSegments(segments []recapSegment, ids []string) ([]recapSegment, bool) {
	seen := map[string]bool{}
	for _, id := range ids {
		if seen[id] {
			return nil, false
		}
		seen[id] = true
	}
	out := []recapSegment{}
	for _, seg := range segments {
		if seen[seg.SegmentID] {
			out = append(out, seg)
		}
	}
	return out, len(out) > 0 && len(out) == len(ids)
}

// recapCheck validates a review and returns the items it would store and the
// chosen people who may not read the sources.
func (s *Server) recapCheck(tx *gorm.DB, a *access, rc *recapScope, recap ConnectMeetingRecap, segments []recapSegment, v *recapReview) ([]ConnectMeetingRecapItem, []string, error) {
	if v.IntelligenceBasis == nil || recap.JobID == nil || v.IntelligenceBasis.JobID != *recap.JobID {
		return nil, nil, invalid("Review the current recap draft.")
	}
	v.IntelligenceBasis.operation = meetingRecapOperation
	if len(v.Summary) == 0 || len(v.Summary) > maxRecapSummary || len(v.Items) > maxRecapItems || len(v.RecipientIDs) > maxRecapReceivers {
		return nil, nil, invalid("A recap needs 1 to 20 summary points, and has at most 20 action items and 200 recipients.")
	}
	for i := range v.Summary {
		v.Summary[i].Text = strings.TrimSpace(v.Summary[i].Text)
		if !recapText(v.Summary[i].Text, maxRecapLine) {
			return nil, nil, invalid("Each summary point needs plain text (up to 2,000 characters).")
		}
		if _, ok := pickSegments(segments, v.Summary[i].SegmentIDs); !ok {
			return nil, nil, invalid("Each summary point must cite selected transcript segments.")
		}
	}
	people := map[string]bool{}
	if v.RecipientIDs == nil {
		v.RecipientIDs = []string{}
	}
	sort.Strings(v.RecipientIDs)
	for _, id := range v.RecipientIDs {
		if people[id] || !a.activeUser(id) {
			return nil, nil, invalid("Choose active people in this company, each once.")
		}
		people[id] = true
	}
	if v.Items == nil {
		v.Items = []recapItemInput{}
	}
	items := []ConnectMeetingRecapItem{}
	hashes := map[string]bool{}
	for i := range v.Items {
		in := &v.Items[i]
		in.Title, in.Description = strings.TrimSpace(in.Title), strings.TrimSpace(in.Description)
		if in.Priority == "" {
			in.Priority = "medium"
		}
		if !recapText(in.Title, maxRecapTitle) || strings.ContainsAny(in.Title, "\n\t") || in.Description != "" && !recapText(in.Description, maxRecapItemText) {
			return nil, nil, invalid("Each action item needs a plain title (up to 240 characters) and at most 4,000 characters of description.")
		}
		if in.OwnerID == "" {
			return nil, nil, invalid("Choose an owner for every action item. Attending the meeting never assigns work.")
		}
		cited, ok := pickSegments(segments, in.SegmentIDs)
		if !ok {
			return nil, nil, invalid("Each action item must cite selected transcript segments.")
		}
		hash, e := recapItemSourceHash(recap, cited, in.Title, in.Description)
		if e != nil {
			return nil, nil, e
		}
		if hashes[hash] {
			return nil, nil, invalid("Two action items are identical. Keep one, or reword them.")
		}
		hashes[hash] = true
		item := ConnectMeetingRecapItem{ID: newID("rci"), CompanyID: recap.CompanyID, RecapID: recap.ID, Position: int64(i + 1), Title: in.Title, Description: in.Description, SegmentIDs: in.SegmentIDs, OwnerID: in.OwnerID, ReviewerID: in.ReviewerID, DepartmentID: in.DepartmentID, DueDate: in.DueDate, Priority: in.Priority, SourceHash: hash}
		// The task engine's own rules, now rather than after approval.
		if _, e := recapTask(tx, a, item, cited); e != nil {
			return nil, nil, e
		}
		people[in.OwnerID] = true
		if in.ReviewerID != "" {
			people[in.ReviewerID] = true
		}
		items = append(items, item)
	}
	blocked, e := s.recapBlocked(tx, rc, recap, people)
	return items, blocked, e
}

// recapBlocked returns, sorted, the people who may not read the sources.
func (s *Server) recapBlocked(tx *gorm.DB, rc *recapScope, recap ConnectMeetingRecap, people map[string]bool) ([]string, error) {
	blocked := []string{}
	for id := range people {
		ok, e := s.transcriptReader(tx, rc, id, recap.TranscriptID, recap.HistorySequence)
		if e != nil {
			return nil, e
		}
		if !ok {
			blocked = append(blocked, id)
		}
	}
	sort.Strings(blocked)
	return blocked, nil
}

func recapTask(tx *gorm.DB, a *access, item ConnectMeetingRecapItem, segments []recapSegment) (Task, error) {
	fields, e := recapItemFields(item, segments)
	if e != nil {
		return Task{}, e
	}
	task, e := makeTask(a, fields)
	if e != nil {
		return task, e
	}
	if e = validateTask(tx, a, &task); e != nil {
		return task, e
	}
	if !a.canCreate(task.OwnerID, task.DepartmentID) {
		return task, recapError(422, "owner_not_allowed", "Your role does not let you assign a task to this person or department.")
	}
	return task, nil
}

// These two refusals are about the form, not about the caller's access: the
// clients treat every 401, 403 and 404 as lost access and reset their state.
func recapDestinationDenied() error {
	return recapError(409, "recap_destination_denied", "Some of the chosen people cannot read this transcript. Remove them, or choose people from the meeting.")
}

// reviewRecap is the shared first half of preview and approval. A recap that
// turns out to be stale is marked so in this transaction; the refusal is
// returned separately, after the commit.
func (s *Server) reviewRecap(w http.ResponseWriter, r *http.Request, fn func(*gorm.DB, *access, *recapScope, *ConnectMeetingRecap, []recapSegment, *recapReview) error) error {
	var v recapReview
	if e := decodeIntelligence(w, r, &v); e != nil {
		return e
	}
	var refused error
	e := s.withRecapCall(w, r, func(tx *gorm.DB, a *access, rc *recapScope) error {
		recap, e := s.ownRecap(tx, a, rc, r.PathValue("recap"))
		if e != nil {
			return e
		}
		segments, _, e := s.refreshRecap(tx, a, &recap)
		if e != nil {
			return e
		}
		if in(recap.State, recapStateStale, recapStateDiscarded) {
			refused = recapStaleError(recap.StaleReason)
			return nil
		}
		return fn(tx, a, rc, &recap, segments, &v)
	})
	if e != nil {
		return e
	}
	return refused
}

// previewRecap answers what approval would share, with whom, and who may not
// receive it. It returns a review hash only when nobody is blocked.
func (s *Server) previewRecap(w http.ResponseWriter, r *http.Request) error {
	blocked, hash := []string{}, ""
	e := s.reviewRecap(w, r, func(tx *gorm.DB, a *access, rc *recapScope, recap *ConnectMeetingRecap, segments []recapSegment, v *recapReview) error {
		if recap.State != recapStateDraft {
			return conflict()
		}
		var e error
		if _, blocked, e = s.recapCheck(tx, a, rc, *recap, segments, v); e != nil || len(blocked) > 0 {
			return e
		}
		m, e := s.intelligencePublicationManifest(tx, a, v.IntelligenceBasis, true)
		if e != nil {
			return e
		}
		if e = intelligencePublicationScope(m, recap.ConversationID, []string{recap.CallID}); e != nil {
			return e
		}
		hash = intelligenceReviewedHash(a, v.IntelligenceBasis, v.payload(*recap), v.RecipientIDs)
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"reviewHash": hash, "blockedUserIds": blocked, "notice": "Approving shares this text with the listed people and keeps the action items ready. It creates no task by itself."})
}

func (s *Server) approveRecap(w http.ResponseWriter, r *http.Request) error {
	var out map[string]any
	e := s.reviewRecap(w, r, func(tx *gorm.DB, a *access, rc *recapScope, recap *ConnectMeetingRecap, segments []recapSegment, v *recapReview) error {
		if !v.Approved {
			return invalid("Approve the recap explicitly.")
		}
		if recap.State == recapStateApproved {
			// A retry of the same approval; anything else needs a new recap.
			if v.IntelligenceBasis == nil || v.IntelligenceBasis.ReviewHash != recap.ReviewHash {
				return conflict()
			}
			var e error
			out, e = s.recapView(tx, a, rc, recap)
			return e
		}
		items, blocked, e := s.recapCheck(tx, a, rc, *recap, segments, v)
		if e != nil {
			return e
		}
		if len(blocked) > 0 {
			return recapDestinationDenied()
		}
		payload := v.payload(*recap)
		if e := s.intelligencePublicationFirstWrite(tx, a, v.IntelligenceBasis, recap.ConversationID, []string{recap.CallID}, payload, v.RecipientIDs); e != nil {
			return e
		}
		now := time.Now().UTC()
		recap.State, recap.Summary, recap.ReviewHash, recap.ApprovedAt, recap.UpdatedAt, recap.CheckedAt = recapStateApproved, v.Summary, v.IntelligenceBasis.ReviewHash, &now, now, now
		updated := tx.Model(&ConnectMeetingRecap{}).Where("id=? AND state=?", recap.ID, recapStateDraft).Select("state", "summary", "review_hash", "approved_at", "updated_at", "checked_at").Updates(recap)
		if updated.Error != nil {
			return updated.Error
		}
		if updated.RowsAffected != 1 {
			return conflict()
		}
		for i := range items {
			if e := tx.Create(&items[i]).Error; e != nil {
				return e
			}
		}
		for _, id := range v.RecipientIDs {
			if e := tx.Create(&ConnectMeetingRecapRecipient{RecapID: recap.ID, UserID: id, CompanyID: recap.CompanyID}).Error; e != nil {
				return e
			}
		}
		if e := s.recordIntelligencePublication(tx, a, v.IntelligenceBasis, "meeting_recap", recap.ID, "recap_approve", recap.ID, payload); e != nil {
			return e
		}
		if e := connectAudit(tx, a.Company.ID, a.User.ID, "meeting_recap:"+recap.ID, "meeting_recap_approved", nil, map[string]any{"callId": recap.CallID, "segmentSetHash": recap.SegmentSetHash, "reviewHash": recap.ReviewHash, "items": len(items), "recipients": len(v.RecipientIDs)}); e != nil {
			return e
		}
		out, e = s.recapView(tx, a, rc, recap)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"recap": out})
}

// discardRecap withdraws a draft or an approved recap. Its author may do so
// as long as they can open it, also in an archived room.
func (s *Server) discardRecap(w http.ResponseWriter, r *http.Request) error {
	state := ""
	e := s.withRecapCall(w, r, func(tx *gorm.DB, a *access, rc *recapScope) error {
		recap, e := s.loadRecap(tx, a, rc, r.PathValue("recap"))
		if e != nil {
			return e
		}
		if recap.CreatedBy != a.User.ID {
			return denied()
		}
		e = markRecapStale(tx, &recap, recapStateDiscarded, "", a.User.ID)
		state = recap.State // a recap that was already stale stays stale
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"id": r.PathValue("recap"), "state": state})
}

// --- T046.04: one task per approved item ----------------------------------

type recapTaskPlan struct {
	segments []recapSegment
	fields   map[string]json.RawMessage
	basis    *IntelligenceBasis
	payload  map[string]any
	audience []string
	// roleReaders can open the task by role but cannot read the transcript.
	roleReaders []string
	existingID  string
}

// planRecapTask prepares the task and its audience. The owner and reviewer
// must be able to read the sources. Other people who can open the task by
// role (leaders, viewers, managers) are listed, and the author confirms them.
func (s *Server) planRecapTask(tx *gorm.DB, a *access, rc *recapScope, recap ConnectMeetingRecap, item ConnectMeetingRecapItem, segments []recapSegment) (recapTaskPlan, error) {
	plan := recapTaskPlan{}
	cited, ok := pickSegments(segments, item.SegmentIDs)
	if !ok {
		return plan, conflict()
	}
	plan.segments = cited
	hash, e := recapItemSourceHash(recap, cited, item.Title, item.Description)
	if e != nil {
		return plan, e
	}
	if hash != item.SourceHash {
		return plan, conflict()
	}
	people := map[string]bool{item.OwnerID: true}
	if item.ReviewerID != "" {
		people[item.ReviewerID] = true
	}
	blocked, e := s.recapBlocked(tx, rc, recap, people)
	if e != nil {
		return plan, e
	}
	if len(blocked) > 0 {
		return plan, recapDestinationDenied()
	}
	task, e := recapTask(tx, a, item, cited)
	if e != nil {
		return plan, e
	}
	// The same approved action may already be a task, through another recap.
	var prior CommunicationActionItemTask
	if e := tx.First(&prior, "company_id=? AND source_hash=?", a.Company.ID, item.SourceHash).Error; e == nil {
		if task, e = scopedTask(tx, a, prior.TaskID); e != nil {
			return plan, e
		}
		plan.existingID = task.ID
	} else if !errors.Is(e, gorm.ErrRecordNotFound) {
		return plan, e
	}
	plan.audience = taskAudience(a, task)
	sort.Strings(plan.audience)
	plan.roleReaders = []string{}
	for _, id := range plan.audience {
		ok, e := s.transcriptReader(tx, rc, id, recap.TranscriptID, recap.HistorySequence)
		if e != nil {
			return plan, e
		}
		if !ok {
			plan.roleReaders = append(plan.roleReaders, id)
		}
	}
	var job IntelligenceJob
	if e := tx.Omit("result_json").First(&job, "id=? AND company_id=?", *recap.JobID, recap.CompanyID).Error; e != nil {
		return plan, e
	}
	if job.State != "ready" || !job.ExpiresAt.After(time.Now()) {
		return plan, recapError(409, "recap_basis_expired", "This recap can no longer create tasks: its draft expired, or your access changed. Generate it again.")
	}
	if plan.fields, e = recapItemFields(item, cited); e != nil {
		return plan, e
	}
	plan.basis = &IntelligenceBasis{JobID: job.ID, ResultHash: job.ResultHash, SourceSetHash: job.SourceSetHash, operation: meetingRecapOperation}
	plan.payload = map[string]any{"recapId": recap.ID, "itemId": item.ID, "sourceHash": item.SourceHash, "task": plan.fields, "roleReaderIds": plan.roleReaders, "intelligenceBasis": plan.basis}
	return plan, nil
}

// withRecapItem loads an approved item for its author. fn runs with the recap
// refreshed; a stale recap is refused after its state is committed.
func (s *Server) withRecapItem(w http.ResponseWriter, r *http.Request, fn func(*gorm.DB, *access, *recapScope, ConnectMeetingRecap, ConnectMeetingRecapItem, []recapSegment) error) error {
	var refused error
	e := s.withRecapCall(w, r, func(tx *gorm.DB, a *access, rc *recapScope) error {
		recap, e := s.ownRecap(tx, a, rc, r.PathValue("recap"))
		if e != nil {
			return e
		}
		segments, _, e := s.refreshRecap(tx, a, &recap)
		if e != nil {
			return e
		}
		switch recap.State {
		case recapStateStale, recapStateDiscarded:
			refused = recapStaleError(recap.StaleReason)
			return nil
		case recapStateDraft:
			return recapError(409, "recap_not_approved", "Review and approve the recap before creating tasks.")
		}
		var item ConnectMeetingRecapItem
		if e := lockCommunicationRow(tx, "UPDATE").First(&item, "company_id=? AND recap_id=? AND id=?", a.Company.ID, recap.ID, r.PathValue("item")).Error; errors.Is(e, gorm.ErrRecordNotFound) {
			return missing()
		} else if e != nil {
			return e
		}
		return fn(tx, a, rc, recap, item, segments)
	})
	if e != nil {
		return e
	}
	return refused
}

func (s *Server) previewRecapTask(w http.ResponseWriter, r *http.Request) error {
	var out map[string]any
	e := s.withRecapItem(w, r, func(tx *gorm.DB, a *access, rc *recapScope, recap ConnectMeetingRecap, item ConnectMeetingRecapItem, segments []recapSegment) error {
		if item.TaskID != nil {
			task, e := recapItemTask(tx, a, item)
			out = map[string]any{"outcome": "existing", "task": task}
			return e
		}
		plan, e := s.planRecapTask(tx, a, rc, recap, item, segments)
		if e != nil {
			return e
		}
		m, e := s.intelligencePublicationManifest(tx, a, plan.basis, true)
		if e != nil {
			return e
		}
		if e = intelligencePublicationScope(m, recap.ConversationID, []string{recap.CallID}); e != nil {
			return e
		}
		out = map[string]any{"outcome": "created", "fields": plan.fields, "audienceUserIds": plan.audience, "roleReaderIds": plan.roleReaders, "reviewHash": intelligenceReviewedHash(a, plan.basis, plan.payload, plan.audience),
			"notice": "The task is visible to the listed people. Some may open it by role although they cannot read the transcript. Roles can change this later."}
		if plan.existingID != "" {
			out["outcome"], out["existingTaskId"] = "existing", plan.existingID
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// createRecapTask turns one approved item into one task. The publication gate,
// the T049 seam, the publication record and the item's link commit together.
func (s *Server) createRecapTask(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ReviewHash      string `json:"reviewHash"`
		ConfirmAudience bool   `json:"confirmAudience"`
	}
	if e := decodeIntelligence(w, r, &input); e != nil {
		return e
	}
	var result ActionItemTaskResult
	e := s.withRecapItem(w, r, func(tx *gorm.DB, a *access, rc *recapScope, recap ConnectMeetingRecap, item ConnectMeetingRecapItem, segments []recapSegment) error {
		if item.TaskID != nil {
			if _, e := scopedTask(tx, a, *item.TaskID); e != nil {
				return e
			}
			result = ActionItemTaskResult{TaskID: *item.TaskID, Outcome: "existing"}
			return nil
		}
		plan, e := s.planRecapTask(tx, a, rc, recap, item, segments)
		if e != nil {
			return e
		}
		if !input.ConfirmAudience {
			return invalid("Confirm who can see the task.")
		}
		plan.basis.ReviewHash = input.ReviewHash
		messages := []string{recap.CallID}
		if e := s.intelligencePublicationFirstWrite(tx, a, plan.basis, recap.ConversationID, messages, plan.payload, plan.audience); e != nil {
			return e
		}
		result, e = s.createTaskFromApprovedActionItem(tx, a, ApprovedActionItem{CallID: recap.CallID, SourceHash: item.SourceHash, Approved: true, ApprovedBy: recap.CreatedBy, Task: plan.fields})
		if e != nil {
			return e
		}
		if e := s.recordIntelligencePublication(tx, a, plan.basis, "task", result.TaskID, recapTaskOperation, item.ID, plan.payload, result.Outcome); e != nil {
			return e
		}
		return tx.Model(&ConnectMeetingRecapItem{}).Where("id=? AND task_id IS NULL", item.ID).Updates(map[string]any{"task_id": result.TaskID, "task_outcome": result.Outcome, "task_at": time.Now().UTC()}).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, result)
}
