package main

import (
	"context"
	"encoding/json"
	"fmt"
	"math/rand"
	"os/exec"
	"runtime"
	"sync"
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

// roomState tracks every acknowledged event of one room. A send binds the first
// hint it causes to its own POST start time, so every receiving socket can
// measure commit-to-hint latency on one clock. Sends in a room are serialized
// for that reason; rooms run in parallel.
type roomState struct {
	id     string
	idx    int
	sendMu sync.Mutex
	bindCh chan struct{}

	mu          sync.Mutex
	inflight    time.Time
	inflightSet bool
	bound       map[int64]time.Time
	ackedMax    int64
	seq         int64 // clientMessageId counter
}

type sock struct {
	idx  int
	acct *Account

	mu          sync.Mutex
	ws          *websocket.Conn
	gen         int
	live        bool
	everUp      bool
	downAt      time.Time
	lastAtDown  map[string]int64
	last        map[string]int64
	seen        map[string]map[int64]bool
	refetched   map[string]bool // since the last subscribe
	refetchEver map[string]bool
	forced      bool
	dups        int64
}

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
}

func newFleet(cfg Config, cl *Client, accts []*Account, roomIDs []string) *fleet {
	f := &fleet{cfg: cfg, cl: cl, accts: accts, roomByID: map[string]*roomState{}, cnt: NewCounters(),
		rec: map[string]*Recorder{"send_commit": NewRecorder(), "visibility": NewRecorder(), "ws_connect": NewRecorder(), "reconnect_catchup": NewRecorder()}}
	for i, id := range roomIDs {
		r := &roomState{id: id, idx: i, bindCh: make(chan struct{}, 1), bound: map[int64]time.Time{}}
		f.rooms = append(f.rooms, r)
		f.roomByID[id] = r
	}
	for i := 0; i < cfg.Sockets; i++ {
		f.socks = append(f.socks, &sock{idx: i, acct: accts[i%len(accts)], last: map[string]int64{}, lastAtDown: map[string]int64{},
			seen: map[string]map[int64]bool{}, refetched: map[string]bool{}, refetchEver: map[string]bool{}})
	}
	return f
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
			time.Sleep(time.Duration(250+rand.Intn(750)) * time.Millisecond)
		}
	}
}

func (f *fleet) connectOnce(ctx context.Context, s *sock) error {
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
						s.mu.Lock()
						cur := s.gen
						s.mu.Unlock()
						if cur != gen {
							return
						}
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
				end := i + 50
				if end > len(resume) {
					end = len(resume)
				}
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
			s.mu.Lock()
			if fr.ConversationID == "" {
				for _, r := range f.rooms {
					s.refetched[r.id], s.refetchEver[r.id] = true, true
				}
			} else {
				s.refetched[fr.ConversationID], s.refetchEver[fr.ConversationID] = true, true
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
	deadline := time.Now().Add(30 * time.Second)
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
			s.downAt, s.live = time.Time{}, true
			s.lastAtDown = map[string]int64{}
			s.mu.Unlock()
			f.rec["reconnect_catchup"].Observe(time.Since(downAt))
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
		time.Sleep(25 * time.Millisecond)
	}
	f.rec["reconnect_catchup"].Fail("catchup_timeout")
}

func (f *fleet) onHint(s *sock, room string, seq int64) {
	rs := f.roomByID[room]
	if rs == nil {
		return
	}
	s.mu.Lock()
	if s.seen[room] == nil {
		s.seen[room] = map[int64]bool{}
	}
	if s.seen[room][seq] {
		s.dups++
		s.mu.Unlock()
		return
	}
	s.seen[room][seq] = true
	if seq > s.last[room] {
		s.last[room] = seq
	}
	live := s.live
	s.mu.Unlock()
	rs.mu.Lock()
	t0, ok := rs.bound[seq]
	if !ok && rs.inflightSet {
		t0, ok = rs.inflight, true
		rs.bound[seq] = t0
		if seq > rs.ackedMax {
			rs.ackedMax = seq
		}
		rs.inflightSet = false
		select {
		case rs.bindCh <- struct{}{}:
		default:
		}
	}
	rs.mu.Unlock()
	if !ok {
		f.cnt.Add("unbound_hints", 1)
		return
	}
	if d := time.Since(t0); live && d < 30*time.Second {
		f.rec["visibility"].Observe(d)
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

// ---- senders ----

func (f *fleet) sendOne(ctx context.Context, rs *roomState, n int64) {
	rs.sendMu.Lock()
	defer rs.sendMu.Unlock()
	a := f.accts[int(n)%len(f.accts)]
	rs.mu.Lock()
	rs.seq++
	seq := rs.seq
	rs.mu.Unlock()
	clientID := fmt.Sprintf("lt-%s-%d", rs.id[max(0, len(rs.id)-6):], seq)
	body := fmt.Sprintf("loadtest message %d in room %d", seq, rs.idx)
	select {
	case <-rs.bindCh:
	default:
	}
	var res SendResult
	var e error
	for attempt := 0; attempt < 4; attempt++ {
		rs.mu.Lock()
		if attempt == 0 {
			rs.inflight = time.Now()
		}
		rs.inflightSet = true
		rs.mu.Unlock()
		actx, cancel := context.WithTimeout(ctx, 15*time.Second)
		t := time.Now()
		res, e = f.cl.Send(actx, a, rs.id, clientID, body, nil)
		cancel()
		if e == nil {
			if attempt == 0 {
				f.rec["send_commit"].Observe(time.Since(t))
			}
			break
		}
		if ctx.Err() != nil {
			return
		}
		f.cnt.Add("send_attempt_failures", 1)
		time.Sleep(time.Duration(500*(attempt+1)) * time.Millisecond)
	}
	if e != nil {
		f.rec["send_commit"].Fail(classify(e))
		rs.mu.Lock()
		rs.inflightSet = false
		rs.mu.Unlock()
		return
	}
	f.cnt.Add("messages_acknowledged", 1)
	select {
	case <-rs.bindCh:
	case <-time.After(5 * time.Second):
		f.cnt.Add("ack_without_hint_in_5s", 1)
	case <-ctx.Done():
	}
	rs.mu.Lock()
	rs.inflightSet = false
	rs.mu.Unlock()
	if rand.Float64() < f.cfg.RetryPct {
		rctx, cancel := context.WithTimeout(ctx, 15*time.Second)
		again, e := f.cl.Send(rctx, a, rs.id, clientID, body, nil)
		cancel()
		f.cnt.Add("idempotent_retries", 1)
		if e != nil || again.ID != res.ID || again.Sequence != res.Sequence {
			f.cnt.Add("duplicate_visible_effects", 1)
		}
	}
}

func (f *fleet) roomSender(ctx context.Context, rs *roomState, begin time.Time) {
	var n int64
	next := time.Now()
	var inflight sync.WaitGroup
	defer inflight.Wait()
	for ctx.Err() == nil {
		rate := f.cfg.rateAt(time.Since(begin)) * f.cfg.roomShare(rs.idx)
		if rate <= 0 {
			time.Sleep(100 * time.Millisecond)
			continue
		}
		next = next.Add(time.Duration(float64(time.Second) / rate))
		if d := time.Until(next); d > 0 {
			select {
			case <-time.After(d):
			case <-ctx.Done():
				return
			}
		} else if -d > 2*time.Second {
			f.cnt.Add("sender_behind_ticks", 1)
			next = time.Now()
		}
		n++
		inflight.Add(1)
		go func(n int64) { defer inflight.Done(); f.sendOne(ctx, rs, n) }(n)
	}
}

// ---- run ----

type realtimeOptions struct {
	storm    bool
	chaosCmd string
	chaosTag string
}

func (f *fleet) runRealtime(parent context.Context, opt realtimeOptions) (map[string]any, error) {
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
	// Wait for the fleet to come up before the first send.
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
		sw.Add(1)
		go func() {
			defer sw.Done()
			select {
			case <-time.After(after):
			case <-runCtx.Done():
				return
			}
			t := time.Now()
			out, e := exec.Command(shellName(), shellFlag(), opt.chaosCmd).CombinedOutput()
			f.cnt.Add(opt.chaosTag+"_command_ms", time.Since(t).Milliseconds())
			if e != nil {
				f.cnt.Add(opt.chaosTag+"_command_failed", 1)
				fmt.Printf("chaos command failed: %v: %.200s\n", e, out)
			}
		}()
	}
	sw.Add(1)
	go func() { defer sw.Done(); f.sampleGateway(runCtx) }()
	sw.Wait()

	// Drain: let in-flight hints and catch-ups finish, then audit.
	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) && up() < len(f.socks) {
		time.Sleep(250 * time.Millisecond)
	}
	time.Sleep(3 * time.Second)
	f.audit()
	cancel()
	wg.Wait()
	return map[string]any{"samples": f.samples}, nil
}

// audit counts acknowledged events no connected socket applied or refetched.
func (f *fleet) audit() {
	var lost, excused, down, dups, acked int64
	for _, r := range f.rooms {
		r.mu.Lock()
		acked += int64(len(r.bound))
		r.mu.Unlock()
	}
	for _, s := range f.socks {
		s.mu.Lock()
		if !s.live {
			down++
		}
		dups += s.dups
		for _, r := range f.rooms {
			r.mu.Lock()
			for seq := range r.bound {
				if s.seen[r.id][seq] {
					continue
				}
				if s.refetchEver[r.id] {
					excused++
				} else {
					lost++
				}
			}
			r.mu.Unlock()
		}
		s.mu.Unlock()
	}
	f.cnt.Add("acked_events", acked)
	f.cnt.Add("lost_acknowledged_events", lost)
	f.cnt.Add("missing_but_refetch_signalled", excused)
	f.cnt.Add("sockets_not_live_at_end", down)
	f.cnt.Add("duplicate_hints_received", dups)
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	f.cnt.Max("harness_heap_mib", int64(m.HeapAlloc>>20))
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
