package platform

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T050.03: triggers, runs, retries, loop prevention and audit.
//
// Triggers are read from each room's event log by a cursor that commits with
// the runs it creates, so a run is created exactly once per workflow and
// trigger occurrence (also guarded by the unique trigger key). Runs are the
// durable jobs: leased, retried with bounded exponential backoff
// (workerRetryDelay, at most automationRunMaxAttempts), and every terminal
// state writes one audit row in the same commit. Each side effect commits
// with its step result, under the run's lease, after the run's authority was
// re-checked in that same transaction.

const automationRunLease = 2 * time.Minute

// automationVerdict is a permanent outcome: the run ends with status and
// class (no retry).
type automationVerdict struct {
	status string
	class  string
}

func (v automationVerdict) Error() string { return "workflow run " + v.status + ": " + v.class }

func failRun(class string) automationVerdict { return automationVerdict{runFailed, class} }

// automationTransient is a retryable failure with a fixed error class.
type automationTransient struct{ class string }

func (t automationTransient) Error() string { return "workflow run retry: " + t.class }

var errAutomationLease = errors.New("workflow run lease lost")

// --- admission: rate limits and the circuit breaker ----------------------------

// automationAdmission is admitRun's answer. record is false when a refusal is
// already on record for this workflow and window: a flood adds no more rows.
type automationAdmission struct {
	status string
	class  string
	record bool
}

// admitRun applies the per-workflow and per-tenant rate limits over the last
// window. Exceeding the per-workflow limit opens the circuit: the workflow is
// paused (audited, visible to managers) until a manager resumes it. Inbound
// submissions suppressed for their depth count like any other submission.
func (s *Server) admitRun(tx *gorm.DB, wf *ConnectWorkflow, v ConnectWorkflowVersion, now time.Time) (automationAdmission, error) {
	since := now.Add(-s.automation.window)
	recent := func() *gorm.DB {
		return tx.Model(&ConnectWorkflowRun{}).Where("company_id=? AND created_at>=?", wf.CompanyID, since)
	}
	const counts = "(status IN ? OR (status=? AND source=?))"
	counted := []string{runQueued, runSucceeded, runFailed, runCanceled}
	var n int64
	if e := recent().Where("workflow_id=?", wf.ID).Where(counts, counted, runSuppressed, "token").Count(&n).Error; e != nil {
		return automationAdmission{}, e
	}
	if n >= int64(s.automation.perWorkflow) {
		if e := tx.Model(&ConnectWorkflow{}).Where("id=? AND status=?", wf.ID, workflowActive).Updates(map[string]any{"status": workflowPaused, "paused_reason": "circuit_open", "updated_at": now}).Error; e != nil {
			return automationAdmission{}, e
		}
		wf.Status, wf.PausedReason = workflowPaused, "circuit_open"
		if e := cancelWorkflowRuns(tx, *wf, now); e != nil {
			return automationAdmission{}, e
		}
		if e := connectAudit(tx, wf.CompanyID, v.PublishedBy, "workflow:"+wf.ID, "workflow_circuit_opened", map[string]any{"status": workflowActive}, map[string]any{"status": workflowPaused, "pausedReason": "circuit_open", "limit": s.automation.perWorkflow, "windowSeconds": int(s.automation.window.Seconds())}); e != nil {
			return automationAdmission{}, e
		}
		return automationAdmission{runRateLimited, "workflow_rate_limit", true}, nil
	}
	if e := recent().Where(counts, counted, runSuppressed, "token").Count(&n).Error; e != nil {
		return automationAdmission{}, e
	}
	if n >= int64(s.automation.perTenant) {
		e := recent().Where("workflow_id=? AND status=? AND error_class=?", wf.ID, runRateLimited, "tenant_rate_limit").Count(&n).Error
		return automationAdmission{runRateLimited, "tenant_rate_limit", n == 0}, e
	}
	return automationAdmission{runQueued, "", true}, nil
}

// --- one lock order -------------------------------------------------------------

// Every automation write takes its row locks in one order: company, then
// (through the communication boundary or the send path) memberships and
// users, then the room, then the workflow, then runs. The foreign keys of
// runs, versions, effects and audit rows lock their parents too, so parents
// are locked up front, never after a child. KEY SHARE is the lock those
// foreign keys take: it waits for the FOR UPDATE fences (task engine, flag
// changes, People writes) and never for another automation. Every audited
// room write takes the same company lock (lockCompanyReference).
func lockAutomationCompany(tx *gorm.DB, cid string) error {
	return lockCommunicationRow(tx, "KEY SHARE").Select("id").Where("id=?", cid).Find(&[]Company{}).Error
}

func lockAutomationRoom(tx *gorm.DB, cid, room string) error {
	return lockCommunicationRow(tx, "KEY SHARE").Select("id").Where("company_id=? AND id=?", cid, room).Find(&[]Conversation{}).Error
}

// --- activation -----------------------------------------------------------------

// activateCompanyWorkflows runs when the flag is switched on: every workflow
// and cursor starts from its room's current event, so nothing that happened
// while the flag was off ever fires.
func activateCompanyWorkflows(tx *gorm.DB, cid string, now time.Time) error {
	head := func(table string) string {
		return "(SELECT c.next_event FROM conversations c WHERE c.company_id=" + table + ".company_id AND c.id=" + table + ".conversation_id)"
	}
	if e := tx.Exec("UPDATE connect_workflows SET active_from_event="+head("connect_workflows")+" WHERE company_id=?", cid).Error; e != nil {
		return e
	}
	return tx.Exec("UPDATE connect_workflow_cursors SET updated_at=?, event_sequence="+head("connect_workflow_cursors")+" WHERE company_id=?", now, cid).Error
}

// cancelCompanyRuns ends every queued run when the flag is switched off.
func cancelCompanyRuns(tx *gorm.DB, cid string, now time.Time) error {
	return cancelRuns(tx, tx.Where("company_id=?", cid), "feature_disabled", now)
}

// cancelWorkflowRuns ends a workflow's queued runs when it is paused, so a
// later resume never releases them.
func cancelWorkflowRuns(tx *gorm.DB, wf ConnectWorkflow, now time.Time) error {
	return cancelRuns(tx, tx.Where("company_id=? AND workflow_id=?", wf.CompanyID, wf.ID), "workflow_paused", now)
}

// cancelRuns cancels and audits the queued runs in scope. Taking the lease
// away makes a step in progress roll back (recordStep); only an outgoing
// request that has already left cannot be recalled.
func cancelRuns(tx, scope *gorm.DB, class string, now time.Time) error {
	var runs []ConnectWorkflowRun
	if e := scope.Where("status=?", runQueued).Order("created_at, id").Find(&runs).Error; e != nil {
		return e
	}
	for _, run := range runs {
		res := tx.Model(&ConnectWorkflowRun{}).Where("id=? AND status=?", run.ID, runQueued).Updates(map[string]any{"status": runCanceled, "error_class": class, "finished_at": now, "lease_token": "", "lease_until": nil})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			continue // it finished first
		}
		var v ConnectWorkflowVersion
		if e := tx.Where("company_id=? AND workflow_id=? AND version=?", run.CompanyID, run.WorkflowID, run.WorkflowVersion).First(&v).Error; e != nil {
			return e
		}
		run.Status, run.ErrorClass = runCanceled, class
		if e := auditRun(tx, run, v, v.ServiceAccountID); e != nil {
			return e
		}
	}
	return nil
}

// auditRun writes the one audit row of a run's terminal state.
func auditRun(tx *gorm.DB, run ConnectWorkflowRun, v ConnectWorkflowVersion, serviceAccount string) error {
	detail := map[string]any{"workflowId": run.WorkflowID, "version": run.WorkflowVersion, "conversationId": run.ConversationID, "trigger": run.TriggerType, "triggerKey": run.TriggerKey, "source": run.Source, "status": run.Status, "attempts": run.Attempts, "serviceAccountId": serviceAccount, "steps": run.Steps}
	if run.TokenID != "" {
		detail["tokenId"] = run.TokenID
	}
	if run.ErrorClass != "" {
		detail["errorClass"] = run.ErrorClass
	}
	return connectAudit(tx, run.CompanyID, v.PublishedBy, "workflow_run:"+run.ID, "workflow_run_"+run.Status, nil, detail)
}

// --- trigger scanner ------------------------------------------------------------

type automationRoomKey struct {
	CompanyID      string
	ConversationID string
}

// RunWorkflowTriggers scans the event logs of rooms that have an active
// event-triggered workflow in a company with the flag on, and creates runs.
// Companies take turns (one room each, least recently scanned first), so a
// company with many busy rooms never pushes the others out of the batch.
func (s *Server) RunWorkflowTriggers(ctx context.Context, now time.Time, limit int) (int, error) {
	if limit < 1 || limit > 500 {
		limit = 100
	}
	now = now.UTC()
	var rooms []automationRoomKey
	e := s.db.WithContext(ctx).Raw(`SELECT company_id, conversation_id FROM (
		SELECT k.company_id, k.conversation_id, ROW_NUMBER() OVER (PARTITION BY k.company_id ORDER BY k.updated_at, k.conversation_id) AS turn
		FROM connect_workflow_cursors k
		JOIN conversations c ON c.company_id = k.company_id AND c.id = k.conversation_id AND c.next_event > k.event_sequence
		JOIN connect_tenant_features f ON f.company_id = k.company_id AND f.feature = ? AND f.enabled = ?
		WHERE EXISTS (SELECT 1 FROM connect_workflows w WHERE w.company_id = k.company_id AND w.conversation_id = k.conversation_id AND w.status = ? AND w.trigger_type IN ?)
	) due ORDER BY turn, company_id LIMIT ?`, featureWorkflowAutomation, true, workflowActive, eventTriggerTypes, limit).Scan(&rooms).Error
	if e != nil {
		return 0, e
	}
	created := 0
	var failures []error
	for _, room := range rooms {
		if ctx.Err() != nil {
			break
		}
		n, e := s.scanRoomTriggers(ctx, room, now)
		created += n
		if e != nil {
			failures = append(failures, e)
		}
	}
	return created, errors.Join(failures...)
}

func (s *Server) scanRoomTriggers(ctx context.Context, room automationRoomKey, now time.Time) (int, error) {
	created := 0
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		created = 0
		if e := lockAutomationCompany(tx, room.CompanyID); e != nil {
			return e
		}
		if e := lockAutomationRoom(tx, room.CompanyID, room.ConversationID); e != nil {
			return e
		}
		if on, e := tenantFeatureOn(tx, room.CompanyID, featureWorkflowAutomation); e != nil || !on {
			return e // switched off since the batch was chosen
		}
		q := tx.Where("company_id=? AND conversation_id=?", room.CompanyID, room.ConversationID)
		if tx.Dialector.Name() == "postgres" {
			q = q.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"})
		}
		var cursor ConnectWorkflowCursor
		if e := q.First(&cursor).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return nil // another worker holds it
			}
			return e
		}
		var events []CommunicationEvent
		if e := tx.Where("company_id=? AND conversation_id=? AND sequence>?", room.CompanyID, room.ConversationID, cursor.EventSequence).Order("sequence").Limit(200).Find(&events).Error; e != nil {
			return e
		}
		if len(events) == 0 {
			return nil
		}
		var flows []ConnectWorkflow
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND conversation_id=? AND status=? AND trigger_type IN ?", room.CompanyID, room.ConversationID, workflowActive, eventTriggerTypes).Order("created_at, id").Find(&flows).Error; e != nil {
			return e
		}
		versions := map[string]ConnectWorkflowVersion{}
		for _, wf := range flows {
			var v ConnectWorkflowVersion
			if e := tx.Where("company_id=? AND workflow_id=? AND version=?", wf.CompanyID, wf.ID, wf.CurrentVersion).First(&v).Error; e != nil {
				return e
			}
			versions[wf.ID] = v
		}
		for _, event := range events {
			trigger := eventTriggerKinds[event.Kind]
			if trigger == "" {
				continue
			}
			for i := range flows {
				wf := &flows[i]
				if wf.Status != workflowActive || wf.TriggerType != trigger || event.Sequence <= wf.ActiveFromEvent {
					continue
				}
				v := versions[wf.ID]
				occurrences, e := matchTrigger(tx, wf, v, event)
				if e != nil {
					return e
				}
				for _, o := range occurrences {
					ok, e := s.createEventRun(tx, wf, v, event, o, now)
					if e != nil {
						return e
					}
					if ok {
						created++
					}
				}
			}
		}
		cursor.EventSequence, cursor.UpdatedAt = events[len(events)-1].Sequence, now
		return tx.Model(&ConnectWorkflowCursor{}).Where("company_id=? AND conversation_id=?", room.CompanyID, room.ConversationID).Updates(map[string]any{"event_sequence": cursor.EventSequence, "updated_at": now}).Error
	})
	return created, e
}

type triggerOccurrence struct {
	key     string
	context map[string]string
	loop    bool
}

// matchTrigger turns one room event into the trigger occurrences it causes
// for one workflow version. Only identifiers enter a run's context, never
// message text.
func matchTrigger(tx *gorm.DB, wf *ConnectWorkflow, v ConnectWorkflowVersion, event CommunicationEvent) ([]triggerOccurrence, error) {
	switch v.TriggerType {
	case triggerMessagePosted:
		var m Message
		if e := tx.Where("company_id=? AND conversation_id=? AND id=?", event.CompanyID, event.ConversationID, event.MessageID).First(&m).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return nil, nil
			}
			return nil, e
		}
		// T052: an external guest's message never starts a company's
		// workflow; an outside person must not cause tasks or posts.
		if m.Removed || isExternalGuestID(m.SenderID) {
			return nil, nil
		}
		if kw := v.TriggerConfig.Keyword; kw != "" && !strings.Contains(strings.ToLower(m.Body), strings.ToLower(kw)) {
			return nil, nil
		}
		loop, e := automationAuthored(tx, event.CompanyID, m.ID)
		return []triggerOccurrence{{key: "message:" + m.ID, context: map[string]string{"messageId": m.ID}, loop: loop}}, e
	case triggerDecisionApproved:
		var records []CommunicationRecord
		if e := tx.Where("company_id=? AND conversation_id=? AND anchor_message_id=? AND kind=? AND state=?", event.CompanyID, event.ConversationID, event.MessageID, "decision", "confirmed").Order("id").Find(&records).Error; e != nil {
			return nil, e
		}
		out := []triggerOccurrence{}
		for _, record := range records {
			earlier, e := approvedBefore(tx, record, event, wf.ActiveFromEvent)
			if e != nil {
				return nil, e
			}
			if earlier {
				continue
			}
			out = append(out, triggerOccurrence{key: "decision:" + record.ID, context: map[string]string{"recordId": record.ID, "messageId": record.AnchorMessageID}})
		}
		return out, nil
	case triggerTaskLinked:
		loop, e := automationAuthored(tx, event.CompanyID, event.MessageID)
		return []triggerOccurrence{{key: "event:" + event.ID, context: map[string]string{"messageId": event.MessageID, "eventId": event.ID}, loop: loop}}, e
	case triggerMeetingEnded:
		context := map[string]string{"eventId": event.ID}
		if event.CallID != "" {
			context["callId"] = event.CallID
		}
		return []triggerOccurrence{{key: "event:" + event.ID, context: context}}, nil
	}
	return nil, nil
}

// automationAuthored reports whether a run wrote the message (loop prevention).
func automationAuthored(tx *gorm.DB, cid, message string) (bool, error) {
	var n int64
	e := tx.Model(&ConnectWorkflowEffect{}).Where("company_id=? AND kind=? AND target_id=?", cid, "message", message).Count(&n).Error
	return n > 0, e
}

// approvedBefore reports whether record was confirmed before the workflow
// started listening. A record_response event names only the anchor message,
// which can carry several records: the record's own event is the first one at
// or after its response, and one at or before activation is too old.
func approvedBefore(tx *gorm.DB, record CommunicationRecord, event CommunicationEvent, activeFrom int64) (bool, error) {
	var recipient CommunicationRecipient
	if e := tx.Where("record_id=? AND revision=? AND user_id=?", record.ID, record.Revision, record.ReviewerID).First(&recipient).Error; e != nil {
		if errors.Is(e, gorm.ErrRecordNotFound) {
			return false, nil
		}
		return false, e
	}
	responded, e := time.Parse(time.RFC3339Nano, recipient.RespondedAt)
	if e != nil {
		return false, nil
	}
	var old []CommunicationEvent
	if e := tx.Where("company_id=? AND conversation_id=? AND kind=? AND message_id=? AND sequence<=?", event.CompanyID, event.ConversationID, eventRecordResponse, event.MessageID, activeFrom).Find(&old).Error; e != nil {
		return false, e
	}
	for _, o := range old {
		if at, e := time.Parse(time.RFC3339Nano, o.CreatedAt); e == nil && !at.Before(responded) {
			return true, nil
		}
	}
	return false, nil
}

// createEventRun inserts one run (or nothing when the occurrence already
// has one). A loop occurrence or a refused admission is recorded and audited
// as a terminal run, so managers see why nothing happened.
func (s *Server) createEventRun(tx *gorm.DB, wf *ConnectWorkflow, v ConnectWorkflowVersion, event CommunicationEvent, o triggerOccurrence, now time.Time) (bool, error) {
	var n int64
	if e := tx.Model(&ConnectWorkflowRun{}).Where("company_id=? AND workflow_id=? AND trigger_key=?", wf.CompanyID, wf.ID, o.key).Count(&n).Error; e != nil || n > 0 {
		return false, e
	}
	run := ConnectWorkflowRun{ID: newID("wfr"), CompanyID: wf.CompanyID, WorkflowID: wf.ID, WorkflowVersion: v.Version, ConversationID: wf.ConversationID, TriggerType: wf.TriggerType, TriggerKey: o.key, Source: "event", TriggerContext: o.context, Status: runQueued, NextAttemptAt: now, Steps: []automationStep{}, CreatedAt: now}
	if o.loop {
		// Suppressed occurrences are recorded up to the workflow's rate limit.
		if e := tx.Model(&ConnectWorkflowRun{}).Where("company_id=? AND workflow_id=? AND status=? AND source=? AND created_at>=?", wf.CompanyID, wf.ID, runSuppressed, "event", now.Add(-s.automation.window)).Count(&n).Error; e != nil || n >= int64(s.automation.perWorkflow) {
			return false, e
		}
		run.Status, run.ErrorClass, run.Depth = runSuppressed, "loop_prevented", 1
	} else {
		admitted, e := s.admitRun(tx, wf, v, now)
		if e != nil || !admitted.record {
			return false, e
		}
		run.Status, run.ErrorClass = admitted.status, admitted.class
	}
	if run.Status != runQueued {
		run.FinishedAt = &now
	}
	res := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&run)
	if res.Error != nil || res.RowsAffected == 0 {
		return false, res.Error
	}
	if run.Status != runQueued {
		return true, auditRun(tx, run, v, v.ServiceAccountID)
	}
	return true, nil
}

// --- run execution ------------------------------------------------------------

// automationPool bounds the runs executing in this process, across batches.
type automationPool struct {
	slots   chan struct{}
	running sync.WaitGroup
}

const (
	// automationConcurrency bounds the runs in progress per process, and
	// automationTenantRuns those of one company (across processes): a company
	// whose endpoints hang holds at most its own few slots.
	automationConcurrency = 32
	automationTenantRuns  = 4
	automationRunTimeout  = 30 * time.Second
	automationPoll        = 250 * time.Millisecond
)

// RunWorkflowRuns executes due runs, several at a time, and keeps claiming
// new ones while earlier ones are still in progress, so a slow endpoint never
// holds up the queue. It returns the number of runs it finished when nothing
// is due or in progress, or when ctx ends; runs still in progress then keep
// their pool slot until they finish (waitWorkflowRuns). limit bounds one claim.
func (s *Server) RunWorkflowRuns(ctx context.Context, now time.Time, limit int) (int, error) {
	if limit < 1 || limit > 500 {
		limit = 100
	}
	started := time.Now()
	done := make(chan error, automationConcurrency)
	var failures []error
	active, processed := 0, 0
	for ctx.Err() == nil {
		n, e := s.startWorkflowRuns(ctx, now.UTC().Add(time.Since(started)), limit, done)
		active += n
		if e != nil {
			failures = append(failures, e)
		}
		if active == 0 {
			break
		}
		select {
		case <-ctx.Done():
		case <-time.After(automationPoll):
		case e := <-done:
			active--
			processed++
			if e != nil && !errors.Is(e, errAutomationLease) {
				failures = append(failures, e)
			}
		}
	}
	return processed, errors.Join(failures...)
}

// waitWorkflowRuns waits for the runs in progress (shutdown).
func (s *Server) waitWorkflowRuns() { s.automation.pool.running.Wait() }

// startWorkflowRuns claims as many due runs as there are free slots and
// starts each in its own goroutine. Each reports its result on done, or drops
// it when ctx has ended and nobody reads done any more.
func (s *Server) startWorkflowRuns(ctx context.Context, now time.Time, limit int, done chan<- error) (int, error) {
	pool := s.automation.pool
	free := 0
	for full := false; free < limit && !full; {
		select {
		case pool.slots <- struct{}{}:
			free++
		default:
			full = true
		}
	}
	if free == 0 {
		return 0, nil
	}
	token := newID("lease")
	spent := s.failSpentRuns(ctx, now)
	ids, e := s.claimWorkflowRuns(ctx, token, now, free)
	e = errors.Join(spent, e)
	for range free - len(ids) {
		<-pool.slots
	}
	for _, id := range ids {
		pool.running.Add(1)
		go func() {
			var failure error
			defer func() {
				// A panic must not end the process; the lease expires and the
				// counted attempt moves the run toward failure (failSpentRuns).
				// The value is
				// not logged: it can carry data.
				if recover() != nil {
					failure = errors.New("workflow run panicked")
				}
				<-pool.slots
				pool.running.Done()
				select {
				case done <- failure:
				case <-ctx.Done():
				}
			}()
			item, cancel := context.WithTimeout(context.WithoutCancel(ctx), automationRunTimeout)
			defer cancel()
			failure = s.executeWorkflowRun(item, id, token, now)
		}()
	}
	return len(ids), e
}

// failSpentRuns ends the runs that used every attempt without reporting an
// outcome: each time the run panicked or its worker died, and the lease just
// expired. Without this they would be claimed again forever.
func (s *Server) failSpentRuns(ctx context.Context, now time.Time) error {
	const spent = "status=? AND attempts>=? AND (lease_until IS NULL OR lease_until<?)"
	var rows []ConnectWorkflowRun
	if e := s.db.WithContext(ctx).Where(spent, runQueued, automationRunMaxAttempts, now).Order("next_attempt_at, id").Limit(100).Find(&rows).Error; e != nil {
		return e
	}
	for _, run := range rows {
		if e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			if e := lockAutomationCompany(tx, run.CompanyID); e != nil {
				return e
			}
			run.Status, run.ErrorClass, run.FinishedAt = runFailed, "attempts_exhausted", &now
			res := tx.Model(&ConnectWorkflowRun{}).Where("id=?", run.ID).Where(spent, runQueued, automationRunMaxAttempts, now).Updates(map[string]any{"status": run.Status, "error_class": run.ErrorClass, "finished_at": now, "lease_token": "", "lease_until": nil})
			if res.Error != nil || res.RowsAffected == 0 {
				return res.Error // another worker ended it
			}
			var v ConnectWorkflowVersion
			if e := tx.Where("company_id=? AND workflow_id=? AND version=?", run.CompanyID, run.WorkflowID, run.WorkflowVersion).First(&v).Error; e != nil {
				return e
			}
			return auditRun(tx, run, v, v.ServiceAccountID)
		}); e != nil {
			return e
		}
	}
	return nil
}

// claimWorkflowRuns leases up to limit due runs, at most automationTenantRuns
// in progress per company (leases held by other processes count too).
func (s *Server) claimWorkflowRuns(ctx context.Context, token string, now time.Time, limit int) ([]string, error) {
	ids := []string{}
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		const due = "status=? AND attempts<? AND next_attempt_at<=? AND (lease_until IS NULL OR lease_until<?)"
		fair := tx.Raw(`SELECT id FROM (
			SELECT r.id, ROW_NUMBER() OVER (PARTITION BY r.company_id ORDER BY r.next_attempt_at, r.id)
				+ (SELECT COUNT(*) FROM connect_workflow_runs b WHERE b.company_id = r.company_id AND b.status = ? AND b.lease_until >= ?) AS turn
			FROM connect_workflow_runs r WHERE r.status = ? AND r.attempts < ? AND r.next_attempt_at <= ? AND (r.lease_until IS NULL OR r.lease_until < ?)
		) q WHERE turn <= ?`, runQueued, now, runQueued, automationRunMaxAttempts, now, now, automationTenantRuns)
		q := tx.Model(&ConnectWorkflowRun{}).Select("id").Where(due, runQueued, automationRunMaxAttempts, now, now).Where("id IN (?)", fair).Order("next_attempt_at, id").Limit(limit)
		if tx.Dialector.Name() == "postgres" {
			q = q.Clauses(clause.Locking{Strength: "UPDATE", Options: "SKIP LOCKED"})
		}
		var rows []ConnectWorkflowRun
		if e := q.Find(&rows).Error; e != nil || len(rows) == 0 {
			return e
		}
		for _, run := range rows {
			ids = append(ids, run.ID)
		}
		return tx.Model(&ConnectWorkflowRun{}).Where("id IN ?", ids).Where(due, runQueued, automationRunMaxAttempts, now, now).Updates(map[string]any{"lease_token": token, "lease_until": now.Add(automationRunLease), "attempts": gorm.Expr("attempts+1")}).Error
	})
	if e != nil {
		return nil, e
	}
	return ids, nil
}

func (s *Server) executeWorkflowRun(ctx context.Context, id, token string, now time.Time) error {
	var run ConnectWorkflowRun
	if e := s.db.WithContext(ctx).Where("id=? AND lease_token=? AND status=?", id, token, runQueued).First(&run).Error; e != nil {
		if errors.Is(e, gorm.ErrRecordNotFound) {
			return errAutomationLease
		}
		return e
	}
	var v ConnectWorkflowVersion
	if e := s.db.WithContext(ctx).Where("company_id=? AND workflow_id=? AND version=?", run.CompanyID, run.WorkflowID, run.WorkflowVersion).First(&v).Error; e != nil {
		return e
	}
	for len(run.Steps) < len(v.Actions) {
		run.Steps = append(run.Steps, automationStep{Action: v.Actions[len(run.Steps)].Type, Status: "pending"})
	}
	for i, action := range v.Actions {
		if run.Steps[i].Status == "done" {
			continue
		}
		var e error
		switch action.Type {
		case actionMessagePost:
			e = s.automationPostMessage(ctx, &run, v, i, action, token)
		case actionTaskCreate:
			e = s.automationCreateTask(ctx, &run, v, i, action, token)
		case actionWebhookCall:
			e = s.automationCallWebhook(ctx, &run, v, i, action, token, now)
		default:
			e = failRun("unknown_action")
		}
		if e == nil {
			continue
		}
		var verdict automationVerdict
		var transient automationTransient
		switch {
		case errors.Is(e, errAutomationLease):
			return e
		case errors.As(e, &verdict):
			return s.finishRun(ctx, run, v, verdict.status, verdict.class, token, now)
		case errors.As(e, &transient):
			return s.retryRun(ctx, run, v, transient.class, token, now)
		default:
			// An unexpected error (database, timeout) retries with backoff.
			if e := s.retryRun(ctx, run, v, workerErrorClass(e, "internal"), token, now); e != nil {
				return e
			}
			return nil
		}
	}
	return s.finishRun(ctx, run, v, runSucceeded, "", token, now)
}

func (s *Server) finishRun(ctx context.Context, run ConnectWorkflowRun, v ConnectWorkflowVersion, status, class, token string, now time.Time) error {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	return s.db.WithContext(finish).Transaction(func(tx *gorm.DB) error {
		if e := lockAutomationCompany(tx, run.CompanyID); e != nil {
			return e
		}
		run.Status, run.ErrorClass, run.FinishedAt, run.LeaseToken, run.LeaseUntil = status, class, &now, "", nil
		res := tx.Model(&ConnectWorkflowRun{ID: run.ID}).Where("lease_token=?", token).Select("status", "error_class", "finished_at", "lease_token", "lease_until", "steps").Updates(&run)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return errAutomationLease
		}
		return auditRun(tx, run, v, v.ServiceAccountID)
	})
}

func (s *Server) retryRun(ctx context.Context, run ConnectWorkflowRun, v ConnectWorkflowVersion, class, token string, now time.Time) error {
	if run.Attempts >= automationRunMaxAttempts {
		return s.finishRun(ctx, run, v, runFailed, class, token, now)
	}
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	next := now.Add(workerRetryDelay(run.Attempts, 5*time.Second, 5*time.Minute))
	run.ErrorClass, run.NextAttemptAt, run.LeaseToken, run.LeaseUntil = class, next, "", nil
	res := s.db.WithContext(finish).Model(&ConnectWorkflowRun{ID: run.ID}).Where("lease_token=?", token).Select("error_class", "next_attempt_at", "lease_token", "lease_until", "steps").Updates(&run)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return errAutomationLease
	}
	return nil
}

// recordStep stores step i's result under the run's lease, in the caller's
// transaction (with the side effect it describes).
func recordStep(tx *gorm.DB, run *ConnectWorkflowRun, i int, step automationStep, token string) error {
	steps := append([]automationStep{}, run.Steps...)
	steps[i] = step
	res := tx.Model(&ConnectWorkflowRun{ID: run.ID}).Where("lease_token=?", token).Select("steps").Updates(&ConnectWorkflowRun{Steps: steps})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return errAutomationLease
	}
	run.Steps = steps
	return nil
}

// automationAuthority re-checks, inside the step's transaction, everything
// the run acts on: the tenant flag, the workflow's state, the service account
// and (for inbound runs) the token, and the publisher of the version, who
// must still hold exactly the access they published with (same company access
// epoch and room epoch), still be able to post in and manage automations of
// the room, and be an active, unsuspended member. Anything lost fails closed.
func (s *Server) automationAuthority(tx *gorm.DB, run *ConnectWorkflowRun, v ConnectWorkflowVersion, now time.Time) (*conversationScope, error) {
	on, e := tenantFeatureOn(tx, run.CompanyID, featureWorkflowAutomation)
	if e != nil {
		return nil, e
	}
	if !on {
		return nil, automationVerdict{runCanceled, "feature_disabled"}
	}
	var wf ConnectWorkflow
	if e := tx.Where("company_id=? AND id=?", run.CompanyID, run.WorkflowID).First(&wf).Error; e != nil {
		return nil, e
	}
	if wf.Status != workflowActive {
		return nil, automationVerdict{runCanceled, "workflow_paused"}
	}
	lost := failRun("authority_lost")
	types := actionTypes(v)
	var sa ConnectServiceAccount
	if e := tx.Where("company_id=? AND id=?", run.CompanyID, v.ServiceAccountID).First(&sa).Error; e != nil {
		if errors.Is(e, gorm.ErrRecordNotFound) {
			return nil, lost
		}
		return nil, e
	}
	if sa.Status != serviceAccountActive || !in(run.ConversationID, sa.RoomIDs...) || !containsAll(sa.Actions, types...) {
		return nil, lost
	}
	if run.TokenID != "" {
		var token ConnectServiceToken
		if e := tx.Where("company_id=? AND id=?", run.CompanyID, run.TokenID).First(&token).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return nil, lost
			}
			return nil, e
		}
		if serviceTokenState(token, time.Now().UTC()) != "active" || token.ServiceAccountID != sa.ID || !in(run.ConversationID, token.RoomIDs...) || !containsAll(token.Actions, types...) {
			return nil, lost
		}
	}
	var member Membership
	if e := tx.Where("company_id=? AND user_id=?", run.CompanyID, v.PublishedBy).First(&member).Error; e != nil {
		if errors.Is(e, gorm.ErrRecordNotFound) {
			return nil, lost
		}
		return nil, e
	}
	var user User
	if e := tx.Where("id=?", v.PublishedBy).First(&user).Error; e != nil {
		if errors.Is(e, gorm.ErrRecordNotFound) {
			return nil, lost
		}
		return nil, e
	}
	if !member.Active || user.Suspended || member.AccessEpoch != v.PublisherAccessEpoch {
		return nil, lost
	}
	scope, e := conversationAccess(tx, v.PublishedBy, run.CompanyID, run.ConversationID)
	if e != nil {
		if isAPIError(e) {
			return nil, lost
		}
		return nil, e
	}
	if scope.Epoch != v.PublisherRoomEpoch || !canManageAutomation(scope) {
		return nil, lost
	}
	return scope, nil
}

// templateField matches {{form.key}} placeholders (form triggers only).
var templateField = regexp.MustCompile(`\{\{\s*form\.([a-z][a-z0-9_]{0,39})\s*\}\}`)

// renderTemplate substitutes form fields into action text: single line,
// trimmed, at most 200 characters each; unknown fields render empty.
func renderTemplate(text string, context map[string]string) string {
	return templateField.ReplaceAllStringFunc(text, func(match string) string {
		key := templateField.FindStringSubmatch(match)[1]
		value := strings.Join(strings.Fields(context["form."+key]), " ")
		if utf8.RuneCountInString(value) > 200 {
			value = string([]rune(value)[:200])
		}
		return value
	})
}

// stepRejected maps a refusal of the business engine to a permanent class.
func stepRejected(e error, class string) error {
	var api *apiError
	if errors.As(e, &api) {
		if api.Status == 403 || api.Status == 404 {
			return failRun("authority_lost")
		}
		if api.Status < 500 {
			return failRun(class)
		}
	}
	return e
}

func (s *Server) automationPostMessage(ctx context.Context, run *ConnectWorkflowRun, v ConnectWorkflowVersion, i int, action automationAction, token string) error {
	var posted *conversationScope
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Company first (the rows written below reference it), then the send
		// path's order: memberships, users, the room.
		if e := lockAutomationCompany(tx, run.CompanyID); e != nil {
			return e
		}
		if e := lockCommunicationRow(tx, "SHARE").Where("company_id=? AND user_id=?", run.CompanyID, v.PublishedBy).Find(&[]Membership{}).Error; e != nil {
			return e
		}
		if e := lockCommunicationRow(tx, "SHARE").Where("id=?", v.PublishedBy).Find(&[]User{}).Error; e != nil {
			return e
		}
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND id=?", run.CompanyID, run.ConversationID).Find(&[]Conversation{}).Error; e != nil {
			return e
		}
		scope, e := s.automationAuthority(tx, run, v, time.Now().UTC())
		if e != nil {
			return e
		}
		body := strings.TrimSpace(renderTemplate(action.Body, run.TriggerContext))
		if e := validateMessageContent("", body); e != nil {
			return failRun("content_rejected")
		}
		input := SendMessageInput{MentionIDs: []string{}, MediaIDs: []string{}, ClientMessageID: "wf_" + run.ID + "_" + strconv.Itoa(i), Body: body}
		message, _, e := s.postMessage(tx, scope, outgoingMessage{Input: input, Hash: payloadHash(input)})
		if e != nil {
			return stepRejected(e, "message_rejected")
		}
		if e := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&ConnectWorkflowEffect{CompanyID: run.CompanyID, Kind: "message", TargetID: message.ID, RunID: run.ID, WorkflowID: run.WorkflowID, Step: i, CreatedAt: time.Now().UTC()}).Error; e != nil {
			return e
		}
		if e := recordStep(tx, run, i, automationStep{Action: action.Type, Status: "done", MessageID: message.ID}, token); e != nil {
			return e
		}
		posted = scope
		return nil
	})
	if e == nil && posted != nil && posted.appended {
		s.realtime.publish(run.CompanyID, run.ConversationID)
	}
	return e
}

func (s *Server) automationCreateTask(ctx context.Context, run *ConnectWorkflowRun, v ConnectWorkflowVersion, i int, action automationAction, token string) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Business lock order: company, then memberships and users.
		if e := lockCompany(tx, run.CompanyID); e != nil {
			return e
		}
		a, e := currentAttentionActorLocked(tx, run.CompanyID, v.PublishedBy)
		if e != nil {
			if isAPIError(e) {
				return failRun("authority_lost")
			}
			return e
		}
		if _, e := s.automationAuthority(tx, run, v, time.Now().UTC()); e != nil {
			return e
		}
		if !a.activeUser(action.OwnerID) || !a.canCreate(action.OwnerID, "") {
			return failRun("authority_lost")
		}
		title := strings.TrimSpace(renderTemplate(action.Title, run.TriggerContext))
		if !clean(title, 240) {
			return failRun("task_rejected")
		}
		fields := map[string]json.RawMessage{}
		for k, value := range map[string]string{"title": title, "ownerId": action.OwnerID, "priority": action.Priority, "description": "Created by the workflow \"" + v.Name + "\" (version " + strconv.FormatInt(v.Version, 10) + ")."} {
			raw, _ := json.Marshal(value)
			fields[k] = raw
		}
		task, e := makeTask(a, fields)
		if e != nil {
			return stepRejected(e, "task_rejected")
		}
		if e = validateTask(tx, a, &task); e != nil {
			return stepRejected(e, "task_rejected")
		}
		if e = setWorkflow(tx, &task, "", false); e != nil {
			return stepRejected(e, "task_rejected")
		}
		if e = insertTask(tx, a, &task); e != nil {
			return stepRejected(e, "task_rejected")
		}
		if e := tx.Create(&ConnectWorkflowEffect{CompanyID: run.CompanyID, Kind: "task", TargetID: task.ID, RunID: run.ID, WorkflowID: run.WorkflowID, Step: i, CreatedAt: time.Now().UTC()}).Error; e != nil {
			return e
		}
		return recordStep(tx, run, i, automationStep{Action: action.Type, Status: "done", TaskID: task.ID}, token)
	})
}

// --- outgoing webhooks ----------------------------------------------------------

var errBlockedDestination = errors.New("webhook destination is not a public address")

// webhookPrefixes are special-purpose ranges that netip does not classify.
var webhookPrefixes = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("64:ff9b::/96"),
	netip.MustParsePrefix("64:ff9b:1::/48"),
	netip.MustParsePrefix("2001::/32"), // Teredo: embeds an IPv4 address
	netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("fec0::/10"), // deprecated site-local
	// Azure's platform address: public space, but it serves the host's
	// metadata and health endpoints to every virtual machine.
	netip.MustParsePrefix("168.63.129.16/32"),
	netip.MustParsePrefix("2002::/16"),
}

// publicAddress reports whether a webhook may connect to addr: a global
// unicast address outside private, loopback, link-local, CGNAT and other
// special-purpose ranges (IPv4-mapped IPv6 is checked as IPv4).
func publicAddress(addr netip.Addr) bool {
	addr = addr.Unmap()
	if !addr.IsValid() || !addr.IsGlobalUnicast() || addr.IsPrivate() || addr.IsLoopback() || addr.IsLinkLocalUnicast() || addr.IsUnspecified() || addr.IsMulticast() {
		return false
	}
	for _, p := range webhookPrefixes {
		if p.Contains(addr) {
			return false
		}
	}
	return true
}

func (s *Server) automationAddrAllowed(addr netip.Addr) bool {
	if s.automation.allowAddr != nil {
		return s.automation.allowAddr(addr)
	}
	return publicAddress(addr)
}

// webhookClient checks every resolved address when the connection is made
// (so DNS rebinding cannot reach a private address), uses no proxy, follows
// no redirect and bounds every phase of the request.
func (s *Server) webhookClient() *http.Client {
	dialer := &net.Dialer{Timeout: 5 * time.Second, Control: func(_, address string, _ syscall.RawConn) error {
		host, _, e := net.SplitHostPort(address)
		if e != nil {
			return errBlockedDestination
		}
		addr, e := netip.ParseAddr(host)
		if e != nil || !s.automationAddrAllowed(addr) {
			return errBlockedDestination
		}
		return nil
	}}
	transport := &http.Transport{Proxy: nil, DialContext: dialer.DialContext, TLSHandshakeTimeout: 5 * time.Second, ResponseHeaderTimeout: 10 * time.Second, DisableKeepAlives: true, MaxResponseHeaderBytes: 16 << 10}
	return &http.Client{Transport: transport, Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

// signWebhook is the v1 signature: hex HMAC-SHA256 over "<timestamp>.<body>".
func signWebhook(secret, timestamp string, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(timestamp))
	mac.Write([]byte("."))
	mac.Write(body)
	return "v1=" + hex.EncodeToString(mac.Sum(nil))
}

// VerifyWebhookSignature is the receiver-side check (documented for
// integrators): the signature must match and the timestamp must be within
// tolerance of now. Receivers also deduplicate on X-Schach-Webhook-Id.
func VerifyWebhookSignature(secret string, header http.Header, body []byte, now time.Time, tolerance time.Duration) error {
	ts := header.Get("X-Schach-Webhook-Timestamp")
	unix, e := strconv.ParseInt(ts, 10, 64)
	if e != nil {
		return errors.New("missing webhook timestamp")
	}
	if delta := now.Sub(time.Unix(unix, 0)); delta > tolerance || delta < -tolerance {
		return errors.New("webhook timestamp outside tolerance")
	}
	if !hmac.Equal([]byte(header.Get("X-Schach-Webhook-Signature")), []byte(signWebhook(secret, ts, body))) {
		return errors.New("webhook signature mismatch")
	}
	return nil
}

func (s *Server) automationCallWebhook(ctx context.Context, run *ConnectWorkflowRun, v ConnectWorkflowVersion, i int, action automationAction, token string, now time.Time) error {
	var endpoint ConnectWebhookEndpoint
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if _, e := s.automationAuthority(tx, run, v, time.Now().UTC()); e != nil {
			return e
		}
		if e := tx.Where("company_id=? AND id=?", run.CompanyID, action.EndpointID).First(&endpoint).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return failRun("endpoint_disabled")
			}
			return e
		}
		if endpoint.Status != endpointActive {
			return failRun("endpoint_disabled")
		}
		return nil
	})
	if e != nil {
		return e
	}
	secret, e := s.openIntegrationSecret(endpoint.SecretCipher, webhookSecretAAD(endpoint))
	if e != nil {
		return failRun("secret_unavailable")
	}
	if _, e := s.validateWebhookURL(endpoint.URL); e != nil {
		return failRun("blocked_destination")
	}
	delivery := run.ID + ":" + strconv.Itoa(i)
	payloadContext := map[string]string{}
	keys := make([]string, 0, len(run.TriggerContext))
	for k := range run.TriggerContext {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		payloadContext[k] = run.TriggerContext[k]
	}
	body, _ := json.Marshal(map[string]any{"id": delivery, "trigger": run.TriggerType, "companyId": run.CompanyID, "conversationId": run.ConversationID, "workflowId": run.WorkflowID, "workflowVersion": run.WorkflowVersion, "runId": run.ID, "occurredAt": run.CreatedAt.UTC().Format(time.RFC3339Nano), "context": payloadContext})
	timestamp := strconv.FormatInt(time.Now().Unix(), 10)
	request, e := http.NewRequestWithContext(ctx, "POST", endpoint.URL, bytes.NewReader(body))
	if e != nil {
		return failRun("blocked_destination")
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("User-Agent", "SchachConnect-Webhook/1")
	request.Header.Set("X-Schach-Webhook-Id", delivery)
	request.Header.Set("X-Schach-Webhook-Timestamp", timestamp)
	request.Header.Set("X-Schach-Webhook-Signature", signWebhook(string(secret), timestamp, body))
	request.Header.Set("Idempotency-Key", delivery)
	request.Header.Set("X-Schach-Automation-Depth", strconv.Itoa(run.Depth+1))
	// Last look before anything leaves: a cancel (flag off, pause) or a lost
	// lease since the authority check stops the request.
	var held int64
	if e := s.db.WithContext(ctx).Model(&ConnectWorkflowRun{}).Where("id=? AND status=? AND lease_token=?", run.ID, runQueued, token).Count(&held).Error; e != nil {
		return e
	}
	if held == 0 {
		return errAutomationLease
	}
	response, e := s.webhookClient().Do(request)
	if e != nil {
		switch {
		case errors.Is(e, errBlockedDestination):
			return failRun("blocked_destination")
		case errors.Is(e, context.DeadlineExceeded) || isTimeout(e):
			return automationTransient{"timeout"}
		}
		return automationTransient{"network"}
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 64<<10))
	_ = response.Body.Close()
	status := response.StatusCode
	switch {
	case status >= 200 && status < 300:
	case status >= 300 && status < 400:
		return failRun("redirect")
	case status == 408 || status == 429:
		return automationTransient{"http_" + strconv.Itoa(status)}
	case status >= 500:
		return automationTransient{"http_5xx"}
	default:
		return failRun("http_4xx")
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return recordStep(tx, run, i, automationStep{Action: action.Type, Status: "done", HTTPStatus: status}, token)
	})
}

func isTimeout(e error) bool {
	var t interface{ Timeout() bool }
	return errors.As(e, &t) && t.Timeout()
}
