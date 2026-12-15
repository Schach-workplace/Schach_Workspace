package platform

import (
	"context"
	"errors"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"strconv"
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
// endpoint. Call jobs carry provider cleanup (participant removal after a
// revocation), so they keep retrying for hours before giving up.
const (
	communicationOutboxMaxAttempts  = 8
	communicationCallJobMaxAttempts = 20
	communicationJobMaxAttempts     = 10
)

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
	out = append(out, b)
	for _, job := range []string{jobMissedCalls, jobCallOccupancy, jobMediaCleanup} {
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

func (s *Server) logCommunicationBacklog(ctx context.Context) error {
	rows, e := s.communicationBacklog(ctx, time.Now().UTC())
	if e != nil {
		return e
	}
	for _, b := range rows {
		if b.Pending == 0 && b.DeadLettered == 0 {
			continue
		}
		slog.Info("communication worker backlog", "queue", b.Queue, "pending", b.Pending, "oldestPendingSeconds", int64(b.OldestPendingSeconds), "deadLettered", b.DeadLettered)
	}
	return nil
}

// deadLetterView is one dead-lettered item. It carries identifiers, counts and
// a fixed error class only: no message, email or provider content.
type deadLetterView struct {
	Queue          string    `json:"queue"`
	ID             string    `json:"id"`
	DeviceID       string    `json:"deviceId,omitempty"`
	Operation      string    `json:"operation,omitempty"`
	CompanyID      string    `json:"companyId,omitempty"`
	Attempts       int       `json:"attempts"`
	ErrorClass     string    `json:"errorClass"`
	DeadLetteredAt time.Time `json:"deadLetteredAt"`
}

var deadLetterQueues = []string{"communication_outbox", "communication_push", "email_outbox", "call_jobs", jobMissedCalls, jobCallOccupancy, jobMediaCleanup}

// listWorkerDeadLetters (GET /api/platform/worker-dead-letters) lets the
// platform operator inspect dead-lettered work across tenants. It is limited
// to platform administrators and shows identifiers only (T014.03).
func (s *Server) listWorkerDeadLetters(w http.ResponseWriter, r *http.Request) error {
	w.Header().Set("Cache-Control", "no-store")
	u, _, e := s.authenticate(r)
	if e != nil {
		return e
	}
	if !u.IsPlatformAdmin {
		return denied()
	}
	queue := r.URL.Query().Get("queue")
	if queue != "" && !in(queue, deadLetterQueues...) {
		return invalid("Choose a known worker queue.")
	}
	limit := 100
	if raw := r.URL.Query().Get("limit"); raw != "" {
		n, e := strconv.Atoi(raw)
		if e != nil || n < 1 || n > 500 {
			return invalid("limit must be between 1 and 500")
		}
		limit = n
	}
	db := s.db.WithContext(r.Context())
	items := []deadLetterView{}
	counts := map[string]int64{}
	want := func(name string) bool { return queue == "" || queue == name }
	if want("communication_outbox") {
		var rows []CommunicationOutbox
		if e := db.Where("dead_lettered_at IS NOT NULL").Order("dead_lettered_at DESC,event_id").Limit(limit).Find(&rows).Error; e != nil {
			return e
		}
		for _, row := range rows {
			items = append(items, deadLetterView{Queue: "communication_outbox", ID: row.EventID, CompanyID: row.CompanyID, Attempts: row.Attempts, ErrorClass: row.LastError, DeadLetteredAt: row.DeadLetteredAt.UTC()})
		}
	}
	if want("communication_push") {
		var rows []CommunicationPush
		if e := db.Where("dead_lettered_at IS NOT NULL").Order("dead_lettered_at DESC,event_id,device_id").Limit(limit).Find(&rows).Error; e != nil {
			return e
		}
		for _, row := range rows {
			items = append(items, deadLetterView{Queue: "communication_push", ID: row.EventID, DeviceID: row.DeviceID, CompanyID: row.CompanyID, Attempts: row.Attempts, ErrorClass: row.LastError, DeadLetteredAt: row.DeadLetteredAt.UTC()})
		}
	}
	if want("email_outbox") {
		var rows []EmailOutbox
		if e := db.Select("id", "attempts", "dead_lettered_at").Where("dead_lettered_at IS NOT NULL").Order("dead_lettered_at DESC,id").Limit(limit).Find(&rows).Error; e != nil {
			return e
		}
		for _, row := range rows {
			items = append(items, deadLetterView{Queue: "email_outbox", ID: row.ID, Attempts: row.Attempts, ErrorClass: "delivery", DeadLetteredAt: row.DeadLetteredAt.UTC()})
		}
	}
	if want("call_jobs") {
		var rows []CommunicationCallJob
		if e := db.Where("dead_lettered_at IS NOT NULL").Order("dead_lettered_at DESC,call_id,operation").Limit(limit).Find(&rows).Error; e != nil {
			return e
		}
		for _, row := range rows {
			items = append(items, deadLetterView{Queue: "call_jobs", ID: row.CallID, Operation: row.Operation, CompanyID: row.CompanyID, Attempts: row.Attempts, ErrorClass: row.LastError, DeadLetteredAt: row.DeadLetteredAt.UTC()})
		}
	}
	for _, job := range []string{jobMissedCalls, jobCallOccupancy, jobMediaCleanup} {
		if !want(job) {
			continue
		}
		var rows []CommunicationJobFailure
		if e := db.Where("job=? AND dead_lettered_at IS NOT NULL", job).Order("dead_lettered_at DESC,item_id").Limit(limit).Find(&rows).Error; e != nil {
			return e
		}
		for _, row := range rows {
			items = append(items, deadLetterView{Queue: job, ID: row.ItemID, CompanyID: row.CompanyID, Attempts: row.Attempts, ErrorClass: row.LastError, DeadLetteredAt: row.DeadLetteredAt.UTC()})
		}
	}
	backlog, e := s.communicationBacklog(r.Context(), time.Now().UTC())
	if e != nil {
		return e
	}
	for _, b := range backlog {
		if want(b.Queue) {
			counts[b.Queue] = b.DeadLettered
		}
	}
	return respond(w, 200, map[string]any{"items": items, "counts": counts})
}
