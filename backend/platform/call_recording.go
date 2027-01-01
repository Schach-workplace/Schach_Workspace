package platform

import (
	"encoding/base64"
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

// Call recording with a visible notice and private artifacts. Stage and
// pre-upgrade recordings retain the original participant-consent workflow.
//
// Policy (T002.03 and the product owner's binding decisions):
//   - recording is off by default. The host (meetingCanRecord, the T039
//     check in meeting_moderation.go) or a company admin who is in the call may start or stop it
//     (recordingMayControl);
//   - regular calls and meetings record on host request and display a live
//     notice. For consent-based recordings, nothing is captured until every
//     subject has consented. The
//     consent subjects are the host and every participant whose device is
//     connected to media (connecting, media_active, reconnecting). Declining
//     while the request waits fails it for everyone; declining later (a
//     withdrawal) stops the recording at once (fail closed) and only the
//     part that provably ends before it is kept (recordingPublication); if
//     somebody was captured who never agreed, nothing is. A decline by a
//     person who is not connected only keeps that person out: while a
//     recording is pending or running, a join token (and the transport
//     upgrade) is refused to anyone who has not consented
//     (recording_consent_required), so a late joiner consents before any
//     media flows;
//   - every person is told: a realtime hint (call_recording_changed), the
//     recording view on GET /calls/{id} and on the join token, and a plain
//     notice message in the room for clients that predate T044;
//   - artifacts are private: the host, the people who consented and were in
//     the call (within their room history window) and company admins may list
//     or play them, re-checked on every read and while bytes stream
//     (recordingReader). They are retained for 90 days, then deleted by the
//     media cleanup job.
//
// The state machine (connect_call_recordings.state):
//
//	consent_pending -> requested (everyone consented; egress start queued)
//	requested -> recording (provider egress running) | stopping | failed (never sent)
//	recording -> stopping
//	stopping -> processing | failed, only once every egress is known to have ended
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
		recordingRequested:      {recordingRecording, recordingStopping, recordingFailed},
		recordingRecording:      {recordingStopping},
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
	maxRecordingRetentionDays = 90
	// defaultRecordingRetentionDays: the owner's choice (27 December 2026).
	defaultRecordingRetentionDays = 10
	defaultRecordingConsentWindow = 2 * time.Minute
	// defaultRecordingMaxBytes is what one upload to the object store may
	// carry (5 GiB, the S3 single-PUT limit); recordingMaxBytes also applies
	// the configured store's own limit.
	defaultRecordingMaxBytes = int64(5 << 30)
	recordingEgressPoll      = 15 * time.Second
	// recordingFailureShown: how long the call's status still reports a
	// request that just failed, so every client can say so.
	recordingFailureShown = time.Minute
)

const eventCallRecordingChanged = "call_recording_changed"

type ConnectCallRecording struct {
	ID             string `gorm:"primaryKey;size:80"`
	CompanyID      string `gorm:"size:80;not null;uniqueIndex:connect_call_recordings_retry,priority:1;index:connect_call_recordings_room,priority:1"`
	ConversationID string `gorm:"size:80;not null;index:connect_call_recordings_room,priority:2"`
	CallID         string `gorm:"size:80;not null"`
	RequestedBy    string `gorm:"size:80;not null;uniqueIndex:connect_call_recordings_retry,priority:2"`
	RetryKey       string `gorm:"size:100;not null;uniqueIndex:connect_call_recordings_retry,priority:3"`
	State          string `gorm:"size:20;not null"`
	Reason         string `gorm:"size:40;not null;default:''"`
	Version        int64  `gorm:"not null;default:1"`
	AudioOnly      bool   `gorm:"not null;default:false"`
	// NoticeOnly is set at creation for meetings and regular calls. Historical
	// recordings retain their original participant-consent policy.
	NoticeOnly      bool       `gorm:"not null;default:false"`
	HistorySequence int64      `gorm:"not null;default:0"`
	NoticeMessageID string     `gorm:"size:80;not null;default:''"`
	EgressID        string     `gorm:"size:120;not null;default:''"`
	EgressOutput    string     `gorm:"size:200;not null;default:''"`
	EgressSize      int64      `gorm:"not null;default:0"`
	EgressCheckedAt *time.Time `gorm:""`
	// The cut proof (recordingCut): when the start was sent and when capture
	// was first seen running (this server's clock), and the recorder's own
	// start and end of the file.
	EgressRequestedAt *time.Time `gorm:""`
	EgressActiveAt    *time.Time `gorm:""`
	EgressStartedAt   *time.Time `gorm:""`
	EgressEndedAt     *time.Time `gorm:""`
	// WithdrawnAt is the first withdrawal (server time the request arrived);
	// KeptUntil is where the published part ends when one was cut.
	WithdrawnAt        *time.Time `gorm:""`
	KeptUntil          *time.Time `gorm:""`
	ArtifactDurationMs int64      `gorm:"not null;default:0"`
	ArtifactKey        string     `gorm:"size:80;not null;default:''"`
	ArtifactSize       int64      `gorm:"not null;default:0"`
	ArtifactSHA256     string     `gorm:"column:artifact_sha256;size:64;not null;default:''"`
	ArtifactMime       string     `gorm:"size:40;not null;default:''"`
	ConsentDeadlineAt  time.Time  `gorm:"not null"`
	RequestedAt        time.Time  `gorm:"not null;index:connect_call_recordings_room,priority:3"`
	StartedAt          *time.Time
	StoppedAt          *time.Time
	ReadyAt            *time.Time
	ExpiresAt          *time.Time
	EndedAt            *time.Time
	// ExpiryWarnedAt is when the people of the recording were told that it
	// will be deleted. From then on ExpiresAt is the time they were told.
	ExpiryWarnedAt *time.Time `gorm:""`
	UpdatedAt      time.Time  `gorm:"not null"`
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
	// GrantedAt is when the person first agreed; it stays after a withdrawal.
	GrantedAt *time.Time `gorm:""`
	// CapturedAt is when the person was first seen as a subject of the
	// recording while it could capture, with their consent
	// (markRecordingCaptured); participant playback requires it.
	CapturedAt *time.Time `gorm:""`
}

func (ConnectCallRecordingConsent) TableName() string { return "connect_call_recording_consents" }

// Attendance is distinct from a consent decision. It records the subjects
// of a notice-only recording for the existing private playback checks.
type ConnectCallRecordingParticipant struct {
	RecordingID string    `gorm:"primaryKey;size:80"`
	UserID      string    `gorm:"primaryKey;size:80"`
	CompanyID   string    `gorm:"size:80;not null"`
	CapturedAt  time.Time `gorm:"not null"`
}

func (ConnectCallRecordingParticipant) TableName() string {
	return "connect_call_recording_participants"
}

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

// recordingAvailable: the recorder, the protected store and the scanner are
// configured (a recording that could not be kept is never started) and the
// company is approved for recording (off by default, T002.03 and E023).
func (s *Server) recordingAvailable(companyID string) bool {
	return s.callsConfigured() && s.opts.RecordingEgress != nil && s.opts.MediaStore != nil && s.opts.MediaScanner != nil &&
		(in("*", s.opts.RecordingCompanies...) || in(companyID, s.opts.RecordingCompanies...))
}

func (s *Server) recordingRetention() time.Duration {
	return time.Duration(s.recordingRetentionDefault()) * 24 * time.Hour
}

func (s *Server) recordingConsentWindow() time.Duration {
	if s.opts.RecordingConsentWindow > 0 {
		return s.opts.RecordingConsentWindow
	}
	return defaultRecordingConsentWindow
}

// mediaObjectLimiter is a store that bounds one stored object.
type mediaObjectLimiter interface{ MaxObjectBytes() int64 }

func (s *Server) recordingMaxBytes() int64 {
	limit := s.opts.RecordingMaxBytes
	if limit <= 0 {
		limit = defaultRecordingMaxBytes
	}
	if store, ok := s.opts.MediaStore.(mediaObjectLimiter); ok && store.MaxObjectBytes() < limit {
		limit = store.MaxObjectBytes()
	}
	return limit
}

// meetingCanRecord (meeting_moderation.go) is the host-only check: the
// CURRENT host of a meeting's call (T039), or whoever started a call that
// is no meeting's. Company admins are recordingMayControl's part.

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
	// The publication rule holds on every path, whoever calls.
	if recordingPublication(*rec) == recordingKeepNone && in(to, recordingProcessing, recordingReady, recordingFailed) {
		to = recordingFailed
		if rec.Reason != "consent_missing" {
			reason = "consent_withdrawn"
		} else {
			reason = rec.Reason
		}
	}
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

// recordingSubjects are the people a recording captures: the requester and
// every participant whose device is connected (or connecting) to media. A
// person who did not leave by themselves (a timeout, a revocation) may still
// hold a provider connection for a moment, so they count for the reconnect
// grace. Fail closed on the merged lines too:
//   - T033: a handoff resets the person to accepted on the new device while
//     the old device may still be connected; they count while their
//     reservation is live and a provider removal of one of their joined
//     grants is not confirmed (RemoveParticipant job not done), and while a
//     handoff reservation is accepted;
//   - T043: on a stage, a listener publishes nothing (callGrantSources gives
//     a listener no sources and the provider enforces it), so a listener is a
//     subject only while their media can still be captured: they speak (any
//     epoch), or a permission change of one of their grants is not yet
//     confirmed by the provider (a demotion in flight).
func recordingSubjects(tx *gorm.DB, rec ConnectCallRecording) ([]string, error) {
	now := time.Now().UTC()
	var users []string
	if e := tx.Model(&CommunicationCallParticipant{}).
		Where("call_id=? AND (state IN ? OR (state=? AND reason=?) OR (state=? AND reason<>? AND signaling_at IS NOT NULL AND left_at>?))",
			rec.CallID, recordingSubjectStates, participantAccepted, "handoff", participantLeft, "user_left", now.Add(-callReconnectGrace)).
		Pluck("user_id", &users).Error; e != nil {
		return nil, e
	}
	var moving []string
	if e := tx.Model(&CommunicationCallGrant{}).
		Where("company_id=? AND call_id=? AND joined_at IS NOT NULL", rec.CompanyID, rec.CallID).
		Where("identity IN (?)", tx.Model(&CommunicationCallJob{}).Select("identity").Where("call_id=? AND operation=? AND done=?", rec.CallID, "RemoveParticipant", false)).
		Where("user_id IN (?)", tx.Model(&CommunicationCallParticipant{}).Select("user_id").Where("call_id=? AND state IN ?", rec.CallID, liveParticipantStates)).
		Distinct().Pluck("user_id", &moving).Error; e != nil {
		return nil, e
	}
	users = append(users, moving...)
	var call CommunicationCall
	if e := tx.Select("id", "company_id", "stage").Where("company_id=? AND id=?", rec.CompanyID, rec.CallID).Limit(1).Find(&call).Error; e != nil {
		return nil, e
	}
	if call.Stage && len(users) > 0 {
		var capturable []string
		if e := tx.Model(&ConnectStageParticipant{}).Where("call_id=? AND user_id IN ? AND role=?", rec.CallID, users, stageSpeaker).Pluck("user_id", &capturable).Error; e != nil {
			return nil, e
		}
		var changing []string
		if e := tx.Model(&CommunicationCallGrant{}).Where("company_id=? AND call_id=? AND user_id IN ?", rec.CompanyID, rec.CallID, users).
			Where("identity IN (?)", tx.Model(&ConnectMeetingProviderOp{}).Select("identity").Where("call_id=? AND done=?", rec.CallID, false)).
			Distinct().Pluck("user_id", &changing).Error; e != nil {
			return nil, e
		}
		users = append(capturable, changing...)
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
// (and queues the egress start) once every subject has consented and no
// guest is in the call.
func advanceRecordingConsent(tx *gorm.DB, rec *ConnectCallRecording, actor string, now time.Time) (bool, error) {
	if rec.State != recordingConsentPending {
		return false, nil
	}
	broken, e := recordingConsentBroken(tx, *rec)
	if e != nil || broken {
		return false, e
	}
	moved, e := moveRecordingState(tx, rec, recordingRequested, "consented", actor, now, 0)
	if e != nil || !moved {
		return moved, e
	}
	subjects, e := recordingSubjects(tx, *rec)
	if e != nil {
		return false, e
	}
	if e := markRecordingCaptured(tx, *rec, subjects); e != nil {
		return false, e
	}
	return true, enqueueRecordingJob(tx, *rec, "start")
}

// stopRecordingLocked ends a pending or running recording fail-closed: a
// request still waiting for consent fails (nothing was captured), a running
// one moves to stopping and queues the provider stop. If somebody is being
// captured who never agreed, that is the reason, whoever stops it. A
// recording that is already stopping may still capture, so a consent reason
// replaces its reason.
func stopRecordingLocked(tx *gorm.DB, rec *ConnectCallRecording, pendingReason, runningReason, actor string, now time.Time) (bool, error) {
	switch rec.State {
	case recordingConsentPending:
		return moveRecordingState(tx, rec, recordingFailed, pendingReason, actor, now, 0)
	case recordingRequested, recordingRecording:
		broken, e := recordingConsentBroken(tx, *rec)
		if e != nil {
			return false, e
		}
		if broken {
			runningReason = "consent_missing"
		}
		moved, e := moveRecordingState(tx, rec, recordingStopping, runningReason, actor, now, 0)
		if e != nil || !moved {
			return moved, e
		}
		return true, enqueueRecordingJob(tx, *rec, "stop")
	case recordingStopping:
		if !in(runningReason, "consent_withdrawn", "consent_missing") || rec.Reason == runningReason || rec.Reason == "consent_missing" {
			return false, nil
		}
		rec.Reason, rec.UpdatedAt = runningReason, now
		rec.Version++
		if e := tx.Save(rec).Error; e != nil {
			return false, e
		}
		return true, recordingTransitionAudit(tx, *rec, recordingStopping, actor, now)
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
// the call's pending or running recording (until the recorder is known to
// have ended), and to everyone while a stray egress is being stopped.
//
// Product decision 2026-12-17: on a stage only speakers are recorded
// subjects. A listener publishes nothing (callGrantSources), so a listener
// joins without consent; becoming a speaker needs it
// (recordingSpeakerRefusal).
func recordingJoinRefusal(tx *gorm.DB, companyID, callID, userID string) error {
	return recordingMediaRefusal(tx, companyID, callID, userID, false)
}

// recordingSpeakerRefusal is the check for a stage promotion: the person
// will publish, so consent is required whatever their role is now.
func recordingSpeakerRefusal(tx *gorm.DB, companyID, callID, userID string) error {
	return recordingMediaRefusal(tx, companyID, callID, userID, true)
}

func recordingMediaRefusal(tx *gorm.DB, companyID, callID, userID string, speaking bool) error {
	if e := strayEgressRefusal(tx, companyID, callID); e != nil {
		return e
	}
	rec, e := activeRecording(tx, companyID, callID, false)
	if e != nil || rec == nil {
		return e
	}
	if rec.NoticeOnly {
		return nil
	}
	if !speaking {
		if listener, e := recordingStageListener(tx, companyID, callID, userID); e != nil || listener {
			return e
		}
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

// markRecordingJoined stamps a person whose media just reached the provider
// (the gateway's join commit) or who was just made a stage speaker, while
// the call's recording may capture: a subject. A stage listener is not
// stamped. recordingJoinRefusal stays read-only: the gateway runs it in a
// read-only transaction before the upgrade.
func markRecordingJoined(tx *gorm.DB, companyID, callID, userID string, speaking bool) error {
	rec, e := activeRecording(tx, companyID, callID, false)
	if e != nil || rec == nil {
		return e
	}
	if !speaking {
		if listener, e := recordingStageListener(tx, companyID, callID, userID); e != nil || listener {
			return e
		}
	}
	return markRecordingCaptured(tx, *rec, []string{userID})
}

// recordingStageListener: the call is a stage and the person can publish
// nothing there: not a speaker (in any epoch), and no permission change of
// one of their grants is waiting for the provider (a demotion in flight
// still counts as speaking). The same rule as recordingSubjects.
func recordingStageListener(tx *gorm.DB, companyID, callID, userID string) (bool, error) {
	var call CommunicationCall
	if e := tx.Select("id", "stage").Where("company_id=? AND id=?", companyID, callID).Limit(1).Find(&call).Error; e != nil || !call.Stage {
		return false, e
	}
	var speaking int64
	if e := tx.Model(&ConnectStageParticipant{}).Where("call_id=? AND user_id=? AND role=?", callID, userID, stageSpeaker).Count(&speaking).Error; e != nil || speaking > 0 {
		return false, e
	}
	var changing int64
	if e := tx.Model(&CommunicationCallGrant{}).Where("company_id=? AND call_id=? AND user_id=?", companyID, callID, userID).
		Where("identity IN (?)", tx.Model(&ConnectMeetingProviderOp{}).Select("identity").Where("call_id=? AND done=?", callID, false)).
		Count(&changing).Error; e != nil {
		return false, e
	}
	return changing == 0, nil
}

// recordingExpiry is when a ready recording stops being playable: ready_at
// plus the room's CURRENT recording retention (T051 policy, read at check
// time so a later change applies both ways), never later than the stamp
// written when it became ready (the deployment ceiling). The T051 retention
// job expires it by the same rule unless a hold keeps it; a hold keeps the
// bytes but grants no playback. Once the people were told a time
// (RunRecordingExpiryNotices), that time counts.
func recordingExpiry(tx *gorm.DB, rec ConnectCallRecording) (*time.Time, error) {
	if rec.ExpiryWarnedAt != nil {
		return rec.ExpiresAt, nil
	}
	return recordingClassExpiry(tx, rec.CompanyID, rec.ConversationID, rec.ReadyAt, rec.ExpiresAt)
}

// recordingClassExpiry is when content of the recordings class (recordings,
// T045 transcripts) that started its retention at start stops being
// readable: start plus the room's CURRENT recording retention (T051 policy),
// never later than stamp (the deployment ceiling written at start).
func recordingClassExpiry(tx *gorm.DB, companyID, conversationID string, start, stamp *time.Time) (*time.Time, error) {
	if start == nil || stamp == nil {
		return stamp, nil
	}
	company, e := companyPolicy(tx, companyID)
	if e != nil {
		return nil, e
	}
	room, e := roomPolicy(tx, companyID, conversationID)
	if e != nil {
		return nil, e
	}
	days := room.RecordingRetentionDays
	if days == nil {
		days = company.RecordingRetentionDays
	}
	if days == nil {
		return stamp, nil
	}
	if at := start.UTC().AddDate(0, 0, *days); at.Before(*stamp) {
		return &at, nil
	}
	return stamp, nil
}

// withRecordingExpiry replaces the stamped expiry of rec by recordingExpiry.
func withRecordingExpiry(tx *gorm.DB, rec ConnectCallRecording) (ConnectCallRecording, error) {
	at, e := recordingExpiry(tx, rec)
	rec.ExpiresAt = at
	return rec, e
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
	NoticeOnly      bool       `json:"noticeOnly"`
	Capturing       bool       `json:"capturing"`
	CanStop         bool       `json:"canStop"`
	CanPlay         bool       `json:"canPlay"`
	CanDelete       bool       `json:"canDelete"`
	// CanWithdraw: the viewer agreed and may take that back now.
	CanWithdraw bool `json:"canWithdraw"`
	// DurationMs is the length of a stored recording. KeptUntil is set when
	// someone withdrew: the recording ends there, the rest was deleted.
	DurationMs int64      `json:"durationMs"`
	KeptUntil  *time.Time `json:"keptUntil"`
	// Access is why the viewer may see it: host, participant or admin.
	Access string `json:"access,omitempty"`
	// RoomTitle and MeetingTitle name the call in the company list.
	RoomTitle    string `json:"roomTitle,omitempty"`
	MeetingTitle string `json:"meetingTitle,omitempty"`
	OccurrenceID string `json:"occurrenceId,omitempty"`
}

// recordingView renders a recording for one viewer; control is the viewer's
// current recordingMayControl answer for the call, access why they may see
// the stored recording ("" when that does not apply).
func recordingView(tx *gorm.DB, rec ConnectCallRecording, a *conversationScope, control bool, access string, now time.Time) (*callRecordingView, error) {
	viewer := a.UserID
	rec, e := withRecordingExpiry(tx, rec)
	if e != nil {
		return nil, e
	}
	view := &callRecordingView{ID: rec.ID, CallID: rec.CallID, ConversationID: rec.ConversationID, State: rec.State, Reason: rec.Reason, RequestedBy: rec.RequestedBy, RequestedAt: rec.RequestedAt,
		StartedAt: rec.StartedAt, StoppedAt: rec.StoppedAt, ReadyAt: rec.ReadyAt, ExpiresAt: rec.ExpiresAt, Version: rec.Version, PendingUserIDs: []string{},
		Capturing: in(rec.State, recordingCaptureStates...), NoticeOnly: rec.NoticeOnly}
	if rec.State == recordingReady {
		view.Size, view.MimeType, view.DurationMs, view.KeptUntil = rec.ArtifactSize, rec.ArtifactMime, rec.ArtifactDurationMs, rec.KeptUntil
	}
	view.CanStop = control && in(rec.State, recordingConsentPending, recordingRequested, recordingRecording)
	view.CanPlay = access != "" && recordingPlayable(rec, now)
	view.CanDelete = access != "" && rec.RequestedBy == viewer && in(rec.State, recordingReady, recordingFailed)
	view.Access = access
	if rec.NoticeOnly {
		view.MyConsent = "not_required"
		return view, nil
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
	// Product decision 2026-12-17: a stage listener is no subject and is
	// not asked (no consent sheet, no prompt before joining), unless they
	// asked to speak or were invited to: a promotion needs consent first.
	if active && view.MyConsent != "granted" {
		listener, e := recordingStageListener(tx, rec.CompanyID, rec.CallID, viewer)
		if e != nil {
			return nil, e
		}
		if listener {
			var asking int64
			if e := tx.Model(&ConnectStageParticipant{}).Where("call_id=? AND user_id=? AND request<>?", rec.CallID, viewer, "").Count(&asking).Error; e != nil {
				return nil, e
			}
			if asking == 0 {
				view.MyConsent = "not_required"
			} else if view.MyConsent == "declined" {
				view.MyConsent = "pending"
			}
		}
	}
	if active {
		subjects, pending, e := recordingConsentGaps(tx, rec)
		if e != nil {
			return nil, e
		}
		view.ConsentRequired, view.ConsentGranted = len(subjects), len(subjects)-len(pending)
		// T043: on a stage, who has not answered yet is shown only to the
		// stage's moderators (an audience never learns who is in it).
		visible, e := recordingPendingVisible(tx, a, rec)
		if e != nil {
			return nil, e
		}
		if visible {
			view.PendingUserIDs = pending
		}
	}
	view.CanWithdraw = active && rec.RequestedBy != viewer && decisions[viewer] == "granted"
	return view, nil
}

// recordingPendingVisible: the viewer may see who has not consented yet.
// Everyone in an ordinary call may; on a stage (T043) only a moderator of the
// stage's room.
func recordingPendingVisible(tx *gorm.DB, a *conversationScope, rec ConnectCallRecording) (bool, error) {
	var call CommunicationCall
	if e := tx.Select("id", "company_id", "stage").Where("company_id=? AND id=?", rec.CompanyID, rec.CallID).Limit(1).Find(&call).Error; e != nil {
		return false, e
	}
	if call.ID == "" {
		return false, nil
	}
	if !call.Stage {
		return true, nil
	}
	if a.Conversation.ID != rec.ConversationID {
		return false, nil
	}
	return callModerator(tx, a, call)
}

// callRecordingSummary is the additive recording field of GET /calls/{id}
// and of the join token: the pending or running recording, or nil.
func callRecordingSummary(tx *gorm.DB, a *conversationScope, call CommunicationCall) (*callRecordingView, error) {
	rec, e := activeRecording(tx, a.CompanyID, call.ID, false)
	if e != nil || rec == nil {
		return nil, e
	}
	control, e := recordingMayControl(tx, a, call)
	if e != nil {
		return nil, e
	}
	return recordingView(tx, *rec, a, control, "", time.Now().UTC())
}

// recordingNoticeBody is the plain notice older clients read in the room (%d:
// how long the room keeps recordings, see recordingNoticeText).
const recordingNoticeBody = "Recording requested for this call. Nothing is recorded until everyone in the call consents in the app; anyone who has not consented cannot join while it runs. If someone withdraws consent, the recording stops and only the part before that is kept, or nothing. Recordings can be played by the host, the people who were in the call and company admins, and are deleted after %d days. You get a notice before that."
const callRecordingNoticeBody = "The host started recording this call. A recording indicator stays visible while it is being recorded. Recordings can be played by the host, the people who participated in the recording and company admins, and are deleted after %d days. You get a notice before that."
const meetingRecordingNoticeBody = "The host started recording this meeting. A recording indicator stays visible while the main meeting room is being recorded. Recordings can be played by the host, the people who participated in the recording and company admins, and are deleted after %d days. You get a notice before that."

func recordingNoticeText(body string, days int) string {
	words := strconv.Itoa(days) + " days"
	if days == 1 {
		words = "1 day"
	}
	return strings.Replace(body, "%d days", words, 1)
}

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
			view, e = recordingView(tx, existing, a, true, "", now)
			return e
		} else if e != gorm.ErrRecordNotFound {
			return e
		}
		control, e := recordingMayControl(tx, a, call)
		if e != nil {
			return e
		}
		if !control {
			return denied()
		}
		// Outsiders get the room's 404 first; only they learn this.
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
		if e := strayEgressRefusal(tx, a.CompanyID, call.ID); e != nil {
			return e
		}
		if e := mediaQuotaHolds(tx, s, a.CompanyID, a.UserID, 1); e != nil {
			return e
		}
		_, meeting, e := meetingCallBinding(tx, a.CompanyID, call.ID)
		if e != nil {
			return e
		}
		if !meeting {
			if guest, e := recordingGuestInCall(tx, a.CompanyID, call.ID); e != nil {
				return e
			} else if guest {
				return recordingGuestsPresent()
			}
		}
		view, e = s.createRecordingLocked(tx, a, call, input.RetryKey, now, meeting || !call.Stage, meeting)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"recording": view})
}

// createRecordingLocked creates the notice, durable state and first job in the same room transaction.
func (s *Server) createRecordingLocked(tx *gorm.DB, a *conversationScope, call CommunicationCall, retryKey string, now time.Time, noticeOnly, meeting bool) (*callRecordingView, error) {
	rec := ConnectCallRecording{ID: newID("rec"), CompanyID: a.CompanyID, ConversationID: a.Conversation.ID, CallID: call.ID, RequestedBy: a.UserID, RetryKey: retryKey,
		State: recordingConsentPending, Reason: "requested", Version: 1, AudioOnly: call.Kind == "audio", NoticeOnly: noticeOnly, ConsentDeadlineAt: now.Add(s.recordingConsentWindow()), RequestedAt: now, UpdatedAt: now}
	// The room notice anchors the recording in the room history and tells
	// clients that predate T044 (they see an ordinary message).
	notice := SendMessageInput{ClientMessageID: "recording:" + rec.ID, Body: recordingNoticeBody}
	if noticeOnly {
		rec.State = recordingRequested
		notice.Body = callRecordingNoticeBody
		if meeting {
			notice.Body = meetingRecordingNoticeBody
		}
	}
	kept, e := s.roomRetention(tx, a.CompanyID, a.Conversation.ID)
	if e != nil {
		return nil, e
	}
	notice.Body = recordingNoticeText(notice.Body, kept.Recordings.Days)
	message, _, e := s.postMessage(tx, a, outgoingMessage{Input: notice, Hash: payloadHash(notice)})
	if e != nil {
		return nil, e
	}
	rec.HistorySequence, rec.NoticeMessageID = message.Sequence, message.ID
	if e := markNotice(tx, a.CompanyID, message.ID, noticeRecording); e != nil {
		return nil, e
	}
	if e := tx.Create(&rec).Error; e != nil {
		return nil, e
	}
	if e := recordingTransitionAudit(tx, rec, "", a.UserID, now); e != nil {
		return nil, e
	}
	if noticeOnly {
		if e := enqueueRecordingJob(tx, rec, "start"); e != nil {
			return nil, e
		}
	} else {
		if e := tx.Create(&ConnectCallRecordingConsent{RecordingID: rec.ID, UserID: a.UserID, CompanyID: a.CompanyID, Decision: "granted", Source: "requester", Version: 1, DecidedAt: now, GrantedAt: &now}).Error; e != nil {
			return nil, e
		}
		if e := connectAudit(tx, a.CompanyID, a.UserID, "call:"+call.ID, "connect_call_recording_consent", map[string]any{"recordingId": rec.ID, "decision": ""}, map[string]any{"recordingId": rec.ID, "decision": "granted", "source": "requester"}); e != nil {
			return nil, e
		}
		if _, e := advanceRecordingConsent(tx, &rec, a.UserID, now); e != nil {
			return nil, e
		}
	}
	if e := appendCommunicationEventWithCall(tx, a, eventCallRecordingChanged, "", 0, call.ID); e != nil {
		return nil, e
	}
	return recordingView(tx, rec, a, true, "", now)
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
	// A withdrawal counts from the moment it reached the server, not from
	// when the room's lock was free.
	received := time.Now().UTC()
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
		if rec.NoticeOnly {
			return &apiError{409, "recording_notice_only", "This recording does not require individual consent.", nil}
		}
		now := time.Now().UTC()
		if !in(rec.State, recordingActiveStates...) {
			return recordingNotActive()
		}
		// Only someone who may hold media in the call may agree to be
		// recorded in it: not a meeting member the lobby has not admitted,
		// nor one removed from the occurrence (T038/T039). Declining
		// (withdrawing) stays open to everyone in the room.
		if input.Decision == "granted" {
			if ok, e := meetingCallMediaAllowed(tx, a, call); e != nil {
				return e
			} else if !ok {
				return denied()
			}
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
			if input.Decision == "granted" && consent.GrantedAt == nil {
				consent.GrantedAt = &now
			}
			if found {
				before = consent.Decision
				consent.Decision, consent.Source, consent.DecidedAt = input.Decision, "participant", now
				consent.Version++
				if e := tx.Save(&consent).Error; e != nil {
					return e
				}
			} else {
				consent = ConnectCallRecordingConsent{RecordingID: rec.ID, UserID: a.UserID, CompanyID: a.CompanyID, Decision: input.Decision, Source: "participant", Version: 1, DecidedAt: now, GrantedAt: consent.GrantedAt}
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
				// Agreeing while present to a recording that may capture.
				subjects, e := recordingSubjects(tx, *rec)
				if e != nil {
					return e
				}
				if e := markRecordingCaptured(tx, *rec, subjects); e != nil {
					return e
				}
			} else {
				subjects, e := recordingSubjects(tx, *rec)
				if e != nil {
					return e
				}
				captured := in(a.UserID, subjects...)
				if !captured && before == "granted" && rec.State != recordingConsentPending {
					// They consented, were captured and left (or, on a stage,
					// were demoted): the recording holds them, so this is a
					// withdrawal too. On a stage only a speaker is captured
					// (product decision 2026-12-17), so a listener's withdrawal
					// counts only when they were captured as a speaker before;
					// elsewhere having joined the call is enough (fail closed).
					if consent.CapturedAt != nil {
						captured = true
					} else if !call.Stage {
						var joined int64
						if e := tx.Model(&CommunicationCallGrant{}).Where("company_id=? AND call_id=? AND user_id=? AND joined_at IS NOT NULL", a.CompanyID, call.ID, a.UserID).Count(&joined).Error; e != nil {
							return e
						}
						captured = joined > 0
					}
				}
				// A captured person's decline ends the request or the
				// recording; anyone else's decline only keeps them out.
				if captured {
					if rec.State != recordingConsentPending && rec.WithdrawnAt == nil {
						rec.WithdrawnAt = &received
						if e := tx.Model(&ConnectCallRecording{}).Where("id=?", rec.ID).UpdateColumn("withdrawn_at", received).Error; e != nil {
							return e
						}
					}
					if _, e := stopRecordingLocked(tx, rec, "consent_declined", "consent_withdrawn", a.UserID, now); e != nil {
						return e
					}
				}
			}
			if e := appendCommunicationEventWithCall(tx, a, eventCallRecordingChanged, "", 0, call.ID); e != nil {
				return e
			}
		}
		control, e := recordingMayControl(tx, a, call)
		if e != nil {
			return e
		}
		view, e = recordingView(tx, *rec, a, control, "", now)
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
		control, e := recordingMayControl(tx, a, call)
		if e != nil {
			return e
		}
		if !control {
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
		view, e = recordingView(tx, *rec, a, true, "", now)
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
		control, e := recordingMayControl(tx, a, call)
		if e != nil {
			return e
		}
		rec, e := activeRecording(tx, a.CompanyID, call.ID, false)
		if e != nil {
			return e
		}
		if rec != nil {
			if view, e = recordingView(tx, *rec, a, control, "", time.Now().UTC()); e != nil {
				return e
			}
		} else {
			// A request or recording that just failed stays visible for a
			// moment: its failure is explicit, never silent.
			var failed ConnectCallRecording
			e := tx.Where("company_id=? AND call_id=? AND state=? AND ended_at>?", a.CompanyID, call.ID, recordingFailed, time.Now().UTC().Add(-recordingFailureShown)).Order("ended_at DESC, id").First(&failed).Error
			if e == nil {
				view, e = recordingView(tx, failed, a, control, "", time.Now().UTC())
			}
			if e != nil && e != gorm.ErrRecordNotFound {
				return e
			}
		}
		available = s.recordingAvailable(a.CompanyID)
		canRecord = control && rec == nil && meetingCallLive(call) && available
		return nil
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"recording": view, "canRecord": canRecord, "available": available})
}

// recordingListLimit bounds both lists; the access filter applies before it.
const recordingListLimit = 50

// Newest-first keyset paging, with the ID as a stable tie-breaker when several
// recordings share a request timestamp. Every page re-applies authorization.
func recordingListQuery(r *http.Request, q *gorm.DB) (*gorm.DB, error) {
	if raw := r.URL.Query().Get("cursor"); raw != "" {
		if len(raw) > 256 {
			return nil, invalid("Invalid recording cursor.")
		}
		decoded, e := base64.RawURLEncoding.DecodeString(raw)
		at, id, ok := strings.Cut(string(decoded), "|")
		when, parseErr := time.Parse(time.RFC3339Nano, at)
		if e != nil || !ok || parseErr != nil || id == "" || !clean(id, 80) {
			return nil, invalid("Invalid recording cursor.")
		}
		q = q.Where("(requested_at<? OR (requested_at=? AND id>?))", when, when, id)
	}
	if occurrence := r.URL.Query().Get("occurrenceId"); occurrence != "" {
		if !clean(occurrence, 80) {
			return nil, invalid("Invalid meeting occurrence.")
		}
		// Bind the recording to the occurrence hosting its call at request
		// time, including earlier sessions of an occurrence. The current
		// binding is a fallback for records without historical associations.
		q = q.Where(`(EXISTS (SELECT 1 FROM connect_meeting_occurrence_calls h
 JOIN connect_meeting_occurrences o ON o.company_id=h.company_id AND o.conversation_id=h.conversation_id AND o.id=h.occurrence_id
 WHERE h.company_id=connect_call_recordings.company_id AND h.conversation_id=connect_call_recordings.conversation_id AND h.call_id=connect_call_recordings.call_id
 AND h.occurrence_id=? AND h.bound_at<=connect_call_recordings.requested_at
 AND NOT EXISTS (SELECT 1 FROM connect_meeting_occurrence_calls n WHERE n.company_id=h.company_id AND n.conversation_id=h.conversation_id AND n.call_id=h.call_id AND n.bound_at<=connect_call_recordings.requested_at AND (n.bound_at>h.bound_at OR (n.bound_at=h.bound_at AND n.occurrence_id<h.occurrence_id))))
 OR (NOT EXISTS (SELECT 1 FROM connect_meeting_occurrence_calls h WHERE h.company_id=connect_call_recordings.company_id AND h.conversation_id=connect_call_recordings.conversation_id AND h.call_id=connect_call_recordings.call_id)
 AND EXISTS (SELECT 1 FROM connect_meeting_occurrences o WHERE o.company_id=connect_call_recordings.company_id AND o.conversation_id=connect_call_recordings.conversation_id AND o.call_id=connect_call_recordings.call_id AND o.id=?)))`, occurrence, occurrence)
	}
	return q, nil
}

// listRecordings is GET /conversations/{id}/recordings: the recordings of
// the room the reader may see, newest first. A company admin sees all of
// them; everyone is told that admins have access (adminsCanPlay).
func (s *Server) listRecordings(w http.ResponseWriter, r *http.Request) error {
	out := []*callRecordingView{}
	next := ""
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		q := tx.Where("company_id=? AND conversation_id=? AND state<>?", a.CompanyID, a.Conversation.ID, recordingDeleted)
		if !recordingAdminReader(a) {
			filter, args := recordingReaderSQL(a)
			q = q.Where("history_sequence>=?", a.HistoryFromSequence).Where(filter, args...)
		}
		q, e := recordingListQuery(r, q)
		if e != nil {
			return e
		}
		out, next, e = recordingListViews(tx, a, q)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"recordings": out, "nextCursor": next, "adminsCanPlay": companyAdminsMayPlayRecordings})
}

// listCompanyRecordings is GET /companies/{cid}/recordings: every recording
// of the company for its admins, also of rooms and calls they were not in.
func (s *Server) listCompanyRecordings(w http.ResponseWriter, r *http.Request) error {
	out := []*callRecordingView{}
	next := ""
	e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		if !recordingAdminReader(a) {
			return denied()
		}
		q, e := recordingListQuery(r, tx.Where("company_id=? AND state<>?", a.CompanyID, recordingDeleted))
		if e != nil {
			return e
		}
		out, next, e = recordingListViews(tx, a, q)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, map[string]any{"recordings": out, "nextCursor": next, "adminsCanPlay": companyAdminsMayPlayRecordings})
}

func recordingListViews(tx *gorm.DB, a *conversationScope, q *gorm.DB) ([]*callRecordingView, string, error) {
	var rows []ConnectCallRecording
	if e := q.Order("requested_at DESC, id").Limit(recordingListLimit + 1).Find(&rows).Error; e != nil {
		return nil, "", e
	}
	next := ""
	if len(rows) > recordingListLimit {
		rows = rows[:recordingListLimit]
		last := rows[len(rows)-1]
		next = base64.RawURLEncoding.EncodeToString([]byte(last.RequestedAt.UTC().Format(time.RFC3339Nano) + "|" + last.ID))
	}
	out := []*callRecordingView{}
	now := time.Now().UTC()
	for _, rec := range rows {
		access, e := recordingReader(tx, a, rec)
		if e != nil {
			return nil, "", e
		}
		if access == "" {
			continue
		}
		view, e := recordingView(tx, rec, a, false, access, now)
		if e != nil {
			return nil, "", e
		}
		out = append(out, view)
	}
	if e := recordingListTitles(tx, a.CompanyID, out); e != nil {
		return nil, "", e
	}
	return out, next, nil
}

// Resolve recording location metadata in batches from already authorized rows.
// A historical call can have been replaced, or reused by a later occurrence.
func recordingListTitles(tx *gorm.DB, company string, views []*callRecordingView) error {
	if len(views) == 0 {
		return nil
	}
	var roomIDs, callIDs []string
	for _, view := range views {
		roomIDs = append(roomIDs, view.ConversationID)
		callIDs = append(callIDs, view.CallID)
	}
	var rooms []Conversation
	if e := tx.Select("id", "title").Where("company_id=? AND id IN ?", company, roomIDs).Find(&rooms).Error; e != nil {
		return e
	}
	roomTitles := map[string]string{}
	for _, room := range rooms {
		roomTitles[room.ID] = room.Title
	}
	type binding struct {
		CallID, ConversationID, OccurrenceID, Title string
		BoundAt                                     time.Time
	}
	var history, current []binding
	if e := tx.Raw(`SELECT h.call_id,h.conversation_id,h.occurrence_id,h.bound_at,m.title
 FROM connect_meeting_occurrence_calls h
 JOIN connect_meeting_occurrences o ON o.company_id=h.company_id AND o.conversation_id=h.conversation_id AND o.id=h.occurrence_id
 JOIN connect_meetings m ON m.company_id=o.company_id AND m.conversation_id=o.conversation_id AND m.id=o.meeting_id
 WHERE h.company_id=? AND h.call_id IN ? ORDER BY h.bound_at DESC,h.occurrence_id`, company, callIDs).Scan(&history).Error; e != nil {
		return e
	}
	if e := tx.Raw(`SELECT o.call_id,o.conversation_id,o.id AS occurrence_id,o.start_at AS bound_at,m.title
 FROM connect_meeting_occurrences o
 JOIN connect_meetings m ON m.company_id=o.company_id AND m.conversation_id=o.conversation_id AND m.id=o.meeting_id
 WHERE o.company_id=? AND o.call_id IN ? ORDER BY o.start_at DESC,o.id`, company, callIDs).Scan(&current).Error; e != nil {
		return e
	}
	for _, view := range views {
		view.RoomTitle = roomTitles[view.ConversationID]
		hasHistory := false
		for _, h := range history {
			if h.CallID == view.CallID && h.ConversationID == view.ConversationID {
				hasHistory = true
				if !h.BoundAt.After(view.RequestedAt) {
					view.MeetingTitle, view.OccurrenceID = h.Title, h.OccurrenceID
					break
				}
			}
		}
		if !hasHistory {
			for _, h := range current {
				if h.CallID == view.CallID && h.ConversationID == view.ConversationID {
					view.MeetingTitle, view.OccurrenceID = h.Title, h.OccurrenceID
					break
				}
			}
		}
	}
	return nil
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

// readableRecording re-reads a recording and applies the reader rule; any
// failure is the uniform not found.
func readableRecording(tx *gorm.DB, a *conversationScope, id string) (ConnectCallRecording, string, error) {
	var rec ConnectCallRecording
	if e := tx.First(&rec, "company_id=? AND id=?", a.CompanyID, id).Error; e != nil {
		return rec, "", missing()
	}
	access, e := recordingReader(tx, a, rec)
	if e != nil {
		return rec, "", e
	}
	if access == "" {
		return rec, "", missing()
	}
	return rec, access, nil
}

// playableRecording is the whole access check of playback: session, account,
// company membership, then the room as a host or participant, or else the
// company admin rule, which needs no access to the room. It runs before the
// first byte, for every range and every second while bytes stream, so a lost
// admin role, membership or room ends a running response.
func (s *Server) playableRecording(r *http.Request, id string) (ConnectCallRecording, string, string, error) {
	var rec ConnectCallRecording
	access, viewer := "", ""
	check := func(tx *gorm.DB, a *conversationScope) error {
		current, via, e := readableRecording(tx, a, id)
		if e != nil {
			return e
		}
		if current, e = withRecordingExpiry(tx, current); e != nil {
			return e
		}
		if !recordingPlayable(current, time.Now().UTC()) {
			return missing()
		}
		rec, access, viewer = current, via, a.UserID
		return nil
	}
	e := s.withCommunicationRead(r, check)
	var refused *apiError
	if errors.As(e, &refused) && companyAdminsMayPlayRecordings {
		company := r.Clone(r.Context())
		company.SetPathValue("id", "")
		if outside := s.withCommunicationRead(company, check); outside == nil {
			return rec, access, viewer, nil
		} else if !errors.As(outside, &refused) {
			return rec, "", "", outside
		}
	}
	return rec, access, viewer, e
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
	rec, access, viewer, e := s.playableRecording(r, rec.ID)
	if e != nil {
		return e
	}
	fence := s.fenceStreamChecked(w, r, rec.ID, func(check *http.Request) error {
		_, _, _, e := s.playableRecording(check, rec.ID)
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
	// Every request is audited, ranges included: who, when, which recording,
	// and whether admin access was used. Without the row nothing is served.
	action := "connect_call_recording_played"
	if access == recordingAccessAdmin {
		action = "connect_call_recording_played_by_admin"
	}
	// ?download=1: the same check, the same bytes, saved as a file.
	disposition, filename := "inline", "Call recording.mp4"
	if r.URL.Query().Get("download") == "1" {
		disposition = "attachment"
		action = strings.Replace(action, "_played", "_downloaded", 1)
		if filename, e = recordingFileName(s.db.WithContext(r.Context()), rec); e != nil {
			return e
		}
	}
	if e := connectAudit(s.db.WithContext(r.Context()), rec.CompanyID, viewer, "call:"+rec.CallID, action, nil, map[string]any{"recordingId": rec.ID, "access": access, "range": recordingAuditRange(r.Header.Get("Range"))}); e != nil {
		return e
	}
	header := fence.Header()
	header.Set("Content-Type", rec.ArtifactMime)
	header.Set("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": filename}))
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

// recordingFileName names a downloaded recording after its meeting, or its
// room, and the day it was recorded.
func recordingFileName(tx *gorm.DB, rec ConnectCallRecording) (string, error) {
	view := &callRecordingView{CallID: rec.CallID, ConversationID: rec.ConversationID, RequestedAt: rec.RequestedAt}
	if e := recordingListTitles(tx, rec.CompanyID, []*callRecordingView{view}); e != nil {
		return "", e
	}
	var company Company
	if e := tx.Select("id", "timezone").First(&company, "id=?", rec.CompanyID).Error; e != nil {
		return "", e
	}
	name := view.MeetingTitle
	if name == "" {
		name = view.RoomTitle
	}
	name = strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < ' ' || strings.ContainsRune(`\/:*?"<>|`, r) {
			return ' '
		}
		return r
	}, name))
	if name == "" {
		name = "Call recording"
	}
	ending := ".mp4"
	if strings.HasPrefix(rec.ArtifactMime, "audio/") {
		ending = ".m4a"
	}
	return truncateRunes(name, 80) + " " + knowledgeCivilDate(company.Timezone, rec.RequestedAt) + ending, nil
}

// recordingAuditRange keeps a requested range for the audit, bounded.
func recordingAuditRange(value string) string {
	if len(value) > 64 {
		value = value[:64]
	}
	return value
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
// the bytes go. A failed byte delete here is finished by the durable discard
// job that moveRecordingState queued in the same commit as the move to
// deleted; that job retries until the bytes are gone.
func (s *Server) deleteRecording(w http.ResponseWriter, r *http.Request) error {
	rec, e := s.recordingRoomScope(r)
	if e != nil {
		return e
	}
	var view *callRecordingView
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		current, _, e := readableRecording(tx, a, rec.ID)
		if e != nil {
			return e
		}
		if e := lockCommunicationRow(tx, "UPDATE").First(&current, "id=?", rec.ID).Error; e != nil {
			return missing()
		}
		if current.RequestedBy != a.UserID {
			return denied()
		}
		if e := refuseHeldDelete(tx, current.CompanyID, current.ConversationID, current.ID, "recording", "recordings"); e != nil {
			return e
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
		view, e = recordingView(tx, current, a, false, "", now)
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
	s.route("GET /api/companies/{cid}/recordings", s.listCompanyRecordings)
	s.route("GET /api/companies/{cid}/recordings/{rid}/play", s.playRecording)
	s.route("DELETE /api/companies/{cid}/recordings/{rid}", s.deleteRecording)
}
