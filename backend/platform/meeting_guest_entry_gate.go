package platform

import (
	"net/http"
	"strconv"
	"sync"
	"time"
)

// Leave room for one large arrival burst under the HTTP server's 60-second
// write deadline. No request holds a database connection while queued.
const guestEntryWait = 30 * time.Second

// Leave one worker-width of the existing global backlog available to other
// offices, without shrinking a single valid 499-guest arrival burst.
const guestAddressBacklog = callCapacityMax

type guestAddressQueue struct {
	mu      sync.Mutex
	pending map[string]int
}

func (q *guestAddressQueue) claim(address string) bool {
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.pending[address] >= guestAddressBacklog {
		return false
	}
	if q.pending == nil {
		q.pending = make(map[string]int)
	}
	q.pending[address]++
	return true
}

func (q *guestAddressQueue) release(address string) {
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.pending[address] == 1 {
		delete(q.pending, address)
	} else {
		q.pending[address]--
	}
}

// Admission joins the bounded queue before it opens a database transaction or
// reserves a failed-attempt slot. This keeps one office burst from using the
// database pool or prematurely spending the office's failure budget.
func (s *Server) enterGuestEntry(w http.ResponseWriter, r *http.Request, address string) (func(), error) {
	busy := func() (func(), error) {
		w.Header().Set("Retry-After", "1")
		return nil, &apiError{503, "guest_entry_busy", "Many people are trying to enter. Try again in a moment.", nil}
	}
	if err := r.Context().Err(); err != nil {
		return nil, err
	}
	start := time.Now()
	depth := len(s.guestEntryQueue)
	defer func() { noteGuestQueue(r.Context(), time.Since(start), depth) }()
	if !s.guestEntryByAddress.claim(address) {
		return busy()
	}
	select {
	case s.guestEntryQueue <- struct{}{}:
		depth = len(s.guestEntryQueue)
	default:
		s.guestEntryByAddress.release(address)
		return busy()
	}
	leaveQueue := func() {
		<-s.guestEntryQueue
		s.guestEntryByAddress.release(address)
	}
	release, ok := s.guestEntryGate.enter(r.Context(), address, guestEntryWait)
	if !ok {
		leaveQueue()
		if err := r.Context().Err(); err != nil {
			return nil, err
		}
		return busy()
	}
	if err := r.Context().Err(); err != nil {
		release()
		leaveQueue()
		return nil, err
	}
	return func() {
		release()
		leaveQueue()
	}, nil
}

func guestAttemptLimited(w http.ResponseWriter, limiter *attemptLimiter, key string) error {
	limiter.mu.Lock()
	remaining := time.Until(limiter.entries[key].Until)
	limiter.mu.Unlock()
	return guestRateLimitResponse(w, remaining)
}

func guestRateLimitResponse(w http.ResponseWriter, remaining time.Duration) error {
	seconds := max(1, int((remaining+time.Second-1)/time.Second))
	w.Header().Set("Retry-After", strconv.Itoa(seconds))
	return &apiError{429, "too_many_attempts", "Too many attempts. Wait a moment before trying again.", nil}
}
