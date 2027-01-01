package platform

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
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

	// Origin of a recap (migration 133): a person asked for it, or the server
	// wrote it by itself as the minutes of a meeting. No route sets it.
	recapOriginPerson = "person"
	recapOriginAuto   = "auto"

	recapTaskOperation = "recap_task"
	recapNotice        = "Only the selected transcript segments are processed, by the configured local model. The draft can be wrong. Nothing is shared and no task is created until you review and approve it. Company admins can read transcripts and approved recaps; each of their reads is recorded."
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
	Origin     string `gorm:"size:16;not null;default:person"`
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
	// TaskTextHash is recapTaskTextHash of the task this item created, as
	// created ("" when the item only linked an existing task). It tells an
	// unedited task from one a person changed (scrubRecapTasks).
	TaskTextHash string `gorm:"size:64;not null;default:''"`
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
	call CommunicationCall
	room *conversationScope
	// outside: the caller is a company admin without access to the room. room
	// is then a read-only view of it.
	outside bool
	people  map[string]map[string]bool
}

// withRecapCall runs fn under the company, session, membership, room and call
// locks (READ COMMITTED), for a caller who has access to the room. Anyone
// else gets the uniform 404.
func (s *Server) withRecapCall(w http.ResponseWriter, r *http.Request, fn func(*gorm.DB, *access, *recapScope) error) error {
	return s.withRecapScope(w, r, false, fn)
}

// withRecapRead also admits a company admin who is not in the room: admins
// may read any transcript and recap of their company (product owner,
// 2026-12-17). fn must audit what it shows them.
func (s *Server) withRecapRead(w http.ResponseWriter, r *http.Request, fn func(*gorm.DB, *access, *recapScope) error) error {
	return s.withRecapScope(w, r, true, fn)
}

func (s *Server) withRecapScope(w http.ResponseWriter, r *http.Request, admins bool, fn func(*gorm.DB, *access, *recapScope) error) error {
	w.Header().Set("Cache-Control", "no-store")
	a, e := s.workReadAccess(r)
	if e != nil {
		return e
	}
	// READ COMMITTED, stated rather than left to the database default: the
	// T049 task seam needs it (a concurrent duplicate answers "existing"),
	// and createRecapTask runs the publication gate, the seam and the
	// publication record in this one transaction.
	var opts []*sql.TxOptions
	if s.db.Dialector.Name() == "postgres" {
		opts = append(opts, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
	}
	return s.withIntelligenceAccessTransaction(r, a, func(tx *gorm.DB) error {
		rc := &recapScope{}
		if e := tx.First(&rc.call, "company_id=? AND id=?", a.Company.ID, r.PathValue("call")).Error; errors.Is(e, gorm.ErrRecordNotFound) {
			return missing()
		} else if e != nil {
			return e
		}
		if e := lockRecapCall(tx, a.Company.ID, rc.call.ConversationID, rc.call.ID); e != nil {
			return e
		}
		rc.room, e = conversationAccess(tx, a.User.ID, a.Company.ID, rc.call.ConversationID)
		if e != nil && !isAPIError(e) {
			return e
		}
		if e != nil || rc.room.previewOnly() {
			if !admins || !leadership(a.Member.Role) {
				return missing()
			}
			var room Conversation
			if e := tx.First(&room, "company_id=? AND id=?", a.Company.ID, rc.call.ConversationID).Error; e != nil {
				return e
			}
			if !recapAdminReads(a, room) {
				return missing()
			}
			rc.outside, rc.room = true, recapAdminScope(a, room)
		}
		return fn(tx, a, rc)
	}, opts...)
}

// recapAdminReads: the admin rule applies to the caller in this room. Company
// admins never read direct-message call transcripts (product owner,
// 2026-12-17; T045's captionAdminRoomSQL), so neither recaps made from them.
func recapAdminReads(a *access, room Conversation) bool {
	return leadership(a.Member.Role) && room.Kind != "dm"
}

// recapAdminScope is how a company admin reads: the call's room, all of its
// history, and no right to take part in it.
func recapAdminScope(a *access, room Conversation) *conversationScope {
	return &conversationScope{CompanyID: a.Company.ID, UserID: a.User.ID, Role: "viewer", CompanyRole: a.Member.Role, AccessEpoch: a.Member.AccessEpoch, Version: room.Version, Conversation: room}
}

// recapPeople returns everyone who may use the transcript for their own part
// in the call and has access to the room and to that part of its history now.
// They are the only possible authors, recipients, owners and reviewers; a
// company admin's right to read does not add anyone. history is the room
// sequence of the recap (0 when there is none yet). It takes a fixed number
// of queries, however large the room is.
func (s *Server) recapPeople(tx *gorm.DB, a *access, rc *recapScope, transcriptID string, history int64) (map[string]bool, error) {
	if s.opts.Transcripts == nil {
		return nil, transcriptUnavailable()
	}
	key := transcriptID + "|" + strconv.FormatInt(history, 10)
	if known, ok := rc.people[key]; ok {
		return known, nil
	}
	ids, sequence, e := s.opts.Transcripts.Participants(tx, rc.call.CompanyID, transcriptID)
	if e != nil {
		return nil, e
	}
	if history > 0 {
		sequence = min(sequence, history)
	}
	room := rc.room.Conversation
	seats, banned := map[string]*ConversationMember{}, map[string]bool{}
	for _, chunk := range chunkStrings(ids, 500) {
		var rows []ConversationMember
		if e := tx.Where("company_id=? AND conversation_id=? AND user_id IN ?", room.CompanyID, room.ID, chunk).Find(&rows).Error; e != nil {
			return nil, e
		}
		for i := range rows {
			seats[rows[i].UserID] = &rows[i]
		}
		if !room.Public {
			continue
		}
		var bans []ConnectRoomBan
		if e := tx.Where("company_id=? AND conversation_id=? AND user_id IN ?", room.CompanyID, room.ID, chunk).Find(&bans).Error; e != nil {
			return nil, e
		}
		for _, ban := range bans {
			banned[ban.UserID] = true
		}
	}
	people := map[string]bool{}
	for _, id := range ids {
		window := resolveRoomWindow(room, seats[id], banned[id])
		if a.activeUser(id) && window.Allowed && !window.previewOnly() && window.From <= sequence {
			people[id] = true
		}
	}
	if rc.people == nil {
		rc.people = map[string]map[string]bool{}
	}
	rc.people[key] = people
	return people, nil
}

// How the caller may read a transcript.
const (
	recapReadsAsParticipant = "participant"
	recapReadsAsAdmin       = "company_admin"
)

// recapReader reports how the caller may read the transcript now, or "".
func (s *Server) recapReader(tx *gorm.DB, a *access, rc *recapScope, transcriptID string, history int64) (string, error) {
	people, e := s.recapPeople(tx, a, rc, transcriptID, history)
	if e != nil {
		return "", e
	}
	if people[a.User.ID] {
		return recapReadsAsParticipant, nil
	}
	if !recapAdminReads(a, rc.room.Conversation) {
		return "", nil
	}
	ok, e := s.opts.Transcripts.CanRead(tx, recapAdminScope(a, rc.room.Conversation), transcriptID)
	if e != nil || !ok {
		return "", e
	}
	return recapReadsAsAdmin, nil
}

// loadRecap finds a recap the caller may see: their own, one that was
// approved and addressed to them (it may have gone stale since), or, for a
// company admin, any recap that was approved. Drafts are their author's only.
// as is recapReadsAsAdmin when only the admin rule lets them read it.
func (s *Server) loadRecap(tx *gorm.DB, a *access, rc *recapScope, id string) (recap ConnectMeetingRecap, as string, e error) {
	e = lockCommunicationRow(tx, "UPDATE").First(&recap, "company_id=? AND call_id=? AND id=?", a.Company.ID, rc.call.ID, id).Error
	if errors.Is(e, gorm.ErrRecordNotFound) {
		return recap, "", missing()
	}
	if e != nil {
		return recap, "", e
	}
	addressed := recap.CreatedBy == a.User.ID
	if !addressed {
		var n int64
		if e := tx.Model(&ConnectMeetingRecapRecipient{}).Where("company_id=? AND recap_id=? AND user_id=?", a.Company.ID, recap.ID, a.User.ID).Count(&n).Error; e != nil {
			return recap, "", e
		}
		addressed = n > 0 && recap.State != recapStateDiscarded
	}
	as, e = s.recapAccess(tx, a, rc, recap, addressed)
	if e == nil && as == "" {
		e = missing()
	}
	return recap, as, e
}

// recapAccess applies the reading rule to one recap. Once its transcript is
// gone nobody can read that, so the recap's own people, and an admin, then
// still learn that it is stale (a stale recap holds no text).
func (s *Server) recapAccess(tx *gorm.DB, a *access, rc *recapScope, recap ConnectMeetingRecap, addressed bool) (string, error) {
	admin := recapAdminReads(a, rc.room.Conversation) && recap.ApprovedAt != nil && recap.State != recapStateDiscarded
	if !addressed && !admin {
		return "", nil
	}
	as, e := s.recapReader(tx, a, rc, recap.TranscriptID, recap.HistorySequence)
	if e != nil {
		return "", e
	}
	if as == "" {
		_, reason, e := s.currentTranscript(tx, recap.CompanyID, recap.CallID, recap.TranscriptID)
		switch {
		case e != nil || reason == "":
			return "", e
		case addressed && !rc.outside && recap.HistorySequence >= rc.room.HistoryFromSequence:
			as = recapReadsAsParticipant
		case admin:
			as = recapReadsAsAdmin
		}
	}
	if !addressed && as != "" {
		as = recapReadsAsAdmin
	}
	return as, nil
}

// auditAdminRead records what a company admin is about to see through the
// admin rule. It commits with the read: without the row nothing is sent.
func auditAdminRead(tx *gorm.DB, a *access, subject, action string, detail map[string]any) error {
	detail["as"] = recapReadsAsAdmin
	return connectAudit(tx, a.Company.ID, a.User.ID, subject, action, nil, detail)
}

// ownRecap is loadRecap for a change: only its author may make one, and only
// while they may contribute to the room.
func (s *Server) ownRecap(tx *gorm.DB, a *access, rc *recapScope, id string) (ConnectMeetingRecap, error) {
	recap, as, e := s.loadRecap(tx, a, rc, id)
	if e != nil {
		return recap, e
	}
	if recap.CreatedBy != a.User.ID || as != recapReadsAsParticipant || a.Member.Role == "viewer" || !rc.room.canPost() {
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
// liveRecap is refreshRecap for a request that returns the recap's text, or
// text made from it (sources, summary, items, task fields). While the recap
// is live it calls T045's auditTranscriptRead through the seam first: that
// re-checks T045's reader rule for the caller (transcriptAccess: captured
// people, the current host, company admins) and records every company
// admin's read, also an admin who took part. A refusal is the uniform 404.
func (s *Server) liveRecap(tx *gorm.DB, a *access, rc *recapScope, recap *ConnectMeetingRecap) ([]recapSegment, *IntelligenceJob, error) {
	segments, job, e := s.refreshRecap(tx, a, recap)
	if e != nil || !in(recap.State, recapStateDraft, recapStateApproved) {
		return segments, job, e
	}
	if e := s.opts.Transcripts.AuditRead(tx, rc.room, recap.TranscriptID); e != nil {
		return nil, nil, e
	}
	return segments, job, nil
}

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
		e := markRecapStale(tx, recap, recapStateStale, reason, "")
		if errors.Is(e, errRecapHeld) {
			e = missing()
		}
		return nil, nil, e
	}
	return segments, job, nil
}

// --- T046.01: selection ---------------------------------------------------

func segmentView(seg recapSegment) map[string]any {
	return map[string]any{"segmentId": seg.SegmentID, "revision": seg.Revision, "textHash": seg.TextHash, "speakerId": seg.SpeakerID, "speakerName": seg.SpeakerName, "startMs": seg.StartMS, "endMs": seg.EndMS, "text": seg.Text}
}

const recapSourcePage = 500

const (
	maxRecapRequestBytes = 64 << 10
	// A review at every advertised maximum, four bytes a character.
	maxRecapReviewBytes = 1 << 20
)

// decodeRecap reads a recap request strictly (no duplicate or unknown
// fields). Its limit fits the advertised maximum of the request.
func decodeRecap(w http.ResponseWriter, r *http.Request, out any, limit int) error {
	raw, e := io.ReadAll(http.MaxBytesReader(w, r.Body, int64(limit)))
	if e != nil || strictJSONWithin(raw, out, limit) != nil {
		return invalid("Send a valid recap request.")
	}
	return nil
}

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
	out := map[string]any{"available": true, "policyVersion": intelligencePolicy, "notice": recapNotice, "limits": map[string]int{"segments": maxRecapSegments, "characters": maxRecapCharacters, "bytes": maxRecapBytes}}
	if reason := s.recapUnavailable(); reason != "" {
		out["available"], out["reasonCode"] = false, reason
	}
	segments, transcripts := []map[string]any{}, []map[string]any{}
	e := s.withRecapRead(w, r, func(tx *gorm.DB, a *access, rc *recapScope) error {
		canPost := a.Member.Role != "viewer" && rc.room.canPost()
		out["canCreate"] = canPost
		if s.opts.Transcripts == nil {
			return nil
		}
		scope := rc.room
		if recapAdminReads(a, rc.room.Conversation) {
			scope = recapAdminScope(a, rc.room.Conversation)
		}
		listed, e := s.opts.Transcripts.ForCall(tx, scope, rc.call.ID)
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
			if rc.outside && len(listed) == 0 {
				return missing()
			}
			return nil
		}
		if !readable {
			return missing()
		}
		as, e := s.recapReader(tx, a, rc, chosen, 0)
		if e != nil {
			return e
		}
		if as == "" {
			return missing()
		}
		out["canCreate"] = canPost && as == recapReadsAsParticipant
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
				view = map[string]any{"segmentId": seg.SegmentID, "startMs": seg.StartMS, "endMs": seg.EndMS, "selectable": false, "reason": "withheld"}
			} else if len(seg.Text) > maxRecapSegmentBytes {
				view["selectable"], view["reason"] = false, "too_long"
			}
			segments = append(segments, view)
		}
		if end < len(all) {
			out["nextOffset"] = end
		}
		// T045's contract: its own audit (and reader re-check) before any
		// transcript text leaves, for an admin also as a participant.
		return s.opts.Transcripts.AuditRead(tx, rc.room, snapshot.ID)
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
	if e := decodeRecap(w, r, &input, maxRecapRequestBytes); e != nil {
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
		as, e := s.recapReader(tx, a, rc, input.TranscriptID, 0)
		if e != nil {
			return e
		}
		switch as {
		case "":
			return missing()
		case recapReadsAsAdmin:
			return denied()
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
		e = tx.First(&prior, "company_id=? AND created_by=? AND retry_key=?", a.Company.ID, a.User.ID, input.RetryKey).Error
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
		characters, bytes := recapSelectionSize(picked)
		tooLong := false
		for _, seg := range picked {
			tooLong = tooLong || len(seg.Text) > maxRecapSegmentBytes
		}
		if characters > maxRecapCharacters || bytes > maxRecapBytes || tooLong {
			return recapError(422, "selection_too_large", "This selection is too long for one recap. Choose fewer or shorter segments.")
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
	out := map[string]any{"id": recap.ID, "callId": recap.CallID, "occurrenceId": recap.OccurrenceID, "transcriptId": recap.TranscriptID, "state": recap.State, "createdBy": recap.CreatedBy, "mine": recap.CreatedBy == a.User.ID, "createdAt": recap.CreatedAt, "origin": recap.Origin}
	if recap.StaleReason != "" {
		out["staleReason"] = recap.StaleReason
	}
	if recap.ApprovedAt != nil {
		out["approvedAt"] = *recap.ApprovedAt
	}
	return out
}

func (s *Server) recapView(tx *gorm.DB, a *access, rc *recapScope, recap *ConnectMeetingRecap) (map[string]any, error) {
	segments, job, e := s.liveRecap(tx, a, rc, recap)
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
			owner := item.OwnerID
			if recap.Origin == recapOriginAuto && item.TaskID == nil {
				owner = "" // the server chooses nobody
			}
			views = append(views, map[string]any{"id": item.ID, "title": item.Title, "description": item.Description, "segmentIds": item.SegmentIDs, "ownerId": owner, "reviewerId": item.ReviewerID, "departmentId": item.DepartmentID, "dueDate": item.DueDate, "priority": item.Priority, "sourceHash": item.SourceHash, "task": task})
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
		people, e := s.recapPeople(tx, a, rc, recap.TranscriptID, recap.HistorySequence)
		if e != nil {
			return nil, e
		}
		out["canCreateTasks"] = dead == "" && a.Member.Role != "viewer" && rc.room.canPost() && people[a.User.ID]
		return out, nil
	}
	switch job.State {
	case "ready":
		// The only people offered as recipients, owners or reviewers.
		// Preview, approval and task creation check the chosen ones again.
		people, e := s.recapPeople(tx, a, rc, recap.TranscriptID, recap.HistorySequence)
		if e != nil {
			return nil, e
		}
		out["eligibleUserIds"] = sortedPeople(people)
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

func sortedPeople(people map[string]bool) []string {
	out := []string{}
	for id := range people {
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}

func (s *Server) listRecaps(w http.ResponseWriter, r *http.Request) error {
	out := []map[string]any{}
	e := s.withRecapRead(w, r, func(tx *gorm.DB, a *access, rc *recapScope) error {
		if s.opts.Transcripts == nil {
			return nil
		}
		var addressed []string
		if e := tx.Model(&ConnectMeetingRecapRecipient{}).Where("company_id=? AND user_id=? AND recap_id IN (?)", a.Company.ID, a.User.ID, tx.Model(&ConnectMeetingRecap{}).Select("id").Where("company_id=? AND call_id=?", a.Company.ID, rc.call.ID)).Pluck("recap_id", &addressed).Error; e != nil {
			return e
		}
		q := tx.Where("company_id=? AND call_id=? AND state<>?", a.Company.ID, rc.call.ID, recapStateDiscarded)
		if recapAdminReads(a, rc.room.Conversation) {
			q = q.Where("(created_by=? OR approved_at IS NOT NULL)", a.User.ID)
		} else {
			q = q.Where("(created_by=? OR id IN ?)", a.User.ID, append(addressed, ""))
		}
		var rows []ConnectMeetingRecap
		if e := q.Order("created_at DESC, id DESC").Limit(50).Find(&rows).Error; e != nil {
			return e
		}
		for _, recap := range rows {
			as, e := s.recapAccess(tx, a, rc, recap, recap.CreatedBy == a.User.ID || in(recap.ID, addressed...))
			if e != nil {
				return e
			}
			if as != "" { // no recap text: opening one is what is audited
				out = append(out, recapSummaryView(recap, a))
			}
		}
		if rc.outside && len(out) == 0 {
			listed, e := s.opts.Transcripts.ForCall(tx, rc.room, rc.call.ID)
			if e == nil && len(listed) == 0 {
				e = missing()
			}
			return e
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
	e := s.withRecapRead(w, r, func(tx *gorm.DB, a *access, rc *recapScope) error {
		recap, as, e := s.loadRecap(tx, a, rc, r.PathValue("recap"))
		if e != nil {
			return e
		}
		if out, e = s.recapView(tx, a, rc, &recap); e != nil || as != recapReadsAsAdmin {
			return e
		}
		// Two rows on purpose, written in this one transaction: recapView's
		// liveRecap wrote T045's connect_call_transcript_read (the contract
		// row every transcript-text read leaves, so one query per transcript
		// finds all reads of it, also through recaps); this one names the
		// recap and its state, which T045's row cannot. Only an admin reading
		// through the admin rule gets the second.
		return auditAdminRead(tx, a, "meeting_recap:"+recap.ID, "meeting_recap_read_by_admin", map[string]any{"callId": recap.CallID, "transcriptId": recap.TranscriptID, "state": recap.State})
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

// recapItemFields are the task fields of an approved item: the title and
// description the person reviewed, ending with the source times. The server
// adds no transcript text. The reviewed text may quote the meeting; nothing
// checks for that, and the reviewer sees the sources next to it.
func recapItemFields(item ConnectMeetingRecapItem, segments []recapSegment, origin string) (map[string]json.RawMessage, error) {
	times := []string{}
	for _, seg := range segments {
		times = append(times, recapTimestamp(seg.StartMS)+"-"+recapTimestamp(seg.EndMS))
	}
	from := "From an approved meeting recap."
	if origin == recapOriginAuto {
		from = "From the minutes of a meeting, written by the computer."
	}
	description := strings.TrimSpace(item.Description + "\n\n" + from + " Meeting times: " + strings.Join(times, ", ") + ".")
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
		return nil, nil, invalid("A recap needs 1 to 40 summary points, and has at most 40 action items and 500 recipients.")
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
		if _, e := recapTask(tx, a, item, cited, recap.Origin); e != nil {
			return nil, nil, e
		}
		people[in.OwnerID] = true
		if in.ReviewerID != "" {
			people[in.ReviewerID] = true
		}
		items = append(items, item)
	}
	blocked, e := s.recapBlocked(tx, a, rc, recap, sortedPeople(people))
	return items, blocked, e
}

// recapBlocked returns, sorted, the chosen people who may not use the
// transcript for their own part in the call.
func (s *Server) recapBlocked(tx *gorm.DB, a *access, rc *recapScope, recap ConnectMeetingRecap, chosen []string) ([]string, error) {
	people, e := s.recapPeople(tx, a, rc, recap.TranscriptID, recap.HistorySequence)
	if e != nil {
		return nil, e
	}
	blocked := []string{}
	for _, id := range chosen {
		if !people[id] {
			blocked = append(blocked, id)
		}
	}
	sort.Strings(blocked)
	return blocked, nil
}

func recapTask(tx *gorm.DB, a *access, item ConnectMeetingRecapItem, segments []recapSegment, origin string) (Task, error) {
	fields, e := recapItemFields(item, segments, origin)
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
	return recapError(409, "recap_destination_denied", "Some of the chosen people did not take part in this transcript, or can no longer open it. Remove them, or choose people from the meeting.")
}

// reviewRecap is the shared first half of preview and approval. A recap that
// turns out to be stale is marked so in this transaction; the refusal is
// returned separately, after the commit.
func (s *Server) reviewRecap(w http.ResponseWriter, r *http.Request, fn func(*gorm.DB, *access, *recapScope, *ConnectMeetingRecap, []recapSegment, *recapReview) error) error {
	var v recapReview
	if e := decodeRecap(w, r, &v, maxRecapReviewBytes); e != nil {
		return e
	}
	var refused error
	e := s.withRecapCall(w, r, func(tx *gorm.DB, a *access, rc *recapScope) error {
		recap, e := s.ownRecap(tx, a, rc, r.PathValue("recap"))
		if e != nil {
			return e
		}
		segments, _, e := s.liveRecap(tx, a, rc, &recap)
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
// as long as they can open it, also in an archived room. The minutes that the
// server wrote go together with the record they were made from.
func (s *Server) discardRecap(w http.ResponseWriter, r *http.Request) error {
	state := ""
	var after func(context.Context)
	e := s.withRecapCall(w, r, func(tx *gorm.DB, a *access, rc *recapScope) error {
		recap, _, e := s.loadRecap(tx, a, rc, r.PathValue("recap"))
		if e != nil {
			return e
		}
		if recap.CreatedBy != a.User.ID {
			return denied()
		}
		if recap.Origin == recapOriginAuto && recap.State == recapStateApproved {
			after, e = s.deleteMinutes(tx, rc.room, &recap, a.User.ID)
		} else {
			e = markRecapStale(tx, &recap, recapStateDiscarded, "", a.User.ID)
		}
		state = recap.State // a recap that was already stale stays stale
		return e
	})
	if e != nil {
		return e
	}
	if after != nil {
		after(context.WithoutCancel(r.Context()))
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
	// roleReaders can open the task by role but did not take part in the
	// transcript.
	roleReaders []string
	// existing is the task this action already became, and differences are
	// the reviewed fields it does not have. Linking changes nothing in it.
	existing    *Task
	differences []map[string]any
}

// planRecapTask prepares the task and its audience. The owner and reviewer
// must be able to read the sources. Other people who can open the task by
// role (leaders, viewers, managers) are listed, and the author confirms them.
func (s *Server) planRecapTask(tx *gorm.DB, a *access, rc *recapScope, recap ConnectMeetingRecap, item ConnectMeetingRecapItem, segments []recapSegment) (recapTaskPlan, error) {
	plan := recapTaskPlan{}
	if recap.Origin == recapOriginAuto {
		// Nobody was chosen: the task belongs to the person who makes it.
		item.OwnerID = a.User.ID
	}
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
	chosen := []string{item.OwnerID}
	if item.ReviewerID != "" {
		chosen = append(chosen, item.ReviewerID)
	}
	blocked, e := s.recapBlocked(tx, a, rc, recap, chosen)
	if e != nil {
		return plan, e
	}
	if len(blocked) > 0 {
		return plan, recapDestinationDenied()
	}
	task, e := recapTask(tx, a, item, cited, recap.Origin)
	if e != nil {
		return plan, e
	}
	// The same approved action may already be a task, through another recap.
	var prior CommunicationActionItemTask
	if e := tx.First(&prior, "company_id=? AND source_hash=?", a.Company.ID, item.SourceHash).Error; e == nil {
		existing, e := scopedTask(tx, a, prior.TaskID)
		if isAPIError(e) {
			return plan, recapError(409, "recap_task_unavailable", "This action is already a task that you cannot open. Ask a company admin about it.")
		}
		if e != nil {
			return plan, e
		}
		plan.existing, plan.differences = &existing, recapTaskDifferences(task, existing)
		task = existing
	} else if !errors.Is(e, gorm.ErrRecordNotFound) {
		return plan, e
	}
	plan.audience = taskAudience(a, task)
	sort.Strings(plan.audience)
	if plan.roleReaders, e = s.recapBlocked(tx, a, rc, recap, plan.audience); e != nil {
		return plan, e
	}
	if recap.Origin != recapOriginAuto {
		var job IntelligenceJob
		if e := tx.Omit("result_json").First(&job, "id=? AND company_id=?", *recap.JobID, recap.CompanyID).Error; e != nil {
			return plan, e
		}
		if job.State != "ready" || !job.ExpiresAt.After(time.Now()) {
			return plan, recapError(409, "recap_basis_expired", "This recap can no longer create tasks: its draft expired, or your access changed. Generate it again.")
		}
		plan.basis = &IntelligenceBasis{JobID: job.ID, ResultHash: job.ResultHash, SourceSetHash: job.SourceSetHash, operation: meetingRecapOperation}
	}
	if plan.fields, e = recapItemFields(item, cited, recap.Origin); e != nil {
		return plan, e
	}
	plan.payload = map[string]any{"recapId": recap.ID, "itemId": item.ID, "sourceHash": item.SourceHash, "task": plan.fields, "roleReaderIds": plan.roleReaders, "intelligenceBasis": plan.basis}
	if plan.existing != nil { // the confirmation covers the task as it is now
		plan.payload["existingTaskId"], plan.payload["differences"] = plan.existing.ID, plan.differences
	}
	return plan, nil
}

// recapTaskDifferences lists the reviewed fields that the existing task does
// not have. Descriptions are only reported as different: they can be long.
func recapTaskDifferences(reviewed, existing Task) []map[string]any {
	out := []map[string]any{}
	for _, field := range []struct{ name, approved, existing string }{
		{"title", reviewed.Title, existing.Title}, {"ownerId", reviewed.OwnerID, existing.OwnerID}, {"dueDate", reviewed.DueDate, existing.DueDate},
		{"reviewerId", reviewed.ReviewerID, existing.ReviewerID}, {"departmentId", reviewed.DepartmentID, existing.DepartmentID}, {"priority", reviewed.Priority, existing.Priority},
	} {
		if field.approved != field.existing {
			out = append(out, map[string]any{"field": field.name, "approved": field.approved, "existing": field.existing})
		}
	}
	if reviewed.Description != existing.Description {
		out = append(out, map[string]any{"field": "description"})
	}
	return out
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
		segments, _, e := s.liveRecap(tx, a, rc, &recap)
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
		hash, e := s.recapTaskReviewHash(tx, a, recap, plan)
		if e != nil {
			return e
		}
		out = map[string]any{"outcome": "created", "fields": plan.fields, "audienceUserIds": plan.audience, "roleReaderIds": plan.roleReaders, "reviewHash": hash,
			"notice": "The task is visible to the listed people. Some may open it by role although they did not take part in the transcript. Roles can change this later."}
		if plan.existing != nil {
			view := taskLinkPreview(*plan.existing)
			view["ownerId"] = plan.existing.OwnerID
			out["outcome"], out["existingTask"], out["differences"] = "existing", view, plan.differences
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, out)
}

// recapTaskReviewHash binds the confirmation of the author to what they saw.
func (s *Server) recapTaskReviewHash(tx *gorm.DB, a *access, recap ConnectMeetingRecap, plan recapTaskPlan) (string, error) {
	if recap.Origin == recapOriginAuto {
		return minutesTaskHash(a, recap, plan)
	}
	m, e := s.intelligencePublicationManifest(tx, a, plan.basis, true)
	if e != nil {
		return "", e
	}
	if e = intelligencePublicationScope(m, recap.ConversationID, []string{recap.CallID}); e != nil {
		return "", e
	}
	return intelligenceReviewedHash(a, plan.basis, plan.payload, plan.audience), nil
}

// admitRecapTask is the gate before the first write of a task: the reviewed
// task must still be the current one.
func (s *Server) admitRecapTask(tx *gorm.DB, a *access, recap ConnectMeetingRecap, plan recapTaskPlan, reviewHash string) error {
	if recap.Origin == recapOriginAuto {
		current, e := minutesTaskHash(a, recap, plan)
		if e == nil && reviewHash != current {
			e = conflict()
		}
		return e
	}
	plan.basis.ReviewHash = reviewHash
	return s.intelligencePublicationFirstWrite(tx, a, plan.basis, recap.ConversationID, []string{recap.CallID}, plan.payload, plan.audience)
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
		if e := s.admitRecapTask(tx, a, recap, plan, input.ReviewHash); e != nil {
			return e
		}
		if plan.existing != nil {
			// Already work, through another recap: link it as it is. The seam
			// would refuse an item whose owner or date differ from the first.
			result = ActionItemTaskResult{TaskID: plan.existing.ID, Outcome: "existing"}
		} else if result, e = s.createTaskFromApprovedActionItem(tx, a, ApprovedActionItem{CallID: recap.CallID, SourceHash: item.SourceHash, Approved: true, ApprovedBy: recap.CreatedBy, Task: plan.fields}); e != nil {
			return e
		}
		if e := s.recordIntelligencePublication(tx, a, plan.basis, "task", result.TaskID, recapTaskOperation, item.ID, plan.payload, result.Outcome); e != nil {
			return e
		}
		link := map[string]any{"task_id": result.TaskID, "task_outcome": result.Outcome, "task_at": time.Now().UTC()}
		if result.Outcome == "created" {
			var task Task
			if e := tx.Select("id", "title", "description").First(&task, "company_id=? AND id=?", a.Company.ID, result.TaskID).Error; e != nil {
				return e
			}
			link["task_text_hash"] = recapTaskTextHash(task.Title, task.Description)
		}
		return tx.Model(&ConnectMeetingRecapItem{}).Where("id=? AND task_id IS NULL", item.ID).Updates(link).Error
	})
	if e != nil {
		return e
	}
	return respond(w, 200, result)
}
