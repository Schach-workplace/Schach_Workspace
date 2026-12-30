package platform

import (
	"context"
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

// Writers on one invitation must already serialize in SQL. Wait before
// taking a worker or connection. Other invitations can use the same office.
// Keys are invite digests only and disappear with the last waiter.
type guestLinkQueue struct {
	mu    sync.Mutex
	links map[string]*callRoomGate
}

func (q *guestLinkQueue) reserve(key string) (chan struct{}, func()) {
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.links == nil {
		q.links = make(map[string]*callRoomGate)
	}
	lane := q.links[key]
	if lane == nil {
		lane = &callRoomGate{slots: make(chan struct{}, 1)}
		q.links[key] = lane
	}
	if lane.users >= guestAddressBacklog {
		return nil, nil
	}
	lane.users++
	return lane.slots, func() {
		q.mu.Lock()
		defer q.mu.Unlock()
		lane.users--
		if lane.users == 0 {
			delete(q.links, key)
		}
	}
}

// Admission joins the bounded queue before it opens a database transaction or
// reserves a failed-attempt slot. This keeps one office burst from using the
// database pool or prematurely spending the office's failure budget.
func (s *Server) enterGuestEntry(w http.ResponseWriter, r *http.Request, address string) (func(), error) {
	return s.enterGuestRedemption(w, r, address, "")
}

func (s *Server) enterGuestRedemption(w http.ResponseWriter, r *http.Request, address, linkHash string) (func(), error) {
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
	var slot chan struct{}
	var forget func()
	if linkHash != "" {
		slot, forget = s.guestEntryByLink.reserve(linkHash)
		if slot == nil {
			s.guestEntryByAddress.release(address)
			return busy()
		}
	}
	leaveBacklog := func() {
		if forget != nil {
			forget()
		}
		s.guestEntryByAddress.release(address)
	}
	select {
	case s.guestEntryQueue <- struct{}{}:
		depth = len(s.guestEntryQueue)
	default:
		leaveBacklog()
		return busy()
	}
	ctx, cancel := context.WithTimeout(r.Context(), guestEntryWait)
	defer cancel()
	if slot != nil {
		select {
		case slot <- struct{}{}:
		case <-ctx.Done():
			<-s.guestEntryQueue
			leaveBacklog()
			if err := r.Context().Err(); err != nil {
				return nil, err
			}
			return busy()
		}
	}
	leaveQueue := func() {
		if slot != nil {
			<-slot
		}
		<-s.guestEntryQueue
		leaveBacklog()
	}
	release, ok := s.guestEntryGate.enter(ctx, address, guestEntryWait)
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
