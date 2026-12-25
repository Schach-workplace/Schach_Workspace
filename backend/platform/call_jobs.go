package platform

import (
	"context"
	"errors"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"log/slog"
	"time"
)

type CommunicationCallJob struct {
	CallID     string `gorm:"primaryKey;size:80"`
	Operation  string `gorm:"primaryKey;size:40"`
	Identity   string `gorm:"primaryKey;size:180"`
	CompanyID  string
	Room       string
	Attempts   int
	LeaseUntil *time.Time
	LeaseToken string
	Done       bool
	// Dead-letter state after exhausted retries; LastError is a fixed class.
	DeadLetteredAt *time.Time
	LastError      string `gorm:"size:40;not null;default:''"`
}

func enqueueCallJob(tx *gorm.DB, call CommunicationCall, operation, identity string) error {
	return tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&CommunicationCallJob{CallID: call.ID, CompanyID: call.CompanyID, Room: call.Room, Operation: operation, Identity: identity}).Error
}

// RunCallCleanup runs leased provider cleanup jobs (room deletion and
// participant removal). T014: each job has its own deadline; a failing job
// backs off with jitter without blocking the rest of the batch. These jobs
// never dead-letter: they retry until the provider confirms, and are reported
// overdue after communicationCallJobOverdueAttempts.
func (s *Server) RunCallCleanup(ctx context.Context) (int, error) {
	if !s.callsConfigured() {
		return 0, nil
	}
	jobs := []CommunicationCallJob{}
	token := newID("lease")
	until := time.Now().UTC().Add(time.Minute)
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		q := tx.Where("done=? AND dead_lettered_at IS NULL AND (lease_until IS NULL OR lease_until<?)", false, time.Now().UTC()).Order("call_id,operation,identity").Limit(100)
		if tx.Dialector.Name() == "postgres" {
			q = q.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"})
		}
		if e := q.Find(&jobs).Error; e != nil {
			return e
		}
		for _, job := range jobs {
			if e := tx.Model(&job).Updates(map[string]any{"lease_token": token, "lease_until": until, "attempts": gorm.Expr("attempts+1")}).Error; e != nil {
				return e
			}
		}
		return nil
	})
	if e != nil {
		return 0, e
	}
	count := 0
	var failures []error
	for i, job := range jobs {
		if ctx.Err() != nil {
			s.releaseCallJobs(ctx, jobs[i:], token)
			break
		}
		body := map[string]string{"room": job.Room}
		// A breakout room's deletion names itself in identity (T042).
		if job.Identity != "" && job.Operation == "RemoveParticipant" {
			body["identity"] = job.Identity
		}
		item, cancel := context.WithTimeout(ctx, communicationCallJobDeadline)
		e := s.liveKitAdmin(item, job.Operation, body)
		cancel()
		if e != nil && ctx.Err() != nil {
			s.releaseCallJobs(ctx, jobs[i:], token)
			break
		}
		finish, cancel := workerFinishContext(ctx)
		q := s.db.WithContext(finish).Model(&CommunicationCallJob{}).Where("call_id=? AND operation=? AND identity=? AND lease_token=?", job.CallID, job.Operation, job.Identity, token)
		if e != nil {
			failures = append(failures, e)
			// Room deletion and participant removal enforce revocation and call
			// end at the provider, so they never give up (fail closed). Past the
			// threshold they are reported overdue, once at Error level, and stay
			// visible in the backlog and the inspection endpoint.
			attempts := job.Attempts + 1
			class := workerErrorClass(e, "provider")
			_ = q.Updates(map[string]any{"lease_token": "", "last_error": class, "lease_until": time.Now().UTC().Add(workerRetryDelay(attempts, 2*time.Second, 10*time.Minute))}).Error
			if attempts == communicationCallJobOverdueAttempts {
				slog.Error("call provider job overdue", "call", job.CallID, "operation", job.Operation, "attempts", attempts, "class", class)
			}
			cancel()
			continue
		}
		e = q.Updates(map[string]any{"done": true, "lease_until": nil, "lease_token": "", "last_error": ""}).Error
		cancel()
		if e != nil {
			failures = append(failures, e)
			continue
		}
		count++
	}
	return count, errors.Join(failures...)
}

// releaseCallJobs hands unprocessed claims back on shutdown without counting them.
func (s *Server) releaseCallJobs(ctx context.Context, jobs []CommunicationCallJob, token string) {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	for _, job := range jobs {
		_ = s.db.WithContext(finish).Model(&CommunicationCallJob{}).Where("call_id=? AND operation=? AND identity=? AND lease_token=?", job.CallID, job.Operation, job.Identity, token).
			Updates(map[string]any{"lease_token": "", "lease_until": nil, "attempts": gorm.Expr("CASE WHEN attempts > 0 THEN attempts-1 ELSE 0 END")}).Error
	}
}

// Removing provider participants is required in addition to closing signaling.
// Never remove an identity if a newer authorized grant currently owns it.
func (s *Server) RunCallRevocations(ctx context.Context) (int, error) {
	if !s.callsConfigured() {
		return 0, nil
	}
	grants := []CommunicationCallGrant{}
	if e := s.db.WithContext(ctx).Where("active=?", true).Order("checked_at,id").Limit(1000).Find(&grants).Error; e != nil {
		return 0, e
	}
	count := 0
	var failures []error
	for _, grant := range grants {
		if ctx.Err() != nil {
			break
		}
		// Each grant has its own deadline and failure; checked_at moves first, so
		// a failing grant goes to the back of the next pass (T014.01).
		item, cancel := context.WithTimeout(ctx, communicationJobItemDeadline)
		revoked, e := s.revokeCallGrantIfDenied(item, grant)
		cancel()
		if e != nil {
			failures = append(failures, e)
			continue
		}
		if revoked {
			count++
		}
	}
	return count, errors.Join(failures...)
}

// revokeRoomCallGrantsLocked ends active call grants in one room inside the
// transaction that removed or demoted their holder (user), or archived the
// room (user ""), and queues the provider participant removal in the same
// commit (T018.03). The grant stops authorizing at commit instead of at the
// next revocation sweep. The caller holds the room row lock; this follows the
// sweep's order (room, grant, job).
func revokeRoomCallGrantsLocked(tx *gorm.DB, cid, conversation, user string) error {
	q := tx.Where("company_id=? AND conversation_id=? AND active=?", cid, conversation, true)
	if user != "" {
		q = q.Where("user_id=?", user)
	}
	if e := revokeCallGrantsLocked(tx, cid, q); e != nil {
		return e
	}
	return endBreakoutMemberPlaces(tx, cid, conversation, user, "") // T042
}

// revokeReaderCallGrantsLocked ends the active grants of everyone who is not
// an active owner or moderator of the room, in the transaction that made it
// an announcement channel (T019 review, item 3): calls there are for owners
// and moderators only. Same commit, same RemoveParticipant job path.
func revokeReaderCallGrantsLocked(tx *gorm.DB, cid, conversation string) error {
	q := tx.Where("company_id=? AND conversation_id=? AND active=? AND user_id NOT IN (SELECT cm.user_id FROM conversation_members cm WHERE cm.company_id=? AND cm.conversation_id=? AND cm.active=? AND cm.role IN ?)",
		cid, conversation, true, cid, conversation, true, []string{"owner", "moderator"})
	if e := revokeCallGrantsLocked(tx, cid, q); e != nil {
		return e
	}
	return endBreakoutMemberPlaces(tx, cid, conversation, "", "principal_id NOT IN (SELECT cm.user_id FROM conversation_members cm WHERE cm.company_id=? AND cm.conversation_id=? AND cm.active=? AND cm.role IN ?)",
		cid, conversation, true, []string{"owner", "moderator"}) // T042
}

func revokeCallGrantsLocked(tx *gorm.DB, cid string, q *gorm.DB) error {
	var grants []CommunicationCallGrant
	if e := q.Order("call_id,id").Find(&grants).Error; e != nil {
		return e
	}
	calls := map[string]CommunicationCall{}
	for _, g := range grants {
		if _, ok := calls[g.CallID]; ok {
			continue
		}
		var c CommunicationCall
		if e := tx.First(&c, "company_id=? AND id=?", cid, g.CallID).Error; e != nil {
			return e
		}
		calls[g.CallID] = c
	}
	now := time.Now().UTC()
	for _, g := range grants {
		res := tx.Model(&CommunicationCallGrant{}).Where("id=? AND active=?", g.ID, true).Update("active", false)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			continue
		}
		if e := enqueueCallJob(tx, calls[g.CallID], "RemoveParticipant", g.Identity); e != nil {
			return e
		}
		// T028: the device's participation ends with its access.
		if e := releaseParticipantForGrant(tx, g, "access_revoked", now); e != nil {
			return e
		}
	}
	return nil
}

// revokeCallGrantIfDenied re-authorizes one active grant and, when access is
// gone, deactivates it and queues the provider participant removal.
func (s *Server) revokeCallGrantIfDenied(ctx context.Context, grant CommunicationCallGrant) (bool, error) {
	if e := s.db.WithContext(ctx).Model(&CommunicationCallGrant{}).Where("id=?", grant.ID).Update("checked_at", time.Now().UTC()).Error; e != nil {
		return false, e
	}
	metadata := `{"schachGrant":"` + grant.ID + `"}`
	var call CommunicationCall
	if e := s.db.WithContext(ctx).First(&call, "company_id=? AND id=?", grant.CompanyID, grant.CallID).Error; e != nil {
		return false, e
	}
	claims := liveKitClaims{Subject: grant.Identity, Metadata: metadata, Video: map[string]any{"room": call.Room}}
	if e := s.authorizeCallGrant(ctx, claims, grant.CompanyID, grant.CallID, false); e == nil {
		return false, nil
	} else {
		var api *apiError
		if !errors.As(e, &api) {
			return false, e
		}
	}
	revoked := false
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var c Conversation
		if e := lockCommunicationRow(tx, "UPDATE").First(&c, "company_id=? AND id=?", grant.CompanyID, grant.ConversationID).Error; e != nil {
			return e
		}
		closed := tx.Model(&CommunicationCallGrant{}).Where("id=? AND active=?", grant.ID, true).Update("active", false)
		if closed.Error != nil {
			return closed.Error
		}
		if closed.RowsAffected == 0 {
			// T033: closed since the scan. Whoever closed it queued its provider
			// removal. A renewal keeps the reservation (same device epoch), so
			// the replaced grant must not release it.
			return nil
		}
		revoked = true
		if e := releaseParticipantForGrant(tx, grant, "access_revoked", time.Now().UTC()); e != nil {
			return e
		}
		var newer int64
		if e := tx.Model(&CommunicationCallGrant{}).Where("call_id=? AND identity=? AND active=? AND id<>?", grant.CallID, grant.Identity, true, grant.ID).Count(&newer).Error; e != nil {
			return e
		}
		if newer == 0 {
			return enqueueCallJob(tx, call, "RemoveParticipant", grant.Identity)
		}
		return nil
	})
	if e != nil {
		return false, e
	}
	return revoked, nil
}

// A call is unanswered until a different company user has actually upgraded
// provider signaling. Merely issuing a token does not count as an answer.
func (s *Server) RunMissedCalls(ctx context.Context, now time.Time) (int, error) {
	now = now.UTC()
	// Calls that are backing off or dead-lettered are excluded before the limit.
	failed, failedArgs := jobFailureFilter(jobMissedCalls, "communication_calls", now)
	rows := []CommunicationCall{}
	// T028: a fresh answer reservation (inside the connect window) keeps the
	// call open past the ring window until it signals or goes stale.
	fresh := "NOT EXISTS (SELECT 1 FROM communication_call_participants p WHERE p.call_id=communication_calls.id AND p.user_id<>communication_calls.created_by AND p.state=? AND p.reserved_at>?)"
	args := append([]any{"active", now.Add(-callRingWindow).Format(time.RFC3339Nano), participantAccepted, now.Add(-callConnectWindow)}, failedArgs...)
	// T034: a huddle or voice room session rings nobody, so it is never
	// missed: it ends through RunCallParticipantExpiry when nobody is present.
	// A meeting's call (T038 binding) is not missed either: its host may wait
	// alone or talk with guests, who are no members. It ends when its people
	// leave, or through RunCallOccupancy once nobody is in it.
	if e := s.db.WithContext(ctx).Where("mode='' AND NOT "+meetingBoundSQL+" AND state=? AND created_at<? AND NOT EXISTS (SELECT 1 FROM communication_call_grants g WHERE g.call_id=communication_calls.id AND g.user_id<>communication_calls.created_by AND g.joined_at IS NOT NULL) AND "+fresh+" AND "+failed, args...).Order("created_at,id").Limit(100).Find(&rows).Error; e != nil {
		return 0, e
	}
	count := 0
	var failures []error
	for _, row := range rows {
		if ctx.Err() != nil {
			break
		}
		changed := false
		// One call per transaction with its own deadline; a failing call is
		// recorded and skipped, never aborting the batch (T014.01).
		item, cancel := context.WithTimeout(context.WithoutCancel(ctx), communicationJobItemDeadline)
		e := s.db.WithContext(item).Transaction(func(tx *gorm.DB) error {
			if e := lockCompanyReference(tx, row.CompanyID); e != nil {
				return e
			}
			var conv Conversation
			if e := lockCommunicationRow(tx, "UPDATE").First(&conv, "company_id=? AND id=?", row.CompanyID, row.ConversationID).Error; e != nil {
				return e
			}
			var call CommunicationCall
			if e := lockCommunicationRow(tx, "UPDATE").First(&call, "id=?", row.ID).Error; e != nil {
				return e
			}
			if call.State != "active" {
				return nil
			}
			if _, bound, e := meetingCallBinding(tx, call.CompanyID, call.ID); e != nil || bound {
				return e // became a meeting's call since the scan
			}
			var answered int64
			if e := tx.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id<>? AND joined_at IS NOT NULL", call.ID, call.CreatedBy).Count(&answered).Error; e != nil {
				return e
			}
			if answered > 0 {
				return nil
			}
			var reserved []CommunicationCallParticipant
			if e := tx.Where("call_id=? AND user_id<>? AND device_id<>''", call.ID, call.CreatedBy).Find(&reserved).Error; e != nil {
				return e
			}
			if phase := callPhase(call); phase != callPhaseRinging && phase != callPhaseConnecting {
				return nil // media flowed: only leaves and occupancy end it
			}
			reason := "ring_timeout"
			for _, p := range reserved {
				if p.State == participantAccepted && p.ReservedAt != nil && now.Sub(*p.ReservedAt) < callConnectWindow {
					return nil // answered moments ago: still connecting
				}
				reason = "connect_timeout"
			}
			// T028.04: one deterministic terminal outcome; finishCall is a
			// no-op for a call another path already ended.
			var e error
			changed, e = finishCall(tx, &conversationScope{CompanyID: row.CompanyID, Conversation: conv}, &call, callPhaseMissed, reason, "worker", now)
			return e
		})
		cancel()
		if e != nil {
			failures = append(failures, e)
			if r := s.recordJobFailure(ctx, jobMissedCalls, row.ID, row.CompanyID, e, now); r != nil {
				failures = append(failures, r)
			}
			continue
		}
		if e := s.clearJobFailure(ctx, jobMissedCalls, row.ID); e != nil {
			failures = append(failures, e)
		}
		if changed {
			count++
		}
	}
	return count, errors.Join(failures...)
}

// sessionAbandonedSQL is the T034 condition on communication_calls for a
// session (huddle or voice room) nobody is present in, past the connect window
// after its creation. Its participant clause is the SQL form of the final T028
// participantPresent (call_lifecycle.go), clause for clause:
//   - media_active: no held-back provider leave, or one within the grace;
//   - admitted: always;
//   - reconnecting: within the reconnect grace;
//   - connecting: a client without lifecycle reports, or within the connect window;
//   - accepted: a device reservation within the connect window.
//
// Go's now.Sub(t) < d is t > now-d. TestSessionAbandonedSQLMatchesParticipantPresent
// keeps the two in step.
func sessionAbandonedSQL(now time.Time) (string, []any) {
	present, args := participantPresentSQL(now)
	return "(mode<>'' AND created_at<? AND NOT EXISTS (SELECT 1 FROM communication_call_participants q WHERE q.call_id=communication_calls.id AND " + present + "))",
		append([]any{now.Add(-callConnectWindow).Format(time.RFC3339Nano)}, args...)
}

// participantPresentSQL is the participant clause alone, on the alias q
// (shared with the T043 audience count).
func participantPresentSQL(now time.Time) (string, []any) {
	return "((q.state=? AND (q.provider_left_at IS NULL OR q.provider_left_at>?)) OR " +
			"q.state=? OR " +
			"(q.state=? AND q.updated_at>?) OR " +
			"(q.state=? AND ((q.report_seq=0 AND q.lifecycle_reports=?) OR q.updated_at>?)) OR " +
			"(q.state=? AND q.device_id<>'' AND q.reserved_at IS NOT NULL AND q.reserved_at>?))", []any{
			participantMediaActive, now.Add(-callReconnectGrace),
			participantAdmitted,
			participantReconnecting, now.Add(-callReconnectGrace),
			participantConnecting, false, now.Add(-callConnectWindow),
			participantAccepted, now.Add(-callConnectWindow),
		}
}

// RunCallParticipantExpiry ends participations that stopped progressing
// (T028.04): a device reconnecting for longer than callReconnectGrace is
// marked left (reconnect_timeout), and a reporting device stuck connecting
// for longer than callConnectWindow is marked left (connect_timeout). Then
// the call is settled; when nobody is present any more it ends through
// finishCall (last_leave, or caller_left before any answer). It runs in the
// "call outcomes" worker job next to RunMissedCalls; failures are recorded
// per call under its own job key (participant_expiry) and cleared when the
// call is swept, so a transient failure neither dead-letters the call for
// RunMissedCalls nor outlives its cause. A device whose client never declared
// lifecycle reports (older client) is left to RunCallOccupancy, which asks
// the provider.
func (s *Server) RunCallParticipantExpiry(ctx context.Context, now time.Time) (int, error) {
	now = now.UTC()
	failed, failedArgs := jobFailureFilter(jobParticipantExpiry, "communication_calls", now)
	expired := "EXISTS (SELECT 1 FROM communication_call_participants p WHERE p.call_id=communication_calls.id AND ((p.state=? AND p.updated_at<?) OR (p.state=? AND (p.report_seq>0 OR p.lifecycle_reports=?) AND p.updated_at<?) OR (p.state IN ? AND p.provider_left_at<?)))"
	abandoned, abandonedArgs := sessionAbandonedSQL(now)
	args := append([]any{"active",
		participantReconnecting, now.Add(-callReconnectGrace), participantConnecting, true, now.Add(-callConnectWindow),
		[]string{participantMediaActive, participantConnecting}, now.Add(-callReconnectGrace)}, abandonedArgs...)
	args = append(args, failedArgs...)
	rows := []CommunicationCall{}
	if e := s.db.WithContext(ctx).Where("state=? AND ("+expired+" OR "+abandoned+") AND "+failed, args...).Order("created_at,id").Limit(100).Find(&rows).Error; e != nil {
		return 0, e
	}
	count := 0
	var failures []error
	for _, row := range rows {
		if ctx.Err() != nil {
			break
		}
		item, cancel := context.WithTimeout(context.WithoutCancel(ctx), communicationJobItemDeadline)
		moved := 0
		e := s.db.WithContext(item).Transaction(func(tx *gorm.DB) error {
			if e := lockCompanyReference(tx, row.CompanyID); e != nil {
				return e
			}
			var conv Conversation
			if e := lockCommunicationRow(tx, "UPDATE").First(&conv, "company_id=? AND id=?", row.CompanyID, row.ConversationID).Error; e != nil {
				return e
			}
			var call CommunicationCall
			if e := lockCommunicationRow(tx, "UPDATE").First(&call, "id=?", row.ID).Error; e != nil {
				return e
			}
			if call.State != "active" || callPhaseTerminal(callPhase(call)) {
				return nil
			}
			var participants []CommunicationCallParticipant
			if e := lockCommunicationRow(tx, "UPDATE").Where("call_id=?", call.ID).Order("user_id").Find(&participants).Error; e != nil {
				return e
			}
			for i := range participants {
				// Re-evaluated under the locks: a report since the scan wins.
				reason := participantExpiry(participants[i], now)
				if reason == "" && callSession(call) && participants[i].State == participantAccepted && !participantPresent(participants[i], now) {
					// T034: a session joiner whose device never connected.
					reason = "connect_timeout"
				}
				if reason == "" {
					continue
				}
				ok, e := moveParticipant(tx, &participants[i], participantLeft, "", reason, "worker", now)
				if e != nil {
					return e
				}
				if ok {
					moved++
				}
			}
			scope := &conversationScope{CompanyID: call.CompanyID, Conversation: conv}
			if callSession(call) {
				// T034: the session ends once nobody is present (the grace
				// above has passed); otherwise its roster changed.
				ended, e := settleSession(tx, scope, &call, "worker", now)
				if e != nil {
					return e
				}
				if ended && moved == 0 {
					moved = 1
				}
				if ended || moved == 0 {
					return nil
				}
				// T043: a stage's audience is a count its clients poll.
				if !call.Stage {
					if e := appendCallEvent(tx, scope, eventCallSessionChanged, call.ID); e != nil {
						return e
					}
				}
			}
			if moved == 0 {
				return nil
			}
			kind, e := settleCallPhase(tx, scope, &call, true, "worker", now)
			if e != nil || kind == "" {
				return e
			}
			return appendCommunicationEventWithCall(tx, scope, kind, "", 0, call.ID)
		})
		cancel()
		if e != nil {
			failures = append(failures, e)
			if r := s.recordJobFailure(ctx, jobParticipantExpiry, row.ID, row.CompanyID, e, now); r != nil {
				failures = append(failures, r)
			}
			continue
		}
		if e := s.clearJobFailure(ctx, jobParticipantExpiry, row.ID); e != nil {
			failures = append(failures, e)
		}
		count += moved
	}
	return count, errors.Join(failures...)
}

const (
	callOccupancyInterval = 10 * time.Second
	defaultCallEmptyGrace = 30 * time.Second
	// meetingCallEmptyGrace: a meeting's call stays open this long with
	// nobody in it (a host on the way through the prejoin, or reconnecting).
	meetingCallEmptyGrace = 2 * time.Minute
)

// meetingBoundSQL is meetingCallBinding as a condition on communication_calls:
// the call runs for a meeting occurrence.
const meetingBoundSQL = "EXISTS (SELECT 1 FROM connect_meeting_lobbies ml WHERE ml.company_id=communication_calls.company_id AND ml.call_id=communication_calls.id AND ml.call_id<>'')"

func (s *Server) callEmptyGrace() time.Duration {
	if s.opts.CallEmptyGrace > 0 {
		return s.opts.CallEmptyGrace
	}
	return defaultCallEmptyGrace
}

// RunCallOccupancy closes answered calls that every party left without an
// explicit End (C04). The provider's actual occupancy is authoritative: an
// empty room starts a reconnect grace window, and only a room still empty when
// queried after the grace ends the call. Unknown occupancy (provider
// unreachable) never ends a call; the row is retried after the interval.
// Unanswered calls stay with RunMissedCalls, except a meeting's call: that one
// is checked from its start, whoever joined it, and closes after
// meetingCallEmptyGrace without anybody in the room (guests count; a guest
// left alone is taken out by RunMeetingGuestPresence first).
func (s *Server) RunCallOccupancy(ctx context.Context, now time.Time) (int, error) {
	if !s.callsConfigured() {
		return 0, nil
	}
	now = now.UTC()
	grace := s.callEmptyGrace()
	failed, failedArgs := jobFailureFilter(jobCallOccupancy, "communication_calls", now)
	rows := []CommunicationCall{}
	// T034: a session counts once anybody joined (its starter is not a caller).
	if e := s.db.WithContext(ctx).Where("state=? AND (occupancy_checked_at IS NULL OR occupancy_checked_at<=?) AND (EXISTS (SELECT 1 FROM communication_call_grants g WHERE g.call_id=communication_calls.id AND (g.user_id<>communication_calls.created_by OR communication_calls.mode<>'') AND g.joined_at IS NOT NULL) OR "+meetingBoundSQL+") AND "+failed, append([]any{"active", now.Add(-callOccupancyInterval)}, failedArgs...)...).Order("created_at,id").Limit(50).Find(&rows).Error; e != nil {
		return 0, e
	}
	count := 0
	var failures []error
	for _, row := range rows {
		if ctx.Err() != nil {
			break
		}
		item, cancel := context.WithTimeout(ctx, communicationJobItemDeadline)
		listed, e := s.liveKitRoomParticipants(item, row.Room)
		occupants := liveKitHumanCount(listed)
		if e == nil && occupants == 0 {
			// T042: people in the call's breakout rooms are in the call.
			occupants, e = s.breakoutOccupancy(item, row.CompanyID, row.ID)
		}
		cancel()
		if e != nil {
			// An unreachable provider is a shared outage, not a poisoned call:
			// the call is rechecked after the interval and the batch continues.
			finish, cancel := workerFinishContext(ctx)
			_ = s.db.WithContext(finish).Model(&CommunicationCall{}).Where("id=? AND state=?", row.ID, "active").Update("occupancy_checked_at", now).Error
			cancel()
			failures = append(failures, e)
			continue
		}
		ended := false
		item, cancel = context.WithTimeout(context.WithoutCancel(ctx), communicationJobItemDeadline)
		e = s.db.WithContext(item).Transaction(func(tx *gorm.DB) error {
			if e := lockCompanyReference(tx, row.CompanyID); e != nil {
				return e
			}
			var conv Conversation
			if e := lockCommunicationRow(tx, "UPDATE").First(&conv, "company_id=? AND id=?", row.CompanyID, row.ConversationID).Error; e != nil {
				return e
			}
			var call CommunicationCall
			if e := lockCommunicationRow(tx, "UPDATE").First(&call, "id=?", row.ID).Error; e != nil {
				return e
			}
			// A newer provider room instance appeared while the provider was
			// queried; this observation belongs to the old generation.
			if call.State != "active" || call.ProviderGeneration != row.ProviderGeneration {
				return nil
			}
			updates := map[string]any{"occupancy_checked_at": now}
			if occupants > 0 {
				// T041: people the provider no longer lists lose their seat
				// through RunCallParticipantExpiry.
				if e := markListedParticipants(tx, call, listed, now); e != nil {
					return e
				}
				updates["empty_since"] = nil
				return tx.Model(&call).Updates(updates).Error
			}
			since := call.EmptySince
			if since != nil {
				// A signalling upgrade after the room emptied is a reconnect:
				// the grace window restarts from this observation.
				var rejoined int64
				if e := tx.Model(&CommunicationCallGrant{}).Where("call_id=? AND joined_at>?", call.ID, *since).Count(&rejoined).Error; e != nil {
					return e
				}
				if rejoined == 0 {
					if e := tx.Model(&ConnectMeetingGuestGrant{}).Where("call_id=? AND joined_at>?", call.ID, *since).Count(&rejoined).Error; e != nil {
						return e
					}
				}
				if rejoined > 0 {
					since = nil
				}
			}
			if since == nil {
				updates["empty_since"] = now
				return tx.Model(&call).Updates(updates).Error
			}
			wait := grace
			if _, bound, e := meetingCallBinding(tx, call.CompanyID, call.ID); e != nil {
				return e
			} else if bound {
				wait = max(grace, meetingCallEmptyGrace)
			}
			if now.Sub(*since) < wait {
				return tx.Model(&call).Updates(updates).Error
			}
			call.OccupancyCheckedAt = &now
			var e error
			ended, e = finishCall(tx, &conversationScope{CompanyID: call.CompanyID, Conversation: conv}, &call, callPhaseEnded, "empty_after_grace", "worker", now)
			return e
		})
		cancel()
		if e != nil {
			failures = append(failures, e)
			if r := s.recordJobFailure(ctx, jobCallOccupancy, row.ID, row.CompanyID, e, now); r != nil {
				failures = append(failures, r)
			}
			continue
		}
		if e := s.clearJobFailure(ctx, jobCallOccupancy, row.ID); e != nil {
			failures = append(failures, e)
		}
		if ended {
			count++
		}
	}
	return count, errors.Join(failures...)
}
