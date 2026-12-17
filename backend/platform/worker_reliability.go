package platform

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// T014: shared pieces of the independent communication workers: retry with
// exponential backoff and jitter, dead-letter bookkeeping, a per-job schedule
// and the admin-only dead-letter inspection endpoint.

// Retry caps. A queue item that fails this many times is dead-lettered: it
// keeps its row, leaves the candidate set and is listed by the inspection
// endpoint. The outbox cap is sized so that inbox delivery is dropped only
// after at least an hour of continuous failures (about 65 minutes with the
// shortest jittered delays, about 2 hours with the longest).
const (
	communicationOutboxMaxAttempts = 20
	communicationJobMaxAttempts    = 10
)

// Outbox retry backoff bounds.
const (
	communicationOutboxRetryBase  = 5 * time.Second
	communicationOutboxRetryLimit = 10 * time.Minute
)

// Call provider jobs (room deletion, participant removal) are never
// dead-lettered: giving up would leave revoked or ended participants
// connected to media. After this many attempts (at least an hour of failures)
// they are reported overdue.
const communicationCallJobOverdueAttempts = 20

// Per-item deadlines. One item can never hold its worker longer than this.
const (
	communicationOutboxItemDeadline = 10 * time.Second
	communicationCallJobDeadline    = 15 * time.Second
	communicationJobItemDeadline    = 15 * time.Second
	// workerFinishTimeout bounds bookkeeping that runs after an item's
	// outcome is known, also during shutdown.
	workerFinishTimeout = 5 * time.Second
)

// Jobs that scan business rows and record failures in communication_job_failures.
const (
	jobMissedCalls   = "missed_calls"
	jobCallOccupancy = "call_occupancy"
	jobMediaCleanup  = "media_cleanup"
	// jobParticipantExpiry is the call participant expiry sweeper (T028).
	jobParticipantExpiry = "participant_expiry"
)

// CommunicationJobFailure records backoff and dead-letter state for one item
// of a job that has no queue row of its own (a call or a media row).
type CommunicationJobFailure struct {
	Job            string    `gorm:"primaryKey;size:40"`
	ItemID         string    `gorm:"primaryKey;size:80"`
	CompanyID      string    `gorm:"size:80;not null;default:''"`
	Attempts       int       `gorm:"not null;default:0"`
	RetryAt        time.Time `gorm:"not null"`
	DeadLetteredAt *time.Time
	LastError      string `gorm:"size:40;not null;default:''"`
}

// workerRetryDelay is exponential backoff with equal jitter: attempt n waits
// between d/2 and d, where d = base*2^(n-1) capped at limit. Jitter spreads
// retries of items that failed together (for example during an outage).
func workerRetryDelay(attempt int, base, limit time.Duration) time.Duration {
	if attempt < 1 {
		attempt = 1
	}
	d := base
	for i := 1; i < attempt && d < limit; i++ {
		d *= 2
	}
	if d > limit {
		d = limit
	}
	half := d / 2
	return half + time.Duration(rand.Int64N(int64(d-half)+1))
}

// workerErrorClass maps an error to a fixed token. Stored and listed error
// information is always one of these tokens, never error text, which can carry
// addresses, provider bodies or identifiers of other tenants.
func workerErrorClass(e error, fallback string) string {
	switch {
	case errors.Is(e, context.DeadlineExceeded):
		return "timeout"
	case errors.Is(e, context.Canceled):
		return "canceled"
	case errors.Is(e, gorm.ErrRecordNotFound):
		return "missing"
	default:
		return fallback
	}
}

// workerFinishContext keeps bookkeeping alive during shutdown: an outcome that
// is already known (a provider accepted a send) is recorded even after the
// worker context is cancelled, within a short bound.
func workerFinishContext(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.WithoutCancel(ctx), workerFinishTimeout)
}

// jobFailureFilter is part of a job's candidate SQL, so items that are backing
// off or dead-lettered are filtered before the batch limit applies and can
// never fill a batch (T014.02).
func jobFailureFilter(job, table string, now time.Time) (string, []any) {
	return "NOT EXISTS (SELECT 1 FROM communication_job_failures f WHERE f.job=? AND f.item_id=" + table + ".id AND (f.dead_lettered_at IS NOT NULL OR f.retry_at>?))", []any{job, now}
}

// recordJobFailure counts one failed attempt for an item and schedules its
// retry, or dead-letters it once communicationJobMaxAttempts is reached.
func (s *Server) recordJobFailure(ctx context.Context, job, itemID, companyID string, failure error, now time.Time) error {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	class := workerErrorClass(failure, "failed")
	return s.db.WithContext(finish).Transaction(func(tx *gorm.DB) error {
		var row CommunicationJobFailure
		e := lockCommunicationRow(tx, "UPDATE").First(&row, "job=? AND item_id=?", job, itemID).Error
		if e != nil && e != gorm.ErrRecordNotFound {
			return e
		}
		row.Job, row.ItemID, row.CompanyID, row.LastError = job, itemID, companyID, class
		row.Attempts++
		row.RetryAt = now.Add(workerRetryDelay(row.Attempts, 5*time.Second, 10*time.Minute))
		if row.Attempts >= communicationJobMaxAttempts {
			at := now
			row.DeadLetteredAt = &at
			slog.Warn("communication job item dead-lettered", "job", job, "item", itemID, "attempts", row.Attempts, "class", class)
		}
		return tx.Clauses(clause.OnConflict{UpdateAll: true}).Create(&row).Error
	})
}

// clearJobFailure forgets the retry state of an item that succeeded.
func (s *Server) clearJobFailure(ctx context.Context, job, itemID string) error {
	finish, cancel := workerFinishContext(ctx)
	defer cancel()
	return s.db.WithContext(finish).Where("job=? AND item_id=? AND dead_lettered_at IS NULL", job, itemID).Delete(&CommunicationJobFailure{}).Error
}

// workerJob is one independently scheduled background job. Each job has its
// own goroutine, interval and run budget, so a slow or stuck job (for example
// a provider that hangs) never delays another job (T014.01).
type workerJob struct {
	name   string
	every  time.Duration
	budget time.Duration
	run    func(context.Context) error
}

// runWorkerJobs runs every job on its own schedule until ctx ends, then waits
// for runs in progress. A run observes ctx and releases unprocessed claims.
func runWorkerJobs(ctx context.Context, jobs []workerJob) {
	var wg sync.WaitGroup
	for _, job := range jobs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			job.loop(ctx)
		}()
	}
	wg.Wait()
}

func (job workerJob) loop(ctx context.Context) {
	timer := time.NewTimer(job.every)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		job.once(ctx)
		timer.Reset(job.every)
	}
}

func (job workerJob) once(ctx context.Context) {
	bounded, cancel := context.WithTimeout(ctx, job.budget)
	defer cancel()
	defer func() {
		// A panicking item must not stop this job or the process. Its lease
		// expires and the attempt counted at claim time moves it toward the
		// dead-letter state. The panic value is not logged: it can carry data.
		if recover() != nil {
			slog.Error(job.name + " worker run panicked")
		}
	}()
	if e := job.run(bounded); e != nil && ctx.Err() == nil {
		slog.Error(job.name+" unavailable", "class", workerErrorClass(e, "failed"))
	}
}

// workerBacklog is one queue's lag: items waiting, age of the oldest waiting
// item (0 when unknown) and dead-lettered items.
type workerBacklog struct {
	Queue                string
	Pending              int64
	OldestPendingSeconds float64
	DeadLettered         int64
	Overdue              int64
}

// communicationBacklog measures queue depth and lag. There is no metrics
// exporter in this process, so the worker logs it once a minute.
func (s *Server) communicationBacklog(ctx context.Context, now time.Time) ([]workerBacklog, error) {
	db := s.db.WithContext(ctx)
	out := []workerBacklog{}
	age := func(createdAt string) float64 {
		at, e := time.Parse(time.RFC3339Nano, createdAt)
		if e != nil || createdAt == "" {
			return 0
		}
		return max(0, now.Sub(at).Seconds())
	}
	var b workerBacklog
	var oldest struct{ CreatedAt string }
	b = workerBacklog{Queue: "communication_outbox"}
	if e := db.Model(&CommunicationOutbox{}).Where("delivered=? AND dead_lettered_at IS NULL", false).Count(&b.Pending).Error; e != nil {
		return nil, e
	}
	if e := db.Model(&CommunicationOutbox{}).Where("dead_lettered_at IS NOT NULL").Count(&b.DeadLettered).Error; e != nil {
		return nil, e
	}
	if b.Pending > 0 {
		if e := db.Table("communication_outboxes o").Select("ev.created_at").Joins("JOIN communication_events ev ON ev.id=o.event_id").Where("o.delivered=? AND o.dead_lettered_at IS NULL", false).Order("ev.created_at").Limit(1).Scan(&oldest).Error; e != nil {
			return nil, e
		}
		b.OldestPendingSeconds = age(oldest.CreatedAt)
	}
	out = append(out, b)
	b, oldest.CreatedAt = workerBacklog{Queue: "communication_push"}, ""
	if e := db.Model(&CommunicationPush{}).Where("done=? AND dead_lettered_at IS NULL", false).Count(&b.Pending).Error; e != nil {
		return nil, e
	}
	if e := db.Model(&CommunicationPush{}).Where("dead_lettered_at IS NOT NULL").Count(&b.DeadLettered).Error; e != nil {
		return nil, e
	}
	if b.Pending > 0 {
		if e := db.Table("communication_pushes p").Select("ev.created_at").Joins("JOIN communication_events ev ON ev.id=p.event_id").Where("p.done=? AND p.dead_lettered_at IS NULL", false).Order("ev.created_at").Limit(1).Scan(&oldest).Error; e != nil {
			return nil, e
		}
		b.OldestPendingSeconds = age(oldest.CreatedAt)
	}
	out = append(out, b)
	b = workerBacklog{Queue: "email_outbox"}
	pendingEmail := db.Model(&EmailOutbox{}).Where("sent_at IS NULL AND dead_lettered_at IS NULL AND expires_at>?", now)
	if e := pendingEmail.Count(&b.Pending).Error; e != nil {
		return nil, e
	}
	if e := db.Model(&EmailOutbox{}).Where("dead_lettered_at IS NOT NULL").Count(&b.DeadLettered).Error; e != nil {
		return nil, e
	}
	if b.Pending > 0 {
		var first EmailOutbox
		if e := db.Select("id", "created_at").Where("sent_at IS NULL AND dead_lettered_at IS NULL AND expires_at>?", now).Order("created_at").Take(&first).Error; e != nil && e != gorm.ErrRecordNotFound {
			return nil, e
		}
		if !first.CreatedAt.IsZero() {
			b.OldestPendingSeconds = max(0, now.Sub(first.CreatedAt).Seconds())
		}
	}
	out = append(out, b)
	b = workerBacklog{Queue: "call_jobs"}
	if e := db.Model(&CommunicationCallJob{}).Where("done=? AND dead_lettered_at IS NULL", false).Count(&b.Pending).Error; e != nil {
		return nil, e
	}
	if e := db.Model(&CommunicationCallJob{}).Where("dead_lettered_at IS NOT NULL").Count(&b.DeadLettered).Error; e != nil {
		return nil, e
	}
	if e := db.Model(&CommunicationCallJob{}).Where("done=? AND dead_lettered_at IS NULL AND attempts>=?", false, communicationCallJobOverdueAttempts).Count(&b.Overdue).Error; e != nil {
		return nil, e
	}
	out = append(out, b)
	// T027: scheduled messages that are due and not yet posted.
	b = workerBacklog{Queue: "scheduled_messages"}
	due := db.Model(&ConnectScheduledMessage{}).Where("status=? AND send_at<=?", scheduleScheduled, now)
	if e := due.Count(&b.Pending).Error; e != nil {
		return nil, e
	}
	if e := db.Model(&ConnectScheduledMessage{}).Where("dead_lettered_at IS NOT NULL").Count(&b.DeadLettered).Error; e != nil {
		return nil, e
	}
	if b.Pending > 0 {
		var first ConnectScheduledMessage
		if e := db.Select("id", "send_at").Where("status=? AND send_at<=?", scheduleScheduled, now).Order("send_at").Take(&first).Error; e != nil && e != gorm.ErrRecordNotFound {
			return nil, e
		}
		if !first.SendAt.IsZero() {
			b.OldestPendingSeconds = max(0, now.Sub(first.SendAt).Seconds())
		}
	}
	out = append(out, b)
	for _, job := range s.failureJobs() {
		b = workerBacklog{Queue: job}
		if e := db.Model(&CommunicationJobFailure{}).Where("job=? AND dead_lettered_at IS NULL", job).Count(&b.Pending).Error; e != nil {
			return nil, e
		}
		if e := db.Model(&CommunicationJobFailure{}).Where("job=? AND dead_lettered_at IS NOT NULL", job).Count(&b.DeadLettered).Error; e != nil {
			return nil, e
		}
		out = append(out, b)
	}
	return out, nil
}

// failureJobs lists the jobs that record failures per item, including one
// per retention content type (T051).
func (s *Server) failureJobs() []string {
	jobs := []string{jobMissedCalls, jobCallOccupancy, jobMediaCleanup, jobParticipantExpiry}
	for _, src := range s.retentionSources() {
		jobs = append(jobs, src.job())
	}
	return jobs
}

func (s *Server) logCommunicationBacklog(ctx context.Context) error {
	s.logRealtimeStats()
	rows, e := s.communicationBacklog(ctx, time.Now().UTC())
	if e != nil {
		return e
	}
	for _, b := range rows {
		if b.Pending == 0 && b.DeadLettered == 0 {
			continue
		}
		if b.Overdue > 0 {
			slog.Error("communication worker backlog", "queue", b.Queue, "pending", b.Pending, "oldestPendingSeconds", int64(b.OldestPendingSeconds), "deadLettered", b.DeadLettered, "overdue", b.Overdue)
			continue
		}
		slog.Info("communication worker backlog", "queue", b.Queue, "pending", b.Pending, "oldestPendingSeconds", int64(b.OldestPendingSeconds), "deadLettered", b.DeadLettered)
	}
	return nil
}

// deadLetterView is one dead-lettered (or, for call provider jobs, overdue)
// item. It carries identifiers, counts and a fixed error class only: no
// message, email or provider content.
type deadLetterView struct {
	Queue          string     `json:"queue"`
	ID             string     `json:"id"`
	DeviceID       string     `json:"deviceId,omitempty"`
	Operation      string     `json:"operation,omitempty"`
	CompanyID      string     `json:"companyId,omitempty"`
	Attempts       int        `json:"attempts"`
	ErrorClass     string     `json:"errorClass"`
	DeadLetteredAt *time.Time `json:"deadLetteredAt,omitempty"`
	Overdue        bool       `json:"overdue,omitempty"`
}

// call_jobs_overdue lists call provider jobs that still retry past the
// overdue threshold; they are never dead-lettered.
var deadLetterQueues = []string{"communication_outbox", "communication_push", "email_outbox", "call_jobs", "call_jobs_overdue", "scheduled_messages", jobMissedCalls, jobCallOccupancy, jobMediaCleanup, jobParticipantExpiry}

// keysetAfter builds "(c1 > ?) OR (c1 = ? AND c2 > ?) ..." for keyset paging.
func keysetAfter(cols, after []string) (string, []any) {
	parts, args := []string{}, []any{}
	for i := range cols {
		conds := []string{}
		for j := 0; j < i; j++ {
			conds = append(conds, cols[j]+" = ?")
			args = append(args, after[j])
		}
		conds = append(conds, cols[i]+" > ?")
		args = append(args, after[i])
		parts = append(parts, "("+strings.Join(conds, " AND ")+")")
	}
	return "(" + strings.Join(parts, " OR ") + ")", args
}

// pageDeadLetters reads one page of a queue ordered by its key columns. next
// is the key of the last item when more rows follow.
func pageDeadLetters[T any](scope *gorm.DB, cols, after []string, limit int, view func(T) (deadLetterView, []string)) ([]deadLetterView, []string, error) {
	q := scope
	if len(after) > 0 {
		where, args := keysetAfter(cols, after)
		q = q.Where(where, args...)
	}
	var rows []T
	if e := q.Order(strings.Join(cols, ",")).Limit(limit + 1).Find(&rows).Error; e != nil {
		return nil, nil, e
	}
	items := []deadLetterView{}
	var last []string
	for i, row := range rows {
		if i == limit {
			return items, last, nil
		}
		item, key := view(row)
		items, last = append(items, item), key
	}
	return items, nil, nil
}

func encodeDeadLetterCursor(key []string) string {
	if key == nil {
		return ""
	}
	raw, _ := json.Marshal(key)
	return base64.RawURLEncoding.EncodeToString(raw)
}

func decodeDeadLetterCursor(cursor string, n int) ([]string, error) {
	raw, e := base64.RawURLEncoding.DecodeString(cursor)
	var key []string
	if e != nil || json.Unmarshal(raw, &key) != nil || len(key) != n {
		return nil, invalid("cursor is not valid for this queue")
	}
	return key, nil
}

// listWorkerDeadLetters (GET /api/platform/worker-dead-letters) lets the
// platform operator inspect dead-lettered work, and overdue call provider
// jobs, across tenants. It is limited to platform administrators and shows
// identifiers only (T014.03). With ?queue= it pages that queue with an opaque
// ?cursor= (response nextCursor); without it, it returns the first page of
// every queue and a cursor per queue that has more.
func (s *Server) listWorkerDeadLetters(w http.ResponseWriter, r *http.Request) error {
	w.Header().Set("Cache-Control", "no-store")
	u, _, e := s.authenticate(r)
	if e != nil {
		return e
	}
	if !u.IsPlatformAdmin {
		return denied()
	}
	query := r.URL.Query()
	queue, cursor := query.Get("queue"), query.Get("cursor")
	if queue != "" && !in(queue, deadLetterQueues...) {
		return invalid("Choose a known worker queue.")
	}
	if cursor != "" && queue == "" {
		return invalid("A cursor needs its queue.")
	}
	limit := 100
	if raw := query.Get("limit"); raw != "" {
		n, e := strconv.Atoi(raw)
		if e != nil || n < 1 || n > 500 {
			return invalid("limit must be between 1 and 500")
		}
		limit = n
	}
	db := s.db.WithContext(r.Context())
	at := func(t *time.Time) *time.Time {
		if t == nil {
			return nil
		}
		v := t.UTC()
		return &v
	}
	type source struct {
		cols []string
		page func(after []string) ([]deadLetterView, []string, error)
	}
	callJobView := func(name string, overdue bool) func(CommunicationCallJob) (deadLetterView, []string) {
		return func(row CommunicationCallJob) (deadLetterView, []string) {
			return deadLetterView{Queue: name, ID: row.CallID, Operation: row.Operation, CompanyID: row.CompanyID, Attempts: row.Attempts, ErrorClass: row.LastError, DeadLetteredAt: at(row.DeadLetteredAt), Overdue: overdue}, []string{row.CallID, row.Operation, row.Identity}
		}
	}
	callCols := []string{"call_id", "operation", "identity"}
	sources := map[string]source{
		"communication_outbox": {[]string{"event_id"}, func(after []string) ([]deadLetterView, []string, error) {
			return pageDeadLetters(db.Model(&CommunicationOutbox{}).Where("dead_lettered_at IS NOT NULL"), []string{"event_id"}, after, limit, func(row CommunicationOutbox) (deadLetterView, []string) {
				return deadLetterView{Queue: "communication_outbox", ID: row.EventID, CompanyID: row.CompanyID, Attempts: row.Attempts, ErrorClass: row.LastError, DeadLetteredAt: at(row.DeadLetteredAt)}, []string{row.EventID}
			})
		}},
		"communication_push": {[]string{"event_id", "device_id"}, func(after []string) ([]deadLetterView, []string, error) {
			return pageDeadLetters(db.Model(&CommunicationPush{}).Where("dead_lettered_at IS NOT NULL"), []string{"event_id", "device_id"}, after, limit, func(row CommunicationPush) (deadLetterView, []string) {
				return deadLetterView{Queue: "communication_push", ID: row.EventID, DeviceID: row.DeviceID, CompanyID: row.CompanyID, Attempts: row.Attempts, ErrorClass: row.LastError, DeadLetteredAt: at(row.DeadLetteredAt)}, []string{row.EventID, row.DeviceID}
			})
		}},
		"email_outbox": {[]string{"id"}, func(after []string) ([]deadLetterView, []string, error) {
			return pageDeadLetters(db.Model(&EmailOutbox{}).Select("id", "attempts", "dead_lettered_at").Where("dead_lettered_at IS NOT NULL"), []string{"id"}, after, limit, func(row EmailOutbox) (deadLetterView, []string) {
				return deadLetterView{Queue: "email_outbox", ID: row.ID, Attempts: row.Attempts, ErrorClass: "delivery", DeadLetteredAt: at(row.DeadLetteredAt)}, []string{row.ID}
			})
		}},
		"call_jobs": {callCols, func(after []string) ([]deadLetterView, []string, error) {
			return pageDeadLetters(db.Model(&CommunicationCallJob{}).Where("dead_lettered_at IS NOT NULL"), callCols, after, limit, callJobView("call_jobs", false))
		}},
		"scheduled_messages": {[]string{"id"}, func(after []string) ([]deadLetterView, []string, error) {
			return pageDeadLetters(db.Model(&ConnectScheduledMessage{}).Select("id", "company_id", "attempts", "last_error", "dead_lettered_at").Where("dead_lettered_at IS NOT NULL"), []string{"id"}, after, limit, func(row ConnectScheduledMessage) (deadLetterView, []string) {
				return deadLetterView{Queue: "scheduled_messages", ID: row.ID, CompanyID: row.CompanyID, Attempts: row.Attempts, ErrorClass: row.LastError, DeadLetteredAt: at(row.DeadLetteredAt)}, []string{row.ID}
			})
		}},
		"call_jobs_overdue": {callCols, func(after []string) ([]deadLetterView, []string, error) {
			return pageDeadLetters(db.Model(&CommunicationCallJob{}).Where("done=? AND dead_lettered_at IS NULL AND attempts>=?", false, communicationCallJobOverdueAttempts), callCols, after, limit, callJobView("call_jobs_overdue", true))
		}},
	}
	for _, job := range s.failureJobs() {
		sources[job] = source{[]string{"item_id"}, func(after []string) ([]deadLetterView, []string, error) {
			return pageDeadLetters(db.Model(&CommunicationJobFailure{}).Where("job=? AND dead_lettered_at IS NOT NULL", job), []string{"item_id"}, after, limit, func(row CommunicationJobFailure) (deadLetterView, []string) {
				return deadLetterView{Queue: job, ID: row.ItemID, CompanyID: row.CompanyID, Attempts: row.Attempts, ErrorClass: row.LastError, DeadLetteredAt: at(row.DeadLetteredAt)}, []string{row.ItemID}
			})
		}}
	}
	items := []deadLetterView{}
	cursors := map[string]string{}
	for _, name := range deadLetterQueues {
		if queue != "" && name != queue {
			continue
		}
		var after []string
		if cursor != "" {
			if after, e = decodeDeadLetterCursor(cursor, len(sources[name].cols)); e != nil {
				return e
			}
		}
		page, next, e := sources[name].page(after)
		if e != nil {
			return e
		}
		items = append(items, page...)
		if next != nil {
			cursors[name] = encodeDeadLetterCursor(next)
		}
	}
	backlog, e := s.communicationBacklog(r.Context(), time.Now().UTC())
	if e != nil {
		return e
	}
	counts := map[string]int64{}
	for _, b := range backlog {
		counts[b.Queue] = b.DeadLettered
		if b.Queue == "call_jobs" {
			counts["call_jobs_overdue"] = b.Overdue
		}
	}
	if queue != "" {
		return respond(w, 200, map[string]any{"items": items, "nextCursor": cursors[queue], "counts": map[string]int64{queue: counts[queue]}})
	}
	return respond(w, 200, map[string]any{"items": items, "cursors": cursors, "counts": counts})
}
