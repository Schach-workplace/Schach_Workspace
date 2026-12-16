package platform

import (
	"errors"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T044: call recording with per-participant consent and private artifacts.
//
// Policy (T002.03 and the product owner's binding decisions):
//   - recording is off by default and only the host may start or stop it
//     (meetingCanRecord, the T039 seam below);
//   - nothing is captured until every person in the call has consented. The
//     consent subjects are the host and every participant whose device is
//     connected to media (connecting, media_active, reconnecting). Declining
//     while the request waits fails it for everyone; declining later (a
//     withdrawal) stops the recording at once (fail closed). A decline by a
//     person who is not connected only keeps that person out: while a
//     recording is pending or running, a join token (and the transport
//     upgrade) is refused to anyone who has not consented
//     (recording_consent_required), so a late joiner consents before any
//     media flows;
//   - every person is told: a realtime hint (call_recording_changed), the
//     recording view on GET /calls/{id} and on the join token, and a plain
//     notice message in the room for clients that predate T044;
//   - artifacts are private: only the host and the people who consented may
//     list or play them, re-checked on every read and while bytes stream, and
//     never before the reader's room history window. They are retained for
//     90 days, then deleted by the media cleanup job.
//
// The state machine (connect_call_recordings.state):
//
//	consent_pending -> requested (everyone consented; egress start queued)
//	requested -> recording (provider egress running) | stopping | processing | failed
//	recording -> stopping | processing | failed
//	stopping -> processing | failed (nothing was captured)
//	processing -> ready | failed (verify, scan and store the output)
//	ready -> expired (retention) | deleted (host)
//	failed -> deleted
//
// Every change writes a connect_call_recording_transitions row and a
// connect: audit entry, and appends call_recording_changed to the room.

const (
	recordingRequested      = "requested"
	recordingConsentPending = "consent_pending"
	recordingRecording      = "recording"
	recordingStopping       = "stopping"
	recordingProcessing     = "processing"
	recordingReady          = "ready"
	recordingFailed         = "failed"
	recordingExpired        = "expired"
	recordingDeleted        = "deleted"
)

var (
	recordingActiveStates  = []string{recordingRequested, recordingConsentPending, recordingRecording, recordingStopping}
	recordingCaptureStates = []string{recordingRequested, recordingRecording, recordingStopping}
	recordingTransitions   = map[string][]string{
		recordingConsentPending: {recordingRequested, recordingFailed},
		recordingRequested:      {recordingRecording, recordingStopping, recordingProcessing, recordingFailed},
		recordingRecording:      {recordingStopping, recordingProcessing, recordingFailed},
		recordingStopping:       {recordingProcessing, recordingFailed},
		recordingProcessing:     {recordingReady, recordingFailed},
		recordingReady:          {recordingExpired, recordingDeleted},
		recordingFailed:         {recordingDeleted},
	}
	// recordingSubjectStates are the participant states whose device is (or
	// is about to be) connected to media: those people are captured.
	recordingSubjectStates = []string{participantConnecting, participantMediaActive, participantReconnecting}
)

const (
	// maxRecordingRetentionDays is the product decision (T002.03): 90 days.
	// A deployment may keep recordings for less, never for longer.
	maxRecordingRetentionDays     = 90
	defaultRecordingConsentWindow = 2 * time.Minute
	defaultRecordingMaxBytes      = int64(8 << 30)
	recordingEgressPoll           = 15 * time.Second
	// recordingFailureShown: how long the call's status still reports a
	// request that just failed, so every client can say so.
	recordingFailureShown = time.Minute
)

const eventCallRecordingChanged = "call_recording_changed"

type ConnectCallRecording struct {
	ID                string     `gorm:"primaryKey;size:80"`
	CompanyID         string     `gorm:"size:80;not null;uniqueIndex:connect_call_recordings_retry,priority:1;index:connect_call_recordings_room,priority:1"`
	ConversationID    string     `gorm:"size:80;not null;index:connect_call_recordings_room,priority:2"`
	CallID            string     `gorm:"size:80;not null"`
	RequestedBy       string     `gorm:"size:80;not null;uniqueIndex:connect_call_recordings_retry,priority:2"`
	RetryKey          string     `gorm:"size:100;not null;uniqueIndex:connect_call_recordings_retry,priority:3"`
	State             string     `gorm:"size:20;not null"`
	Reason            string     `gorm:"size:40;not null;default:''"`
	Version           int64      `gorm:"not null;default:1"`
	AudioOnly         bool       `gorm:"not null;default:false"`
	HistorySequence   int64      `gorm:"not null;default:0"`
	NoticeMessageID   string     `gorm:"size:80;not null;default:''"`
	EgressID          string     `gorm:"size:120;not null;default:''"`
	EgressOutput      string     `gorm:"size:200;not null;default:''"`
	EgressSize        int64      `gorm:"not null;default:0"`
	EgressCheckedAt   *time.Time `gorm:""`
	ArtifactKey       string     `gorm:"size:80;not null;default:''"`
	ArtifactSize      int64      `gorm:"not null;default:0"`
	ArtifactSHA256    string     `gorm:"column:artifact_sha256;size:64;not null;default:''"`
	ArtifactMime      string     `gorm:"size:40;not null;default:''"`
	ConsentDeadlineAt time.Time  `gorm:"not null"`
	RequestedAt       time.Time  `gorm:"not null;index:connect_call_recordings_room,priority:3"`
	StartedAt         *time.Time
	StoppedAt         *time.Time
	ReadyAt           *time.Time
	ExpiresAt         *time.Time
	EndedAt           *time.Time
	UpdatedAt         time.Time `gorm:"not null"`
}

func (ConnectCallRecording) TableName() string { return "connect_call_recordings" }

type ConnectCallRecordingConsent struct {
	RecordingID string    `gorm:"primaryKey;size:80"`
	UserID      string    `gorm:"primaryKey;size:80"`
	CompanyID   string    `gorm:"size:80;not null"`
	Decision    string    `gorm:"size:16;not null"`
	Source      string    `gorm:"size:16;not null"`
	Version     int64     `gorm:"not null;default:1"`
	DecidedAt   time.Time `gorm:"not null"`
}

func (ConnectCallRecordingConsent) TableName() string { return "connect_call_recording_consents" }

type ConnectCallRecordingTransition struct {
	ID          string    `gorm:"primaryKey;size:80"`
	CompanyID   string    `gorm:"size:80;not null"`
	RecordingID string    `gorm:"size:80;not null;index:connect_call_recording_transitions_recording,priority:1"`
	FromState   string    `gorm:"size:20;not null;default:''"`
	ToState     string    `gorm:"size:20;not null"`
	Reason      string    `gorm:"size:40;not null;default:''"`
	Actor       string    `gorm:"size:80;not null;default:''"`
	CreatedAt   time.Time `gorm:"not null;index:connect_call_recording_transitions_recording,priority:2"`
}

func (ConnectCallRecordingTransition) TableName() string { return "connect_call_recording_transitions" }

func recordingUnavailable() error {
	return &apiError{503, "recording_unavailable", "Recording is not available on this server.", nil}
}
func recordingActiveError() error {
	return &apiError{409, "recording_active", "This call already has a recording in progress.", nil}
}
func recordingHostAbsent() error {
	return &apiError{409, "recording_host_absent", "Join the call before you start recording it.", nil}
}
func recordingNotActive() error {
	return &apiError{409, "recording_not_active", "This recording is no longer in progress.", nil}
}
func recordingConsentRequired() error {
	return &apiError{409, "recording_consent_required", "This call is being recorded or is about to be. Consent to the recording before you join.", nil}
}

// recordingAvailable: the recorder is configured and the company is approved
// for recording (off by default, T002.03 and E023).
func (s *Server) recordingAvailable(companyID string) bool {
	return s.callsConfigured() && s.opts.RecordingEgress != nil &&
		(in("*", s.opts.RecordingCompanies...) || in(companyID, s.opts.RecordingCompanies...))
}

func (s *Server) recordingRetention() time.Duration {
	days := s.opts.RecordingRetentionDays
	if days <= 0 || days > maxRecordingRetentionDays {
		days = maxRecordingRetentionDays
	}
	return time.Duration(days) * 24 * time.Hour
}

func (s *Server) recordingConsentWindow() time.Duration {
	if s.opts.RecordingConsentWindow > 0 {
		return s.opts.RecordingConsentWindow
	}
	return defaultRecordingConsentWindow
}

func (s *Server) recordingMaxBytes() int64 {
	if s.opts.RecordingMaxBytes > 0 {
		return s.opts.RecordingMaxBytes
	}
	return defaultRecordingMaxBytes
}

// meetingCanRecord is the T039 seam (merge contract): true only for the
// current host of the call, who must also still hold the room's call right.
// Until T039 (host roles and moderation) lands, the host of a call linked to
// a meeting occurrence is the meeting's organizer, and the host of any other
// room call is the person who started it (the stricter of "call starter" and
// "room manager"). T039 replaces this body with its host check; every start
// and stop path, and the reconciler's permission re-check, call only this.
// There is no co-host and no admin override.
func meetingCanRecord(tx *gorm.DB, a *conversationScope, call CommunicationCall) (bool, error) {
	if a == nil || a.UserID == "" || !a.can(roomCall) {
		return false, nil
	}
	var occurrence ConnectMeetingOccurrence
	e := tx.Where("company_id=? AND call_id=?", a.CompanyID, call.ID).Order("start_at DESC, id").First(&occurrence).Error
	if e == nil {
		var meeting ConnectMeeting
		if e := tx.First(&meeting, "company_id=? AND id=?", a.CompanyID, occurrence.MeetingID).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return false, nil
			}
			return false, e
		}
		return meeting.OrganizerID == a.UserID, nil
	}
	if e != gorm.ErrRecordNotFound {
		return false, e
	}
	return call.CreatedBy == a.UserID, nil
}

func recordingTransitionAllowed(from, to string) bool { return in(to, recordingTransitions[from]...) }

// moveRecording applies one state change with its timestamps, the
// transition audit row and a connect: audit entry. A change the state
// machine does not allow is ignored (false).
func (s *Server) moveRecording(tx *gorm.DB, rec *ConnectCallRecording, to, reason, actor string, now time.Time) (bool, error) {
	return moveRecordingState(tx, rec, to, reason, actor, now, s.recordingRetention())
}

// moveRecordingState is moveRecording with an explicit retention (only the
// move to ready reads it).
func moveRecordingState(tx *gorm.DB, rec *ConnectCallRecording, to, reason, actor string, now time.Time, retention time.Duration) (bool, error) {
	from := rec.State
	if from == to || !recordingTransitionAllowed(from, to) {
		return false, nil
	}
	rec.State, rec.Reason, rec.UpdatedAt = to, reason, now
	rec.Version++
	switch to {
	case recordingRecording:
		if rec.StartedAt == nil {
			rec.StartedAt = &now
		}
	case recordingStopping, recordingProcessing:
		if rec.StoppedAt == nil {
			rec.StoppedAt = &now
		}
	case recordingReady:
		if retention <= 0 {
			retention = maxRecordingRetentionDays * 24 * time.Hour
		}
		expires := now.Add(retention)
		rec.ReadyAt, rec.ExpiresAt = &now, &expires
	case recordingFailed, recordingExpired, recordingDeleted:
		rec.EndedAt = &now
	}
	if e := tx.Save(rec).Error; e != nil {
		return false, e
	}
	if e := recordingTransitionAudit(tx, *rec, from, actor, now); e != nil {
		return false, e
	}
	// Bytes that must not outlive this state (the staged output once it is
	// stored, every byte of a failed, expired or deleted recording) are
	// removed by a durable job queued in the same commit.
	if from != recordingConsentPending && in(to, recordingReady, recordingFailed, recordingExpired, recordingDeleted) {
		if e := enqueueRecordingDiscard(tx, *rec, now); e != nil {
			return false, e
		}
	}
	return true, nil
}

// requeueRecordingStop queues the provider stop again even when an earlier
// stop job finished: an egress appeared, or kept capturing, after it.
func requeueRecordingStop(tx *gorm.DB, rec ConnectCallRecording) error {
	return tx.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "recording_id"}, {Name: "operation"}},
		DoUpdates: clause.AssignmentColumns([]string{"done", "attempts", "lease_until", "lease_token"}),
	}).Create(&ConnectCallRecordingJob{RecordingID: rec.ID, Operation: "stop", CompanyID: rec.CompanyID, CreatedAt: time.Now().UTC()}).Error
}

// enqueueRecordingDiscard queues (or re-queues) the removal of bytes a
// recording may no longer hold.
func enqueueRecordingDiscard(tx *gorm.DB, rec ConnectCallRecording, now time.Time) error {
	return tx.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "recording_id"}, {Name: "operation"}},
		DoUpdates: clause.AssignmentColumns([]string{"done", "attempts", "lease_until", "lease_token"}),
	}).Create(&ConnectCallRecordingJob{RecordingID: rec.ID, Operation: "discard", CompanyID: rec.CompanyID, CreatedAt: now}).Error
}

func recordingTransitionAudit(tx *gorm.DB, rec ConnectCallRecording, from, actor string, now time.Time) error {
	if e := tx.Create(&ConnectCallRecordingTransition{ID: newID("crt"), CompanyID: rec.CompanyID, RecordingID: rec.ID, FromState: from, ToState: rec.State, Reason: rec.Reason, Actor: actor, CreatedAt: now}).Error; e != nil {
		return e
	}
	auditActor := actor
	if auditActor == "" {
		auditActor = "system"
	}
	return connectAudit(tx, rec.CompanyID, auditActor, "call:"+rec.CallID, "connect_call_recording_state",
		map[string]any{"recordingId": rec.ID, "state": from}, map[string]any{"recordingId": rec.ID, "state": rec.State, "reason": rec.Reason})
}

func enqueueRecordingJob(tx *gorm.DB, rec ConnectCallRecording, operation string) error {
	return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&ConnectCallRecordingJob{RecordingID: rec.ID, Operation: operation, CompanyID: rec.CompanyID, CreatedAt: time.Now().UTC()}).Error
}

// activeRecording returns the call's pending or running recording.
func activeRecording(tx *gorm.DB, companyID, callID string, lock bool) (*ConnectCallRecording, error) {
	var rec ConnectCallRecording
	q := tx
	if lock {
		q = lockCommunicationRow(tx, "UPDATE")
	}
	e := q.Where("company_id=? AND call_id=? AND state IN ?", companyID, callID, recordingActiveStates).Order("requested_at DESC, id").First(&rec).Error
	if e == gorm.ErrRecordNotFound {
		return nil, nil
	}
	if e != nil {
		return nil, e
	}
	return &rec, nil
}

// recordingSubjects are the people a recording captures: the host and every
// participant whose device is connected (or connecting) to media. A person
// who did not leave by themselves (a timeout, a revocation) may still hold
// a provider connection for a moment, so they count for the reconnect grace.
func recordingSubjects(tx *gorm.DB, rec ConnectCallRecording) ([]string, error) {
	var users []string
	if e := tx.Model(&CommunicationCallParticipant{}).
		Where("call_id=? AND (state IN ? OR (state=? AND reason<>? AND signaling_at IS NOT NULL AND left_at>?))",
			rec.CallID, recordingSubjectStates, participantLeft, "user_left", time.Now().UTC().Add(-callReconnectGrace)).
		Pluck("user_id", &users).Error; e != nil {
		return nil, e
	}
	seen := map[string]bool{rec.RequestedBy: true}
	out := []string{rec.RequestedBy}
	for _, u := range users {
		if !seen[u] {
			seen[u] = true
			out = append(out, u)
		}
	}
	sort.Strings(out)
	return out, nil
}

func recordingDecisions(tx *gorm.DB, recordingID string) (map[string]string, error) {
	var rows []ConnectCallRecordingConsent
	if e := tx.Where("recording_id=?", recordingID).Find(&rows).Error; e != nil {
		return nil, e
	}
	out := make(map[string]string, len(rows))
	for _, row := range rows {
		out[row.UserID] = row.Decision
	}
	return out, nil
}

// recordingConsentGaps returns the subjects without a granted decision.
func recordingConsentGaps(tx *gorm.DB, rec ConnectCallRecording) ([]string, []string, error) {
	subjects, e := recordingSubjects(tx, rec)
	if e != nil {
		return nil, nil, e
	}
	decisions, e := recordingDecisions(tx, rec.ID)
	if e != nil {
		return nil, nil, e
	}
	pending := []string{}
	for _, u := range subjects {
		if decisions[u] != "granted" {
			pending = append(pending, u)
		}
	}
	return subjects, pending, nil
}

// advanceRecordingConsent moves a consent_pending recording to requested
// (and queues the egress start) once every subject has consented.
func advanceRecordingConsent(tx *gorm.DB, rec *ConnectCallRecording, actor string, now time.Time) (bool, error) {
	if rec.State != recordingConsentPending {
		return false, nil
	}
	_, pending, e := recordingConsentGaps(tx, *rec)
	if e != nil || len(pending) > 0 {
		return false, e
	}
	moved, e := moveRecordingState(tx, rec, recordingRequested, "consented", actor, now, 0)
	if e != nil || !moved {
		return moved, e
	}
	return true, enqueueRecordingJob(tx, *rec, "start")
}

// stopRecordingLocked ends a pending or running recording fail-closed: a
// request still waiting for consent fails (nothing was captured), a running
// one moves to stopping and queues the provider stop.
func stopRecordingLocked(tx *gorm.DB, rec *ConnectCallRecording, pendingReason, runningReason, actor string, now time.Time) (bool, error) {
	switch rec.State {
	case recordingConsentPending:
		return moveRecordingState(tx, rec, recordingFailed, pendingReason, actor, now, 0)
	case recordingRequested, recordingRecording:
		moved, e := moveRecordingState(tx, rec, recordingStopping, runningReason, actor, now, 0)
		if e != nil || !moved {
			return moved, e
		}
		return true, enqueueRecordingJob(tx, *rec, "stop")
	}
	return false, nil
}

// stopCallRecordingsLocked stops the call's recording when the call ends
// (finishCall, in the terminal commit).
func stopCallRecordingsLocked(tx *gorm.DB, scope *conversationScope, call CommunicationCall, actor string, now time.Time) error {
	rec, e := activeRecording(tx, call.CompanyID, call.ID, true)
	if e != nil || rec == nil {
		return e
	}
	changed, e := stopRecordingLocked(tx, rec, "call_ended", "call_ended", actor, now)
	if e != nil || !changed {
		return e
	}
	return appendCommunicationEventWithCall(tx, scope, eventCallRecordingChanged, "", 0, call.ID)
}

// recordingJoinRefusal refuses media to a person who has not consented to
// the call's pending or running recording.
func recordingJoinRefusal(tx *gorm.DB, companyID, callID, userID string) error {
	rec, e := activeRecording(tx, companyID, callID, false)
	if e != nil || rec == nil {
		return e
	}
	if rec.RequestedBy == userID {
		return nil
	}
	var consent ConnectCallRecordingConsent
	if e := tx.First(&consent, "recording_id=? AND user_id=?", rec.ID, userID).Error; e == gorm.ErrRecordNotFound {
		return recordingConsentRequired()
	} else if e != nil {
		return e
	}
	if consent.Decision != "granted" {
		return recordingConsentRequired()
	}
	return nil
}

// recordingViewer reports whether a reader may see (list or play) a
// recording: the host, or a person who consented and really was in the call
// (the transport gateway upgraded one of their grants; consenting alone
// never buys access), and never a recording older than the reader's room
// history window.
func recordingViewer(tx *gorm.DB, a *conversationScope, rec ConnectCallRecording) (bool, error) {
	if rec.CompanyID != a.CompanyID || rec.ConversationID != a.Conversation.ID || rec.HistorySequence < a.HistoryFromSequence || rec.State == recordingDeleted {
		return false, nil
	}
	if rec.RequestedBy == a.UserID {
		return true, nil
	}
	var consent ConnectCallRecordingConsent
	if e := tx.First(&consent, "recording_id=? AND user_id=?", rec.ID, a.UserID).Error; e == gorm.ErrRecordNotFound {
		return false, nil
	} else if e != nil {
		return false, e
	}
	if consent.Decision != "granted" {
		return false, nil
	}
	var joined int64
	e := tx.Model(&CommunicationCallGrant{}).Where("company_id=? AND call_id=? AND user_id=? AND joined_at IS NOT NULL", a.CompanyID, rec.CallID, a.UserID).Count(&joined).Error
	return joined > 0, e
}

func recordingPlayable(rec ConnectCallRecording, now time.Time) bool {
	return rec.State == recordingReady && rec.ArtifactKey != "" && rec.ExpiresAt != nil && now.Before(*rec.ExpiresAt)
}

type callRecordingView struct {
	ID              string     `json:"id"`
	CallID          string     `json:"callId"`
	ConversationID  string     `json:"conversationId"`
	State           string     `json:"state"`
	Reason          string     `json:"reason"`
	RequestedBy     string     `json:"requestedBy"`
	RequestedAt     time.Time  `json:"requestedAt"`
	StartedAt       *time.Time `json:"startedAt"`
	StoppedAt       *time.Time `json:"stoppedAt"`
	ReadyAt         *time.Time `json:"readyAt"`
	ExpiresAt       *time.Time `json:"expiresAt"`
	Size            int64      `json:"size"`
	MimeType        string     `json:"mimeType"`
	Version         int64      `json:"version"`
	MyConsent       string     `json:"myConsent"`
	PendingUserIDs  []string   `json:"pendingUserIds"`
	ConsentRequired int        `json:"consentRequired"`
	ConsentGranted  int        `json:"consentGranted"`
	Capturing       bool       `json:"capturing"`
	CanStop         bool       `json:"canStop"`
	CanPlay         bool       `json:"canPlay"`
	CanDelete       bool       `json:"canDelete"`
}

// recordingView renders a recording for one viewer; host is the viewer's
// current meetingCanRecord answer for the call.
func recordingView(tx *gorm.DB, rec ConnectCallRecording, viewer string, host, viewerAllowed bool, now time.Time) (*callRecordingView, error) {
	view := &callRecordingView{ID: rec.ID, CallID: rec.CallID, ConversationID: rec.ConversationID, State: rec.State, Reason: rec.Reason, RequestedBy: rec.RequestedBy, RequestedAt: rec.RequestedAt,
		StartedAt: rec.StartedAt, StoppedAt: rec.StoppedAt, ReadyAt: rec.ReadyAt, ExpiresAt: rec.ExpiresAt, Version: rec.Version, PendingUserIDs: []string{},
		Capturing: in(rec.State, recordingCaptureStates...)}
	if rec.State == recordingReady {
		view.Size, view.MimeType = rec.ArtifactSize, rec.ArtifactMime
	}
	decisions, e := recordingDecisions(tx, rec.ID)
	if e != nil {
		return nil, e
	}
	active := in(rec.State, recordingActiveStates...)
	switch {
	case decisions[viewer] != "":
		view.MyConsent = decisions[viewer]
	case active:
		view.MyConsent = "pending"
	default:
		view.MyConsent = "not_required"
	}
	if active {
		subjects, pending, e := recordingConsentGaps(tx, rec)
		if e != nil {
			return nil, e
		}
		view.PendingUserIDs = pending
		view.ConsentRequired, view.ConsentGranted = len(subjects), len(subjects)-len(pending)
	}
	view.CanStop = host && in(rec.State, recordingConsentPending, recordingRequested, recordingRecording)
	view.CanPlay = viewerAllowed && recordingPlayable(rec, now)
	view.CanDelete = viewerAllowed && rec.RequestedBy == viewer && in(rec.State, recordingReady, recordingFailed)
	return view, nil
}

// callRecordingSummary is the additive recording field of GET /calls/{id}
// and of the join token: the pending or running recording, or nil.
func callRecordingSummary(tx *gorm.DB, a *conversationScope, call CommunicationCall) (*callRecordingView, error) {
	rec, e := activeRecording(tx, a.CompanyID, call.ID, false)
	if e != nil || rec == nil {
		return nil, e
	}
	host, e := meetingCanRecord(tx, a, call)
	if e != nil {
		return nil, e
	}
	return recordingView(tx, *rec, a.UserID, host, false, time.Now().UTC())
}

// recordingNoticeBody is the plain notice older clients read in the room.
const recordingNoticeBody = "Recording requested for this call. Nothing is recorded until everyone in the call consents in the app; anyone who has not consented cannot join while it runs. Recordings are private to the host and the people who consented, and are deleted after 90 days."

func (s *Server) startRecording(w http.ResponseWriter, r *http.Request) error {
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var input struct {
		RetryKey string `json:"retryKey"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !clean(input.RetryKey, 100) || input.RetryKey == "" {
		return invalid("Send a retry key.")
	}
	var view *callRecordingView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil {
			return missing()
		}
		now := time.Now().UTC()
		var existing ConnectCallRecording
		if e := tx.First(&existing, "company_id=? AND requested_by=? AND retry_key=?", a.CompanyID, a.UserID, input.RetryKey).Error; e == nil {
			if existing.CallID != call.ID {
				return conflict()
			}
			var e error
			view, e = recordingView(tx, existing, a.UserID, true, true, now)
			return e
		} else if e != gorm.ErrRecordNotFound {
			return e
		}
		host, e := meetingCanRecord(tx, a, call)
		if e != nil {
			return e
		}
		if !host {
			return denied()
		}
		// Outsiders get the room's 404 first; only the host learns this.
		if !s.recordingAvailable(a.CompanyID) {
			return recordingUnavailable()
		}
		if !meetingCallLive(call) {
			return callEnded()
		}
		var me CommunicationCallParticipant
		if e := tx.First(&me, "call_id=? AND user_id=?", call.ID, a.UserID).Error; e != nil || !in(me.State, liveParticipantStates...) {
			return recordingHostAbsent()
		}
		if current, e := activeRecording(tx, a.CompanyID, call.ID, true); e != nil {
			return e
		} else if current != nil {
			return recordingActiveError()
		}
		rec := ConnectCallRecording{ID: newID("rec"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, CallID: call.ID, RequestedBy: a.UserID, RetryKey: input.RetryKey,
			State: recordingConsentPending, Reason: "requested", Version: 1, AudioOnly: call.Kind == "audio", ConsentDeadlineAt: now.Add(s.recordingConsentWindow()), RequestedAt: now, UpdatedAt: now}
		// The room notice anchors the recording in the room history and tells
		// clients that predate T044 (they see an ordinary message).
		notice := SendMessageInput{ClientMessageID: "recording:" + rec.ID, Body: recordingNoticeBody}
		message, _, e := s.postMessage(tx, a, outgoingMessage{Input: notice, Hash: payloadHash(notice)})
		if e != nil {
			return e
		}
		rec.HistorySequence, rec.NoticeMessageID = message.Sequence, message.ID
		if e := tx.Create(&rec).Error; e != nil {
			return e
		}
		if e := recordingTransitionAudit(tx, rec, "", a.UserID, now); e != nil {
			return e
		}
		if e := tx.Create(&ConnectCallRecordingConsent{RecordingID: rec.ID, UserID: a.UserID, CompanyID: a.CompanyID, Decision: "granted", Source: "requester", Version: 1, DecidedAt: now}).Error; e != nil {
			return e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "call:"+call.ID, "connect_call_recording_consent", map[string]any{"recordingId": rec.ID, "decision": ""}, map[string]any{"recordingId": rec.ID, "decision": "granted", "source": "requester"}); e != nil {
			return e
		}
		if _, e := advanceRecordingConsent(tx, &rec, a.UserID, now); e != nil {
			return e
		}
		if e := appendCommunicationEventWithCall(tx, a, eventCallRecordingChanged, "", 0, call.ID); e != nil {
			return e
		}
		view, e = recordingView(tx, rec, a.UserID, true, true, now)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"recording": view})
}

func (s *Server) recordingInCall(tx *gorm.DB, a *conversationScope, call *CommunicationCall, recordingID string) (*ConnectCallRecording, error) {
	if e := lockCommunicationRow(tx, "UPDATE").First(call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil {
		return nil, missing()
	}
	var rec ConnectCallRecording
	if !clean(recordingID, 80) || recordingID == "" {
		return nil, missing()
	}
	if e := lockCommunicationRow(tx, "UPDATE").First(&rec, "company_id=? AND call_id=? AND id=?", a.CompanyID, call.ID, recordingID).Error; e != nil {
		return nil, missing()
	}
	return &rec, nil
}

func (s *Server) consentRecording(w http.ResponseWriter, r *http.Request) error {
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var input struct {
		RecordingID string `json:"recordingId"`
		Decision    string `json:"decision"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	if !in(input.Decision, "granted", "declined") {
		return invalid("Decide granted or declined.")
	}
	var view *callRecordingView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		rec, e := s.recordingInCall(tx, a, &call, input.RecordingID)
		if e != nil {
			return e
		}
		now := time.Now().UTC()
		if !in(rec.State, recordingActiveStates...) {
			return recordingNotActive()
		}
		var consent ConnectCallRecordingConsent
		found := true
		if e := lockCommunicationRow(tx, "UPDATE").First(&consent, "recording_id=? AND user_id=?", rec.ID, a.UserID).Error; e == gorm.ErrRecordNotFound {
			found = false
		} else if e != nil {
			return e
		}
		changed := !found || consent.Decision != input.Decision
		if changed {
			before := ""
			if found {
				before = consent.Decision
				consent.Decision, consent.Source, consent.DecidedAt = input.Decision, "participant", now
				consent.Version++
				if e := tx.Save(&consent).Error; e != nil {
					return e
				}
			} else {
				consent = ConnectCallRecordingConsent{RecordingID: rec.ID, UserID: a.UserID, CompanyID: a.CompanyID, Decision: input.Decision, Source: "participant", Version: 1, DecidedAt: now}
				if e := tx.Create(&consent).Error; e != nil {
					return e
				}
			}
			if e := connectAudit(tx, a.CompanyID, a.UserID, "call:"+call.ID, "connect_call_recording_consent", map[string]any{"recordingId": rec.ID, "decision": before}, map[string]any{"recordingId": rec.ID, "decision": input.Decision, "source": "participant", "state": rec.State}); e != nil {
				return e
			}
			if input.Decision == "granted" {
				if _, e := advanceRecordingConsent(tx, rec, a.UserID, now); e != nil {
					return e
				}
			} else {
				subjects, e := recordingSubjects(tx, *rec)
				if e != nil {
					return e
				}
				// A captured (connected) person's decline ends the request or
				// the recording; anyone else's decline only keeps them out.
				if in(a.UserID, subjects...) {
					if _, e := stopRecordingLocked(tx, rec, "consent_declined", "consent_withdrawn", a.UserID, now); e != nil {
						return e
					}
				}
			}
			if e := appendCommunicationEventWithCall(tx, a, eventCallRecordingChanged, "", 0, call.ID); e != nil {
				return e
			}
		}
		host, e := meetingCanRecord(tx, a, call)
		if e != nil {
			return e
		}
		view, e = recordingView(tx, *rec, a.UserID, host, false, now)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"recording": view})
}

func (s *Server) stopRecording(w http.ResponseWriter, r *http.Request) error {
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var input struct {
		RecordingID string `json:"recordingId"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var view *callRecordingView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		rec, e := s.recordingInCall(tx, a, &call, input.RecordingID)
		if e != nil {
			return e
		}
		host, e := meetingCanRecord(tx, a, call)
		if e != nil {
			return e
		}
		if !host {
			return denied()
		}
		now := time.Now().UTC()
		changed, e := stopRecordingLocked(tx, rec, "host_cancelled", "host_stopped", a.UserID, now)
		if e != nil {
			return e
		}
		if !changed {
			if rec.State != recordingStopping {
				return recordingNotActive()
			}
		} else if e := appendCommunicationEventWithCall(tx, a, eventCallRecordingChanged, "", 0, call.ID); e != nil {
			return e
		}
		view, e = recordingView(tx, *rec, a.UserID, true, true, now)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"recording": view})
}

// recordingStatus is GET /calls/{id}/recording: the pending or running
// recording of a call for anyone who may take part in it.
func (s *Server) recordingStatus(w http.ResponseWriter, r *http.Request) error {
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var view *callRecordingView
	canRecord, available := false, false
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !a.can(roomCall) {
			return denied()
		}
		if e := tx.First(&call, "company_id=? AND id=?", a.CompanyID, call.ID).Error; e != nil {
			return missing()
		}
		host, e := meetingCanRecord(tx, a, call)
		if e != nil {
			return e
		}
		rec, e := activeRecording(tx, a.CompanyID, call.ID, false)
		if e != nil {
			return e
		}
		if rec != nil {
			if view, e = recordingView(tx, *rec, a.UserID, host, false, time.Now().UTC()); e != nil {
				return e
			}
		} else {
			// A request or recording that just failed stays visible for a
			// moment: its failure is explicit, never silent.
			var failed ConnectCallRecording
			e := tx.Where("company_id=? AND call_id=? AND state=? AND ended_at>?", a.CompanyID, call.ID, recordingFailed, time.Now().UTC().Add(-recordingFailureShown)).Order("ended_at DESC, id").First(&failed).Error
			if e == nil {
				view, e = recordingView(tx, failed, a.UserID, host, false, time.Now().UTC())
			}
			if e != nil && e != gorm.ErrRecordNotFound {
				return e
			}
		}
		available = s.recordingAvailable(a.CompanyID)
		canRecord = host && rec == nil && meetingCallLive(call) && available
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"recording": view, "canRecord": canRecord, "available": available})
}

// listRecordings is GET /conversations/{id}/recordings: the recordings of
// the room the reader may see (host or consenting participant, within the
// reader's history window), newest first.
func (s *Server) listRecordings(w http.ResponseWriter, r *http.Request) error {
	out := []*callRecordingView{}
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var rows []ConnectCallRecording
		if e := tx.Where("company_id=? AND conversation_id=? AND state<>? AND history_sequence>=?", a.CompanyID, a.Conversation.ID, recordingDeleted, a.HistoryFromSequence).
			Order("requested_at DESC, id").Limit(50).Find(&rows).Error; e != nil {
			return e
		}
		now := time.Now().UTC()
		for _, rec := range rows {
			allowed, e := recordingViewer(tx, a, rec)
			if e != nil {
				return e
			}
			if !allowed {
				continue
			}
			view, e := recordingView(tx, rec, a.UserID, rec.RequestedBy == a.UserID, true, now)
			if e != nil {
				return e
			}
			out = append(out, view)
		}
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"recordings": out})
}

// recordingRoomScope resolves the room of /recordings/{rid} routes so the
// shared room boundary authorizes them (uniform 404 for an unknown id).
func (s *Server) recordingRoomScope(r *http.Request) (ConnectCallRecording, error) {
	var rec ConnectCallRecording
	id := r.PathValue("rid")
	if !clean(id, 80) || id == "" {
		return rec, missing()
	}
	if e := s.db.First(&rec, "company_id=? AND id=?", r.PathValue("cid"), id).Error; e != nil {
		return rec, missing()
	}
	r.SetPathValue("id", rec.ConversationID)
	return rec, nil
}

// readableRecording re-reads a recording and applies the viewer rule; any
// failure is the uniform not found.
func readableRecording(tx *gorm.DB, a *conversationScope, id string) (ConnectCallRecording, error) {
	var rec ConnectCallRecording
	if e := tx.First(&rec, "company_id=? AND conversation_id=? AND id=?", a.CompanyID, a.Conversation.ID, id).Error; e != nil {
		return rec, missing()
	}
	allowed, e := recordingViewer(tx, a, rec)
	if e != nil {
		return rec, e
	}
	if !allowed {
		return rec, missing()
	}
	return rec, nil
}

// playRecording streams a ready artifact from protected storage to a viewer.
// Access is checked in a read snapshot before any byte moves and again on
// every recheck interval while the response streams (T018.03 fence); range
// requests repeat the full check. There is no public or presigned URL.
func (s *Server) playRecording(w http.ResponseWriter, r *http.Request) error {
	if s.opts.MediaStore == nil {
		return missing()
	}
	rec, e := s.recordingRoomScope(r)
	if e != nil {
		return e
	}
	check := func(tx *gorm.DB, a *conversationScope) error {
		current, e := readableRecording(tx, a, rec.ID)
		if e != nil {
			return e
		}
		if !recordingPlayable(current, time.Now().UTC()) {
			return missing()
		}
		rec = current
		return nil
	}
	viewer := ""
	e = s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		viewer = a.UserID
		return check(tx, a)
	})
	if e != nil {
		return e
	}
	fence := s.fenceStreamWith(w, r, rec.ID, func(tx *gorm.DB, a *conversationScope) error {
		current, e := readableRecording(tx, a, rec.ID)
		if e == nil && !recordingPlayable(current, time.Now().UTC()) {
			e = missing()
		}
		return e
	})
	defer fence.stop()
	reader, e := s.opts.MediaStore.Open(withMediaCompany(r.Context(), rec.CompanyID), rec.ArtifactKey)
	if errors.Is(e, fs.ErrNotExist) {
		return mediaUnavailable()
	}
	if e != nil {
		return missing()
	}
	defer reader.Close()
	if stat, ok := reader.(interface{ Stat() (fs.FileInfo, error) }); ok {
		if info, e := stat.Stat(); e != nil || info.Size() != rec.ArtifactSize {
			return mediaUnavailable()
		}
	}
	if rng := r.Header.Get("Range"); rng == "" || strings.HasPrefix(rng, "bytes=0-") {
		// One access audit per playback start (not per seek).
		// Without its audit row nothing is served.
		if e := connectAudit(s.db.WithContext(r.Context()), rec.CompanyID, viewer, "call:"+rec.CallID, "connect_call_recording_played", nil, map[string]any{"recordingId": rec.ID}); e != nil {
			return e
		}
	}
	header := fence.Header()
	header.Set("Content-Type", rec.ArtifactMime)
	header.Set("Content-Disposition", mime.FormatMediaType("inline", map[string]string{"filename": "Call recording.mp4"}))
	header.Set("Cache-Control", "private, no-store")
	header.Set("X-Content-Type-Options", "nosniff")
	header.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	if seeker, ok := reader.(io.ReadSeeker); ok {
		http.ServeContent(fence, r, "", time.Time{}, &limitedSeeker{seeker, rec.ArtifactSize})
		fence.report()
		return nil
	}
	header.Set("Content-Length", strconv.FormatInt(rec.ArtifactSize, 10))
	_, e = io.Copy(fence, io.LimitReader(reader, rec.ArtifactSize))
	if fence.revoked.Load() {
		fence.report()
		return nil
	}
	return e
}

// limitedSeeker exposes exactly size bytes of a seekable object.
type limitedSeeker struct {
	io.ReadSeeker
	size int64
}

func (l *limitedSeeker) Seek(offset int64, whence int) (int64, error) {
	if whence == io.SeekEnd {
		return l.ReadSeeker.Seek(l.size+offset, io.SeekStart)
	}
	return l.ReadSeeker.Seek(offset, whence)
}

// deleteRecording lets the host remove a finished or failed recording
// before its retention ends. The state commits first (access ends), then
// the bytes go; a failed delete is finished by media reconciliation.
func (s *Server) deleteRecording(w http.ResponseWriter, r *http.Request) error {
	rec, e := s.recordingRoomScope(r)
	if e != nil {
		return e
	}
	var view *callRecordingView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, e := readableRecording(tx, a, rec.ID)
		if e != nil {
			return e
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&current, "id=?", rec.ID).Error; e != nil {
			return missing()
		}
		if current.RequestedBy != a.UserID {
			return denied()
		}
		now := time.Now().UTC()
		moved, e := s.moveRecording(tx, &current, recordingDeleted, "host_deleted", a.UserID, now)
		if e != nil {
			return e
		}
		if !moved {
			return recordingNotActive()
		}
		rec = current
		if e := appendCommunicationEventWithCall(tx, a, eventCallRecordingChanged, "", 0, current.CallID); e != nil {
			return e
		}
		view, e = recordingView(tx, current, a.UserID, false, false, now)
		return e
	})
	if e != nil {
		return e
	}
	s.deleteRecordingBytes(r.Context(), rec)
	return respond(w, 200, map[string]any{"recording": view})
}

func (s *Server) callRecordingRoutes() {
	s.route("GET /api/companies/{cid}/calls/{call}/recording", s.recordingStatus)
	s.route("POST /api/companies/{cid}/calls/{call}/recording", s.startRecording)
	s.route("POST /api/companies/{cid}/calls/{call}/recording/consent", s.consentRecording)
	s.route("POST /api/companies/{cid}/calls/{call}/recording/stop", s.stopRecording)
	s.route("GET /api/companies/{cid}/conversations/{id}/recordings", s.listRecordings)
	s.route("GET /api/companies/{cid}/recordings/{rid}/play", s.playRecording)
	s.route("DELETE /api/companies/{cid}/recordings/{rid}", s.deleteRecording)
}
