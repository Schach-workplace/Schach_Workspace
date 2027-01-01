package platform

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"gorm.io/gorm"
)

// The summary of finished meeting minutes (M3).
//
// A minutes session that is over becomes one recap with origin auto: what was
// agreed and the next steps, each with the sentences it comes from. The worker
// needs no request of a person, but it uses the same local model and the same
// check of every answer as the recap of a person.
//
// The state is on the session (migration 133). The summary never uses
// lease_token or lease_until: they belong to the capture, and a session that
// holds one is not finished. Its own lease is minutes_next_at:
//
//	''                                      not started
//	writing, no error, next_at in future    a process writes now
//	writing, no error, next_at in past      that process stopped: take it up
//	writing, error, next_at                 waits for the next try
//	done | failed                           the end
const (
	summaryWriting = "writing"
	summaryDone    = "done"
	summaryFailed  = "failed"

	summaryTries = 3
	// summaryLease is longer than one call of the model (recapCallTimeout). It
	// is renewed before every call.
	summaryLease = 5 * time.Minute
	summaryLook  = 5 * time.Second
	// summaryLockName lets one process at a time decide who writes.
	summaryLockName = "meeting-minutes-summary"
)

// summaryPauses are the pauses after the first and the second failed try.
var summaryPauses = [summaryTries - 1]time.Duration{time.Minute, 10 * time.Minute}

// errSummaryLost: the session is gone, or another process writes it now.
var errSummaryLost = errors.New("the minutes are no longer ours to write")

// minutesFinished: everything that was said is written down, so the summary
// can be made. No later sentence is possible, because only a running call
// makes one.
func minutesFinished(tx *gorm.DB, session ConnectCaptionSession) (bool, error) {
	if session.Purpose != captionPurposeMinutes || session.State != captionEnded || session.LeaseToken != "" || session.Pending != 0 {
		return false, nil
	}
	var call CommunicationCall
	if e := tx.First(&call, "company_id=? AND id=?", session.CompanyID, session.CallID).Error; e != nil {
		return false, e
	}
	return !meetingCallLive(call), nil
}

// summaryJob is one try to write one summary. attempt and until are its claim.
type summaryJob struct {
	session ConnectCaptionSession
	attempt int
	until   time.Time
}

func (j *summaryJob) holds(session ConnectCaptionSession) bool {
	return session.State == captionEnded && session.MinutesState == summaryWriting && session.MinutesError == "" &&
		session.MinutesAttempts == j.attempt && session.MinutesNextAt != nil && session.MinutesNextAt.Equal(j.until)
}

// summaryUntil is a lease that starts now, in the precision of the database.
func summaryUntil() time.Time { return time.Now().UTC().Add(summaryLease).Truncate(time.Microsecond) }

// runMinutesSummaries is the worker. It runs next to the intelligence worker,
// also on a server without a local model: there the record alone is the result.
func (s *Server) runMinutesSummaries(ctx context.Context) {
	ticker := time.NewTicker(summaryLook)
	defer ticker.Stop()
	for {
		worked, e := s.RunMinutesSummary(ctx)
		if e != nil && ctx.Err() == nil {
			slog.Error("meeting minutes: the summary worker failed", "class", workerErrorClass(e, "failed"))
		}
		if worked && e == nil && ctx.Err() == nil {
			continue
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// RunMinutesSummary writes at most one summary and says if there was one to
// write.
func (s *Server) RunMinutesSummary(ctx context.Context) (bool, error) {
	if !s.opts.MinutesEnabled || s.opts.Transcripts == nil {
		return false, nil
	}
	job, e := s.claimSummary(ctx)
	if e != nil || job == nil {
		return false, e
	}
	return true, s.writeSummary(ctx, job)
}

// --- claim -----------------------------------------------------------------

// claimSummary takes the minutes that wait longest. nil: nothing to do now.
func (s *Server) claimSummary(ctx context.Context) (*summaryJob, error) {
	now := time.Now().UTC()
	var ids []string
	if e := s.db.WithContext(ctx).Model(&ConnectCaptionSession{}).
		Where("purpose=? AND state=? AND pending=0 AND lease_token=''", captionPurposeMinutes, captionEnded).
		Where("(expires_at IS NULL OR expires_at>?)", now).
		// The cheap half of minutesFinished: minutes that were stopped in a
		// meeting that still runs are not locked again and again.
		Where("NOT EXISTS (SELECT 1 FROM communication_calls c WHERE c.company_id=connect_caption_sessions.company_id AND c.id=connect_caption_sessions.call_id AND c.state='active' AND c.ended_at='')").
		Where("(minutes_state='' OR minutes_state=? AND (minutes_next_at IS NULL OR minutes_next_at<=?))", summaryWriting, now).
		Order("COALESCE(minutes_next_at, ended_at), id").Limit(100).Pluck("id", &ids).Error; e != nil {
		return nil, e
	}
	for _, id := range ids {
		job, busy, e := s.claimSession(ctx, id)
		if e != nil || job != nil || busy {
			return job, e
		}
	}
	return nil, nil
}

// claimSession claims one session. busy: another summary is being written, so
// the model is not free for this one.
func (s *Server) claimSession(ctx context.Context, id string) (job *summaryJob, busy bool, e error) {
	e = s.withCaptionsLocked(ctx, id, func(tx *gorm.DB, scope *conversationScope, _ CommunicationCall, session *ConnectCaptionSession) error {
		if tx.Dialector.Name() == "postgres" {
			if e := tx.Exec("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", summaryLockName).Error; e != nil {
				return e
			}
		}
		now := time.Now().UTC()
		if finished, e := minutesFinished(tx, *session); e != nil || !finished || !summaryDue(*session, now) {
			return e
		}
		var running int64
		if e := tx.Model(&ConnectCaptionSession{}).Where("purpose=? AND state=? AND minutes_state=? AND minutes_error='' AND minutes_next_at>?", captionPurposeMinutes, captionEnded, summaryWriting, now).Count(&running).Error; e != nil {
			return e
		}
		if busy = running > 0; busy {
			return nil
		}
		if session.MinutesAttempts >= summaryTries { // the last try never came to an end
			return failSummary(tx, scope, session, "interrupted")
		}
		job = &summaryJob{attempt: session.MinutesAttempts + 1, until: summaryUntil()}
		session.MinutesState, session.MinutesAttempts, session.MinutesError, session.MinutesNextAt = summaryWriting, job.attempt, "", &job.until
		job.session = *session
		return saveSummaryState(tx, *session)
	})
	if e != nil {
		return nil, busy, e
	}
	return job, busy, nil
}

func summaryDue(session ConnectCaptionSession, now time.Time) bool {
	return session.MinutesState == "" || session.MinutesState == summaryWriting && (session.MinutesNextAt == nil || !session.MinutesNextAt.After(now))
}

func saveSummaryState(tx *gorm.DB, session ConnectCaptionSession) error {
	return tx.Model(&ConnectCaptionSession{}).Where("id=?", session.ID).Updates(map[string]any{"minutes_state": session.MinutesState, "minutes_attempts": session.MinutesAttempts, "minutes_error": session.MinutesError, "minutes_next_at": session.MinutesNextAt}).Error
}

// renewSummary keeps the claim for one more step of work. It locks only the
// session, which every other writer locks last.
func (s *Server) renewSummary(ctx context.Context, job *summaryJob) error {
	until := summaryUntil()
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var session ConnectCaptionSession
		if e := lockCommunicationRow(tx, "UPDATE").First(&session, "id=?", job.session.ID).Error; e != nil {
			return e
		}
		if !job.holds(session) {
			return errSummaryLost
		}
		return tx.Model(&ConnectCaptionSession{}).Where("id=?", session.ID).Update("minutes_next_at", until).Error
	})
	if e == nil {
		job.until = until
	}
	return e
}

// withSummaryClaim runs fn under the locks of a room writer while the claim
// still holds.
func (s *Server) withSummaryClaim(ctx context.Context, job *summaryJob, fn func(tx *gorm.DB, scope *conversationScope, session *ConnectCaptionSession) error) error {
	return s.withCaptionsLocked(ctx, job.session.ID, func(tx *gorm.DB, scope *conversationScope, _ CommunicationCall, session *ConnectCaptionSession) error {
		if !job.holds(*session) {
			return errSummaryLost
		}
		return fn(tx, scope, session)
	})
}

// --- one try ---------------------------------------------------------------

func (s *Server) writeSummary(ctx context.Context, job *summaryJob) error {
	record, e := s.summaryRecord(ctx, job)
	var text summaryText
	if e == nil && len(record) > 0 && s.intelligenceAvailable(minutesSummaryOperation) {
		text, e = s.generateSummary(ctx, job, record)
	}
	if e == nil {
		e = s.finishSummary(ctx, job, text, len(record) > 0)
	}
	switch {
	case e == nil:
		slog.Info("meeting minutes: summary done", "session", job.session.ID, "attempt", job.attempt, "points", len(text.claims), "steps", len(text.items))
		return nil
	case errors.Is(e, errSummaryLost):
		return nil
	case ctx.Err() != nil:
		return s.returnSummary(ctx, job)
	}
	return s.missSummary(ctx, job, summaryErrorCode(e))
}

// summaryRecord reads the whole record. Text that may not be used is left out.
func (s *Server) summaryRecord(ctx context.Context, job *summaryJob) (record []recapSegment, e error) {
	e = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		snapshot, reason, e := s.currentTranscript(tx, job.session.CompanyID, job.session.CallID, job.session.ID)
		if e != nil {
			return e
		}
		if reason != "" {
			return errSummaryLost
		}
		usable := []TranscriptSegment{}
		for _, seg := range snapshot.Segments {
			if transcriptSegmentProblem(seg) == "" {
				usable = append(usable, seg)
			}
		}
		record, e = withSpeakerNames(tx, usable)
		return e
	})
	return record, e
}

// finishSummary stores the minutes and tells everybody, in one transaction: a
// crash can not leave one without the other.
func (s *Server) finishSummary(ctx context.Context, job *summaryJob, text summaryText, spoken bool) error {
	return s.withSummaryClaim(ctx, job, func(tx *gorm.DB, scope *conversationScope, session *ConnectCaptionSession) error {
		recapID, e := s.storeMinutesRecap(tx, *session, text)
		if e != nil {
			return e
		}
		session.MinutesState, session.MinutesError, session.MinutesNextAt = summaryDone, "", nil
		if e := saveSummaryState(tx, *session); e != nil {
			return e
		}
		if e := captionAudit(tx, *session, "", "meeting_minutes_done", nil, map[string]any{"recapId": recapID, "attempt": job.attempt}); e != nil {
			return e
		}
		if e := appendCommunicationEventWithCall(tx, scope, eventCallCaptionsChanged, "", 0, session.CallID); e != nil || !spoken {
			return e
		}
		return s.tellMinutesReady(tx, scope, *session)
	})
}

// missSummary counts a failed try and plans the next one.
func (s *Server) missSummary(ctx context.Context, job *summaryJob, code string) error {
	slog.Warn("meeting minutes: summary not written", "session", job.session.ID, "attempt", job.attempt, "code", code)
	e := s.withSummaryClaim(ctx, job, func(tx *gorm.DB, scope *conversationScope, session *ConnectCaptionSession) error {
		if job.attempt >= summaryTries {
			return failSummary(tx, scope, session, code)
		}
		next := time.Now().UTC().Add(summaryPauses[job.attempt-1])
		session.MinutesError, session.MinutesNextAt = code, &next
		return saveSummaryState(tx, *session)
	})
	if errors.Is(e, errSummaryLost) {
		return nil
	}
	return e
}

// failSummary ends the tries until the host asks for a new one.
func failSummary(tx *gorm.DB, scope *conversationScope, session *ConnectCaptionSession, code string) error {
	session.MinutesState, session.MinutesError, session.MinutesNextAt = summaryFailed, code, nil
	if e := saveSummaryState(tx, *session); e != nil {
		return e
	}
	if e := captionAudit(tx, *session, "", "meeting_minutes_failed", nil, map[string]any{"code": code, "attempts": session.MinutesAttempts}); e != nil {
		return e
	}
	return appendCommunicationEventWithCall(tx, scope, eventCallCaptionsChanged, "", 0, session.CallID)
}

// returnSummary gives the try back when the server stops: it does not count.
func (s *Server) returnSummary(ctx context.Context, job *summaryJob) error {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	e := s.withSummaryClaim(finish, job, func(tx *gorm.DB, _ *conversationScope, session *ConnectCaptionSession) error {
		now := time.Now().UTC()
		session.MinutesAttempts, session.MinutesNextAt = job.attempt-1, &now
		return saveSummaryState(tx, *session)
	})
	if errors.Is(e, errSummaryLost) {
		return nil
	}
	return e
}

// summaryErrorCode is a short code of our own, never a text of the provider.
func summaryErrorCode(e error) string {
	var known *apiError
	switch {
	case errors.Is(e, context.DeadlineExceeded):
		return "provider_timeout"
	case errors.As(e, &known) && in(known.Code, "invalid_output", "provider_transient", "provider_unavailable", "source_too_large"):
		return known.Code
	case errors.As(e, &known):
		return "provider_failed"
	}
	return "internal"
}

// --- the host tries again --------------------------------------------------

// retryMinutes: POST /calls/{call}/minutes/retry. The host starts three new
// tries after a failure. In every other state it changes nothing. The answer
// is the read model of GET /calls/{call}/minutes.
func (s *Server) retryMinutes(w http.ResponseWriter, r *http.Request) error {
	w.Header().Set("Cache-Control", "no-store")
	call, e := s.callScope(r)
	if e != nil {
		return e
	}
	var view map[string]any
	e = s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		var session ConnectCaptionSession
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND call_id=? AND purpose=?", a.CompanyID, call.ID, captionPurposeMinutes).Order("started_at, id").Limit(1).Find(&session).Error; e != nil {
			return e
		}
		if !in(session.State, captionActive, captionEnded) { // none, or deleted
			return missing()
		}
		if host, e := minutesHostIs(tx, session, a.UserID); e != nil {
			return e
		} else if !host {
			return denied()
		}
		if session.State == captionEnded && session.MinutesState == summaryFailed {
			now := time.Now().UTC()
			before := map[string]any{"code": session.MinutesError}
			session.MinutesState, session.MinutesAttempts, session.MinutesError, session.MinutesNextAt = summaryWriting, 0, "", &now
			if e := saveSummaryState(tx, session); e != nil {
				return e
			}
			if e := captionAudit(tx, session, a.UserID, "meeting_minutes_retried", before, map[string]any{}); e != nil {
				return e
			}
			if e := appendCommunicationEventWithCall(tx, a, eventCallCaptionsChanged, "", 0, session.CallID); e != nil {
				return e
			}
		}
		view, e = summaryRetryView(tx, session)
		return e
	})
	if e != nil {
		return e
	}
	return respond(w, 200, view)
}

// minutesHostIs: the person the minutes belong to, or the host of the call now.
func minutesHostIs(tx *gorm.DB, session ConnectCaptionSession, userID string) (bool, error) {
	if session.RequestedBy == userID {
		return true, nil
	}
	var n int64
	e := tx.Model(&ConnectCaptionSession{}).Where("id=?", session.ID).Where(captionHostSQL, userID).Count(&n).Error
	return n > 0, e
}

// summaryRetryView is the read model for the host after a press on "Try
// again". The capture part has the whole one, for every state and person.
func summaryRetryView(tx *gorm.DB, session ConnectCaptionSession) (map[string]any, error) {
	recapID, checked, e := minutesOutcome(tx, session)
	if e != nil {
		return nil, e
	}
	state, reason := "writing", ""
	switch {
	case session.State == captionActive:
		state = "listening"
	case session.MinutesState == summaryFailed:
		state, reason = "failed", "summary"
	case session.MinutesState == summaryDone:
		var spoken int64
		if e := tx.Model(&ConnectCaptionSegment{}).Where("company_id=? AND session_id=?", session.CompanyID, session.ID).Count(&spoken).Error; e != nil {
			return nil, e
		}
		if state = "ready"; spoken == 0 {
			state, reason = "none", "nobody_spoke"
		}
	}
	return map[string]any{"state": state, "reason": reason, "transcriptId": session.ID, "recapId": recapID, "summary": recapID != "", "checked": checked, "pending": session.Pending, "gaps": session.Gaps,
		"startedAt": session.StartedAt, "endedAt": session.EndedAt, "retentionDays": session.RetentionDays, "canControl": true}, nil
}
