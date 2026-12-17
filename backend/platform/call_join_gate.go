package platform

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"time"
)

// Join gate (T043 review): how many room-locking call requests run at once.
//
// Joining a call, opening its transport and reporting on it each take the
// room row lock. Without a bound, everybody who joins one room at the same
// moment waits for that lock while holding a database connection, and one
// busy stage takes the whole pool (20) from every company. The gate makes
// them wait, or turns them away, before they open a transaction:
//
//   - at most callRoomSlots requests per room, and callTotalSlots over all
//     rooms (half of the pool), are inside their transaction;
//   - a stage join that finds no slot within stageJoinWait is answered
//     503 stage_busy with Retry-After; the clients retry with jitter;
//   - every other request waits up to callJoinWait, without a connection.
//
// The gate is per process. With several replicas each has its own pool and
// its own gate.
const (
	callRoomSlots  = 4
	callTotalSlots = 10

	stageJoinWait = 250 * time.Millisecond
	callJoinWait  = 15 * time.Second
)

// errCallRoomBusy ends a transport whose room stayed busy; the proxy answers 503.
var errCallRoomBusy = errors.New("call room busy")

type callJoinGate struct {
	mu    sync.Mutex
	rooms map[string]*callRoomGate
	total chan struct{}
}

type callRoomGate struct {
	slots chan struct{}
	users int
}

func newCallJoinGate() *callJoinGate {
	return &callJoinGate{rooms: map[string]*callRoomGate{}, total: make(chan struct{}, callTotalSlots)}
}

// enter takes a slot of the room, then one of the total. It reports false
// when none came free within wait or the request ended.
func (g *callJoinGate) enter(ctx context.Context, room string, wait time.Duration) (func(), bool) {
	g.mu.Lock()
	r := g.rooms[room]
	if r == nil {
		r = &callRoomGate{slots: make(chan struct{}, callRoomSlots)}
		g.rooms[room] = r
	}
	r.users++
	g.mu.Unlock()
	forget := func() {
		g.mu.Lock()
		defer g.mu.Unlock()
		if r.users--; r.users == 0 {
			delete(g.rooms, room)
		}
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()
	take := func(slots chan struct{}) bool {
		select {
		case slots <- struct{}{}:
			return true
		default:
		}
		select {
		case slots <- struct{}{}:
			return true
		case <-timer.C:
		case <-ctx.Done():
		}
		return false
	}
	if !take(r.slots) {
		forget()
		return nil, false
	}
	if !take(g.total) {
		<-r.slots
		forget()
		return nil, false
	}
	return func() {
		<-g.total
		<-r.slots
		forget()
	}, true
}

// enterCallRoom is the gate for one request. A stage join is turned away
// quickly; anything else waits.
func (s *Server) enterCallRoom(w http.ResponseWriter, r *http.Request, companyID, conversationID string, stageJoin bool) (func(), error) {
	wait := callJoinWait
	if stageJoin {
		wait = stageJoinWait
	}
	release, ok := s.callJoins.enter(r.Context(), companyID+"/"+conversationID, wait)
	if ok {
		return release, nil
	}
	w.Header().Set("Retry-After", "1")
	if stageJoin {
		return nil, &apiError{503, "stage_busy", "Many people are joining this stage. Try again in a moment.", nil}
	}
	return nil, &apiError{503, "call_busy", "This call is busy. Try again in a moment.", nil}
}
