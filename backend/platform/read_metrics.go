package platform

import (
	"bufio"
	"context"
	"database/sql"
	"net"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// RequestMetric contains route templates only. Never add URL, IDs, SQL, text or
// error messages here: sinks may persist these low-cardinality measurements.
type RequestMetric struct {
	Endpoint             string
	Status               int
	ErrorCode            string
	Bytes                int64
	Duration             time.Duration
	QueryRows            int64
	Queries              int
	QueryDuration        time.Duration
	GuestQueueWait       time.Duration
	GuestQueueDepth      int
	GuestTransaction     time.Duration
	GuestLockAcquisition time.Duration
}
type queryMeasurement struct {
	mu                   sync.Mutex
	rows                 int64
	count                int
	duration             time.Duration
	guestQueueWait       time.Duration
	guestQueueDepth      int
	guestTransaction     time.Duration
	guestLockAcquisition time.Duration
}
type measurementKey struct{}

func noteGuestQueue(ctx context.Context, wait time.Duration, depth int) {
	if m, ok := ctx.Value(measurementKey{}).(*queryMeasurement); ok {
		m.mu.Lock()
		m.guestQueueWait = wait
		m.guestQueueDepth = depth
		m.mu.Unlock()
	}
}

func noteGuestLockAcquisition(ctx context.Context, elapsed time.Duration) {
	if m, ok := ctx.Value(measurementKey{}).(*queryMeasurement); ok {
		m.mu.Lock()
		m.guestLockAcquisition += elapsed
		m.mu.Unlock()
	}
}

func (s *Server) guestTransaction(ctx context.Context, fn func(*gorm.DB) error, options ...*sql.TxOptions) error {
	start := time.Now()
	err := s.db.WithContext(ctx).Transaction(fn, options...)
	if m, ok := ctx.Value(measurementKey{}).(*queryMeasurement); ok {
		m.mu.Lock()
		m.guestTransaction += time.Since(start)
		m.mu.Unlock()
	}
	return err
}

// statusClientClosedRequest is recorded (never sent) for a request whose
// client went away before the answer.
const statusClientClosedRequest = 499

// requestCaller is who authenticate resolved for the request (T056). It is
// used in this process only and is not part of RequestMetric.
// A meeting guest route has no company in its path: the guest's company is
// noted with the guest (integration T056, so guest joins count for the
// release guard).
type requestCaller struct{ id, company atomic.Value }
type requestCallerKey struct{}

func (c *requestCaller) user() string { id, _ := c.id.Load().(string); return id }

// companyOr is the path's company, else the one noted for a guest.
func (c *requestCaller) companyOr(path string) string {
	if path != "" {
		return path
	}
	id, _ := c.company.Load().(string)
	return id
}
func noteRequestUser(ctx context.Context, id string) {
	if c, ok := ctx.Value(requestCallerKey{}).(*requestCaller); ok {
		c.id.Store(id)
	}
}

// noteRequestGuest records a meeting guest (never a member id) and its company.
func noteRequestGuest(ctx context.Context, company, guest string) {
	if c, ok := ctx.Value(requestCallerKey{}).(*requestCaller); ok {
		c.id.Store("guest:" + guest)
		c.company.Store(company)
	}
}

type measuredLogger struct{}

func (measuredLogger) LogMode(logger.LogLevel) logger.Interface { return measuredLogger{} }
func (measuredLogger) Info(context.Context, string, ...any)     {}
func (measuredLogger) Warn(context.Context, string, ...any)     {}
func (measuredLogger) Error(context.Context, string, ...any)    {}
func (measuredLogger) Trace(ctx context.Context, begin time.Time, result func() (string, int64), _ error) {
	if m, ok := ctx.Value(measurementKey{}).(*queryMeasurement); ok {
		m.mu.Lock()
		_, rows := result()
		if rows > 0 {
			m.rows += rows
		}
		m.count++
		m.duration += time.Since(begin)
		m.mu.Unlock()
	}
}

type measuredResponse struct {
	http.ResponseWriter
	status int
	bytes  int64
}

func (w *measuredResponse) WriteHeader(status int) {
	if w.status != 0 {
		return
	}
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}
func (w *measuredResponse) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.WriteHeader(200)
	}
	n, e := w.ResponseWriter.Write(b)
	w.bytes += int64(n)
	return n, e
}
func (w *measuredResponse) Unwrap() http.ResponseWriter { return w.ResponseWriter }
func (w *measuredResponse) Flush() {
	if w.status == 0 {
		w.WriteHeader(200)
	}
	_ = http.NewResponseController(w.ResponseWriter).Flush()
}
func (w *measuredResponse) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	c, b, e := http.NewResponseController(w.ResponseWriter).Hijack()
	if e == nil {
		w.status = 101
	}
	return c, b, e
}
