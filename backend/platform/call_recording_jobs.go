package platform

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// ConnectCallRecordingJob is one durable recording job (T044.01), leased
// like the call provider jobs. (recording_id, operation) is the idempotency
// key. start and ingest dead-letter after communicationJobMaxAttempts and
// fail their recording (a terminal, explicit state); stop and discard never
// give up, because a running egress must not keep capturing and deleted
// bytes must go (fail closed).
type ConnectCallRecordingJob struct {
	RecordingID    string `gorm:"primaryKey;size:80"`
	Operation      string `gorm:"primaryKey;size:16"`
	CompanyID      string `gorm:"size:80;not null"`
	Attempts       int    `gorm:"not null;default:0"`
	LeaseUntil     *time.Time
	LeaseToken     string `gorm:"size:80;not null;default:''"`
	Done           bool   `gorm:"not null;default:false"`
	DeadLetteredAt *time.Time
	LastError      string    `gorm:"size:40;not null;default:''"`
	CreatedAt      time.Time `gorm:"not null"`
}

func (ConnectCallRecordingJob) TableName() string { return "connect_call_recording_jobs" }

const (
	recordingJobDeadline       = 15 * time.Second
	recordingIngestJobDeadline = 10 * time.Minute
	recordingJobBatch          = 50
)

var (
	errRecordingWait        = errors.New("recording job waits for the recorder")
	errRecordingUnavailable = errors.New("recording provider unavailable")
)

// Control jobs (stop first) and storage jobs run in separate workers: moving
// a large file must never delay the end of a capture.
var (
	recordingControlOperations = []string{"stop", "start"}
	recordingStorageOperations = []string{"ingest", "discard"}
)

// withRecordingLocked runs fn under the room, call and recording row locks
// (the lock order of every room writer).
func (s *Server) withRecordingLocked(ctx context.Context, id string, fn func(tx *gorm.DB, scope *conversationScope, call *CommunicationCall, rec *ConnectCallRecording) error) error {
	var row ConnectCallRecording
	if e := s.db.WithContext(ctx).First(&row, "id=?", id).Error; e != nil {
		return e
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var conv Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&conv, "company_id=? AND id=?", row.CompanyID, row.ConversationID).Error; e != nil {
			return e
		}
		var call CommunicationCall
		if e := lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND id=?", row.CompanyID, row.CallID).Error; e != nil {
			return e
		}
		var rec ConnectCallRecording
		if e := lockCommunicationRow(tx, "UPDATE").First(&rec, "id=?", id).Error; e != nil {
			return e
		}
		return fn(tx, &conversationScope{CompanyID: row.CompanyID, Conversation: conv}, &call, &rec)
	})
}

func recordingChanged(tx *gorm.DB, scope *conversationScope, rec ConnectCallRecording) error {
	return appendCommunicationEventWithCall(tx, scope, eventCallRecordingChanged, "", 0, rec.CallID)
}

// recordingHostAllowed re-checks, without a session, that the requester is
// still the call's host with the room's call right (meetingCanRecord), or
// still a company admin who may record.
func recordingHostAllowed(tx *gorm.DB, call CommunicationCall, rec ConnectCallRecording) (bool, error) {
	var user User
	if e := tx.First(&user, "id=?", rec.RequestedBy).Error; e != nil {
		if e == gorm.ErrRecordNotFound {
			return false, nil
		}
		return false, e
	}
	if user.Suspended {
		return false, nil
	}
	scope, e := conversationAccess(tx, rec.RequestedBy, rec.CompanyID, rec.ConversationID)
	var api *apiError
	if errors.As(e, &api) {
		return false, nil
	}
	if e != nil {
		return false, e
	}
	if host, e := meetingCanRecord(tx, scope, call); e != nil || host {
		return host, e
	}
	// A company admin's recording goes on while they are still an admin with
	// the room's call right; being in the call is needed only to act.
	return companyAdminsMayRecord && leadership(scope.CompanyRole) && scope.can(roomCall), nil
}

// recordingStartBlocker is the fixed reason a queued start must not reach
// the provider, or "".
func recordingStartBlocker(tx *gorm.DB, call CommunicationCall, rec ConnectCallRecording) (string, error) {
	if !meetingCallLive(call) {
		return "call_ended", nil
	}
	host, e := recordingHostAllowed(tx, call, rec)
	if e != nil {
		return "", e
	}
	if !host {
		return "host_lost_permission", nil
	}
	broken, e := recordingConsentBroken(tx, rec)
	if e != nil {
		return "", e
	}
	if broken {
		return "consent_missing", nil
	}
	return "", nil
}

// RunRecordingJobs runs every due recording job once (control, then
// storage). The worker schedules the two kinds independently.
func (s *Server) RunRecordingJobs(ctx context.Context) (int, error) {
	control, e1 := s.RunRecordingControl(ctx)
	storage, e2 := s.RunRecordingStorage(ctx)
	return control + storage, errors.Join(e1, e2)
}

// RunRecordingControl runs the due stop and start jobs and ends stray
// egresses.
func (s *Server) RunRecordingControl(ctx context.Context) (int, error) {
	count, e1 := s.runRecordingOperations(ctx, recordingControlOperations)
	strays, e2 := s.runStrayEgresses(ctx)
	return count + strays, errors.Join(e1, e2)
}

// RunRecordingStorage runs the due ingest and discard jobs.
func (s *Server) RunRecordingStorage(ctx context.Context) (int, error) {
	return s.runRecordingOperations(ctx, recordingStorageOperations)
}

func (s *Server) runRecordingOperations(ctx context.Context, operations []string) (int, error) {
	count := 0
	var failures []error
	for _, operation := range operations {
		deadline := recordingJobDeadline
		if operation == "ingest" {
			deadline = recordingIngestJobDeadline
		}
		for i := 0; i < recordingJobBatch && ctx.Err() == nil; i++ {
			job, e := s.claimRecordingJob(ctx, operation, deadline)
			if e != nil {
				failures = append(failures, e)
				break
			}
			if job == nil {
				break
			}
			item, cancel := context.WithTimeout(ctx, deadline)
			e = s.runRecordingJob(item, *job)
			cancel()
			done, e := s.finishRecordingJob(ctx, *job, e)
			if e != nil {
				failures = append(failures, e)
			}
			if done {
				count++
			}
		}
	}
	return count, errors.Join(failures...)
}

// claimRecordingJob leases one due job. Jobs are claimed one at a time, so
// a lease always covers exactly the job in progress.
func (s *Server) claimRecordingJob(ctx context.Context, operation string, deadline time.Duration) (*ConnectCallRecordingJob, error) {
	var claimed *ConnectCallRecordingJob
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		now := time.Now().UTC()
		q := tx.Where("operation=? AND done=? AND dead_lettered_at IS NULL AND (lease_until IS NULL OR lease_until<?)", operation, false, now).Order("created_at,recording_id").Limit(1)
		if tx.Dialector.Name() == "postgres" {
			q = q.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"})
		}
		var jobs []ConnectCallRecordingJob
		if e := q.Find(&jobs).Error; e != nil || len(jobs) == 0 {
			return e
		}
		job := jobs[0]
		until := now.Add(deadline + 30*time.Second)
		job.LeaseToken, job.LeaseUntil = newID("lease"), &until
		job.Attempts++
		claimed = &job
		return tx.Model(&ConnectCallRecordingJob{}).Where("recording_id=? AND operation=?", job.RecordingID, job.Operation).
			Updates(map[string]any{"lease_token": job.LeaseToken, "lease_until": until, "attempts": job.Attempts}).Error
	})
	return claimed, e
}

func (s *Server) runRecordingJob(ctx context.Context, job ConnectCallRecordingJob) error {
	switch job.Operation {
	case "start":
		return s.runRecordingStart(ctx, job)
	case "stop":
		return s.runRecordingStop(ctx, job)
	case "ingest":
		return s.runRecordingIngest(ctx, job)
	case "discard":
		return s.runRecordingDiscard(ctx, job)
	}
	return errors.New("unknown recording job")
}

// finishRecordingJob records a job's outcome: done, released (shutdown),
// waiting, retried with backoff, or dead-lettered with its recording failed.
func (s *Server) finishRecordingJob(ctx context.Context, job ConnectCallRecordingJob, failure error) (bool, error) {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	now := time.Now().UTC()
	update := func(columns map[string]any) error {
		columns["lease_token"] = ""
		return s.db.WithContext(finish).Model(&ConnectCallRecordingJob{}).Where("recording_id=? AND operation=? AND lease_token=?", job.RecordingID, job.Operation, job.LeaseToken).Updates(columns).Error
	}
	switch {
	case failure == nil:
		e := update(map[string]any{"done": true, "lease_until": nil, "last_error": ""})
		return e == nil, e
	case ctx.Err() != nil:
		// Shutdown. The attempt stays counted: a start that was cut off may
		// have reached the provider, and the next attempt must look for it.
		return false, update(map[string]any{"lease_until": nil})
	case errors.Is(failure, errRecordingWait):
		return false, update(map[string]any{"lease_until": now.Add(2 * time.Second), "attempts": job.Attempts - 1, "last_error": "waiting"})
	}
	class := workerErrorClass(failure, "provider")
	if errors.Is(failure, errRecordingUnavailable) {
		class = "unavailable"
	}
	if in(job.Operation, "start", "ingest") && job.Attempts >= communicationJobMaxAttempts {
		// The recording fails first: a crash in between retries this job.
		if e := s.failRecordingForJob(finish, job); e != nil {
			return false, errors.Join(failure, e, update(map[string]any{"lease_until": now.Add(time.Minute), "last_error": class}))
		}
		slog.Warn("recording job dead-lettered", "recording", job.RecordingID, "operation", job.Operation, "class", class)
		return false, errors.Join(failure, update(map[string]any{"lease_until": nil, "dead_lettered_at": now, "last_error": class}))
	}
	limit := 10 * time.Minute
	if job.Operation == "stop" {
		// A capture that should end is retried often, however long it takes.
		limit = 30 * time.Second
	}
	if job.Attempts == communicationCallJobOverdueAttempts {
		slog.Error("recording job overdue", "recording", job.RecordingID, "operation", job.Operation, "attempts", job.Attempts, "class", class)
	}
	return false, errors.Join(failure, update(map[string]any{"lease_until": now.Add(workerRetryDelay(job.Attempts, 2*time.Second, limit)), "last_error": class}))
}

// failRecordingForJob settles a recording whose start or ingest job is
// dead-lettered. A start whose answers were lost may still have left an
// egress running, so it goes through stopping: the join gate holds until the
// stop job confirmed that nothing runs.
func (s *Server) failRecordingForJob(ctx context.Context, job ConnectCallRecordingJob) error {
	return s.withRecordingLocked(ctx, job.RecordingID, func(tx *gorm.DB, scope *conversationScope, call *CommunicationCall, rec *ConnectCallRecording) error {
		now := time.Now().UTC()
		var changed bool
		var e error
		if job.Operation == "start" {
			changed, e = stopRecordingLocked(tx, rec, "egress_failed", "egress_failed", "worker", now)
		} else {
			changed, e = s.moveRecording(tx, rec, recordingFailed, "processing_failed", "worker", now)
		}
		if e != nil || !changed {
			return e
		}
		return s.recordingOutcome(tx, scope, *rec)
	})
}

// recordingOutcome appends the room's recording event and, when the
// recording ended because of consent, tells the room what was kept.
func (s *Server) recordingOutcome(tx *gorm.DB, scope *conversationScope, rec ConnectCallRecording) error {
	if e := recordingChanged(tx, scope, rec); e != nil {
		return e
	}
	switch {
	case rec.State == recordingFailed && in(rec.Reason, "consent_withdrawn", "consent_missing"):
		return s.tellRoom(tx, rec, "recording-discarded", recordingDiscardedBody)
	case rec.State == recordingReady && rec.KeptUntil != nil:
		return s.tellRoom(tx, rec, "recording-kept-part", recordingKeptPartBody)
	}
	return nil
}

func (s *Server) runRecordingStart(ctx context.Context, job ConnectCallRecordingJob) error {
	egress := s.opts.RecordingEgress
	var call CommunicationCall
	var rec ConnectCallRecording
	proceed := false
	e := s.withRecordingLocked(ctx, job.RecordingID, func(tx *gorm.DB, scope *conversationScope, c *CommunicationCall, r *ConnectCallRecording) error {
		if r.State != recordingRequested || r.EgressID != "" {
			return nil
		}
		now := time.Now().UTC()
		reason, e := recordingStartBlocker(tx, *c, *r)
		if e != nil {
			return e
		}
		if reason == "" && !s.recordingAvailable(r.CompanyID) {
			reason = "unavailable"
		}
		if reason != "" {
			var changed bool
			if job.Attempts > 1 {
				// An earlier attempt may have reached the recorder.
				changed, e = stopRecordingLocked(tx, r, reason, reason, "worker", now)
			} else {
				changed, e = s.moveRecording(tx, r, recordingFailed, reason, "worker", now)
			}
			if e != nil || !changed {
				return e
			}
			return s.recordingOutcome(tx, scope, *r)
		}
		if r.EgressRequestedAt == nil {
			r.EgressRequestedAt = &now
			if e := tx.Model(&ConnectCallRecording{}).Where("id=?", r.ID).UpdateColumn("egress_requested_at", now).Error; e != nil {
				return e
			}
		}
		call, rec, proceed = *c, *r, true
		return nil
	})
	if e != nil || !proceed {
		return e
	}
	request := RecordingEgressRequest{Room: call.Room, RecordingID: rec.ID, AudioOnly: rec.AudioOnly}
	id := ""
	var extras []string
	if job.Attempts > 1 {
		// An earlier attempt may have started the egress without its answer
		// reaching us: adopt it instead of starting a second one. Any further
		// match is stopped.
		matches, e := egress.Find(ctx, request)
		if e != nil {
			return e
		}
		id, extras = adoptEgress(matches)
	}
	if id == "" {
		if id, e = egress.Start(ctx, request); e != nil {
			return e
		}
	}
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	return s.withRecordingLocked(finish, rec.ID, func(tx *gorm.DB, scope *conversationScope, c *CommunicationCall, r *ConnectCallRecording) error {
		now := time.Now().UTC()
		if r.EgressID == "" {
			r.EgressID = id
			if e := tx.Model(&ConnectCallRecording{}).Where("id=?", r.ID).UpdateColumn("egress_id", id).Error; e != nil {
				return e
			}
		} else if r.EgressID != id {
			extras = append(extras, id)
		}
		for _, extra := range extras {
			if e := queueStrayEgress(tx, r.CompanyID, r.CallID, extra, now, now); e != nil {
				return e
			}
		}
		switch r.State {
		case recordingRequested:
			moved, e := s.moveRecording(tx, r, recordingRecording, "egress_started", "provider", now)
			if e != nil || !moved {
				return e
			}
			return recordingChanged(tx, scope, *r)
		case recordingRecording:
			return nil
		default:
			// Stopped while the provider started: end the egress.
			return requeueRecordingStop(tx, *r)
		}
	})
}

// adoptEgress picks the egress a recording continues with (a running one
// first) and returns the other running ones, which must be stopped.
func adoptEgress(matches []RecordingEgressMatch) (string, []string) {
	id := ""
	for _, m := range matches {
		if !egressEnded(m.State) {
			id = m.ID
			break
		}
	}
	if id == "" && len(matches) > 0 {
		id = matches[0].ID
	}
	var extras []string
	for _, m := range matches {
		if m.ID != id && !egressEnded(m.State) {
			extras = append(extras, m.ID)
		}
	}
	return id, extras
}

// runRecordingStop ends every provider egress of the recording. It is done
// only when the provider confirmed that each of them ended; leaving the
// stopping state needs that (recordingStopSettled). When the provider knows
// none and no start is in flight, nothing was captured.
func (s *Server) runRecordingStop(ctx context.Context, job ConnectCallRecordingJob) error {
	egress := s.opts.RecordingEgress
	if egress == nil {
		return errRecordingUnavailable
	}
	var rec ConnectCallRecording
	if e := s.db.WithContext(ctx).First(&rec, "id=?", job.RecordingID).Error; e != nil {
		return e
	}
	var start ConnectCallRecordingJob
	e := s.db.WithContext(ctx).First(&start, "recording_id=? AND operation=?", rec.ID, "start").Error
	if e != nil && e != gorm.ErrRecordNotFound {
		return e
	}
	if e == nil && !start.Done && start.LeaseToken != "" && start.LeaseUntil != nil && time.Now().Before(*start.LeaseUntil) {
		return errRecordingWait
	}
	var call CommunicationCall
	if e := s.db.WithContext(ctx).First(&call, "company_id=? AND id=?", rec.CompanyID, rec.CallID).Error; e != nil {
		return e
	}
	matches, e := egress.Find(ctx, RecordingEgressRequest{Room: call.Room, RecordingID: rec.ID, AudioOnly: rec.AudioOnly})
	if e != nil {
		return e
	}
	if rec.EgressID == "" && len(matches) > 0 {
		adopted, _ := adoptEgress(matches)
		if e := s.db.WithContext(ctx).Model(&ConnectCallRecording{}).Where("id=? AND egress_id=''", rec.ID).UpdateColumn("egress_id", adopted).Error; e != nil {
			return e
		}
		if e := s.db.WithContext(ctx).First(&rec, "id=?", rec.ID).Error; e != nil {
			return e
		}
	}
	targets := []string{}
	if rec.EgressID != "" {
		targets = append(targets, rec.EgressID)
	}
	for _, m := range matches {
		if m.ID != rec.EgressID && !egressEnded(m.State) {
			targets = append(targets, m.ID)
		}
	}
	// Every one is tried, whatever happens to the others.
	var failures []error
	for _, id := range targets {
		if e := s.stopEgressConfirmed(ctx, id); e != nil {
			failures = append(failures, e)
		}
	}
	if len(failures) > 0 {
		return errors.Join(failures...)
	}
	if rec.EgressID != "" {
		// Read the outcome at the next reconcile pass.
		return s.db.WithContext(ctx).Model(&ConnectCallRecording{}).Where("id=?", rec.ID).UpdateColumn("egress_checked_at", nil).Error
	}
	return s.withRecordingLocked(ctx, rec.ID, func(tx *gorm.DB, scope *conversationScope, c *CommunicationCall, r *ConnectCallRecording) error {
		if r.EgressID != "" {
			return errRecordingWait
		}
		if r.State != recordingStopping {
			return nil
		}
		moved, e := s.moveRecording(tx, r, recordingFailed, r.Reason, "worker", time.Now().UTC())
		if e != nil || !moved {
			return e
		}
		return s.recordingOutcome(tx, scope, *r)
	})
}

// recordingStopSettled: the recording's stop job confirmed that every
// egress ended.
func recordingStopSettled(tx *gorm.DB, recordingID string) (bool, error) {
	var n int64
	e := tx.Model(&ConnectCallRecordingJob{}).Where("recording_id=? AND operation=? AND done=?", recordingID, "stop", true).Count(&n).Error
	return n > 0, e
}

// runRecordingDiscard removes the bytes a recording may no longer hold: the
// protected object of a failed, expired or deleted one, and the staged
// output of any finished one. It waits while the recorder may still write.
func (s *Server) runRecordingDiscard(ctx context.Context, job ConnectCallRecordingJob) error {
	var rec ConnectCallRecording
	if e := s.db.WithContext(ctx).First(&rec, "id=?", job.RecordingID).Error; e != nil {
		return e
	}
	if !in(rec.State, recordingReady, recordingFailed, recordingExpired, recordingDeleted) {
		return nil
	}
	if rec.State != recordingReady && rec.ArtifactKey != "" {
		if s.opts.MediaStore == nil {
			return errRecordingUnavailable
		}
		if e := s.opts.MediaStore.Delete(withMediaCompany(ctx, rec.CompanyID), rec.ArtifactKey); e != nil {
			return e
		}
	}
	if s.opts.RecordingEgress == nil {
		return errRecordingUnavailable
	}
	var stopping int64
	if e := s.db.WithContext(ctx).Model(&ConnectCallRecordingJob{}).Where("recording_id=? AND operation=? AND done=?", rec.ID, "stop", false).Count(&stopping).Error; e != nil {
		return e
	}
	if stopping > 0 {
		return errRecordingWait
	}
	if rec.EgressID != "" && rec.State == recordingFailed {
		status, e := s.opts.RecordingEgress.Status(ctx, rec.EgressID)
		if e != nil {
			return e
		}
		if in(status.State, egressStarting, egressActive, egressEnding) {
			return errRecordingWait
		}
	}
	if e := s.opts.RecordingEgress.DiscardOutput(ctx, recordingOutputName(rec)); e != nil {
		return e
	}
	if e := s.removeRecordingWorkFiles(rec); e != nil {
		return e
	}
	if rec.State == recordingReady && rec.KeptUntil == nil {
		return nil
	}
	// The bytes are gone: all of them, or everything after the cut.
	return connectAudit(s.db.WithContext(ctx), rec.CompanyID, "system", "call:"+rec.CallID, "connect_call_recording_discarded", nil,
		map[string]any{"recordingId": rec.ID, "state": rec.State, "reason": rec.Reason, "withdrawnAt": rec.WithdrawnAt, "keptUntil": rec.KeptUntil})
}

// recordingOutputName is the staged file the recorder writes.
func recordingOutputName(rec ConnectCallRecording) string { return rec.ID + ".mp4" }

// runRecordingIngest moves a finished egress output into protected storage
// through the T047 pipeline: the artifact key is committed before any byte,
// the bytes are streamed into the media store while hashed and counted
// (bounded), the stored copy is re-read and must hash the same, it must be
// an MP4, it is scanned, and only then, under the room lock with the company
// quota re-checked, the recording becomes ready. A positive scan or an
// invalid file fails the recording and removes the bytes; an outage of the
// store or scanner retries (the job dead-letters after its attempts).
func (s *Server) runRecordingIngest(ctx context.Context, job ConnectCallRecordingJob) error {
	egress, store, scanner := s.opts.RecordingEgress, s.opts.MediaStore, s.opts.MediaScanner
	if egress == nil || store == nil || scanner == nil {
		return errRecordingUnavailable
	}
	var rec ConnectCallRecording
	e := s.withRecordingLocked(ctx, job.RecordingID, func(tx *gorm.DB, scope *conversationScope, c *CommunicationCall, r *ConnectCallRecording) error {
		if r.State == recordingProcessing && r.ArtifactKey == "" {
			r.ArtifactKey = newID("med")
			if e := tx.Model(&ConnectCallRecording{}).Where("id=?", r.ID).UpdateColumn("artifact_key", r.ArtifactKey).Error; e != nil {
				return e
			}
		}
		rec = *r
		return nil
	})
	if e != nil {
		return e
	}
	if rec.State != recordingProcessing {
		return nil
	}
	if rec.EgressOutput != recordingOutputName(rec) {
		return s.failIngest(ctx, rec, "artifact_invalid")
	}
	reader, e := egress.OpenOutput(ctx, rec.EgressOutput)
	if errors.Is(e, fs.ErrNotExist) {
		return s.failIngest(ctx, rec, "artifact_invalid")
	}
	if e != nil {
		return e
	}
	owned := withMediaCompany(ctx, rec.CompanyID)
	limit := s.recordingMaxBytes()
	expected := rec.EgressSize
	length := time.Duration(0)
	if rec.EgressStartedAt != nil && rec.EgressEndedAt != nil {
		length = rec.EgressEndedAt.Sub(*rec.EgressStartedAt)
	}
	var keptUntil *time.Time
	if recordingPublication(rec) == recordingKeepBefore {
		// Someone withdrew: from here on only the part that certainly ends
		// before the withdrawal exists for the store, hash and scan.
		kept, measured, until, e := s.keepBeforeWithdrawal(ctx, rec, reader)
		_ = reader.Close()
		if errors.Is(e, errRecordingCutUnproven) {
			return s.failIngest(ctx, rec, "consent_withdrawn")
		}
		if e != nil {
			return e
		}
		defer s.removeRecordingWorkFiles(rec)
		reader, expected, length, keptUntil = kept, 0, measured, &until
	}
	hash := sha256.New()
	counter := &countingWriter{}
	e = store.Put(owned, rec.ArtifactKey, io.TeeReader(io.LimitReader(reader, limit+1), io.MultiWriter(hash, counter)))
	_ = reader.Close()
	if e != nil {
		return e
	}
	size, digest := counter.n, hex.EncodeToString(hash.Sum(nil))
	if size == 0 || size > limit || (expected > 0 && size != expected) {
		return s.failIngest(ctx, rec, "artifact_invalid")
	}
	stored, e := storedMediaDigest(owned, store, rec.ArtifactKey, size)
	if errors.Is(e, errStoredMediaSize) || (e == nil && stored != digest) {
		return s.failIngest(ctx, rec, "artifact_invalid")
	}
	if e != nil {
		return e
	}
	head, e := store.Open(owned, rec.ArtifactKey)
	if e != nil {
		return e
	}
	prefix := make([]byte, 12)
	n, _ := io.ReadFull(head, prefix)
	_ = head.Close()
	if n < 12 || !bytes.Equal(prefix[4:8], []byte("ftyp")) {
		return s.failIngest(ctx, rec, "artifact_invalid")
	}
	scan, e := store.Open(owned, rec.ArtifactKey)
	if e != nil {
		return e
	}
	if clam, ok := scanner.(ClamAVScanner); ok {
		// A recording is far larger than an attachment: its scan may take
		// the job's remaining time instead of the attachment bound.
		clam.Timeout = recordingIngestJobDeadline
		scanner = clam
	}
	scanErr := scanner.Scan(ctx, io.LimitReader(scan, size))
	_ = scan.Close()
	if errors.Is(scanErr, ErrMediaScanRejected) {
		return s.failIngest(ctx, rec, "artifact_rejected")
	}
	if scanErr != nil {
		slog.Warn("recording scan unavailable; ingest retried", "recording", rec.ID)
		return scanErr
	}
	mimeType := "video/mp4"
	if rec.AudioOnly {
		mimeType = "audio/mp4"
	}
	failed := ""
	e = s.withRecordingLocked(ctx, rec.ID, func(tx *gorm.DB, scope *conversationScope, c *CommunicationCall, r *ConnectCallRecording) error {
		if r.State != recordingProcessing || r.ArtifactKey != rec.ArtifactKey {
			return nil
		}
		now := time.Now().UTC()
		if e := recordingQuotaHolds(tx, s, r.CompanyID, size); e != nil {
			var api *apiError
			if !errors.As(e, &api) {
				return e
			}
			failed = "quota_exceeded"
			moved, e := s.moveRecording(tx, r, recordingFailed, failed, "worker", now)
			if e != nil || !moved {
				return e
			}
			return s.recordingOutcome(tx, scope, *r)
		}
		if recordingPublication(*r) == recordingKeepBefore && keptUntil == nil {
			return errors.New("recording changed while it was stored")
		}
		reason := "verified"
		if keptUntil != nil {
			reason = "kept_before_withdrawal"
		}
		r.ArtifactSize, r.ArtifactSHA256, r.ArtifactMime, r.ArtifactDurationMs, r.KeptUntil = size, digest, mimeType, length.Milliseconds(), keptUntil
		moved, e := s.moveRecording(tx, r, recordingReady, reason, "worker", now)
		if e != nil || !moved {
			return e
		}
		if r.State != recordingReady {
			failed = r.Reason // the publication rule refused it
			return s.recordingOutcome(tx, scope, *r)
		}
		if e := connectAudit(tx, r.CompanyID, "system", "call:"+r.CallID, "connect_call_recording_stored", nil, map[string]any{"recordingId": r.ID, "size": size, "sha256": digest, "durationMs": length.Milliseconds(), "scanned": true, "withdrawnAt": r.WithdrawnAt, "keptUntil": keptUntil}); e != nil {
			return e
		}
		return s.recordingOutcome(tx, scope, *r)
	})
	if e != nil {
		return e
	}
	if failed != "" {
		s.deleteRecordingBytes(ctx, rec)
	}
	return nil // the discard job removes the staged output
}

type countingWriter struct{ n int64 }

func (c *countingWriter) Write(p []byte) (int, error) {
	c.n += int64(len(p))
	return len(p), nil
}

// failIngest fails a processing recording and removes its stored bytes
// after the commit; the discard job removes the staged output.
func (s *Server) failIngest(ctx context.Context, rec ConnectCallRecording, reason string) error {
	e := s.withRecordingLocked(ctx, rec.ID, func(tx *gorm.DB, scope *conversationScope, c *CommunicationCall, r *ConnectCallRecording) error {
		moved, e := s.moveRecording(tx, r, recordingFailed, reason, "worker", time.Now().UTC())
		if e != nil || !moved {
			return e
		}
		return s.recordingOutcome(tx, scope, *r)
	})
	if e != nil {
		return e
	}
	s.deleteRecordingBytes(ctx, rec)
	return nil
}

// deleteRecordingBytes removes a recording's protected object at once; a
// failure is left to the recording's discard job (the row no longer
// authorizes the key).
func (s *Server) deleteRecordingBytes(ctx context.Context, rec ConnectCallRecording) {
	if s.opts.MediaStore == nil || rec.ArtifactKey == "" {
		return
	}
	if e := s.opts.MediaStore.Delete(withMediaCompany(ctx, rec.CompanyID), rec.ArtifactKey); e != nil {
		slog.Warn("recording bytes not deleted; the discard job removes them", "recording", rec.ID)
	}
}

// recordingQuotaHolds checks the company media quota with extra bytes:
// Connect media and stored recordings share it (T047.02).
func recordingQuotaHolds(tx *gorm.DB, s *Server, companyID string, extra int64) error {
	used, e := companyMediaBytes(tx, companyID)
	if e != nil {
		return e
	}
	if used+extra > s.opts.MediaCompanyQuotaBytes {
		return invalid("Company media quota is full.")
	}
	return nil
}

// companyMediaBytes is the company's stored Connect bytes: media that is not
// purged and recordings that are stored or being stored.
func companyMediaBytes(tx *gorm.DB, companyID string) (int64, error) {
	var media, recordings int64
	if e := tx.Model(&CommunicationMedia{}).Where("company_id=? AND state<>?", companyID, "purged").Select("COALESCE(sum(size),0)").Scan(&media).Error; e != nil {
		return 0, e
	}
	if e := tx.Model(&ConnectCallRecording{}).Where("company_id=? AND state IN ?", companyID, []string{recordingProcessing, recordingReady}).Select("COALESCE(sum(artifact_size),0)").Scan(&recordings).Error; e != nil {
		return 0, e
	}
	return media + recordings, nil
}

// applyRecordingEgressStatus maps one provider observation (status poll or
// egress_* webhook), made at now by this server's clock, onto the recording.
// An ended egress always goes through stopping: the recording leaves that
// state, and the join gate opens, only after its stop job confirmed that no
// egress of it runs any more. It returns whether the state moved.
func (s *Server) applyRecordingEgressStatus(tx *gorm.DB, rec *ConnectCallRecording, status RecordingEgressStatus, actor string, now time.Time) (bool, error) {
	if rec.EgressID == "" {
		return false, nil
	}
	if !in(rec.State, recordingActiveStates...) {
		if in(status.State, egressStarting, egressActive, egressEnding) {
			// A finished recording's egress runs after all: end it.
			return false, queueStrayEgress(tx, rec.CompanyID, rec.CallID, rec.EgressID, now, now)
		}
		return false, nil
	}
	if status.State == egressActive && rec.EgressActiveAt == nil {
		// The first proof, by the server's own clock, that capture runs.
		rec.EgressActiveAt = &now
		if e := tx.Model(&ConnectCallRecording{}).Where("id=?", rec.ID).UpdateColumn("egress_active_at", now).Error; e != nil {
			return false, e
		}
	}
	if !egressEnded(status.State) {
		if rec.State == recordingRequested && in(status.State, egressStarting, egressActive) {
			return s.moveRecording(tx, rec, recordingRecording, "egress_started", actor, now)
		}
		return false, nil
	}
	moved := false
	if rec.State != recordingStopping {
		reason := "egress_complete"
		if status.State != egressComplete {
			reason = "egress_failed"
		}
		var e error
		if moved, e = stopRecordingLocked(tx, rec, reason, reason, actor, now); e != nil || !moved {
			return moved, e
		}
	}
	settled, e := recordingStopSettled(tx, rec.ID)
	if e != nil || !settled {
		return moved, e
	}
	if status.State != egressComplete {
		return s.moveRecording(tx, rec, recordingFailed, "egress_failed", actor, now)
	}
	rec.EgressOutput, rec.EgressSize = status.Output, status.Size
	rec.EgressStartedAt, rec.EgressEndedAt = timeOrNil(status.StartedAt), timeOrNil(status.EndedAt)
	moved, e = s.moveRecording(tx, rec, recordingProcessing, rec.Reason, actor, now)
	if e != nil || !moved || rec.State != recordingProcessing {
		return moved, e
	}
	return true, enqueueRecordingJob(tx, *rec, "ingest")
}

func timeOrNil(t time.Time) *time.Time {
	if t.IsZero() {
		return nil
	}
	t = t.UTC()
	return &t
}

// RunRecordingReconcile settles recordings that no request moves (T044.04):
// a consent window that ran out, a host who lost the right to record, a call
// that ended, a capture whose consent gap appeared, the provider's egress
// outcome (polled, in addition to webhooks: a killed egress fails the
// recording explicitly) and missing jobs. Every open recording reaches a
// terminal state.
func (s *Server) RunRecordingReconcile(ctx context.Context, now time.Time) (int, error) {
	now = now.UTC()
	count := 0
	var failures []error
	for after := ""; ctx.Err() == nil; {
		// Keyset pages: rows that cannot move never starve the others.
		var rows []ConnectCallRecording
		if e := s.db.WithContext(ctx).Where("state IN ? AND id>?", []string{recordingConsentPending, recordingRequested, recordingRecording, recordingStopping, recordingProcessing}, after).
			Order("id").Limit(100).Find(&rows).Error; e != nil {
			return count, errors.Join(append(failures, e)...)
		}
		n, e := s.reconcileRecordings(ctx, rows, now)
		count, failures = count+n, append(failures, e)
		if len(rows) < 100 {
			break
		}
		after = rows[len(rows)-1].ID
	}
	return count, errors.Join(failures...)
}

func (s *Server) reconcileRecordings(ctx context.Context, rows []ConnectCallRecording, now time.Time) (int, error) {
	count := 0
	var failures []error
	for _, row := range rows {
		if ctx.Err() != nil {
			break
		}
		var status *RecordingEgressStatus
		polled := false
		observedAt := now
		if egress := s.opts.RecordingEgress; egress != nil && row.EgressID != "" && in(row.State, recordingRequested, recordingRecording, recordingStopping) &&
			(row.EgressCheckedAt == nil || row.EgressActiveAt == nil || now.Sub(*row.EgressCheckedAt) >= recordingEgressPoll) {
			polled = true
			item, cancel := context.WithTimeout(ctx, communicationJobItemDeadline)
			observed, e := egress.Status(item, row.EgressID)
			cancel()
			if e != nil {
				// An unreachable provider is not an egress failure.
				failures = append(failures, e)
			} else {
				status = &observed
			}
			observedAt = time.Now().UTC()
		}
		item, cancel := context.WithTimeout(context.WithoutCancel(ctx), communicationJobItemDeadline)
		changed := false
		e := s.withRecordingLocked(item, row.ID, func(tx *gorm.DB, scope *conversationScope, call *CommunicationCall, rec *ConnectCallRecording) error {
			var e error
			if polled {
				rec.EgressCheckedAt = &now
				if e := tx.Model(&ConnectCallRecording{}).Where("id=?", rec.ID).UpdateColumn("egress_checked_at", now).Error; e != nil {
					return e
				}
			}
			changed, e = s.reconcileRecording(tx, *call, rec, status, observedAt, now)
			if e != nil || !changed {
				return e
			}
			return s.recordingOutcome(tx, scope, *rec)
		})
		cancel()
		if e != nil {
			failures = append(failures, e)
			continue
		}
		if changed {
			count++
		}
	}
	return count, errors.Join(failures...)
}

func (s *Server) reconcileRecording(tx *gorm.DB, call CommunicationCall, rec *ConnectCallRecording, status *RecordingEgressStatus, observedAt, now time.Time) (bool, error) {
	switch rec.State {
	case recordingConsentPending, recordingRequested, recordingRecording:
		reason := ""
		if rec.State == recordingConsentPending && !now.Before(rec.ConsentDeadlineAt) {
			reason = "consent_timeout"
		} else if !meetingCallLive(call) {
			reason = "call_ended"
		} else if host, e := recordingHostAllowed(tx, call, *rec); e != nil {
			return false, e
		} else if !host {
			reason = "host_lost_permission"
		} else if rec.State != recordingConsentPending {
			broken, e := recordingConsentBroken(tx, *rec)
			if e != nil {
				return false, e
			}
			if broken {
				reason = "consent_missing"
			}
		}
		if reason != "" {
			return stopRecordingLocked(tx, rec, reason, reason, "worker", now)
		}
		if rec.State == recordingConsentPending {
			return advanceRecordingConsent(tx, rec, "worker", now)
		}
		if rec.State == recordingRequested && rec.EgressID == "" {
			return false, enqueueRecordingJob(tx, *rec, "start")
		}
	case recordingStopping:
		if e := enqueueRecordingJob(tx, *rec, "stop"); e != nil {
			return false, e
		}
		broken, e := recordingConsentBroken(tx, *rec)
		if e != nil {
			return false, e
		}
		if broken {
			if changed, e := stopRecordingLocked(tx, rec, "consent_missing", "consent_missing", "worker", now); e != nil || changed {
				return changed, e
			}
		}
		if status != nil && !egressEnded(status.State) {
			// Still running after a confirmed stop: issue it again.
			settled, e := recordingStopSettled(tx, rec.ID)
			if e != nil {
				return false, e
			}
			if settled {
				if e := requeueRecordingStop(tx, *rec); e != nil {
					return false, e
				}
			}
		}
	case recordingProcessing:
		return false, enqueueRecordingJob(tx, *rec, "ingest")
	}
	if status != nil {
		return s.applyRecordingEgressStatus(tx, rec, *status, "provider", observedAt)
	}
	return false, nil
}

// RunRecordingRetention deletes recordings whose retention ended (T044.03).
// T051 MARKER: this job moves into T051's retention registry as one
// registered policy (90 days, audited holds); it runs from the "communication
// media cleanup" worker until then. Not built here.
// Retention holds are NOT built: the policy says "90 days unless an audited
// hold", but no hold exists yet, so every recording expires at 90 days
// whatever legal or audit need there may be. Holds are deferred to T051
// (its hold model applies here when this job moves into the registry).
// The expired state commits first, so access ends before the bytes go; a
// failed byte delete is finished by the durable discard job queued with the
// move to expired (moveRecordingState), which retries. Every deletion is
// audited (transition row and connect: audit entry).
func (s *Server) RunRecordingRetention(ctx context.Context, now time.Time) (int, error) {
	now = now.UTC()
	var rows []ConnectCallRecording
	if e := s.db.WithContext(ctx).Where("state=? AND expires_at<?", recordingReady, now).Order("expires_at,id").Limit(100).Find(&rows).Error; e != nil {
		return 0, e
	}
	count := 0
	var failures []error
	for _, row := range rows {
		if ctx.Err() != nil {
			break
		}
		var expired ConnectCallRecording
		item, cancel := context.WithTimeout(context.WithoutCancel(ctx), communicationJobItemDeadline)
		e := s.withRecordingLocked(item, row.ID, func(tx *gorm.DB, scope *conversationScope, call *CommunicationCall, rec *ConnectCallRecording) error {
			if rec.State != recordingReady || rec.ExpiresAt == nil || !rec.ExpiresAt.Before(now) {
				return nil
			}
			moved, e := s.moveRecording(tx, rec, recordingExpired, "retention", "worker", now)
			if e != nil || !moved {
				return e
			}
			expired = *rec
			return recordingChanged(tx, scope, *rec)
		})
		cancel()
		if e != nil {
			failures = append(failures, e)
			continue
		}
		if expired.ID != "" {
			count++
			s.deleteRecordingBytes(ctx, expired)
		}
	}
	return count, errors.Join(failures...)
}

// liveKitEgressWebhook is the egress part of a provider webhook body.
type liveKitEgressWebhook struct {
	EgressInfo      *liveKitEgressInfo `json:"egressInfo"`
	EgressInfoSnake *liveKitEgressInfo `json:"egress_info"`
}

// applyEgressWebhook maps a verified egress_* provider event onto the
// recording that owns the egress (the webhook transaction already holds the
// provider event row; locks follow the room order).
func (s *Server) applyEgressWebhook(tx *gorm.DB, body []byte, event string, now time.Time) (string, string, error) {
	var payload liveKitEgressWebhook
	if json.Unmarshal(body, &payload) != nil {
		return "ignored", "", nil
	}
	info := payload.EgressInfo
	if info == nil {
		info = payload.EgressInfoSnake
	}
	if info == nil || info.id() == "" || len(info.id()) > 120 {
		return "ignored", "", nil
	}
	var found ConnectCallRecording
	if e := tx.First(&found, "egress_id=?", info.id()).Error; e == gorm.ErrRecordNotFound {
		return s.strayEgressEvent(tx, *info, event, now)
	} else if e != nil {
		return "", "", e
	}
	var conv Conversation
	if e := lockCommunicationRow(tx, "UPDATE").First(&conv, "company_id=? AND id=?", found.CompanyID, found.ConversationID).Error; e != nil {
		return "", "", e
	}
	var call CommunicationCall
	if e := lockCommunicationRow(tx, "UPDATE").First(&call, "company_id=? AND id=?", found.CompanyID, found.CallID).Error; e != nil {
		return "", "", e
	}
	var rec ConnectCallRecording
	if e := lockCommunicationRow(tx, "UPDATE").First(&rec, "id=?", found.ID).Error; e != nil {
		return "", "", e
	}
	status := info.status()
	moved, e := s.applyRecordingEgressStatus(tx, &rec, status, "provider", now)
	if e != nil {
		return "", "", e
	}
	if moved {
		if e := s.recordingOutcome(tx, &conversationScope{CompanyID: rec.CompanyID, Conversation: conv}, rec); e != nil {
			return "", "", e
		}
	}
	return "recording_" + strings.TrimPrefix(event, "egress_"), call.ID, nil
}
