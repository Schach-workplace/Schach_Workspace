package main

import (
	"context"
	"encoding/json"
	"fmt"
	"math/rand"
	"net/http"
	"os/exec"
	"runtime"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

// Counters is a small concurrent named-counter set.
type Counters struct {
	mu sync.Mutex
	m  map[string]int64
}

func NewCounters() *Counters { return &Counters{m: map[string]int64{}} }
func (c *Counters) Add(k string, n int64) {
	c.mu.Lock()
	c.m[k] += n
	c.mu.Unlock()
}
func (c *Counters) Max(k string, n int64) {
	c.mu.Lock()
	if n > c.m[k] {
		c.m[k] = n
	}
	c.mu.Unlock()
}
func (c *Counters) Snapshot() map[string]int64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := map[string]int64{}
	for k, v := range c.m {
		out[k] = v
	}
	return out
}

const (
	auditEvery   = 15 * time.Second // incremental audit interval
	auditSettle  = 15 * time.Second // an event is audited once this old
	seenRetain   = 90 * time.Second // per-socket duplicate-detection window
	bindWait     = 5 * time.Second
	catchupLimit = 30 * time.Second

	roomSendWorkers = 8 // parallel sends per room once calibrated
)

type boundRec struct{ t0, at time.Time } // t0: scheduled send instant; at: when bound

// ackRec is one acknowledged send, kept until REST confirms it exists.
type ackRec struct {
	seq      int64
	eventSeq int64 // 0 when unknown (the room was not calibrated)
	clientID string
	at       time.Time
	hinted   bool
	unknown  bool // sent while the room was recalibrating: hint matching unavailable
}

// roomState tracks the acknowledged events of one room. A send binds the first
// hint it causes to its own scheduled instant, so every receiving socket can
// measure latency on one clock. Sends in a room are serialized for that reason;
// rooms run in parallel. bound and acks are pruned by the incremental audit.
type roomState struct {
	id     string
	idx    int
	sendMu sync.Mutex
	bindCh chan struct{}

	mu          sync.Mutex
	inflight    time.Time
	inflightSet bool
	bound       map[int64]boundRec
	ackedMax    int64
	seq         int64
	acks        map[string]*ackRec // by message id
	dupFlag     map[string]bool    // clientMessageIds already reported as duplicated

	// Calibration. The first send of a room runs alone and binds its hint, which
	// teaches the constant offset between a message sequence (in the ack) and
	// its event sequence (in the hint). After that sends run in parallel and are
	// matched to hints by sequence, so a hot room is not capped at 1/RTT.
	calMu     sync.Mutex
	offset    int64
	offsetSet bool
	lastBound int64
	pending   map[int64]time.Time // event seq -> scheduled instant, ack seen before hint
	byEvent   map[int64]*ackRec   // event seq -> ack, to learn that a hint arrived
	early     map[int64]*earlyHints
	calCand   int64
	calCount  int                       // consecutive hinted calibration sends that agree on calCand
	ackedEv   map[int64]bool            // event seqs that have an ack (to spot orphan hints)
	vis       map[int64][]time.Duration // buffered visibility samples until the audit confirms the mapping
	tainted   map[int64]bool
	taintAll  bool // until calibration completes, buffered samples are untrusted
}

// earlyHints holds hint arrivals that came before their ack revealed the
// scheduled instant; they are timed when the ack arrives.
type earlyHints struct {
	first time.Time
	at    []time.Time
}

type sock struct {
	idx  int
	acct *Account

	mu         sync.Mutex
	ws         *websocket.Conn
	gen        int
	live       bool
	everUp     bool
	downAt     time.Time
	lastAtDown map[string]int64
	last       map[string]int64
	seen       map[string]map[int64]int64 // room -> event seq -> seen unix nanos
	refetched  map[string]bool            // since the last subscribe
	refetchAt  map[string]time.Time       // last refetch_required per room
	forced     bool
	dups       int64
	afterEnd   time.Time // first hint received after the outage ended
	reconnects int
}

type catchEvent struct{ at, downAt time.Time }

type fleet struct {
	cfg      Config
	cl       *Client
	accts    []*Account
	rooms    []*roomState
	roomByID map[string]*roomState
	socks    []*sock
	rec      map[string]*Recorder
	cnt      *Counters
	samples  []map[string]any
	sampleMu sync.Mutex

	outageEndNs atomic.Int64
	catchMu     sync.Mutex
	catchups    []catchEvent
	outage      struct {
		mu         sync.Mutex
		start, end time.Time
		observed   bool
	}
}

func newFleet(cfg Config, cl *Client, accts []*Account, roomIDs []string) *fleet {
	f := &fleet{cfg: cfg, cl: cl, accts: accts, roomByID: map[string]*roomState{}, cnt: NewCounters(),
		rec: map[string]*Recorder{"send_commit": NewRecorder(), "send_service": NewRecorder(), "send_queue_wait": NewRecorder(),
			"visibility":              NewRecorder(),
			"send_commit_calibration": NewRecorder(), "send_service_calibration": NewRecorder(), "send_queue_wait_calibration": NewRecorder(), "visibility_calibration": NewRecorder(), "ws_connect": NewRecorder(), "reconnect_catchup": NewRecorder()}}
	for i, id := range roomIDs {
		r := &roomState{id: id, idx: i, bindCh: make(chan struct{}, 1), bound: map[int64]boundRec{}, acks: map[string]*ackRec{}, dupFlag: map[string]bool{},
			pending: map[int64]time.Time{}, byEvent: map[int64]*ackRec{}, early: map[int64]*earlyHints{},
			ackedEv: map[int64]bool{}, vis: map[int64][]time.Duration{}, tainted: map[int64]bool{}}
		f.rooms = append(f.rooms, r)
		f.roomByID[id] = r
	}
	for i := 0; i < cfg.Sockets; i++ {
		f.socks = append(f.socks, &sock{idx: i, acct: accts[i%len(accts)], last: map[string]int64{}, lastAtDown: map[string]int64{},
			seen: map[string]map[int64]int64{}, refetched: map[string]bool{}, refetchAt: map[string]time.Time{}})
	}
	return f
}

func sleepCtx(ctx context.Context, d time.Duration) {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
	case <-t.C:
	}
}

// ---- sockets ----

func (f *fleet) runSock(ctx context.Context, s *sock) {
	for ctx.Err() == nil {
		err := f.connectOnce(ctx, s)
		if ctx.Err() != nil {
			return
		}
		s.mu.Lock()
		s.live = false
		if s.downAt.IsZero() {
			s.downAt = time.Now()
			for k, v := range s.last {
				s.lastAtDown[k] = v
			}
		}
		forced := s.forced
		s.forced = false
		s.mu.Unlock()
		if err != nil {
			f.cnt.Add("socket_errors", 1)
		}
		if !forced {
			sleepCtx(ctx, time.Duration(250+rand.Intn(750))*time.Millisecond)
		}
	}
}

func (f *fleet) connectOnce(parent context.Context, s *sock) error {
	ctx, ccancel := context.WithCancel(parent) // ends the heartbeat with the connection
	defer ccancel()
	dialStart := time.Now()
	hdr := map[string][]string{"Origin": {f.cl.Base}, "Cookie": {"schach_session=" + s.acct.Token}}
	dctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	ws, _, e := websocket.Dial(dctx, f.cl.wsURL(), &websocket.DialOptions{HTTPHeader: hdr})
	cancel()
	if e != nil {
		return e
	}
	ws.SetReadLimit(1 << 20)
	defer ws.CloseNow()
	s.mu.Lock()
	s.gen++
	gen := s.gen
	s.ws = ws
	s.refetched = map[string]bool{}
	resume := []map[string]any{}
	for r, v := range s.last {
		resume = append(resume, map[string]any{"id": r, "after": v})
	}
	s.mu.Unlock()
	sub := func(rooms []map[string]any, inbox bool) error {
		b, _ := json.Marshal(map[string]any{"type": "subscribe", "inbox": inbox, "rooms": rooms})
		wctx, c := context.WithTimeout(ctx, 10*time.Second)
		defer c()
		return ws.Write(wctx, websocket.MessageText, b)
	}
	heartbeat := 25 * time.Second
	subscribed := false
	for {
		_, b, e := ws.Read(ctx)
		if e != nil {
			return e
		}
		var fr struct {
			Type           string `json:"type"`
			ConversationID string `json:"conversationId"`
			EventSequence  int64  `json:"eventSequence"`
			HeartbeatMs    int    `json:"heartbeatMs"`
			Code           string `json:"code"`
		}
		if json.Unmarshal(b, &fr) != nil {
			continue
		}
		switch fr.Type {
		case "hello":
			if fr.HeartbeatMs > 0 {
				heartbeat = time.Duration(fr.HeartbeatMs) * time.Millisecond
			}
			go func() {
				t := time.NewTicker(heartbeat)
				defer t.Stop()
				for {
					select {
					case <-ctx.Done():
						return
					case <-t.C:
						wctx, c := context.WithTimeout(ctx, 5*time.Second)
						err := ws.Write(wctx, websocket.MessageText, []byte(`{"type":"ping"}`))
						c()
						if err != nil {
							return
						}
					}
				}
			}()
			// Rooms in chunks of 50; the first frame carries inbox:true.
			for i := 0; i == 0 || i < len(resume); i += 50 {
				end := min(i+50, len(resume))
				if e := sub(resume[i:end], i == 0); e != nil {
					return e
				}
			}
		case "ping":
			wctx, c := context.WithTimeout(ctx, 5*time.Second)
			_ = ws.Write(wctx, websocket.MessageText, []byte(`{"type":"pong"}`))
			c()
		case "subscribed":
			if !subscribed {
				subscribed = true
				go f.afterSubscribed(ctx, s, gen, dialStart)
			}
		case "ready":
			s.mu.Lock()
			if _, ok := s.last[fr.ConversationID]; !ok {
				s.last[fr.ConversationID] = fr.EventSequence
			}
			s.mu.Unlock()
		case "hint":
			f.onHint(s, fr.ConversationID, fr.EventSequence)
		case "refetch_required":
			now := time.Now()
			s.mu.Lock()
			if fr.ConversationID == "" {
				for _, r := range f.rooms {
					s.refetched[r.id], s.refetchAt[r.id] = true, now
				}
			} else {
				s.refetched[fr.ConversationID], s.refetchAt[fr.ConversationID] = true, now
			}
			s.mu.Unlock()
			f.cnt.Add("refetch_required", 1)
		case "revoked":
			f.cnt.Add("revoked_frames", 1)
		case "error":
			f.cnt.Add("error_frames", 1)
			f.cnt.Add("error_frame_"+fr.Code, 1)
		}
	}
}

// afterSubscribed marks the socket live, or measures catch-up after a reconnect.
func (f *fleet) afterSubscribed(ctx context.Context, s *sock, gen int, dialStart time.Time) {
	s.mu.Lock()
	downAt, first := s.downAt, !s.everUp
	s.mu.Unlock()
	if first {
		f.rec["ws_connect"].Observe(time.Since(dialStart))
		s.mu.Lock()
		s.everUp, s.live = true, true
		s.mu.Unlock()
		return
	}
	targets := map[string]int64{}
	for _, r := range f.rooms {
		r.mu.Lock()
		targets[r.id] = r.ackedMax
		r.mu.Unlock()
	}
	deadline := time.Now().Add(catchupLimit)
	for time.Now().Before(deadline) && ctx.Err() == nil {
		s.mu.Lock()
		if s.gen != gen {
			s.mu.Unlock()
			return
		}
		ok := true
		for id, t := range targets {
			if s.last[id] < t && !s.refetched[id] {
				ok = false
				break
			}
		}
		if ok {
			lad := s.lastAtDown
			s.reconnects++
			s.downAt, s.live = time.Time{}, true
			s.lastAtDown = map[string]int64{}
			s.mu.Unlock()
			now := time.Now()
			f.rec["reconnect_catchup"].Observe(now.Sub(downAt))
			f.catchMu.Lock()
			f.catchups = append(f.catchups, catchEvent{at: now, downAt: downAt})
			f.catchMu.Unlock()
			var missed int64
			for _, r := range f.rooms {
				r.mu.Lock()
				for seq := range r.bound {
					if seq > lad[r.id] && seq <= targets[r.id] {
						missed++
					}
				}
				r.mu.Unlock()
			}
			f.cnt.Add("missed_events_replayed", missed)
			f.cnt.Max("max_missed_events_per_reconnect", missed)
			f.cnt.Add("reconnects", 1)
			return
		}
		s.mu.Unlock()
		sleepCtx(ctx, 25*time.Millisecond)
	}
	if ctx.Err() == nil {
		f.rec["reconnect_catchup"].Fail("catchup_timeout")
	}
}

func (f *fleet) onHint(s *sock, room string, seq int64) {
	rs := f.roomByID[room]
	if rs == nil {
		return
	}
	now := time.Now()
	s.mu.Lock()
	if s.seen[room] == nil {
		s.seen[room] = map[int64]int64{}
	}
	if s.seen[room][seq] != 0 {
		s.dups++
		s.mu.Unlock()
		return
	}
	s.seen[room][seq] = now.UnixNano()
	if seq > s.last[room] {
		s.last[room] = seq
	}
	live := s.live
	if e := f.outageEndNs.Load(); e != 0 && s.afterEnd.IsZero() && now.UnixNano() >= e {
		s.afterEnd = now
	}
	s.mu.Unlock()
	rs.mu.Lock()
	rec, ok := rs.bound[seq]
	if !ok && rs.offsetSet {
		// Calibrated: every new hint is a message event; match it by sequence.
		rec, ok = boundRec{at: now}, true
		if due, has := rs.pending[seq]; has {
			rec.t0 = due
			delete(rs.pending, seq)
		}
		rs.bound[seq] = rec
		rs.ackedMax = max(rs.ackedMax, seq)
		if a := rs.byEvent[seq]; a != nil {
			a.hinted = true
		}
		if rs.taintAll {
			rs.tainted[seq] = true
		}
	} else if !ok && rs.inflightSet && !rs.offsetSet {
		rec, ok = boundRec{t0: rs.inflight, at: now}, true
		rs.bound[seq] = rec
		rs.ackedMax = max(rs.ackedMax, seq)
		rs.lastBound = seq
		rs.inflightSet = false
		select {
		case rs.bindCh <- struct{}{}:
		default:
		}
	}
	calibrated := rs.offsetSet
	if ok && calibrated && live {
		if rec.t0.IsZero() {
			e := rs.early[seq]
			if e == nil {
				e = &earlyHints{first: now}
				rs.early[seq] = e
			}
			e.at = append(e.at, now)
		} else if d := now.Sub(rec.t0); d < 30*time.Second {
			rs.vis[seq] = append(rs.vis[seq], d) // judged when the audit settles
		}
	}
	rs.mu.Unlock()
	if !ok {
		f.cnt.Add("unbound_hints", 1)
		return
	}
	if !calibrated && live && !rec.t0.IsZero() {
		if d := now.Sub(rec.t0); d < 30*time.Second {
			f.rec["visibility_calibration"].Observe(d)
		}
	}
}

func (f *fleet) forceReconnect(s *sock) {
	s.mu.Lock()
	ws := s.ws
	s.forced = true
	s.mu.Unlock()
	if ws != nil {
		_ = ws.Close(websocket.StatusGoingAway, "loadtest reconnect storm")
	}
}

// ---- senders (open loop) ----

// sendOne sends one scheduled message. due is the instant the schedule says it
// should have started: every latency is measured from it, so a slow server
// that delays later sends is not hidden (coordinated omission).
func (f *fleet) sendOne(ctx context.Context, rs *roomState, due time.Time, n int64) {
	rs.mu.Lock()
	entryCal := rs.offsetSet
	rs.mu.Unlock()
	// A send that had to wait for (re)calibration is not an SLO sample.
	sfx := ""
	if !entryCal {
		sfx = "_calibration"
	}
	rs.calMu.Lock()
	rs.mu.Lock()
	calibrated := rs.offsetSet
	rs.mu.Unlock()
	if calibrated {
		rs.calMu.Unlock() // parallel path
	} else {
		defer rs.calMu.Unlock() // the room's first send runs alone
	}
	a := f.accts[int(n)%len(f.accts)]
	rs.mu.Lock()
	rs.seq++
	seq := rs.seq
	rs.mu.Unlock()
	clientID := fmt.Sprintf("lt-%s-%d", rs.id[max(0, len(rs.id)-6):], seq)
	body := fmt.Sprintf("loadtest message %d in room %d", seq, rs.idx)
	if !calibrated {
		select {
		case <-rs.bindCh:
		default:
		}
	}
	f.rec["send_queue_wait"+sfx].Observe(time.Since(due))
	var res SendResult
	var e error
	for attempt := 0; attempt < 4; attempt++ {
		if !calibrated {
			rs.mu.Lock()
			if attempt == 0 {
				rs.inflight = due
			}
			rs.inflightSet = true
			rs.mu.Unlock()
		}
		actx, cancel := context.WithTimeout(ctx, 15*time.Second)
		t := time.Now()
		res, e = f.cl.Send(actx, a, rs.id, clientID, body, nil)
		cancel()
		if e == nil {
			if attempt == 0 {
				f.rec["send_service"+sfx].Observe(time.Since(t))
				f.rec["send_commit"+sfx].Observe(time.Since(due))
			}
			break
		}
		if ctx.Err() != nil {
			return
		}
		f.cnt.Add("send_attempt_failures", 1)
		sleepCtx(ctx, time.Duration(500*(attempt+1))*time.Millisecond)
	}
	if e != nil {
		f.rec["send_commit"].Fail(classify(e))
		if !calibrated {
			rs.mu.Lock()
			rs.inflightSet = false
			rs.mu.Unlock()
		}
		return
	}
	f.cnt.Add("messages_acknowledged", 1)
	if calibrated {
		f.registerAck(rs, res, clientID, due)
	} else {
		hinted := true
		select {
		case <-rs.bindCh:
		case <-time.After(bindWait):
			hinted = false // suspected loss until REST confirms it
		case <-ctx.Done():
		}
		rs.mu.Lock()
		rs.inflightSet = false
		ack := &ackRec{seq: res.Sequence, clientID: clientID, at: time.Now(), hinted: hinted}
		rs.acks[res.ID] = ack
		switch rs.calibrationStepLocked(ack, hinted) {
		case calDone:
			f.cnt.Add("room_calibrations", 1)
		case calUnhinted:
			f.cnt.Add("calibration_unhinted", 1) // warning: retried with the next send
		}
		rs.mu.Unlock()
	}
	if rand.Float64() < f.cfg.RetryPct {
		rctx, cancel := context.WithTimeout(ctx, 15*time.Second)
		again, e := f.cl.Send(rctx, a, rs.id, clientID, body, nil)
		cancel()
		f.cnt.Add("idempotent_retries", 1)
		switch {
		case e != nil:
			// A transport or HTTP error on the probe says nothing about duplicates.
			f.cnt.Add("idempotent_retry_errors", 1)
		case again.ID != res.ID || again.Sequence != res.Sequence:
			// Suspect only; the REST audit decides whether a duplicate is visible.
			f.cnt.Add("retry_response_mismatch_suspected", 1)
		}
	}
}

type calResult int

const (
	calPending calResult = iota
	calDone
	calUnhinted
)

// calibrationStepLocked advances calibration with one acknowledged serial send.
// Two consecutive hinted sends must agree on the offset, so a late hint from an
// earlier send cannot be mistaken for this send's event. An unhinted send
// resets the count; the next send tries again.
func (rs *roomState) calibrationStepLocked(ack *ackRec, hinted bool) calResult {
	if !hinted {
		rs.calCount = 0
		return calUnhinted
	}
	if rs.offsetSet {
		return calPending
	}
	cand := rs.lastBound - ack.seq
	if rs.calCount > 0 && cand == rs.calCand {
		rs.calCount++
	} else {
		rs.calCand, rs.calCount = cand, 1
	}
	ack.eventSeq = rs.lastBound
	rs.ackedEv[rs.lastBound] = true
	if rs.calCount >= 2 {
		rs.offset, rs.offsetSet, rs.taintAll = cand, true, false
		return calDone
	}
	return calPending
}

// registerAck records an acknowledged send of a calibrated room and times any
// hint arrivals that came before the ack.
func (f *fleet) registerAck(rs *roomState, res SendResult, clientID string, due time.Time) {
	rs.mu.Lock()
	if !rs.offsetSet { // the room is recalibrating: hint matching is unavailable for this ack
		rs.acks[res.ID] = &ackRec{seq: res.Sequence, clientID: clientID, at: time.Now(), unknown: true}
		rs.mu.Unlock()
		f.cnt.Add("acks_during_recalibration", 1)
		return
	}
	ev := res.Sequence + rs.offset
	rec, bound := rs.bound[ev]
	_, pending := rs.pending[ev]
	other := rs.byEvent[ev]
	if pending || (bound && !rec.t0.IsZero()) || (other != nil && other.seq != res.Sequence) {
		// Another ack already owns this event: a non-message event shifted the
		// sequences. Never overwrite its scheduled instant; recalibrate instead.
		rs.acks[res.ID] = &ackRec{seq: res.Sequence, clientID: clientID, at: time.Now(), unknown: true}
		rs.recalibrateLocked()
		rs.mu.Unlock()
		f.cnt.Add("offset_mismatches", 1)
		return
	}
	ack := &ackRec{seq: res.Sequence, eventSeq: ev, clientID: clientID, at: time.Now()}
	rs.acks[res.ID] = ack
	rs.byEvent[ev] = ack
	rs.ackedEv[ev] = true
	if rs.taintAll {
		rs.tainted[ev] = true
	}
	if bound {
		ack.hinted = true
		rec.t0 = due
		rs.bound[ev] = rec
		if e := rs.early[ev]; e != nil {
			for _, at := range e.at {
				if d := at.Sub(due); d < 30*time.Second {
					rs.vis[ev] = append(rs.vis[ev], d)
				}
			}
			delete(rs.early, ev)
		}
	} else {
		rs.pending[ev] = due
	}
	rs.mu.Unlock()
}

// recalibrateLocked drops the learned offset and distrusts every buffered
// latency sample of the room until calibration completes again.
func (rs *roomState) recalibrateLocked() {
	rs.offsetSet, rs.calCount, rs.taintAll = false, 0, true
	for k := range rs.vis {
		rs.tainted[k] = true
	}
	rs.pending = map[int64]time.Time{}
}

func (rs *roomState) offsetValue() int64 {
	rs.mu.Lock()
	defer rs.mu.Unlock()
	return rs.offset
}

// roomSender generates due times at the configured rate regardless of how fast
// the server answers, and queues them (bounded) for the room's worker.
func (f *fleet) roomSender(ctx context.Context, rs *roomState, begin time.Time) {
	share := f.cfg.roomShare(rs.idx)
	capacity := max(64, int(f.cfg.BurstRate*share*10)) // about 10 s of backlog
	queue := make(chan time.Time, capacity)
	var wg sync.WaitGroup
	var counter int64
	var cmu sync.Mutex
	for w := 0; w < roomSendWorkers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				select {
				case <-ctx.Done():
					return
				case due := <-queue:
					cmu.Lock()
					n := counter
					counter++
					cmu.Unlock()
					f.sendOne(ctx, rs, due, n)
				}
			}
		}()
	}
	next := time.Now()
	for ctx.Err() == nil {
		rate := f.cfg.rateAt(time.Since(begin)) * share
		if rate <= 0 {
			sleepCtx(ctx, 100*time.Millisecond)
			continue
		}
		next = next.Add(time.Duration(float64(time.Second) / rate))
		if d := time.Until(next); d > 0 {
			sleepCtx(ctx, d)
			if ctx.Err() != nil {
				break
			}
		}
		select {
		case queue <- next:
		default:
			f.cnt.Add("sends_dropped_backlog", 1)
		}
	}
	wg.Wait()
}

// ---- audit ----

// auditPass runs the incremental audit: REST-verify old acknowledgements, check
// every connected socket applied (or was told to refetch) each old event, then
// prune what is resolved. final audits everything.
func (f *fleet) auditPass(ctx context.Context, final bool) {
	cut := time.Now().Add(-auditSettle)
	if final {
		cut = time.Now().Add(time.Second)
	}
	f.verifyREST(ctx, cut, final)
	f.auditHints(cut, final)
}

func (f *fleet) auditHints(cut time.Time, final bool) {
	var down int64
	for _, s := range f.socks {
		s.mu.Lock()
		if !s.live {
			down++
		}
		s.mu.Unlock()
	}
	if down > 0 && !final {
		f.cnt.Add("audit_passes_deferred_sockets_down", 1)
		return // events stay until every socket is back, so nothing is judged blind
	}
	if final {
		f.cnt.Add("sockets_not_live_at_end", down)
	}
	for _, r := range f.rooms {
		type item struct {
			seq int64
			at  time.Time
		}
		r.mu.Lock()
		var due []item
		for seq, rec := range r.bound {
			if rec.at.Before(cut) {
				due = append(due, item{seq, rec.at})
			}
		}
		r.mu.Unlock()
		for _, it := range due {
			for _, s := range f.socks {
				s.mu.Lock()
				switch {
				case s.seen[r.id][it.seq] != 0:
				case !s.live:
					// reported by sockets_not_live_at_end; cannot be judged
				case !s.refetchAt[r.id].IsZero() && it.at.Before(s.refetchAt[r.id]):
					f.cnt.Add("excused_by_refetch_signal", 1) // REST verifies it exists
				default:
					f.cnt.Add("lost_acknowledged_events", 1)
				}
				s.mu.Unlock()
			}
			r.mu.Lock()
			ds, bad, orphan := r.vis[it.seq], r.tainted[it.seq], !r.ackedEv[it.seq]
			delete(r.bound, it.seq)
			delete(r.early, it.seq)
			delete(r.vis, it.seq)
			delete(r.tainted, it.seq)
			delete(r.ackedEv, it.seq)
			r.mu.Unlock()
			if orphan {
				f.cnt.Add("orphan_hints", 1) // an event with no acknowledged send of ours
			}
			if bad {
				f.cnt.Add("latency_samples_excluded_offset", int64(len(ds)))
			} else {
				for _, d := range ds {
					f.rec["visibility"].Observe(d)
				}
			}
			f.cnt.Add("events_audited", 1)
		}
	}
	oldest := time.Now().Add(-seenRetain).UnixNano()
	var dups int64
	for _, s := range f.socks {
		s.mu.Lock()
		dups += s.dups
		s.dups = 0
		for _, m := range s.seen {
			for seq, at := range m {
				if at < oldest {
					delete(m, seq)
				}
			}
		}
		s.mu.Unlock()
	}
	f.cnt.Add("duplicate_hints_received", dups)
}

type restMessage struct {
	ID              string `json:"id"`
	Sequence        int64  `json:"sequence"`
	ClientMessageID string `json:"clientMessageId"`
}

// verifyREST pages each room's message list newest first until it covers the
// oldest pending acknowledgement, then checks every pending ack exists and no
// clientMessageId appears twice.
func (f *fleet) verifyREST(ctx context.Context, cut time.Time, final bool) {
	for _, r := range f.rooms {
		r.mu.Lock()
		pending := map[string]*ackRec{}
		minSeq := int64(1 << 62)
		for id, a := range r.acks {
			if a.at.Before(cut) {
				pending[id] = a
				minSeq = min(minSeq, a.seq)
			}
		}
		r.mu.Unlock()
		if len(pending) == 0 {
			continue
		}
		present := map[string]bool{}
		clientCount := map[string]int{}
		cursor, ok := "", true
		for page := 0; page < 10000 && ok; page++ {
			var out struct {
				Messages []restMessage `json:"messages"`
				Cursor   string        `json:"cursor"`
				HasMore  bool          `json:"hasMore"`
			}
			path := f.cl.conv("/messages", r.id)
			if cursor != "" {
				path += "?cursor=" + cursor
			}
			rctx, cancel := context.WithTimeout(ctx, 30*time.Second)
			_, e := f.cl.Do(rctx, f.accts[0], "GET", path, nil, &out)
			cancel()
			if e != nil {
				f.cnt.Add("rest_verify_errors", 1)
				f.cnt.Add("rest_verify_error_"+classify(e), 1)
				ok = false
				break
			}
			lowest := int64(1 << 62)
			for _, m := range out.Messages {
				present[m.ID] = true
				if m.ClientMessageID != "" {
					clientCount[m.ClientMessageID]++
				}
				lowest = min(lowest, m.Sequence)
			}
			if !out.HasMore || out.Cursor == "" || lowest <= minSeq {
				break
			}
			cursor = out.Cursor
		}
		if !ok {
			continue // stays pending; the final pass reports unverified_acks
		}
		r.mu.Lock()
		for id, a := range pending {
			if present[id] {
				f.cnt.Add("acks_verified_by_rest", 1)
				if !a.hinted && !a.unknown {
					f.cnt.Add("ack_without_hint_confirmed_by_rest", 1)
				}
			} else {
				f.cnt.Add("lost_acked_messages", 1)
			}
			if !a.hinted && !a.unknown {
				f.cnt.Add("ack_without_hint_in_5s", 1) // suspected loss; fails unless REST confirmed it above
			}
			delete(r.acks, id)
			delete(r.byEvent, a.eventSeq)
			delete(r.pending, a.eventSeq)
		}
		for cid, n := range clientCount {
			if n > 1 && !r.dupFlag[cid] {
				r.dupFlag[cid] = true
				f.cnt.Add("duplicate_visible_effects", 1)
			}
		}
		r.mu.Unlock()
	}
	if final {
		var left int64
		for _, r := range f.rooms {
			r.mu.Lock()
			left += int64(len(r.acks))
			r.mu.Unlock()
		}
		f.cnt.Add("unverified_acks", left)
	}
}

// ---- run ----

type realtimeOptions struct {
	storm    bool
	chaosCmd string
	chaosTag string
}

func (f *fleet) runRealtime(parent context.Context, opt realtimeOptions) error {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	var wg sync.WaitGroup
	sem := make(chan struct{}, 25)
	for _, s := range f.socks {
		wg.Add(1)
		sem <- struct{}{}
		go func(s *sock) {
			defer wg.Done()
			func() { time.Sleep(time.Duration(rand.Intn(50)) * time.Millisecond); <-sem }()
			f.runSock(ctx, s)
		}(s)
	}
	up := func() int {
		n := 0
		for _, s := range f.socks {
			s.mu.Lock()
			if s.live {
				n++
			}
			s.mu.Unlock()
		}
		return n
	}
	for end := time.Now().Add(45 * time.Second); up() < len(f.socks) && time.Now().Before(end); time.Sleep(100 * time.Millisecond) {
	}
	f.cnt.Add("sockets_connected_at_start", int64(up()))
	if up() < len(f.socks) {
		f.cnt.Add("sockets_failed_to_connect", int64(len(f.socks)-up()))
	}
	time.Sleep(500 * time.Millisecond)

	begin := time.Now()
	runCtx, stopRun := context.WithTimeout(ctx, f.cfg.Duration)
	defer stopRun()
	var sw sync.WaitGroup
	for _, rs := range f.rooms {
		sw.Add(1)
		go func(rs *roomState) { defer sw.Done(); f.roomSender(runCtx, rs, begin) }(rs)
	}
	sw.Add(1)
	go func() { // incremental audit keeps memory bounded on long soaks
		defer sw.Done()
		t := time.NewTicker(auditEvery)
		defer t.Stop()
		for {
			select {
			case <-runCtx.Done():
				return
			case <-t.C:
				f.auditPass(runCtx, false)
			}
		}
	}()
	if opt.storm && f.cfg.ReconnectPct > 0 {
		sw.Add(1)
		go func() {
			defer sw.Done()
			t := time.NewTicker(f.cfg.ReconnectEvery)
			defer t.Stop()
			for {
				select {
				case <-runCtx.Done():
					return
				case <-t.C:
					k := int(float64(len(f.socks))*f.cfg.ReconnectPct + 0.5)
					for _, i := range rand.Perm(len(f.socks))[:min(k, len(f.socks))] {
						f.forceReconnect(f.socks[i])
					}
					f.cnt.Add("storm_rounds", 1)
				}
			}
		}()
	}
	if opt.chaosCmd != "" {
		after := f.cfg.ChaosAfter
		if after <= 0 {
			after = f.cfg.Duration / 3
		}
		sw.Add(2)
		go func() { defer sw.Done(); f.probeHealth(runCtx) }()
		go func() {
			defer sw.Done()
			select {
			case <-time.After(after):
			case <-runCtx.Done():
				return
			}
			t := time.Now()
			e := exec.Command(shellName(), shellFlag(), opt.chaosCmd).Run() // output is never printed
			end := time.Now()
			f.cnt.Add(opt.chaosTag+"_command_ms", end.Sub(t).Milliseconds())
			f.outage.mu.Lock()
			if !f.outage.observed { // the health probe saw no outage: fall back to the command window
				f.outage.start, f.outage.end = t, end
				f.outageEndNs.Store(end.UnixNano())
			}
			f.outage.mu.Unlock()
			if e != nil {
				f.cnt.Add(opt.chaosTag+"_command_failed", 1)
				fmt.Printf("chaos command failed: %v\n", e)
			}
		}()
	}
	sw.Add(1)
	go func() { defer sw.Done(); f.sampleGateway(runCtx) }()
	sw.Wait()

	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) && up() < len(f.socks) {
		time.Sleep(250 * time.Millisecond)
	}
	time.Sleep(3 * time.Second)
	f.auditPass(ctx, true)
	f.finishRecovery(opt.chaosCmd != "")
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	f.cnt.Max("harness_heap_mib", int64(m.HeapAlloc>>20))
	cancel()
	wg.Wait()
	return nil
}

// probeHealth watches /api/health: the first failure starts the outage and the
// next success after it ends it (the target is reachable again).
func (f *fleet) probeHealth(ctx context.Context) {
	hc := &http.Client{Timeout: time.Second}
	var down bool
	for ctx.Err() == nil {
		res, e := hc.Get(f.cl.Base + "/api/health")
		ok := e == nil && res.StatusCode == 200
		if res != nil {
			res.Body.Close()
		}
		now := time.Now()
		f.outage.mu.Lock()
		switch {
		case !ok && !down:
			down = true
			f.outage.start, f.outage.end, f.outage.observed = now, time.Time{}, true
			f.outageEndNs.Store(0)
		case ok && down:
			down = false
			f.outage.end = now
			f.outageEndNs.Store(now.UnixNano())
		}
		f.outage.mu.Unlock()
		sleepCtx(ctx, 100*time.Millisecond)
	}
}

// finishRecovery turns catch-up events into the two recovery metrics: from the
// disconnect and from the end of the outage (target reachable again).
func (f *fleet) finishRecovery(chaos bool) {
	if !chaos {
		return
	}
	f.outage.mu.Lock()
	start, end, observed := f.outage.start, f.outage.end, f.outage.observed
	f.outage.mu.Unlock()
	f.rec["recovery_from_disconnect"] = f.rec["reconnect_catchup"]
	delete(f.rec, "reconnect_catchup")
	rec := NewRecorder()
	f.rec["recovery"] = rec
	if end.IsZero() {
		f.cnt.Add("outage_end_not_seen", 1)
		return
	}
	if observed {
		f.cnt.Add("outage_observed_by_health_probe", 1)
	}
	f.cnt.Add("outage_ms", end.Sub(start).Milliseconds())
	f.catchMu.Lock()
	defer f.catchMu.Unlock()
	reconnected := 0
	for _, c := range f.catchups {
		if c.at.Before(start) {
			continue
		}
		reconnected++
		rec.Observe(max(0, c.at.Sub(end)))
	}
	// Sockets that never dropped (a paused or stalled server does not close
	// them) recover when their first hint after the outage arrives.
	f.cnt.Add("sockets_reconnected_in_outage", int64(reconnected))
	for _, s := range f.socks {
		s.mu.Lock()
		after, reconnectedSock := s.afterEnd, s.reconnects > 0
		s.mu.Unlock()
		if !after.IsZero() && !reconnectedSock {
			rec.Observe(max(0, after.Sub(end)))
		}
	}
}

// sampleGateway records /api/platform/realtime-gateway for platform admins;
// anyone else gets a 403/404 and the sampler stops quietly.
func (f *fleet) sampleGateway(ctx context.Context) {
	if f.cfg.SampleEvery <= 0 {
		return
	}
	t := time.NewTicker(f.cfg.SampleEvery)
	defer t.Stop()
	take := func() bool {
		var out map[string]any
		if _, e := f.cl.Do(ctx, f.accts[0], "GET", "/api/platform/realtime-gateway", nil, &out); e != nil {
			return false
		}
		out["at"] = time.Now().UTC().Format(time.RFC3339)
		f.sampleMu.Lock()
		f.samples = append(f.samples, out)
		if len(f.samples) > 2000 { // bounded for the soak: keep the newest
			f.samples = f.samples[len(f.samples)-2000:]
		}
		f.sampleMu.Unlock()
		return true
	}
	if !take() {
		return
	}
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			take()
		}
	}
}
