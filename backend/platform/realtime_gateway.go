package platform

import (
	"context"
	"database/sql"
	"log/slog"
	"net/http"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"gorm.io/gorm"
)

// Connect 2.0 T015: the v2 realtime gateway.
//
// One authenticated WebSocket per device and company multiplexes every
// subscription of the user: the inbox (all rooms the user is an active member
// of) and explicitly opened rooms, including public rooms. Hints carry IDs and
// kinds only; clients fetch content over HTTP, which re-checks access.
//
// Delivery model. A room becomes "dirty" when something says it may have new
// events: the commit of a write in this process, the outbox worker, the
// optional broker (another replica's commit), or the change detector that
// compares conversations.next_event with the subscribers' cursors. The single
// dispatcher reads the room's events from PostgreSQL after the lowest
// subscriber cursor, in one read-only snapshot together with the current
// authority, and fans them out. The database is always the source of truth:
// a lost wake-up or broker message only delays a hint until the next detector
// pass, and a reconnect resumes from the client's cursor.
//
// Authorization. A subscription is authorized when it is made (the same
// fail-closed read boundary as every room read) and every hint is re-checked
// at delivery against the session, user, company membership and access epoch,
// the room membership and epoch, the history window, and the event's captured
// audience. The audience is written under the room lock in the same
// transaction as the event, so an event committed after a removal never names
// the removed member, even if the gateway has not yet noticed the removal.
// Queued hints are dropped at write time when their subscription was revoked
// after they were queued.
//
// Bounded resources. Each connection has a bounded frame queue. A consumer
// that cannot keep up gets one refetch_required instead of an ever-growing
// queue and is disconnected after repeated overflows. Heartbeats close
// half-open sockets. Ephemeral frames (T025 presence and typing) give way to
// durable ones: they never fill the last quarter of a queue and are evicted
// before a durable frame would overflow it.

const (
	realtimeBrokerInProcess = "inprocess"
	realtimeBrokerRedis     = "redis"
	realtimeProtocolVersion = 2
)

// realtimeV2FrameTypes mirrors REALTIME_V2_FRAME_TYPES in
// shared/communication/events.ts (TestRealtimeFrameTypesMatchSharedRegistry).
var realtimeV2FrameTypes = []string{"hello", "subscribe", "unsubscribe", "subscribed", "ready", "hint", "refetch_required", "revoked", "ping", "pong", "error", "sync", "presence", "presence_subscribe", "typing", "meeting_live", "call_moved", "moderation", "captions"}

var (
	frameRefetchAll = []byte(`{"v":2,"type":"refetch_required"}`)
	frameRevokedAll = []byte(`{"v":2,"type":"revoked"}`)
	framePing       = []byte(`{"v":2,"type":"ping"}`)
	framePong       = []byte(`{"v":2,"type":"pong"}`)
)

// RealtimeOptions configures the v2 gateway. Zero values select the defaults.
type RealtimeOptions struct {
	// Disabled answers the v2 stream with 404, which clients treat as "use v1".
	Disabled bool
	// Broker is "inprocess" (default) or "redis". Redis Streams is an optional
	// accelerator for cross-replica wake-ups; PostgreSQL stays authoritative.
	Broker string
	// RedisAddr (host:port) makes the broker available, also for a runtime switch.
	RedisAddr string
	// RedisUsername is a Redis ACL user (AUTH username password); empty uses
	// the legacy AUTH password form.
	RedisUsername string
	RedisPassword string
	RedisDB       int
	RedisStream   string
	// PollInterval is how often the change detector compares rooms with the
	// subscribers' cursors without a broker (default 500 ms).
	PollInterval time.Duration
	// SafetyInterval is the detector period while the broker delivers
	// wake-ups (default 5 s): it recovers anything the broker dropped.
	SafetyInterval time.Duration
	// ReprobeInterval is how often a replica that fell back to in-process on
	// its own probes Redis to return to it (default 5 s, doubling up to 1 min
	// while the probe fails). A replica pinned to in-process never re-probes.
	ReprobeInterval time.Duration
	// RevalidateInterval re-authorizes idle subscriptions (default 5 s).
	RevalidateInterval time.Duration
	// AuthorityInterval re-checks every connection's session, account and
	// company membership (default 1 s; T018). Logout, a role change, a
	// suspension or a departure append no room event, so without this check
	// their sockets would close only at the next revalidation.
	AuthorityInterval time.Duration
	// Heartbeat is the ping period; a client silent for two periods is closed.
	Heartbeat    time.Duration
	WriteTimeout time.Duration
	// QueueLimit bounds each connection's queued frames (default 256).
	QueueLimit int
	// MaxSubscriptions bounds the rooms of one connection (default 500).
	MaxSubscriptions int
	// MaxOverflows within a minute disconnect a slow consumer (default 3).
	MaxOverflows int
	// ResumeLimit is the largest number of missed events replayed as hints;
	// beyond it the client is told to refetch (default 100).
	ResumeLimit int64
	// SyncInterval is the shortest gap between two read-sync frames to one
	// socket (T017, default 1 s); changes in between are coalesced.
	SyncInterval time.Duration
	// T025 presence and typing (ephemeral; see realtime_presence.go).
	// PresenceGrace keeps a closed socket's device state so a reconnect does
	// not flap (default 30 s). PresenceDeviceTTL drops a device of another
	// replica that was not refreshed (default 60 s); PresenceRefresh is how
	// often local devices are republished through the broker (default 20 s).
	PresenceGrace, PresenceDeviceTTL, PresenceRefresh time.Duration
	// PresenceInterval is the shortest gap between two presence frames to
	// one socket (default 1 s); changes in between are coalesced.
	PresenceInterval time.Duration
	// PresenceSweep is how often held devices and typing expire (default 500 ms).
	PresenceSweep time.Duration
	// PresenceRosterMax bounds the people one socket watches (default 200).
	PresenceRosterMax int
	// TypingTTL is how long an indicator lasts after the last start (default
	// 6 s); TypingMinGap is the shortest gap between two forwarded starts of
	// one person in one room (default 2 s; clients refresh every 3 s).
	TypingTTL, TypingMinGap time.Duration
	// TypingMaxRoomMembers: rooms with more active members get no typing
	// (default 100).
	TypingMaxRoomMembers int
	// PresenceWarmup: after this replica starts consuming the broker it asks
	// its peers to republish their devices and, for this long (default 3 s),
	// reports people with no known device as "unknown" instead of offline.
	PresenceWarmup time.Duration
}

func (o RealtimeOptions) withDefaults() RealtimeOptions {
	if o.Broker == "" {
		o.Broker = realtimeBrokerInProcess
	}
	if o.RedisStream == "" {
		o.RedisStream = "connect:realtime:wake"
	}
	defaults := []struct {
		value    *time.Duration
		fallback time.Duration
	}{{&o.PollInterval, 500 * time.Millisecond}, {&o.SafetyInterval, 5 * time.Second}, {&o.RevalidateInterval, 5 * time.Second}, {&o.AuthorityInterval, time.Second}, {&o.ReprobeInterval, 5 * time.Second}, {&o.Heartbeat, 25 * time.Second}, {&o.WriteTimeout, 5 * time.Second}, {&o.SyncInterval, time.Second}, {&o.PresenceGrace, 30 * time.Second}, {&o.PresenceDeviceTTL, 60 * time.Second}, {&o.PresenceRefresh, 20 * time.Second}, {&o.PresenceInterval, time.Second}, {&o.PresenceSweep, 500 * time.Millisecond}, {&o.TypingTTL, 6 * time.Second}, {&o.TypingMinGap, 2 * time.Second}, {&o.PresenceWarmup, 3 * time.Second}}
	for _, d := range defaults {
		if *d.value <= 0 {
			*d.value = d.fallback
		}
	}
	if o.QueueLimit < 1 {
		o.QueueLimit = 256
	}
	if o.MaxSubscriptions < 1 {
		o.MaxSubscriptions = 500
	}
	if o.MaxOverflows < 1 {
		o.MaxOverflows = 3
	}
	if o.ResumeLimit < 1 {
		o.ResumeLimit = 100
	}
	if o.PresenceRosterMax < 1 {
		o.PresenceRosterMax = 200
	}
	if o.TypingMaxRoomMembers < 1 {
		o.TypingMaxRoomMembers = 100
	}
	return o
}

// RealtimeStats is the gateway's state and counters (T015.04). Counters are
// cumulative for the process; BrokerLagMaxMs resets when logged.
type RealtimeStats struct {
	Broker               string `json:"broker"`
	BrokerConfigured     bool   `json:"brokerConfigured"`
	Disabled             bool   `json:"disabled"`
	Draining             bool   `json:"draining"`
	Connections          int    `json:"connections"`
	Subscriptions        int    `json:"subscriptions"`
	QueueLimit           int    `json:"queueLimit"`
	QueueDepthMax        int    `json:"queueDepthMax"`
	HintsQueued          int64  `json:"hintsQueued"`
	HintsDropped         int64  `json:"hintsDropped"`
	Overflows            int64  `json:"overflows"`
	SlowDisconnects      int64  `json:"slowDisconnects"`
	Revocations          int64  `json:"revocations"`
	DispatchPasses       int64  `json:"dispatchPasses"`
	BrokerPublished      int64  `json:"brokerPublished"`
	BrokerConsumed       int64  `json:"brokerConsumed"`
	BrokerPublishDropped int64  `json:"brokerPublishDropped"`
	BrokerPending        int    `json:"brokerPending"`
	BrokerErrors         int64  `json:"brokerErrors"`
	BrokerFallbacks      int64  `json:"brokerFallbacks"`
	BrokerLagMs          int64  `json:"brokerLagMs"`
	BrokerLagMaxMs       int64  `json:"brokerLagMaxMs"`
	// BrokerPinned: an operator (or CONNECT_REALTIME_BROKER=inprocess) chose
	// in-process; the replica does not re-probe Redis on its own.
	BrokerPinned bool `json:"brokerPinned"`
	// BrokerRepromotions counts automatic returns to Redis after a fallback.
	BrokerRepromotions int64 `json:"brokerRepromotions"`
	// Best-effort wake-ups published for Redis peers while this replica is
	// in-process (fallback or pinned); errors are only counted.
	BrokerBestEffortPublished int64 `json:"brokerBestEffortPublished"`
	BrokerBestEffortErrors    int64 `json:"brokerBestEffortErrors"`
	// T025: presence and typing counters.
	PresenceWatched   int   `json:"presenceWatched"`
	PresenceFrames    int64 `json:"presenceFrames"`
	PresenceThrottled int64 `json:"presenceThrottled"`
	TypingAccepted    int64 `json:"typingAccepted"`
	TypingThrottled   int64 `json:"typingThrottled"`
	TypingDenied      int64 `json:"typingDenied"`
	TypingSuppressed  int64 `json:"typingSuppressed"`
	// TypingQueued counts typing frames queued to sockets (kept out of
	// HintsQueued); EphemeralDropped counts presence and typing frames or
	// broker entries dropped to protect the durable path.
	TypingQueued     int64 `json:"typingQueued"`
	EphemeralDropped int64 `json:"ephemeralDropped"`
}

type roomKey struct{ company, room string }

// userKey addresses every socket of one user in one company (T017.04).
type userKey struct{ company, user string }

// gatewaySub is one room subscription of one connection. Guarded by
// realtimeGateway.mu.
type gatewaySub struct {
	// after is the last event sequence passed through this subscription.
	after int64
	// gen identifies this authorization of the subscription. Frames carry it
	// and are dropped at write time once the subscription is revoked or
	// re-established.
	gen       uint64
	roomEpoch int64
	explicit  bool
	inbox     bool
	// T025: the sender's typing authorization, cached for this generation
	// (typingAuthTTL) so a denied socket cannot force repeated reads.
	typingAuthGen     uint64
	typingAuthAt      time.Time
	typingAllowed     bool
	typingRoomMembers int64
}

type gatewayFrame struct {
	room string // "" for connection-level frames
	gen  uint64
	data []byte
	// ephemeral frames (presence, typing, rate notices) are dropped first:
	// they never take the last quarter of a queue and are evicted before a
	// durable frame would overflow it (T025).
	ephemeral bool
}

type gatewayConn struct {
	id          uint64
	companyID   string
	userID      string
	sessionHash string
	accessEpoch int64
	request     *http.Request
	ws          *websocket.Conn
	ctx         context.Context
	cancel      context.CancelFunc
	lastSeen    atomic.Int64
	done        chan struct{}
	// T056: what the client said it supports, and how the socket ended for
	// the release guard: fault (closed by a server problem), cut (no close
	// frame from the client).
	capability int
	fault, cut atomic.Bool

	subs  map[string]*gatewaySub // guarded by realtimeGateway.mu
	inbox bool                   // guarded by realtimeGateway.mu
	// Read-sync revisions this socket was last told, when, and whether a
	// coalesced frame is scheduled (T017.04). Guarded by realtimeGateway.mu.
	readRevision, receiptRevision int64
	syncSentAt                    time.Time
	syncScheduled                 bool
	// moderationRevision is the newest T039 moderation notice this socket
	// was given (meeting_moderation_realtime.go). Guarded by realtimeGateway.mu.
	moderationRevision int64
	// T025 presence: this device's reported state, the people it watches
	// (validated) and coalescing of presence frames. Guarded by
	// realtimeGateway.mu. revoked: closed by a revocation (no grace).
	device            presenceDevice
	presenceReported  bool
	roster            map[string]rosterEntry
	presencePending   map[string]bool
	presenceSentAt    time.Time
	presenceScheduled bool
	revoked           bool
	// rosterRequested is the validated roster the client asked for (also
	// people not visible now), re-checked by every revalidation pass.
	rosterRequested []string
	// Client frame limiters, used only by the connection's read loop.
	presenceBucket, typingBucket tokenBucket
	rateLimitedAt                time.Time
	// rosterMu serializes roster changes (read loop and the deferred apply
	// of a throttled request: latest wins) and guards the fields below.
	rosterMu        sync.Mutex
	rosterBucket    tokenBucket
	rosterLatest    []string
	rosterHasLatest bool
	rosterTimer     bool

	qmu         sync.Mutex
	queue       []gatewayFrame
	overflowAt  []time.Time
	closing     bool
	closeCode   websocket.StatusCode
	closeReason string
	notify      chan struct{}
}

type gatewayCounters struct {
	hintsQueued, hintsDropped, overflows, slowDisconnects, revocations, passes atomic.Int64
	queueDepthMax                                                              atomic.Int64
	presenceFrames, presenceThrottled                                          atomic.Int64
	typingAccepted, typingThrottled, typingDenied, typingSuppressed            atomic.Int64
	ephemeralDropped, typingQueued                                             atomic.Int64
	// typingAuthReads counts typing authorization reads (tests).
	typingAuthReads atomic.Int64
}

type realtimeGateway struct {
	s      *Server
	cfg    RealtimeOptions
	broker *realtimeBroker
	stats  gatewayCounters
	// passMu serializes dispatcher passes (detect, dispatch, revalidate).
	passMu sync.Mutex
	// beforeWrite is a test hook that runs before every socket write.
	beforeWrite atomic.Pointer[func()]
	// beforeRegister is a test hook between the access check and the
	// registration of a socket (T056).
	beforeRegister atomic.Pointer[func()]

	// authorityFailures counts consecutive failed authority checks; it is
	// only touched inside a pass (passMu).
	authorityFailures int

	mu    sync.Mutex
	conns map[uint64]*gatewayConn
	rooms map[roomKey]map[uint64]*gatewayConn
	dirty map[roomKey]bool
	users map[userKey]map[uint64]*gatewayConn
	// dirtyUsers have a read-sync change to compare (T017.04).
	dirtyUsers map[userKey]bool
	// T025 ephemeral state: presence per user, watchers per watched user,
	// typing per room and the per-room typing limiters.
	presence            map[userKey]*presenceState
	watchers            map[userKey]map[uint64]*gatewayConn
	typing              map[roomKey]map[string]*typingEntry
	typingRooms         map[roomKey]*tokenBucket
	presenceRefreshedAt time.Time
	// heartbeatDue: a peer asked for our devices (it just started consuming).
	heartbeatDue bool
	// presenceWarmUntil ends the warm-up after the consumer started;
	// presenceRemoteKnown is the last evaluation of remoteKnownLocked.
	presenceWarmUntil   time.Time
	presenceRemoteKnown bool
	// replicaID marks this replica's broker entries (T025).
	replicaID  string
	typingJobs chan typingJob
	// captionHints are live caption hints to deliver (T045).
	captionHints chan captionHint
	nextID       uint64
	nextGen      uint64
	running      bool
	stopRun      context.CancelFunc
	draining     bool
	handlers     sync.WaitGroup
	runners      sync.WaitGroup
	wake         chan struct{}
}

func newRealtimeGateway(s *Server, options RealtimeOptions) *realtimeGateway {
	g := &realtimeGateway{s: s, cfg: options.withDefaults(), conns: map[uint64]*gatewayConn{}, rooms: map[roomKey]map[uint64]*gatewayConn{}, dirty: map[roomKey]bool{}, users: map[userKey]map[uint64]*gatewayConn{}, dirtyUsers: map[userKey]bool{}, wake: make(chan struct{}, 1),
		presence: map[userKey]*presenceState{}, watchers: map[userKey]map[uint64]*gatewayConn{}, typing: map[roomKey]map[string]*typingEntry{}, typingRooms: map[roomKey]*tokenBucket{}, replicaID: newID("rt"), typingJobs: make(chan typingJob, typingJobQueue), captionHints: make(chan captionHint, captionHintQueue)}
	g.broker = newRealtimeBroker(g)
	// With a broker, other replicas' devices are unknown until it is consumed.
	g.presenceRemoteKnown = !g.broker.configured()
	return g
}

// useRealtime replaces the gateway (tests and reconfiguration).
func (s *Server) useRealtime(options RealtimeOptions) {
	if s.realtime != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		_ = s.realtime.drain(ctx)
		cancel()
	}
	s.realtime = newRealtimeGateway(s, options)
}

func (g *realtimeGateway) setBeforeWrite(fn func()) { g.beforeWrite.Store(&fn) }

// publish wakes subscribers of a room after a commit, locally or through the
// broker. It never blocks the caller.
func (g *realtimeGateway) publish(company, room string) {
	if g == nil || company == "" || room == "" {
		return
	}
	g.broker.publish(roomKey{company, room})
}

func (g *realtimeGateway) signal() {
	select {
	case g.wake <- struct{}{}:
	default:
	}
}

// publishUser wakes the sockets of one user after their read state or the
// receipts they may see changed (T017.04), locally or through the broker.
func (g *realtimeGateway) publishUser(company, user string) {
	if g == nil || company == "" || user == "" {
		return
	}
	g.broker.publish(roomKey{company, realtimeUserKeyPrefix + user})
}

// markUserDirty schedules a read-sync comparison for a user this replica
// serves.
func (g *realtimeGateway) markUserDirty(key userKey) {
	g.mu.Lock()
	_, served := g.users[key]
	if served {
		g.dirtyUsers[key] = true
	}
	g.mu.Unlock()
	if served {
		g.signal()
	}
}

// markDirty schedules a dispatch for a room this replica serves.
func (g *realtimeGateway) markDirty(key roomKey) {
	if user, ok := strings.CutPrefix(key.room, realtimeUserKeyPrefix); ok {
		g.markUserDirty(userKey{key.company, user})
		return
	}
	g.mu.Lock()
	_, served := g.rooms[key]
	if served {
		g.dirty[key] = true
	}
	g.mu.Unlock()
	if served {
		g.signal()
	}
}

// markAllDirty recovers every subscribed room from the database, used when
// the wake-up source changes or may have lost messages.
func (g *realtimeGateway) markAllDirty() {
	g.mu.Lock()
	for key := range g.rooms {
		g.dirty[key] = true
	}
	g.mu.Unlock()
	g.signal()
}

func (g *realtimeGateway) register(c *gatewayConn) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.draining {
		return false
	}
	g.nextID++
	c.id = g.nextID
	g.conns[c.id] = c
	user := userKey{c.companyID, c.userID}
	if g.users[user] == nil {
		g.users[user] = map[uint64]*gatewayConn{}
	}
	g.users[user][c.id] = c
	g.handlers.Add(1)
	if !g.running {
		ctx, cancel := context.WithCancel(context.Background())
		g.running, g.stopRun = true, cancel
		g.resetRemoteKnownLocked()
		g.runners.Add(1)
		go func() {
			defer g.runners.Done()
			g.run(ctx)
		}()
	}
	return true
}

func (g *realtimeGateway) unregister(c *gatewayConn) {
	var presence []presenceQueued
	now := time.Now()
	g.mu.Lock()
	if _, ok := g.conns[c.id]; ok {
		delete(g.conns, c.id)
		for room := range c.subs {
			g.detach(c, room)
		}
		user := userKey{c.companyID, c.userID}
		if conns := g.users[user]; conns != nil {
			delete(conns, c.id)
			if len(conns) == 0 {
				delete(g.users, user)
				delete(g.dirtyUsers, user)
			}
		}
		// T025: the device keeps its state for the grace window.
		var device presenceDevice
		var grace bool
		presence, device, grace = g.presenceDisconnectedLocked(c, now)
		ttl := g.cfg.PresenceGrace
		if !grace {
			ttl = 0
		}
		// Under g.mu: ordered with heartbeats (see publishDevice).
		seen := time.Time{}
		if device.inUse() {
			seen = now
		}
		g.publishDevice(c, device, ttl, true, seen)
		if len(g.conns) == 0 && g.running {
			g.stopRun()
			g.running = false
			g.resetRemoteKnownLocked()
		}
		g.handlers.Done()
	}
	g.mu.Unlock()
	g.enqueuePresence(presence...)
}

// attach and detach maintain the room index. Callers hold g.mu.
func (g *realtimeGateway) attach(c *gatewayConn, room string) {
	key := roomKey{c.companyID, room}
	if g.rooms[key] == nil {
		g.rooms[key] = map[uint64]*gatewayConn{}
	}
	g.rooms[key][c.id] = c
}
func (g *realtimeGateway) detach(c *gatewayConn, room string) {
	g.typingDetachedLocked(c, room)
	delete(c.subs, room)
	key := roomKey{c.companyID, room}
	if conns := g.rooms[key]; conns != nil {
		delete(conns, c.id)
		if len(conns) == 0 {
			delete(g.rooms, key)
			delete(g.dirty, key)
		}
	}
}

// enqueue adds a frame to the connection's bounded queue. On overflow the
// queue collapses to one connection-wide refetch_required; repeated overflow
// within a minute disconnects the consumer. Memory per connection is
// therefore bounded by QueueLimit frames.
func (g *realtimeGateway) enqueue(c *gatewayConn, f gatewayFrame) bool {
	c.qmu.Lock()
	if c.closing {
		c.qmu.Unlock()
		return false
	}
	if f.ephemeral && len(c.queue) >= g.ephemeralQueueLimit() {
		// Near full: presence and typing give way to durable frames.
		c.qmu.Unlock()
		g.stats.ephemeralDropped.Add(1)
		return false
	}
	if len(c.queue) >= g.cfg.QueueLimit {
		// Evict ephemeral frames before a durable one would overflow.
		kept := c.queue[:0]
		for _, q := range c.queue {
			if q.ephemeral {
				g.stats.ephemeralDropped.Add(1)
				continue
			}
			kept = append(kept, q)
		}
		c.queue = kept
	}
	queued := true
	if len(c.queue) >= g.cfg.QueueLimit {
		queued = false
		now := time.Now()
		recent := c.overflowAt[:0]
		for _, at := range c.overflowAt {
			if now.Sub(at) < time.Minute {
				recent = append(recent, at)
			}
		}
		c.overflowAt = append(recent, now)
		g.stats.overflows.Add(1)
		c.queue = append(c.queue[:0], gatewayFrame{data: frameRefetchAll})
		if len(c.overflowAt) >= g.cfg.MaxOverflows {
			c.closing, c.closeCode, c.closeReason = true, websocket.StatusTryAgainLater, "Slow consumer."
			c.fault.Store(true)
			g.stats.slowDisconnects.Add(1)
		}
	} else {
		c.queue = append(c.queue, f)
		switch {
		case f.room != "" && f.ephemeral:
			g.stats.typingQueued.Add(1)
		case f.room != "":
			g.stats.hintsQueued.Add(1)
		}
	}
	depth := int64(len(c.queue))
	c.qmu.Unlock()
	for {
		old := g.stats.queueDepthMax.Load()
		if depth <= old || g.stats.queueDepthMax.CompareAndSwap(old, depth) {
			break
		}
	}
	select {
	case c.notify <- struct{}{}:
	default:
	}
	return queued
}

// ephemeralQueueLimit is the queue depth from which ephemeral frames are
// dropped: three quarters of QueueLimit, so durable frames keep the rest.
func (g *realtimeGateway) ephemeralQueueLimit() int {
	return max(1, g.cfg.QueueLimit*3/4)
}

// closeWith asks the writer to close the socket. flush keeps queued frames;
// otherwise the queue is replaced by final.
func (g *realtimeGateway) closeWith(c *gatewayConn, code websocket.StatusCode, reason string, flush bool, final ...gatewayFrame) {
	c.qmu.Lock()
	if c.closing {
		c.qmu.Unlock()
		return
	}
	c.closing, c.closeCode, c.closeReason = true, code, reason
	if !flush {
		c.queue = c.queue[:0]
	}
	c.queue = append(c.queue, final...)
	c.qmu.Unlock()
	select {
	case c.notify <- struct{}{}:
	default:
	}
}

// frameCurrent is the last fence before a socket write: a room frame is
// written only while the subscription it was authorized for still exists.
func (g *realtimeGateway) frameCurrent(c *gatewayConn, f gatewayFrame) bool {
	if f.room == "" {
		return true
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	sub := c.subs[f.room]
	return sub != nil && sub.gen == f.gen
}

// revokeSub ends one subscription and tells the client.
func (g *realtimeGateway) revokeSub(c *gatewayConn, room string) {
	g.mu.Lock()
	g.detach(c, room)
	g.mu.Unlock()
	g.stats.revocations.Add(1)
	g.enqueue(c, gatewayFrame{data: realtimeFrame(map[string]any{"type": "revoked", "conversationId": room})})
}

// revokeConn ends the whole connection after its session, company membership
// or access epoch changed. Queued hints are discarded.
func (g *realtimeGateway) revokeConn(c *gatewayConn) {
	g.mu.Lock()
	c.revoked = true
	for room := range c.subs {
		g.detach(c, room)
	}
	g.mu.Unlock()
	g.stats.revocations.Add(1)
	g.closeWith(c, websocket.StatusPolicyViolation, "Refresh current access.", false, gatewayFrame{data: frameRevokedAll})
}

// unavailableConn ends a connection whose authority could not be confirmed
// because the database failed, not because access was revoked. Its
// subscriptions end at once (fail closed: nothing more is delivered), queued
// hints are discarded, but there is no revoked frame and the close is 1012
// Service Restart: clients take the drain path, spreading their reconnect
// over a few seconds and resuming from their cursors instead of all
// re-reading every room at once against a recovering database. Access is
// checked again from scratch when they reconnect.
func (g *realtimeGateway) unavailableConn(c *gatewayConn) {
	g.mu.Lock()
	for room := range c.subs {
		g.detach(c, room)
	}
	g.mu.Unlock()
	c.fault.Store(true)
	g.closeWith(c, websocket.StatusServiceRestart, "Realtime authority unavailable.", false)
}

func (g *realtimeGateway) writeLoop(c *gatewayConn) {
	defer close(c.done)
	defer c.cancel()
	heartbeat := time.NewTicker(g.cfg.Heartbeat)
	defer heartbeat.Stop()
	for {
		select {
		case <-c.ctx.Done():
			return
		case <-c.notify:
		case <-heartbeat.C:
			if time.Since(time.Unix(0, c.lastSeen.Load())) > 2*g.cfg.Heartbeat {
				// No peer heartbeat: our own close frame is not a clean client exit.
				c.cut.Store(true)
				g.closeWith(c, websocket.StatusGoingAway, "Heartbeat timeout.", false)
			} else {
				g.enqueue(c, gatewayFrame{data: framePing})
			}
		}
		c.qmu.Lock()
		frames := c.queue
		c.queue = nil
		closing, code, reason := c.closing, c.closeCode, c.closeReason
		c.qmu.Unlock()
		for _, f := range frames {
			if !g.frameCurrent(c, f) {
				g.stats.hintsDropped.Add(1)
				continue
			}
			if hook := g.beforeWrite.Load(); hook != nil && *hook != nil {
				(*hook)()
			}
			ctx, cancel := context.WithTimeout(c.ctx, g.cfg.WriteTimeout)
			e := c.ws.Write(ctx, websocket.MessageText, f.data)
			cancel()
			if e != nil {
				// Returning cancels the reader, which can otherwise miss this cut.
				if !closing && c.ctx.Err() == nil && websocket.CloseStatus(e) == -1 {
					c.cut.Store(true)
				}
				return
			}
		}
		if closing {
			_ = c.ws.Close(code, reason)
			return
		}
	}
}

// run is the dispatcher. It runs while this replica has connections.
func (g *realtimeGateway) run(ctx context.Context) {
	mode := ""
	poll := time.NewTicker(time.Hour)
	revalidate := time.NewTicker(g.cfg.RevalidateInterval)
	authority := time.NewTicker(g.cfg.AuthorityInterval)
	sweep := time.NewTicker(g.cfg.PresenceSweep)
	g.runners.Add(2)
	go func() {
		defer g.runners.Done()
		g.typingWorker(ctx)
	}()
	go func() {
		defer g.runners.Done()
		g.captionWorker(ctx)
	}()
	var stopConsumer context.CancelFunc
	defer func() {
		poll.Stop()
		revalidate.Stop()
		authority.Stop()
		sweep.Stop()
		if stopConsumer != nil {
			stopConsumer()
		}
	}()
	for {
		if current := g.broker.currentMode(); current != mode {
			changed := mode != ""
			mode = current
			if stopConsumer != nil {
				stopConsumer()
				stopConsumer = nil
			}
			interval := g.cfg.PollInterval
			if mode == realtimeBrokerRedis {
				interval = g.cfg.SafetyInterval
				consumer, cancel := context.WithCancel(ctx)
				stopConsumer = cancel
				go g.broker.consume(consumer)
			}
			poll.Reset(interval)
			if changed {
				// The wake-up source changed: recover every room from the database.
				g.markAllDirty()
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-g.wake:
		case <-g.broker.changed:
			continue
		case <-poll.C:
			g.pass(func() { g.detectChanges(ctx) })
		case <-revalidate.C:
			g.pass(func() {
				g.revalidate(ctx)
				g.revalidatePresence(ctx)
			})
		case <-authority.C:
			g.pass(func() { g.checkConnectionAuthority(ctx) })
		case <-sweep.C:
			g.sweepEphemeral(time.Now())
			continue
		}
		g.pass(func() { g.dispatchDirty(ctx) })
	}
}

func (g *realtimeGateway) pass(fn func()) {
	g.passMu.Lock()
	defer g.passMu.Unlock()
	fn()
}

// subRef is a snapshot of one subscription taken under g.mu.
type subRef struct {
	conn      *gatewayConn
	room      string
	gen       uint64
	after     int64
	roomEpoch int64
}

func (g *realtimeGateway) snapshot(filter func(roomKey) bool) map[string][]subRef {
	out := map[string][]subRef{}
	g.mu.Lock()
	defer g.mu.Unlock()
	for key, conns := range g.rooms {
		if filter != nil && !filter(key) {
			continue
		}
		for _, c := range conns {
			if sub := c.subs[key.room]; sub != nil {
				out[key.company] = append(out[key.company], subRef{conn: c, room: key.room, gen: sub.gen, after: sub.after, roomEpoch: sub.roomEpoch})
			}
		}
	}
	return out
}

// detectChanges marks rooms whose event high-water mark passed a subscriber's
// cursor. One indexed read per company and 500 rooms, however many sockets.
func (g *realtimeGateway) detectChanges(ctx context.Context) {
	g.detectUserChanges(ctx)
	for company, refs := range g.snapshot(nil) {
		lowest := map[string]int64{}
		for _, ref := range refs {
			if after, ok := lowest[ref.room]; !ok || ref.after < after {
				lowest[ref.room] = ref.after
			}
		}
		rooms := make([]string, 0, len(lowest))
		for room := range lowest {
			rooms = append(rooms, room)
		}
		for _, chunk := range chunkStrings(rooms, 500) {
			var rows []struct {
				ID        string
				NextEvent int64
			}
			if e := g.s.db.WithContext(context.WithoutCancel(ctx)).Model(&Conversation{}).Select("id, next_event").Where("company_id = ? AND id IN ?", company, chunk).Scan(&rows).Error; e != nil {
				if ctx.Err() == nil {
					slog.Warn("realtime change detection failed", "error", e)
				}
				return
			}
			found := map[string]bool{}
			for _, row := range rows {
				found[row.ID] = true
				if row.NextEvent > lowest[row.ID] {
					g.markDirty(roomKey{company, row.ID})
				}
			}
			for _, room := range chunk {
				if !found[room] {
					g.markDirty(roomKey{company, room})
				}
			}
		}
	}
}

// gatewayAuthority is the current access state read in one snapshot.
type gatewayAuthority struct {
	sessions    map[string]SessionRecord
	users       map[string]User
	memberships map[string]Membership
	members     map[string]map[string]ConversationMember // room -> user -> active member row
	bans        map[string]map[string]bool               // room -> user -> public ban (T020)
}

func loadGatewayAuthority(tx *gorm.DB, company string, refs []subRef) (gatewayAuthority, error) {
	a := gatewayAuthority{sessions: map[string]SessionRecord{}, users: map[string]User{}, memberships: map[string]Membership{}, members: map[string]map[string]ConversationMember{}, bans: map[string]map[string]bool{}}
	userSet, hashSet, roomSet := map[string]bool{}, map[string]bool{}, map[string]bool{}
	for _, ref := range refs {
		userSet[ref.conn.userID], hashSet[ref.conn.sessionHash] = true, true
		if ref.room != "" {
			roomSet[ref.room] = true
		}
	}
	users, hashes, rooms := setKeys(userSet), setKeys(hashSet), setKeys(roomSet)
	if len(users) == 0 {
		return a, nil
	}
	var sessions []SessionRecord
	if e := tx.Where("token_hash IN ?", hashes).Find(&sessions).Error; e != nil {
		return a, e
	}
	for _, s := range sessions {
		a.sessions[s.TokenHash] = s
	}
	var people []User
	if e := tx.Where("id IN ?", users).Find(&people).Error; e != nil {
		return a, e
	}
	for _, u := range people {
		a.users[u.ID] = u
	}
	var memberships []Membership
	if e := tx.Where("company_id = ? AND user_id IN ?", company, users).Find(&memberships).Error; e != nil {
		return a, e
	}
	for _, m := range memberships {
		a.memberships[m.UserID] = m
	}
	for _, chunk := range chunkStrings(rooms, 500) {
		var members []ConversationMember
		if e := tx.Where("company_id = ? AND conversation_id IN ? AND user_id IN ? AND active = ?", company, chunk, users, true).Find(&members).Error; e != nil {
			return a, e
		}
		for _, cm := range members {
			if a.members[cm.ConversationID] == nil {
				a.members[cm.ConversationID] = map[string]ConversationMember{}
			}
			a.members[cm.ConversationID][cm.UserID] = cm
		}
		var bans []ConnectRoomBan
		if e := tx.Where("company_id = ? AND conversation_id IN ? AND user_id IN ?", company, chunk, users).Find(&bans).Error; e != nil {
			return a, e
		}
		for _, b := range bans {
			if a.bans[b.ConversationID] == nil {
				a.bans[b.ConversationID] = map[string]bool{}
			}
			a.bans[b.ConversationID][b.UserID] = true
		}
	}
	return a, nil
}

// connValid: the session is current, the user is not suspended, and the
// company membership is active with the access epoch the socket opened with.
func (a gatewayAuthority) connValid(c *gatewayConn) bool {
	session, ok := a.sessions[c.sessionHash]
	m, member := a.memberships[c.userID]
	return ok && validCurrentSession(session, a.users[c.userID]) && member && m.Active && m.AccessEpoch == c.accessEpoch
}

// roomAccess mirrors conversationAccess through resolveRoomWindow (T020): an
// active member row, or any active company member for a public room it is
// not banned from. It returns the room epoch and the start of the readable
// history.
func (a gatewayAuthority) roomAccess(conv Conversation, user string) (bool, int64, int64) {
	var row *ConversationMember
	if cm, member := a.members[conv.ID][user]; member {
		row = &cm
	}
	w := resolveRoomWindow(conv, row, a.bans[conv.ID][user])
	if w.previewOnly() {
		// T020: no live subscription without readable history (see subscribe).
		return false, 0, 0
	}
	return w.Allowed, w.Epoch, w.From
}

// readSnapshot runs fn in one read-only snapshot (REPEATABLE READ on
// PostgreSQL). Gateway reads are short and bounded, so they are not cancelled
// mid-query when the dispatcher stops: with SQLite a cancellation interrupts
// the shared connection and can fail an unrelated request's next query.
func (g *realtimeGateway) readSnapshot(ctx context.Context, fn func(*gorm.DB) error) error {
	var options []*sql.TxOptions
	if g.s.db.Dialector.Name() == "postgres" {
		options = append(options, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	}
	return g.s.db.WithContext(context.WithoutCancel(ctx)).Transaction(fn, options...)
}

func (g *realtimeGateway) dispatchDirty(ctx context.Context) {
	g.dispatchDirtyUsers(ctx)
	for round := 0; round < 8; round++ {
		g.mu.Lock()
		if len(g.dirty) == 0 {
			g.mu.Unlock()
			return
		}
		dirty := g.dirty
		g.dirty = map[roomKey]bool{}
		g.mu.Unlock()
		g.stats.passes.Add(1)
		for company, refs := range g.snapshot(func(key roomKey) bool { return dirty[key] }) {
			g.dispatchCompany(ctx, company, refs)
		}
	}
	g.signal()
}

type gatewayAction struct {
	ref      subRef
	frames   [][]byte
	newAfter int64
	revoke   bool
	high     int64
}

// dispatchCompany reads new events and the current authority in one snapshot
// and fans the authorized hints out. No socket I/O happens in the snapshot.
func (g *realtimeGateway) dispatchCompany(ctx context.Context, company string, refs []subRef) {
	lowest := map[string]int64{}
	for _, ref := range refs {
		if after, ok := lowest[ref.room]; !ok || ref.after < after {
			lowest[ref.room] = ref.after
		}
	}
	rooms := make([]string, 0, len(lowest))
	for room := range lowest {
		rooms = append(rooms, room)
	}
	convs := map[string]Conversation{}
	events := map[string][]CommunicationEvent{}
	audience := map[string]map[string]CommunicationAudience{}
	var authority gatewayAuthority
	e := g.readSnapshot(ctx, func(tx *gorm.DB) error {
		var rows []Conversation
		for _, chunk := range chunkStrings(rooms, 500) {
			if e := tx.Where("company_id = ? AND id IN ?", company, chunk).Find(&rows).Error; e != nil {
				return e
			}
			for _, c := range rows {
				convs[c.ID] = c
			}
		}
		ids := []string{}
		for room, from := range lowest {
			if conv, ok := convs[room]; !ok || conv.NextEvent <= from {
				continue
			}
			var list []CommunicationEvent
			if e := tx.Where("company_id = ? AND conversation_id = ? AND sequence > ?", company, room, from).Order("sequence").Limit(int(g.cfg.ResumeLimit) + 1).Find(&list).Error; e != nil {
				return e
			}
			events[room] = list
			for _, event := range list {
				ids = append(ids, event.ID)
			}
		}
		var e error
		if authority, e = loadGatewayAuthority(tx, company, refs); e != nil {
			return e
		}
		users := []string{}
		for user := range authority.users {
			users = append(users, user)
		}
		for _, chunk := range chunkStrings(ids, 500) {
			var rows []CommunicationAudience
			if e := tx.Where("event_id IN ? AND user_id IN ?", chunk, users).Find(&rows).Error; e != nil {
				return e
			}
			for _, row := range rows {
				if audience[row.EventID] == nil {
					audience[row.EventID] = map[string]CommunicationAudience{}
				}
				audience[row.EventID][row.UserID] = row
			}
		}
		return nil
	})
	if e != nil {
		if ctx.Err() == nil {
			slog.Warn("realtime dispatch failed; retrying", "error", e)
			// Retry on the next detector pass; nothing was advanced.
		}
		return
	}
	actions := []gatewayAction{}
	revokeConns := map[*gatewayConn]bool{}
	for _, ref := range refs {
		if revokeConns[ref.conn] {
			continue
		}
		if !authority.connValid(ref.conn) {
			revokeConns[ref.conn] = true
			continue
		}
		conv, exists := convs[ref.room]
		allowed, epoch, from := false, int64(0), int64(0)
		if exists {
			allowed, epoch, from = authority.roomAccess(conv, ref.conn.userID)
		}
		if !allowed || epoch != ref.roomEpoch {
			actions = append(actions, gatewayAction{ref: ref, revoke: true})
			continue
		}
		action := gatewayAction{ref: ref, newAfter: ref.after, high: conv.NextEvent}
		if conv.NextEvent-ref.after > g.cfg.ResumeLimit {
			// Too far behind to replay as hints: the client re-reads over HTTP.
			action.frames = append(action.frames, realtimeFrame(map[string]any{"type": "refetch_required", "conversationId": ref.room}))
			action.newAfter = conv.NextEvent
			actions = append(actions, action)
			continue
		}
		membership := authority.memberships[ref.conn.userID]
		for _, event := range events[ref.room] {
			if event.Sequence <= ref.after {
				continue
			}
			action.newAfter = event.Sequence
			a, ok := audience[event.ID][ref.conn.userID]
			if !ok || a.MembershipEpoch != membership.AccessEpoch || a.RecipientEpoch != epoch {
				continue
			}
			if event.MessageSequence != 0 && event.MessageSequence < from {
				continue
			}
			action.frames = append(action.frames, realtimeFrame(map[string]any{"type": "hint", "conversationId": event.ConversationID, "eventId": event.ID, "eventSequence": event.Sequence, "eventKind": event.Kind}))
		}
		if len(events[ref.room]) == 0 && conv.NextEvent > action.newAfter {
			// Nothing readable is left below the high-water mark: move on.
			action.newAfter = conv.NextEvent
		}
		actions = append(actions, action)
	}
	g.apply(company, actions, revokeConns)
}

// apply advances cursors and queues frames for subscriptions that did not
// change during the pass; revocations end subscriptions or connections.
func (g *realtimeGateway) apply(company string, actions []gatewayAction, revokeConns map[*gatewayConn]bool) {
	type queued struct {
		conn  *gatewayConn
		frame gatewayFrame
	}
	out := []queued{}
	revokeSubs := []subRef{}
	g.mu.Lock()
	for _, action := range actions {
		ref := action.ref
		sub := ref.conn.subs[ref.room]
		if sub == nil || sub.gen != ref.gen {
			continue
		}
		if action.revoke {
			revokeSubs = append(revokeSubs, ref)
			continue
		}
		if action.newAfter > sub.after {
			sub.after = action.newAfter
		}
		for _, frame := range action.frames {
			out = append(out, queued{ref.conn, gatewayFrame{room: ref.room, gen: ref.gen, data: frame}})
		}
		if sub.after < action.high {
			// Paged: continue in the next round.
			g.dirty[roomKey{company, ref.room}] = true
		}
	}
	g.mu.Unlock()
	for _, q := range out {
		g.enqueue(q.conn, q.frame)
	}
	for _, ref := range revokeSubs {
		g.revokeSub(ref.conn, ref.room)
	}
	for c := range revokeConns {
		g.revokeConn(c)
	}
}

// authorityFailureLimit is how many consecutive authority checks may fail
// before the gateway fails closed and ends every connection it could not
// check. At the default 1 s interval that is about 2 s, the stream
// invalidation target; clients reconnect and are re-authorized from scratch.
// Those closes use unavailableConn (1012, no revoked frame), so a database
// outage does not look like a revocation and does not trigger a refetch
// storm; 1008 with the revoked frame stays reserved for real revocations.
const authorityFailureLimit = 2

// authorityChunk bounds the IN lists of one authority query.
const authorityChunk = 500

// checkConnectionAuthority closes every connection whose session, account or
// company membership is no longer current (T018). It reads sessions, users
// and the (company, user) memberships of all connected companies together:
// the query count grows with the number of connections per chunk, never with
// the number of companies, so the pass stays short under passMu. Rooms are
// left to the dispatcher and the full revalidation.
func (g *realtimeGateway) checkConnectionAuthority(ctx context.Context) {
	g.mu.Lock()
	conns := make([]*gatewayConn, 0, len(g.conns))
	for _, c := range g.conns {
		conns = append(conns, c)
	}
	g.mu.Unlock()
	if len(conns) == 0 {
		g.authorityFailures = 0
		return
	}
	var authority connectionAuthority
	e := g.readSnapshot(ctx, func(tx *gorm.DB) error {
		var e error
		authority, e = loadConnectionAuthority(tx, conns)
		return e
	})
	if e != nil {
		if ctx.Err() != nil {
			return
		}
		g.authorityFailures++
		if g.authorityFailures < authorityFailureLimit {
			slog.Warn("realtime authority check failed; retrying", "error_class", "database")
			return
		}
		// Fail closed: authority could not be confirmed for too long.
		slog.Error("realtime authority unavailable; closing connections", "connections", len(conns))
		for _, c := range conns {
			g.unavailableConn(c)
		}
		return
	}
	g.authorityFailures = 0
	revoke := map[string]map[*gatewayConn]bool{}
	for _, c := range conns {
		if !authority.valid(c) {
			if revoke[c.companyID] == nil {
				revoke[c.companyID] = map[*gatewayConn]bool{}
			}
			revoke[c.companyID][c] = true
		}
	}
	for company, set := range revoke {
		g.apply(company, nil, set)
	}
}

// connectionAuthority is the session, account and company-membership state of
// a set of connections, read in one snapshot.
type connectionAuthority struct {
	sessions    map[string]SessionRecord
	users       map[string]User
	memberships map[string]Membership // company + "\x00" + user
}

func membershipKey(company, user string) string { return company + "\x00" + user }

func loadConnectionAuthority(tx *gorm.DB, conns []*gatewayConn) (connectionAuthority, error) {
	a := connectionAuthority{sessions: map[string]SessionRecord{}, users: map[string]User{}, memberships: map[string]Membership{}}
	userSet, hashSet, companySet := map[string]bool{}, map[string]bool{}, map[string]bool{}
	for _, c := range conns {
		userSet[c.userID], hashSet[c.sessionHash], companySet[c.companyID] = true, true, true
	}
	users, hashes := setKeys(userSet), setKeys(hashSet)
	for _, chunk := range chunkStrings(hashes, authorityChunk) {
		var sessions []SessionRecord
		if e := tx.Where("token_hash IN ?", chunk).Find(&sessions).Error; e != nil {
			return a, e
		}
		for _, s := range sessions {
			a.sessions[s.TokenHash] = s
		}
	}
	for _, chunk := range chunkStrings(users, authorityChunk) {
		var people []User
		if e := tx.Where("id IN ?", chunk).Find(&people).Error; e != nil {
			return a, e
		}
		for _, u := range people {
			a.users[u.ID] = u
		}
		// One membership query per user chunk, whatever the number of
		// connected companies (idx_memberships_user_id); memberships in
		// companies nobody is connected to are dropped here.
		var memberships []Membership
		if e := tx.Where("user_id IN ?", chunk).Find(&memberships).Error; e != nil {
			return a, e
		}
		for _, m := range memberships {
			if companySet[m.CompanyID] {
				a.memberships[membershipKey(m.CompanyID, m.UserID)] = m
			}
		}
	}
	return a, nil
}

// valid mirrors gatewayAuthority.connValid for the connection's own company.
func (a connectionAuthority) valid(c *gatewayConn) bool {
	session, ok := a.sessions[c.sessionHash]
	m, member := a.memberships[membershipKey(c.companyID, c.userID)]
	return ok && validCurrentSession(session, a.users[c.userID]) && member && m.Active && m.AccessEpoch == c.accessEpoch
}

// revalidate re-authorizes every subscription (so a revoked one is told
// promptly even when its room is quiet) and adds rooms the user joined to
// inbox subscriptions.
func (g *realtimeGateway) revalidate(ctx context.Context) {
	g.mu.Lock()
	inbox := map[string][]*gatewayConn{}
	all := map[string][]*gatewayConn{}
	for _, c := range g.conns {
		all[c.companyID] = append(all[c.companyID], c)
		if c.inbox {
			inbox[c.companyID] = append(inbox[c.companyID], c)
		}
	}
	g.mu.Unlock()
	byCompany := g.snapshot(nil)
	for company, list := range all {
		refs := byCompany[company]
		conns := inbox[company]
		// Every connection's session and company access is checked, also
		// when it has no subscriptions yet.
		for _, c := range list {
			refs = append(refs, subRef{conn: c})
		}
		rooms := map[string]bool{}
		for _, ref := range refs {
			if ref.room != "" {
				rooms[ref.room] = true
			}
		}
		convs := map[string]Conversation{}
		var authority gatewayAuthority
		type joined struct {
			ConversationID string
			UserID         string
			Epoch          int64
			NextEvent      int64
		}
		var memberRooms []joined
		e := g.readSnapshot(ctx, func(tx *gorm.DB) error {
			for _, chunk := range chunkStrings(setKeys(rooms), 500) {
				var rows []Conversation
				if e := tx.Where("company_id = ? AND id IN ?", company, chunk).Find(&rows).Error; e != nil {
					return e
				}
				for _, c := range rows {
					convs[c.ID] = c
				}
			}
			var e error
			if authority, e = loadGatewayAuthority(tx, company, refs); e != nil {
				return e
			}
			if len(conns) == 0 {
				return nil
			}
			users := map[string]bool{}
			for _, c := range conns {
				users[c.userID] = true
			}
			return tx.Table("conversation_members AS cm").Select("cm.conversation_id, cm.user_id, cm.epoch, c.next_event").
				Joins("JOIN conversations c ON c.company_id = cm.company_id AND c.id = cm.conversation_id").
				Where("cm.company_id = ? AND cm.user_id IN ? AND cm.active = ?", company, setKeys(users), true).
				Order("cm.conversation_id").Scan(&memberRooms).Error
		})
		if e != nil {
			if ctx.Err() == nil {
				slog.Warn("realtime revalidation failed; retrying", "error", e)
			}
			continue
		}
		actions := []gatewayAction{}
		revokeConns := map[*gatewayConn]bool{}
		for _, ref := range refs {
			if !authority.connValid(ref.conn) {
				revokeConns[ref.conn] = true
				continue
			}
			if ref.room == "" {
				continue
			}
			conv, exists := convs[ref.room]
			allowed, epoch := false, int64(0)
			if exists {
				allowed, epoch, _ = authority.roomAccess(conv, ref.conn.userID)
			}
			if !allowed || epoch != ref.roomEpoch {
				actions = append(actions, gatewayAction{ref: ref, revoke: true})
			}
		}
		g.apply(company, actions, revokeConns)
		// Rooms the user joined since the inbox subscription was made.
		added := []struct {
			conn  *gatewayConn
			frame gatewayFrame
		}{}
		g.mu.Lock()
		for _, c := range conns {
			if revokeConns[c] || g.conns[c.id] == nil {
				continue
			}
			for _, row := range memberRooms {
				if row.UserID != c.userID {
					continue
				}
				if gen, ok := g.addInboxSub(c, row.ConversationID, row.Epoch, row.NextEvent); ok {
					added = append(added, struct {
						conn  *gatewayConn
						frame gatewayFrame
					}{c, gatewayFrame{room: row.ConversationID, gen: gen, data: realtimeFrame(map[string]any{"type": "ready", "conversationId": row.ConversationID, "eventSequence": row.NextEvent, "inbox": true})}})
				}
			}
		}
		g.mu.Unlock()
		for _, a := range added {
			g.enqueue(a.conn, a.frame)
		}
	}
}

// addInboxSub adds a passive inbox subscription. Callers hold g.mu.
func (g *realtimeGateway) addInboxSub(c *gatewayConn, room string, epoch, high int64) (uint64, bool) {
	if sub := c.subs[room]; sub != nil {
		sub.inbox = true
		return 0, false
	}
	if len(c.subs) >= g.cfg.MaxSubscriptions {
		return 0, false
	}
	g.nextGen++
	c.subs[room] = &gatewaySub{after: high, gen: g.nextGen, roomEpoch: epoch, inbox: true}
	g.attach(c, room)
	return g.nextGen, true
}

func (g *realtimeGateway) isDraining() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.draining
}

// drain stops accepting sockets, flushes every connection's queue, closes it
// with Going Away (clients reconnect, possibly to another replica, and resume
// from their cursor) and stops the broker after flushing pending wake-ups.
func (g *realtimeGateway) drain(ctx context.Context) error {
	g.mu.Lock()
	g.draining = true
	conns := make([]*gatewayConn, 0, len(g.conns))
	for _, c := range g.conns {
		conns = append(conns, c)
	}
	g.mu.Unlock()
	for _, c := range conns {
		g.closeWith(c, websocket.StatusGoingAway, "Server restarting.", true)
	}
	finished := make(chan struct{})
	go func() {
		g.handlers.Wait()
		close(finished)
	}()
	var err error
	select {
	case <-finished:
	case <-ctx.Done():
		for _, c := range conns {
			c.ws.CloseNow()
		}
		err = ctx.Err()
	}
	g.broker.close(ctx)
	g.mu.Lock()
	if g.running {
		g.stopRun()
		g.running = false
		g.resetRemoteKnownLocked()
	}
	g.mu.Unlock()
	// Wait for an in-flight dispatcher pass, so nothing reads the database
	// after drain returns.
	stopped := make(chan struct{})
	go func() {
		g.runners.Wait()
		close(stopped)
	}()
	select {
	case <-stopped:
	case <-ctx.Done():
		err = ctx.Err()
	}
	return err
}

// DrainRealtime drains the v2 gateway during shutdown (T015.04).
func (s *Server) DrainRealtime(ctx context.Context) error {
	if s.realtime == nil {
		return nil
	}
	return s.realtime.drain(ctx)
}

// RealtimeStats reports the gateway state and broker lag (T015.04).
func (s *Server) RealtimeStats() RealtimeStats {
	g := s.realtime
	g.mu.Lock()
	stats := RealtimeStats{Broker: g.broker.currentMode(), BrokerConfigured: g.broker.configured(), Disabled: g.cfg.Disabled, Draining: g.draining, Connections: len(g.conns), QueueLimit: g.cfg.QueueLimit}
	for _, c := range g.conns {
		stats.Subscriptions += len(c.subs)
		stats.PresenceWatched += len(c.roster)
	}
	g.mu.Unlock()
	stats.PresenceFrames, stats.PresenceThrottled = g.stats.presenceFrames.Load(), g.stats.presenceThrottled.Load()
	stats.TypingAccepted, stats.TypingThrottled = g.stats.typingAccepted.Load(), g.stats.typingThrottled.Load()
	stats.TypingDenied, stats.TypingSuppressed = g.stats.typingDenied.Load(), g.stats.typingSuppressed.Load()
	stats.EphemeralDropped, stats.TypingQueued = g.stats.ephemeralDropped.Load(), g.stats.typingQueued.Load()
	stats.QueueDepthMax = int(g.stats.queueDepthMax.Load())
	stats.HintsQueued, stats.HintsDropped = g.stats.hintsQueued.Load(), g.stats.hintsDropped.Load()
	stats.Overflows, stats.SlowDisconnects = g.stats.overflows.Load(), g.stats.slowDisconnects.Load()
	stats.Revocations, stats.DispatchPasses = g.stats.revocations.Load(), g.stats.passes.Load()
	b := g.broker
	stats.BrokerPublished, stats.BrokerConsumed, stats.BrokerPublishDropped = b.published.Load(), b.consumed.Load(), b.publishDropped.Load()
	stats.BrokerPending, stats.BrokerErrors, stats.BrokerFallbacks = len(b.pending), b.errors.Load(), b.fallbacks.Load()
	stats.BrokerLagMs, stats.BrokerLagMaxMs = b.lagMs.Load(), b.lagMaxMs.Load()
	stats.BrokerPinned, stats.BrokerRepromotions = b.isPinned(), b.repromotions.Load()
	stats.BrokerBestEffortPublished, stats.BrokerBestEffortErrors = b.bestEffortPublished.Load(), b.bestEffortErrors.Load()
	return stats
}

// logRealtimeStats records gateway and broker lag once a minute alongside the
// worker backlog (there is no metrics exporter in this process).
func (s *Server) logRealtimeStats() {
	if s.realtime == nil {
		return
	}
	stats := s.RealtimeStats()
	s.realtime.broker.lagMaxMs.Store(0)
	if stats.Connections == 0 && stats.BrokerErrors == 0 && stats.BrokerPending == 0 {
		return
	}
	slog.Info("realtime gateway", "broker", stats.Broker, "connections", stats.Connections, "subscriptions", stats.Subscriptions, "queueDepthMax", stats.QueueDepthMax, "overflows", stats.Overflows, "slowDisconnects", stats.SlowDisconnects, "revocations", stats.Revocations, "brokerLagMs", stats.BrokerLagMs, "brokerLagMaxMs", stats.BrokerLagMaxMs, "brokerPending", stats.BrokerPending, "brokerErrors", stats.BrokerErrors, "brokerFallbacks", stats.BrokerFallbacks, "brokerPinned", stats.BrokerPinned, "brokerRepromotions", stats.BrokerRepromotions, "brokerBestEffortErrors", stats.BrokerBestEffortErrors)
}

func setKeys(set map[string]bool) []string {
	out := make([]string, 0, len(set))
	for k := range set {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func chunkStrings(values []string, size int) [][]string {
	out := [][]string{}
	for len(values) > size {
		out = append(out, values[:size])
		values = values[size:]
	}
	if len(values) > 0 {
		out = append(out, values)
	}
	return out
}
