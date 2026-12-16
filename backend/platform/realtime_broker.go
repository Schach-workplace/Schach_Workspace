package platform

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"strconv"
	"sync"
	"sync/atomic"
	"time"
)

// Connect 2.0 T015.03/.04: optional Redis Streams wake-up broker.
//
// The broker carries only "room R of company C may have new events" (IDs and
// a publish timestamp), never event content or authorization. Every replica
// reads the stream independently from its own position (no consumer group:
// each gateway must see every wake-up for its local subscribers) and then
// reads the events and current authority from PostgreSQL. A lost, trimmed or
// delayed broker message therefore only delays a hint until the safety sweep.
//
// The mode says how this replica *receives* wake-ups. Publishing is separate:
// every replica with a configured Redis publishes its commits to the stream,
// also while it receives in-process, so a peer still consuming Redis sees
// them at broker speed rather than after its 5 s safety sweep.
//
//   - redis: consume the stream (detector at the safety period); publish
//     through Redis (a failure falls back).
//   - inprocess, automatic fallback: any publish or consume error switches
//     here; rooms are recovered from the database and the detector runs at
//     the fast rate. Wake-ups are still published to Redis best effort
//     (bounded, non-blocking, errors only counted), and Redis is re-probed
//     every ReprobeInterval (backing off to 1 min) until it answers, then
//     the replica returns to redis on its own.
//   - inprocess, pinned: chosen by an operator (PUT
//     /api/platform/realtime-gateway {"broker":"inprocess"}) or by
//     CONNECT_REALTIME_BROKER=inprocess. Never re-promoted automatically;
//     best-effort publishing continues while Redis is configured. To stop all
//     Redis traffic, unset CONNECT_REDIS_URL. Selecting redis (which probes
//     first) clears the pin.
//
// T025 adds ephemeral entries: presence of devices, typing changes and
// last-seen setting changes ("k" names the kind, "o" the publishing replica,
// which ignores its own entries). They carry IDs and states only, never
// content. They go to their own stream (RedisStream + ":ephemeral"), read in
// the same XREAD as the wake-ups, so their memory is bounded on its own: each
// XADD trims it to about realtimeEphemeralMaxLen entries, and at most every
// realtimeEphemeralTrimEvery an XTRIM MINID drops entries older than
// realtimeEphemeralMaxAge (nothing there matters after a device TTL). Entry
// size is bounded too (a heartbeat holds at most presenceHeartbeatChunk
// devices), so the wake-up stream stays as small as before T025.
// They are published only while Redis is configured and are never recovered
// from the database: a lost entry is corrected by the next refresh or expiry.
// They wait in their own bounded queue (brokerEphemeralQueue), which the
// publisher drains only while no wake-up is pending, so presence and typing
// can neither delay nor displace a room wake-up; a full queue drops the
// ephemeral entry (counted as ephemeralDropped, not publishDropped). Device
// refreshes go out as one heartbeat entry per replica (kind "h", chunks of
// presenceHeartbeatChunk devices), and a replica that starts consuming asks
// its peers for one at once (kind "q").
//
// The client below speaks the small part of RESP2 the broker needs, so the
// default build has no Redis dependency at all.

const (
	realtimeStreamMaxLen = "100000"
	// brokerEphemeralQueue bounds presence and typing entries waiting for the
	// publisher, separately from the 4096 room wake-ups.
	brokerEphemeralQueue = 1024
	// The ephemeral stream's bounds: about 2048 entries of at most one full
	// heartbeat chunk (~11 KB with today's IDs, ~20 KB at the schema's
	// longest IDs), so ~23 MB (at most ~40 MB) in the worst case, and nothing
	// older than two minutes once trimmed. Before T025's own entries the
	// wake-up stream alone held up to 100000 entries of ~100 bytes.
	realtimeEphemeralMaxLen    = "2048"
	realtimeEphemeralMaxAge    = 2 * time.Minute
	realtimeEphemeralTrimEvery = 10 * time.Second
)

// ephemeralStream is the stream for presence, typing and setting entries.
func ephemeralStream(stream string) string { return stream + ":ephemeral" }

// ephemeralTrimArgs is the age trim of the ephemeral stream at now.
func ephemeralTrimArgs(stream string, now time.Time) []string {
	minID := strconv.FormatInt(now.Add(-realtimeEphemeralMaxAge).UnixMilli(), 10) + "-0"
	return []string{"XTRIM", ephemeralStream(stream), "MINID", "~", minID}
}

var (
	errBrokerNotConfigured = &apiError{409, "broker_not_configured", "No Redis broker is configured for this process.", nil}
	errBrokerUnavailable   = &apiError{503, "broker_unavailable", "The Redis broker did not answer; the gateway stays in-process.", nil}
)

type realtimeBroker struct {
	g       *realtimeGateway
	cfg     RealtimeOptions
	mu      sync.Mutex
	mode    string
	pinned  bool // guarded by mu: in-process by operator choice
	closed  bool // guarded by mu: the gateway is draining
	changed chan struct{}
	stop    chan struct{}

	pubMu      sync.Mutex
	pub        *respConn
	trimmedAt  time.Time // guarded by pubMu: last ephemeral age trim
	pending    chan brokerItem
	ephemeral  chan []string
	publishing atomic.Bool
	reading    atomic.Bool
	reprobing  atomic.Bool
	// bestEffortUntil (unix ns): after a best-effort failure, wake-ups are
	// skipped (and counted as dropped) for a second instead of redialling.
	bestEffortUntil atomic.Int64

	published, consumed, publishDropped, errors, fallbacks atomic.Int64
	repromotions, bestEffortPublished, bestEffortErrors    atomic.Int64
	lagMs, lagMaxMs                                        atomic.Int64
}

// brokerItem is a room (or user) wake-up, or an ephemeral entry (fields set).
type brokerItem struct {
	key    roomKey
	fields []string
}

func newRealtimeBroker(g *realtimeGateway) *realtimeBroker {
	mode := g.cfg.Broker
	if mode != realtimeBrokerRedis || g.cfg.RedisAddr == "" {
		mode = realtimeBrokerInProcess
	}
	// A configured Redis with the in-process broker is an explicit choice.
	pinned := mode == realtimeBrokerInProcess && g.cfg.RedisAddr != ""
	return &realtimeBroker{g: g, cfg: g.cfg, mode: mode, pinned: pinned, changed: make(chan struct{}, 1), stop: make(chan struct{}), pending: make(chan brokerItem, 4096), ephemeral: make(chan []string, brokerEphemeralQueue)}
}

func (b *realtimeBroker) configured() bool { return b.cfg.RedisAddr != "" }

func (b *realtimeBroker) currentMode() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.mode
}

func (b *realtimeBroker) consuming() bool { return b.reading.Load() }

func (b *realtimeBroker) isPinned() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.pinned
}

func (b *realtimeBroker) wakeDispatcher() {
	select {
	case b.changed <- struct{}{}:
	default:
	}
}

// switchTo changes the mode and wakes the dispatcher, which restarts or stops
// the consumer, changes the detector period and recovers every room.
func (b *realtimeBroker) switchTo(mode string) bool {
	b.mu.Lock()
	if b.mode == mode {
		b.mu.Unlock()
		return false
	}
	b.mode = mode
	b.mu.Unlock()
	b.wakeDispatcher()
	return true
}

func (b *realtimeBroker) selectMode(mode string) error {
	switch mode {
	case realtimeBrokerInProcess:
		b.mu.Lock()
		b.pinned = true
		b.mu.Unlock()
		b.switchTo(mode)
		return nil
	case realtimeBrokerRedis:
		if !b.configured() {
			return errBrokerNotConfigured
		}
		if e := b.probe(); e != nil {
			b.errors.Add(1)
			slog.Warn("realtime broker probe failed; staying in-process", "error", e)
			return errBrokerUnavailable
		}
		b.mu.Lock()
		b.pinned = false
		b.mu.Unlock()
		b.switchTo(mode)
		return nil
	}
	return invalid("Choose inprocess or redis.")
}

func (b *realtimeBroker) probe() error {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	c, e := dialRESP(ctx, b.cfg.RedisAddr, b.cfg.RedisUsername, b.cfg.RedisPassword, b.cfg.RedisDB, 2*time.Second)
	if e != nil {
		return e
	}
	defer c.close()
	_, e = c.do(2*time.Second, "PING")
	return e
}

// fail records a broker error, falls back to in-process fan-out and starts
// re-probing Redis.
func (b *realtimeBroker) fail(operation string, err error) {
	b.errors.Add(1)
	if b.switchTo(realtimeBrokerInProcess) {
		b.fallbacks.Add(1)
		slog.Error("realtime broker failed; falling back to in-process fan-out", "operation", operation, "error", err)
	}
	b.startReprobe()
}

// needsReprobe: an automatic fallback with Redis configured and not closing.
func (b *realtimeBroker) needsReprobe() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.configured() && !b.closed && !b.pinned && b.mode == realtimeBrokerInProcess
}

// startReprobe runs at most one re-probe loop. The loop re-checks after
// clearing its flag, so a fallback that races its exit is never stranded.
func (b *realtimeBroker) startReprobe() {
	if !b.needsReprobe() || !b.reprobing.CompareAndSwap(false, true) {
		return
	}
	go func() {
		for {
			b.reprobe()
			b.reprobing.Store(false)
			if !b.needsReprobe() || !b.reprobing.CompareAndSwap(false, true) {
				return
			}
		}
	}()
}

func (b *realtimeBroker) reprobe() {
	delay := b.cfg.ReprobeInterval
	for {
		timer := time.NewTimer(delay)
		select {
		case <-b.stop:
			timer.Stop()
			return
		case <-timer.C:
		}
		if !b.needsReprobe() {
			return
		}
		if e := b.probe(); e != nil {
			delay = min(delay*2, max(time.Minute, b.cfg.ReprobeInterval))
			continue
		}
		b.mu.Lock()
		promote := !b.closed && !b.pinned && b.mode == realtimeBrokerInProcess
		if promote {
			b.mode = realtimeBrokerRedis
		}
		b.mu.Unlock()
		if promote {
			b.repromotions.Add(1)
			slog.Info("realtime broker reachable again; returning to Redis fan-out")
			b.wakeDispatcher()
		}
		return
	}
}

// publish never blocks a committing request: wake-ups go through a bounded
// queue to one publisher goroutine. A full queue drops the wake-up, which the
// safety sweep recovers from the database. In-process, local subscribers are
// woken at once and Redis peers best effort.
func (b *realtimeBroker) publish(key roomKey) {
	if b.currentMode() != realtimeBrokerRedis {
		b.g.markDirty(key)
		if !b.configured() {
			return
		}
		if time.Now().UnixNano() < b.bestEffortUntil.Load() {
			b.publishDropped.Add(1)
			return
		}
	}
	select {
	case b.pending <- brokerItem{key: key}:
	default:
		b.publishDropped.Add(1)
	}
	if b.publishing.CompareAndSwap(false, true) {
		go b.publishLoop()
	}
}

// publishEphemeral sends a presence, typing or setting entry to the other
// replicas (T025). It never blocks and never wakes local subscribers (the
// caller already delivered locally). Without Redis it does nothing.
func (b *realtimeBroker) publishEphemeral(fields ...string) {
	if !b.configured() {
		return
	}
	if b.currentMode() != realtimeBrokerRedis && time.Now().UnixNano() < b.bestEffortUntil.Load() {
		b.g.stats.ephemeralDropped.Add(1)
		return
	}
	select {
	case b.ephemeral <- fields:
	default:
		b.g.stats.ephemeralDropped.Add(1)
	}
	if b.publishing.CompareAndSwap(false, true) {
		go b.publishLoop()
	}
}

// next takes the next item to publish: a pending wake-up always before an
// ephemeral entry.
func (b *realtimeBroker) next() (brokerItem, bool) {
	select {
	case item := <-b.pending:
		return item, true
	default:
	}
	select {
	case item := <-b.pending:
		return item, true
	case fields := <-b.ephemeral:
		return brokerItem{fields: fields}, true
	default:
		return brokerItem{}, false
	}
}

func (b *realtimeBroker) publishLoop() {
	for {
		for item, ok := b.next(); ok; item, ok = b.next() {
			b.publishItem(item)
		}
		b.publishing.Store(false)
		if len(b.pending) == 0 && len(b.ephemeral) == 0 || !b.publishing.CompareAndSwap(false, true) {
			return
		}
	}
}

func (b *realtimeBroker) publishItem(item brokerItem) {
	if b.currentMode() == realtimeBrokerRedis {
		if e := b.xadd(item); e != nil {
			b.fail("publish", e)
			if item.fields == nil {
				b.g.markDirty(item.key)
			}
		}
		return
	}
	// In-process (fallback or pinned): wake local subscribers (a key queued
	// before the switch was not marked yet) and Redis peers best effort; a
	// failure never changes the mode.
	if item.fields == nil {
		b.g.markDirty(item.key)
	}
	if time.Now().UnixNano() < b.bestEffortUntil.Load() {
		if item.fields == nil {
			b.publishDropped.Add(1)
		} else {
			b.g.stats.ephemeralDropped.Add(1)
		}
		return
	}
	if e := b.xadd(item); e != nil {
		b.bestEffortErrors.Add(1)
		b.bestEffortUntil.Store(time.Now().Add(time.Second).UnixNano())
	} else {
		b.bestEffortPublished.Add(1)
	}
}

func (b *realtimeBroker) xadd(item brokerItem) error {
	b.pubMu.Lock()
	defer b.pubMu.Unlock()
	if b.pub == nil {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		c, e := dialRESP(ctx, b.cfg.RedisAddr, b.cfg.RedisUsername, b.cfg.RedisPassword, b.cfg.RedisDB, 2*time.Second)
		cancel()
		if e != nil {
			return e
		}
		b.pub = c
	}
	now := time.Now()
	var args []string
	if item.fields != nil {
		args = append([]string{"XADD", ephemeralStream(b.cfg.RedisStream), "MAXLEN", "~", realtimeEphemeralMaxLen, "*"}, item.fields...)
	} else {
		args = []string{"XADD", b.cfg.RedisStream, "MAXLEN", "~", realtimeStreamMaxLen, "*", "c", item.key.company, "r", item.key.room}
	}
	args = append(args, "t", strconv.FormatInt(now.UnixMilli(), 10))
	if _, e := b.pub.do(2*time.Second, args...); e != nil {
		b.pub.close()
		b.pub = nil
		return e
	}
	b.published.Add(1)
	if item.fields != nil && now.Sub(b.trimmedAt) >= realtimeEphemeralTrimEvery {
		b.trimmedAt = now
		b.trimEphemeralLocked(now)
	}
	return nil
}

// trimEphemeralLocked drops ephemeral entries older than
// realtimeEphemeralMaxAge (stream IDs start with the Redis clock in ms). The
// entry itself was published already: a Redis that refuses the command keeps
// the count bound only, and an I/O error just makes the next publish redial.
func (b *realtimeBroker) trimEphemeralLocked(now time.Time) {
	if _, e := b.pub.do(2*time.Second, ephemeralTrimArgs(b.cfg.RedisStream, now)...); e != nil {
		if _, refused := e.(respError); !refused {
			b.pub.close()
			b.pub = nil
		}
	}
}

// consume reads every wake-up after the stream's current end until ctx ends.
// Its start position is read first, so nothing published after consuming()
// reports true is missed; anything before it is recovered from the database
// by the dispatcher when the mode starts.
func (b *realtimeBroker) consume(ctx context.Context) {
	c, e := dialRESP(ctx, b.cfg.RedisAddr, b.cfg.RedisUsername, b.cfg.RedisPassword, b.cfg.RedisDB, 2*time.Second)
	if e != nil {
		if ctx.Err() == nil {
			b.fail("consume", e)
		}
		return
	}
	defer c.close()
	stop := context.AfterFunc(ctx, c.close)
	defer stop()
	// Wake-ups and ephemeral entries (T025) are read from the end of their
	// own streams, in one XREAD.
	streams := []string{b.cfg.RedisStream, ephemeralStream(b.cfg.RedisStream)}
	lasts := []string{"0-0", "0-0"}
	for i, stream := range streams {
		v, e := c.do(2*time.Second, "XREVRANGE", stream, "+", "-", "COUNT", "1")
		if e != nil {
			if ctx.Err() == nil {
				b.fail("consume", e)
			}
			return
		}
		if items, ok := v.([]any); ok && len(items) == 1 {
			if entry, ok := items[0].([]any); ok && len(entry) == 2 {
				lasts[i], _ = entry[0].(string)
			}
		}
	}
	b.reading.Store(true)
	defer b.reading.Store(false)
	// T025: peers republish their devices; until then remote presence is
	// reported as unknown rather than offline.
	b.g.presenceConsumerStarted()
	for ctx.Err() == nil {
		v, e := c.do(3*time.Second, "XREAD", "COUNT", "256", "BLOCK", "1000", "STREAMS", streams[0], streams[1], lasts[0], lasts[1])
		if ctx.Err() != nil {
			return
		}
		if e != nil {
			b.fail("consume", e)
			return
		}
		now := time.Now().UnixMilli()
		for _, entry := range parseXREAD(v) {
			if entry.stream == streams[1] {
				lasts[1] = entry.id
			} else {
				lasts[0] = entry.id
			}
			b.consumed.Add(1)
			if at, e := strconv.ParseInt(entry.fields["t"], 10, 64); e == nil {
				lag := max(now-at, 0)
				b.lagMs.Store(lag)
				for {
					old := b.lagMaxMs.Load()
					if lag <= old || b.lagMaxMs.CompareAndSwap(old, lag) {
						break
					}
				}
			}
			if entry.fields["k"] != "" {
				b.g.receiveEphemeral(entry.fields)
				continue
			}
			b.g.markDirty(roomKey{entry.fields["c"], entry.fields["r"]})
		}
	}
}

// close stops re-probing, flushes pending wake-ups (bounded by ctx) and
// closes the publisher.
func (b *realtimeBroker) close(ctx context.Context) {
	b.mu.Lock()
	if !b.closed {
		b.closed = true
		close(b.stop)
	}
	b.mu.Unlock()
	for len(b.pending)+len(b.ephemeral) > 0 && ctx.Err() == nil && b.configured() {
		if !b.publishing.Load() && b.publishing.CompareAndSwap(false, true) {
			go b.publishLoop()
		}
		time.Sleep(5 * time.Millisecond)
	}
	b.pubMu.Lock()
	if b.pub != nil {
		b.pub.close()
		b.pub = nil
	}
	b.pubMu.Unlock()
}

type xreadEntry struct {
	stream string
	id     string
	fields map[string]string
}

// parseXREAD flattens [[stream, [[id, [field, value, ...]], ...]], ...].
func parseXREAD(v any) []xreadEntry {
	out := []xreadEntry{}
	streams, _ := v.([]any)
	for _, s := range streams {
		pair, _ := s.([]any)
		if len(pair) != 2 {
			continue
		}
		name, _ := pair[0].(string)
		entries, _ := pair[1].([]any)
		for _, raw := range entries {
			entry, _ := raw.([]any)
			if len(entry) != 2 {
				continue
			}
			id, _ := entry[0].(string)
			list, _ := entry[1].([]any)
			fields := map[string]string{}
			for i := 0; i+1 < len(list); i += 2 {
				k, _ := list[i].(string)
				value, _ := list[i+1].(string)
				fields[k] = value
			}
			out = append(out, xreadEntry{stream: name, id: id, fields: fields})
		}
	}
	return out
}

// respConn is a minimal RESP2 client connection (one command at a time).
type respConn struct {
	mu   sync.Mutex
	conn net.Conn
	r    *bufio.Reader
	once sync.Once
}

type respError string

func (e respError) Error() string { return "redis: " + string(e) }

func dialRESP(ctx context.Context, address, username, password string, db int, timeout time.Duration) (*respConn, error) {
	d := net.Dialer{Timeout: timeout}
	conn, e := d.DialContext(ctx, "tcp", address)
	if e != nil {
		return nil, e
	}
	c := &respConn{conn: conn, r: bufio.NewReader(conn)}
	if password != "" {
		args := []string{"AUTH", password}
		if username != "" {
			// Redis 6+ ACL user.
			args = []string{"AUTH", username, password}
		}
		if _, e := c.do(timeout, args...); e != nil {
			c.close()
			return nil, e
		}
	}
	if db > 0 {
		if _, e := c.do(timeout, "SELECT", strconv.Itoa(db)); e != nil {
			c.close()
			return nil, e
		}
	}
	return c, nil
}

func (c *respConn) close() { c.once.Do(func() { _ = c.conn.Close() }) }

// do sends one command and reads its reply. A server error reply is returned
// as respError; the connection stays usable. Other errors are fatal for it.
func (c *respConn) do(timeout time.Duration, args ...string) (any, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	_ = c.conn.SetDeadline(time.Now().Add(timeout))
	buf := []byte("*" + strconv.Itoa(len(args)) + "\r\n")
	for _, a := range args {
		buf = append(buf, '$')
		buf = strconv.AppendInt(buf, int64(len(a)), 10)
		buf = append(buf, "\r\n"...)
		buf = append(buf, a...)
		buf = append(buf, "\r\n"...)
	}
	if _, e := c.conn.Write(buf); e != nil {
		return nil, e
	}
	v, e := readRESP(c.r)
	if e != nil {
		return nil, e
	}
	if re, ok := v.(respError); ok {
		return nil, re
	}
	return v, nil
}

const (
	respMaxBulk  = 1 << 20
	respMaxLine  = 64 << 10
	respMaxDepth = 8
)

// readRESP reads one RESP2 value: simple string, error, integer, bulk string
// or array (nested). Null bulk strings and arrays are nil. A reply line is at
// most respMaxLine bytes, a bulk string or array at most respMaxBulk bytes or
// elements, arrays nest at most respMaxDepth deep, and an array's declared
// length is never pre-allocated beyond 64 slots: a broken or hostile server
// cannot make the gateway read or allocate without bound.
func readRESP(r *bufio.Reader) (any, error) { return readRESPAt(r, 0) }

func readRESPLine(r *bufio.Reader) (string, error) {
	var line []byte
	for {
		chunk, e := r.ReadSlice('\n')
		if len(line)+len(chunk) > respMaxLine {
			return "", errors.New("redis: reply line too long")
		}
		line = append(line, chunk...)
		if e == nil {
			return string(line), nil
		}
		if e != bufio.ErrBufferFull {
			return "", e
		}
	}
}

func readRESPAt(r *bufio.Reader, depth int) (any, error) {
	line, e := readRESPLine(r)
	if e != nil {
		return nil, e
	}
	if len(line) < 3 || line[len(line)-2] != '\r' {
		return nil, errors.New("redis: malformed reply")
	}
	kind, body := line[0], line[1:len(line)-2]
	switch kind {
	case '+':
		return body, nil
	case '-':
		return respError(body), nil
	case ':':
		return strconv.ParseInt(body, 10, 64)
	case '$':
		n, e := strconv.Atoi(body)
		if e != nil || n > respMaxBulk {
			return nil, errors.New("redis: bad bulk length")
		}
		if n < 0 {
			return nil, nil
		}
		data := make([]byte, n+2)
		if _, e := io.ReadFull(r, data); e != nil {
			return nil, e
		}
		return string(data[:n]), nil
	case '*':
		n, e := strconv.Atoi(body)
		if e != nil || n > respMaxBulk {
			return nil, errors.New("redis: bad array length")
		}
		if n < 0 {
			return nil, nil
		}
		if depth >= respMaxDepth {
			return nil, errors.New("redis: reply nested too deeply")
		}
		items := make([]any, 0, min(n, 64))
		for i := 0; i < n; i++ {
			v, e := readRESPAt(r, depth+1)
			if e != nil {
				return nil, e
			}
			items = append(items, v)
		}
		return items, nil
	}
	return nil, fmt.Errorf("redis: unknown reply type %q", kind)
}
