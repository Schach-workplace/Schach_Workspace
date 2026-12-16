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
// still the call's host with the room's call right (meetingCanRecord).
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
	return meetingCanRecord(tx, scope, call)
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
	_, pending, e := recordingConsentGaps(tx, rec)
	if e != nil {
		return "", e
	}
	if len(pending) > 0 {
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

// RunRecordingControl runs the due stop and start jobs.
func (s *Server) RunRecordingControl(ctx context.Context) (int, error) {
	return s.runRecordingOperations(ctx, recordingControlOperations)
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

// failRecordingForJob gives a recording its terminal failed state when its
// start or ingest job is dead-lettered.
func (s *Server) failRecordingForJob(ctx context.Context, job ConnectCallRecordingJob) error {
	reason := "egress_failed"
	if job.Operation == "ingest" {
		reason = "processing_failed"
	}
	return s.withRecordingLocked(ctx, job.RecordingID, func(tx *gorm.DB, scope *conversationScope, call *CommunicationCall, rec *ConnectCallRecording) error {
		moved, e := s.moveRecording(tx, rec, recordingFailed, reason, "worker", time.Now().UTC())
		if e != nil || !moved {
			return e
		}
		if job.Operation == "start" {
			// A start whose answer was lost may have left an egress running.
			if e := requeueRecordingStop(tx, *rec); e != nil {
				return e
			}
		}
		return recordingChanged(tx, scope, *rec)
	})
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
		reason, e := recordingStartBlocker(tx, *c, *r)
		if e != nil {
			return e
		}
		if egress == nil && reason == "" {
			reason = "unavailable"
		}
		if reason != "" {
			moved, e := s.moveRecording(tx, r, recordingFailed, reason, "worker", time.Now().UTC())
			if e != nil || !moved {
				return e
			}
			return recordingChanged(tx, scope, *r)
		}
		call, rec, proceed = *c, *r, true
		return nil
	})
	if e != nil || !proceed {
		return e
	}
	request := RecordingEgressRequest{Room: call.Room, RecordingID: rec.ID, AudioOnly: rec.AudioOnly}
	id := ""
	if job.Attempts > 1 {
		// An earlier attempt may have started the egress without its answer
		// reaching us: adopt it instead of starting a second one.
		if id, e = egress.Find(ctx, request); e != nil {
			return e
		}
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
		}
		switch r.State {
		case recordingRequested:
			moved, e := s.moveRecording(tx, r, recordingRecording, "egress_started", "provider", now)
			if e != nil || !moved {
				return e
			}
			return recordingChanged(tx, scope, *r)
		default:
			// Stopped or failed while the provider started: end the egress.
			return requeueRecordingStop(tx, *r)
		}
	})
}

// runRecordingStop ends the provider egress. When no egress id was stored
// it first asks the provider for one (a start whose answer was lost); only
// when there is none, and no start is in flight, was nothing captured.
func (s *Server) runRecordingStop(ctx context.Context, job ConnectCallRecordingJob) error {
	egress := s.opts.RecordingEgress
	if egress == nil {
		return errRecordingUnavailable
	}
	var rec ConnectCallRecording
	if e := s.db.WithContext(ctx).First(&rec, "id=?", job.RecordingID).Error; e != nil {
		return e
	}
	if rec.EgressID == "" {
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
		found, e := egress.Find(ctx, RecordingEgressRequest{Room: call.Room, RecordingID: rec.ID, AudioOnly: rec.AudioOnly})
		if e != nil {
			return e
		}
		if e := s.withRecordingLocked(ctx, rec.ID, func(tx *gorm.DB, scope *conversationScope, c *CommunicationCall, r *ConnectCallRecording) error {
			if r.EgressID == "" && found != "" {
				r.EgressID = found
				if e := tx.Model(&ConnectCallRecording{}).Where("id=?", r.ID).UpdateColumn("egress_id", found).Error; e != nil {
					return e
				}
			}
			rec = *r
			if r.EgressID != "" || r.State != recordingStopping {
				return nil
			}
			moved, e := s.moveRecording(tx, r, recordingFailed, r.Reason, "worker", time.Now().UTC())
			if e != nil || !moved {
				return e
			}
			return recordingChanged(tx, scope, *r)
		}); e != nil || rec.EgressID == "" {
			return e
		}
	}
	if e := egress.Stop(ctx, rec.EgressID); e != nil {
		return e
	}
	// Ask the provider for the outcome at the next reconcile pass.
	return s.db.WithContext(ctx).Model(&ConnectCallRecording{}).Where("id=?", rec.ID).UpdateColumn("egress_checked_at", nil).Error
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
	return s.opts.RecordingEgress.DiscardOutput(ctx, recordingOutputName(rec))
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
	hash := sha256.New()
	counter := &countingWriter{}
	e = store.Put(owned, rec.ArtifactKey, io.TeeReader(io.LimitReader(reader, limit+1), io.MultiWriter(hash, counter)))
	_ = reader.Close()
	if e != nil {
		return e
	}
	size, digest := counter.n, hex.EncodeToString(hash.Sum(nil))
	if size == 0 || size > limit || (rec.EgressSize > 0 && size != rec.EgressSize) {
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
			return recordingChanged(tx, scope, *r)
		}
		r.ArtifactSize, r.ArtifactSHA256, r.ArtifactMime = size, digest, mimeType
		moved, e := s.moveRecording(tx, r, recordingReady, "verified", "worker", now)
		if e != nil || !moved {
			return e
		}
		if e := connectAudit(tx, r.CompanyID, "system", "call:"+r.CallID, "connect_call_recording_stored", nil, map[string]any{"recordingId": r.ID, "size": size, "sha256": digest, "scanned": true}); e != nil {
			return e
		}
		return recordingChanged(tx, scope, *r)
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
		return recordingChanged(tx, scope, *r)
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
// egress_* webhook) onto the recording. It returns whether the state moved.
func (s *Server) applyRecordingEgressStatus(tx *gorm.DB, rec *ConnectCallRecording, status RecordingEgressStatus, actor string, now time.Time) (bool, error) {
	switch status.State {
	case egressStarting, egressActive:
		if rec.State == recordingRequested && rec.EgressID != "" {
			return s.moveRecording(tx, rec, recordingRecording, "egress_started", actor, now)
		}
	case egressComplete:
		if in(rec.State, recordingRequested, recordingRecording, recordingStopping) {
			rec.EgressOutput, rec.EgressSize = status.Output, status.Size
			reason := rec.Reason
			if rec.State != recordingStopping {
				reason = "egress_complete"
			}
			moved, e := s.moveRecording(tx, rec, recordingProcessing, reason, actor, now)
			if e != nil || !moved {
				return moved, e
			}
			return true, enqueueRecordingJob(tx, *rec, "ingest")
		}
	case egressFailed, egressMissing:
		if in(rec.State, recordingRequested, recordingRecording, recordingStopping) && rec.EgressID != "" {
			return s.moveRecording(tx, rec, recordingFailed, "egress_failed", actor, now)
		}
	}
	return false, nil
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
		if egress := s.opts.RecordingEgress; egress != nil && row.EgressID != "" && in(row.State, recordingRequested, recordingRecording, recordingStopping) &&
			(row.EgressCheckedAt == nil || now.Sub(*row.EgressCheckedAt) >= recordingEgressPoll) {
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
			changed, e = s.reconcileRecording(tx, *call, rec, status, now)
			if e != nil || !changed {
				return e
			}
			return recordingChanged(tx, scope, *rec)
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

func (s *Server) reconcileRecording(tx *gorm.DB, call CommunicationCall, rec *ConnectCallRecording, status *RecordingEgressStatus, now time.Time) (bool, error) {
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
			_, pending, e := recordingConsentGaps(tx, *rec)
			if e != nil {
				return false, e
			}
			if len(pending) > 0 {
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
		if status != nil && in(status.State, egressStarting, egressActive) {
			// Still capturing after a stop: issue the stop again (fail closed).
			var settled int64
			if e := tx.Model(&ConnectCallRecordingJob{}).Where("recording_id=? AND operation=? AND done=?", rec.ID, "stop", true).Count(&settled).Error; e != nil {
				return false, e
			}
			if settled > 0 {
				return false, requeueRecordingStop(tx, *rec)
			}
		}
	case recordingProcessing:
		return false, enqueueRecordingJob(tx, *rec, "ingest")
	}
	if status != nil {
		return s.applyRecordingEgressStatus(tx, rec, *status, "provider", now)
	}
	return false, nil
}

// RunRecordingRetention deletes recordings whose retention ended (T044.03).
// The expired state commits first, so access ends before the bytes go; a
// failed byte delete is finished by media reconciliation. Every deletion is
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
		return "unknown_egress", "", nil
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
	if event == "egress_started" && status.State == egressStarting {
		status.State = egressActive
	}
	moved, e := s.applyRecordingEgressStatus(tx, &rec, status, "provider", now)
	if e != nil {
		return "", "", e
	}
	if moved {
		if e := recordingChanged(tx, &conversationScope{CompanyID: rec.CompanyID, Conversation: conv}, rec); e != nil {
			return "", "", e
		}
	}
	return "recording_" + strings.TrimPrefix(event, "egress_"), call.ID, nil
}
