package platform

import (
	"context"
	"log/slog"
	"net/http"
	"sort"
	"strconv"
	"time"

	"gorm.io/gorm"
)

// Connect 2.0 T025: presence over the v2 gateway.
//
// Presence is ephemeral. It never enters the room event log, the outbox or
// HTTP replay; it rides the v2 socket and, when a Redis broker is configured,
// the broker stream (as small typed entries next to the wake-ups) so replicas
// can see each other's devices.
//
// Devices. Every v2 socket is one device. It reports its activity with
// {"type":"presence","activity":"active|idle|background","dnd":bool,"inCall":bool};
// a socket that never reports (a T015–T018 build) counts as active while it is
// connected. A device is live while its socket is: the gateway heartbeat
// closes a silent socket after two periods. A closed socket keeps its last
// state for PresenceGrace, so a reconnect does not flap; a revoked socket
// (logout, departure) has no grace. Devices on other replicas are learned from
// the broker, refreshed every PresenceRefresh and dropped after
// PresenceDeviceTTL without a refresh, so a crashed replica's devices expire.
//
// Aggregation per company and user (presence is never shared across
// companies, so activity in one tenant is invisible in another): offline
// without a live device; otherwise in_call if any device is in a call, dnd if
// any device is in do-not-disturb, online if any device is active, else away.
//
// Visibility (T002). {"type":"presence_subscribe","users":[...]} replaces the
// connection's roster (at most PresenceRosterMax). Only active members of the
// same company who have not blocked the watcher (and whom the watcher has not
// blocked) are accepted; others are left out silently, so the answer is no
// oracle for other tenants. Rosters are re-checked with every revalidation
// pass and a person who is no longer visible is sent as "unknown". The
// watcher's own access is re-checked by the 1 s authority pass, which closes
// the socket and discards queued frames.
//
// Last seen (T025.04) is opt-in and reciprocal, like receipts: it is stored
// only for people who share it, and shown only to watchers who share their
// own, only while the person is offline, at minute precision.
//
// Bounded work: presence frames to one socket are coalesced to one per
// PresenceInterval; client presence and roster frames are rate-limited per
// socket; nothing is queued per user beyond the socket's bounded queue.

const (
	presenceActive     = "active"
	presenceIdle       = "idle"
	presenceBackground = "background"

	presenceOnline  = "online"
	presenceAway    = "away"
	presenceDND     = "dnd"
	presenceInCall  = "in_call"
	presenceOffline = "offline"
	// presenceUnknown tells a watcher the person is not (or no longer)
	// visible to them; clients forget the person.
	presenceUnknown = "unknown"
)

// presenceDevice is one device's reported state.
type presenceDevice struct {
	Activity string
	DND      bool
	InCall   bool
}

// aggregatePresence folds a user's live devices into one status. It mirrors
// aggregatePresence in shared/communication/presence.ts.
func aggregatePresence(devices []presenceDevice) string {
	if len(devices) == 0 {
		return presenceOffline
	}
	status, dnd, inCall := presenceAway, false, false
	for _, d := range devices {
		dnd = dnd || d.DND
		inCall = inCall || d.InCall
		if d.Activity == presenceActive {
			status = presenceOnline
		}
	}
	switch {
	case inCall:
		return presenceInCall
	case dnd:
		return presenceDND
	}
	return status
}

// presenceHeld is a device that is not a local live socket: a device on
// another replica, or a local socket within its grace window.
type presenceHeld struct {
	device  presenceDevice
	expires time.Time
}

// presenceState is what this replica knows about one user in one company.
// Guarded by realtimeGateway.mu.
type presenceState struct {
	held map[string]presenceHeld
	// status is the aggregate last announced to watchers.
	status string
	// lastSeen is when a device of the user last disconnected (in memory
	// only; it is shown only under the opt-in rules).
	lastSeen time.Time
}

// rosterEntry is one visible person on a connection's roster.
type rosterEntry struct {
	shares   bool
	lastSeen time.Time
}

// tokenBucket is a small rate limiter (burst tokens, refilled at rate/s).
type tokenBucket struct {
	tokens float64
	last   time.Time
}

func (b *tokenBucket) allow(now time.Time, rate, burst float64) bool {
	if b.last.IsZero() {
		b.tokens = burst
	} else {
		b.tokens = min(burst, b.tokens+now.Sub(b.last).Seconds()*rate)
	}
	b.last = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

// Per-socket client frame limits.
const (
	presenceFrameRate, presenceFrameBurst = 1.0, 10.0
	rosterFrameRate, rosterFrameBurst     = 0.5, 5.0
	rateLimitedNoticeGap                  = 10 * time.Second
)

func validActivity(activity string) bool {
	return activity == presenceActive || activity == presenceIdle || activity == presenceBackground
}

// connDevice is the device state of a live local socket.
func connDevice(c *gatewayConn) presenceDevice {
	if !c.presenceReported {
		return presenceDevice{Activity: presenceActive}
	}
	return c.device
}

// userStatusLocked aggregates a user's live devices at now. Callers hold g.mu.
func (g *realtimeGateway) userStatusLocked(key userKey, now time.Time) string {
	devices := []presenceDevice{}
	for _, c := range g.users[key] {
		devices = append(devices, connDevice(c))
	}
	if state := g.presence[key]; state != nil {
		for _, h := range state.held {
			if h.expires.After(now) {
				devices = append(devices, h.device)
			}
		}
	}
	return aggregatePresence(devices)
}

func (g *realtimeGateway) presenceStateLocked(key userKey) *presenceState {
	state := g.presence[key]
	if state == nil {
		state = &presenceState{held: map[string]presenceHeld{}, status: presenceOffline}
		g.presence[key] = state
	}
	return state
}

// presenceQueued is a presence frame to enqueue after g.mu is released.
type presenceQueued struct {
	conn  *gatewayConn
	frame []byte
}

// recomputeLocked re-aggregates a user and, when the status changed, tells
// every watcher (coalesced). Callers hold g.mu and enqueue the result after
// unlocking.
func (g *realtimeGateway) recomputeLocked(key userKey, now time.Time) []presenceQueued {
	status := g.userStatusLocked(key, now)
	state := g.presence[key]
	if state == nil {
		if status == presenceOffline {
			return nil
		}
		state = g.presenceStateLocked(key)
	}
	if state.status == status {
		return nil
	}
	state.status = status
	return g.notifyWatchersLocked(key, now)
}

// notifyWatchersLocked marks the user pending on every watcher and returns the
// frames that may be sent now; the others are sent by a scheduled flush.
func (g *realtimeGateway) notifyWatchersLocked(key userKey, now time.Time) []presenceQueued {
	out := []presenceQueued{}
	for _, c := range g.watchers[key] {
		if q, ok := g.markPresencePendingLocked(c, key.user, now); ok {
			out = append(out, q)
		}
	}
	return out
}

func (g *realtimeGateway) markPresencePendingLocked(c *gatewayConn, user string, now time.Time) (presenceQueued, bool) {
	if c.presencePending == nil {
		c.presencePending = map[string]bool{}
	}
	c.presencePending[user] = true
	if wait := g.cfg.PresenceInterval - now.Sub(c.presenceSentAt); wait > 0 {
		if !c.presenceScheduled {
			c.presenceScheduled = true
			time.AfterFunc(wait, func() { g.flushPresence(c) })
		}
		return presenceQueued{}, false
	}
	return presenceQueued{c, g.pendingPresenceFrameLocked(c, now)}, true
}

// flushPresence sends a coalesced presence frame to one socket.
func (g *realtimeGateway) flushPresence(c *gatewayConn) {
	now := time.Now()
	g.mu.Lock()
	c.presenceScheduled = false
	if g.conns[c.id] != c || len(c.presencePending) == 0 {
		g.mu.Unlock()
		return
	}
	frame := g.pendingPresenceFrameLocked(c, now)
	g.mu.Unlock()
	g.enqueuePresence(presenceQueued{c, frame})
}

func (g *realtimeGateway) pendingPresenceFrameLocked(c *gatewayConn, now time.Time) []byte {
	users := setKeys(c.presencePending)
	c.presencePending = map[string]bool{}
	c.presenceSentAt = now
	return g.presenceFrameLocked(c, users, now, false)
}

// presenceFrameLocked describes users as this watcher may see them.
func (g *realtimeGateway) presenceFrameLocked(c *gatewayConn, users []string, now time.Time, snapshot bool) []byte {
	entries := make([]map[string]any, 0, len(users))
	for _, user := range users {
		entry, visible := c.roster[user]
		if !visible {
			entries = append(entries, map[string]any{"userId": user, "status": presenceUnknown})
			continue
		}
		key := userKey{c.companyID, user}
		status := g.userStatusLocked(key, now)
		item := map[string]any{"userId": user, "status": status}
		if status == presenceOffline && c.shareLastSeen && entry.shares {
			seen := entry.lastSeen
			if state := g.presence[key]; state != nil && state.lastSeen.After(seen) {
				seen = state.lastSeen
			}
			if !seen.IsZero() {
				item["lastSeenAt"] = seen.UTC().Truncate(time.Minute).Format(time.RFC3339)
			}
		}
		entries = append(entries, item)
	}
	fields := map[string]any{"type": "presence", "users": entries}
	if snapshot {
		fields["snapshot"] = true
	}
	return realtimeFrame(fields)
}

func (g *realtimeGateway) enqueuePresence(list ...presenceQueued) {
	for _, q := range list {
		g.stats.presenceFrames.Add(1)
		g.enqueue(q.conn, gatewayFrame{data: q.frame})
	}
}

// throttled counts a dropped client frame and tells the client at most once
// per rateLimitedNoticeGap. Only the connection's read loop calls it.
func (g *realtimeGateway) throttled(c *gatewayConn, now time.Time) {
	if now.Sub(c.rateLimitedAt) >= rateLimitedNoticeGap {
		c.rateLimitedAt = now
		g.enqueue(c, gatewayFrame{data: realtimeFrame(map[string]any{"type": "error", "code": "rate_limited"})})
	}
}

// presenceConnected counts a new socket as a live device.
func (g *realtimeGateway) presenceConnected(c *gatewayConn) {
	now := time.Now()
	g.mu.Lock()
	out := g.recomputeLocked(userKey{c.companyID, c.userID}, now)
	device := connDevice(c)
	g.mu.Unlock()
	g.enqueuePresence(out...)
	g.publishDevice(c, device, g.cfg.PresenceDeviceTTL, false, now)
}

// reportPresence applies a device's own report (rate-limited per socket).
func (g *realtimeGateway) reportPresence(c *gatewayConn, frame realtimeClientFrame) {
	now := time.Now()
	if !c.presenceBucket.allow(now, presenceFrameRate, presenceFrameBurst) {
		g.stats.presenceThrottled.Add(1)
		g.throttled(c, now)
		return
	}
	if !validActivity(frame.Activity) {
		return
	}
	device := presenceDevice{Activity: frame.Activity, DND: frame.DND, InCall: frame.InCall}
	g.mu.Lock()
	if g.conns[c.id] != c {
		g.mu.Unlock()
		return
	}
	c.device, c.presenceReported = device, true
	out := g.recomputeLocked(userKey{c.companyID, c.userID}, now)
	g.mu.Unlock()
	g.enqueuePresence(out...)
	g.publishDevice(c, device, g.cfg.PresenceDeviceTTL, false, now)
}

// presenceDisconnectedLocked moves a closing socket into its grace window (no
// grace after a revocation) and drops it from every roster index. Callers
// hold g.mu; the returned frames are enqueued after unlocking.
func (g *realtimeGateway) presenceDisconnectedLocked(c *gatewayConn, now time.Time) ([]presenceQueued, presenceDevice, bool) {
	for user := range c.roster {
		g.unwatchLocked(c, user)
	}
	key := userKey{c.companyID, c.userID}
	device := connDevice(c)
	state := g.presenceStateLocked(key)
	state.lastSeen = now
	grace := !c.revoked
	if grace {
		state.held[localDeviceID(c)] = presenceHeld{device: device, expires: now.Add(g.cfg.PresenceGrace)}
	}
	return g.recomputeLocked(key, now), device, grace
}

func localDeviceID(c *gatewayConn) string { return "local:" + strconv.FormatUint(c.id, 10) }

func (g *realtimeGateway) unwatchLocked(c *gatewayConn, user string) {
	key := userKey{c.companyID, user}
	if set := g.watchers[key]; set != nil {
		delete(set, c.id)
		if len(set) == 0 {
			delete(g.watchers, key)
		}
	}
}

// subscribePresence validates and replaces the connection's roster, then
// sends a snapshot. It returns false only when the socket must end.
func (g *realtimeGateway) subscribePresence(c *gatewayConn, requested []string) bool {
	now := time.Now()
	if !c.rosterBucket.allow(now, rosterFrameRate, rosterFrameBurst) {
		g.stats.presenceThrottled.Add(1)
		g.throttled(c, now)
		return true
	}
	seen := map[string]bool{}
	users := []string{}
	for _, id := range requested {
		if id == "" || len(id) > 80 || seen[id] {
			continue
		}
		if len(users) >= g.cfg.PresenceRosterMax {
			g.enqueue(c, gatewayFrame{data: realtimeFrame(map[string]any{"type": "error", "code": "too_many_presence_users"})})
			break
		}
		seen[id] = true
		users = append(users, id)
	}
	var visible map[string]rosterEntry
	var shares bool
	e := g.readSnapshot(c.ctx, func(tx *gorm.DB) error {
		result, e := loadPresenceVisibility(tx, c.companyID, map[string][]string{c.userID: users})
		if e != nil {
			return e
		}
		visible, shares = result.visible[c.userID], result.shares[c.userID]
		return nil
	})
	if e != nil {
		if c.ctx.Err() == nil {
			slog.Warn("realtime presence subscribe failed", "error_class", "database")
			g.enqueue(c, gatewayFrame{data: realtimeFrame(map[string]any{"type": "error", "code": "presence_unavailable"})})
		}
		return true
	}
	g.mu.Lock()
	if g.conns[c.id] != c {
		g.mu.Unlock()
		return false
	}
	for user := range c.roster {
		if _, keep := visible[user]; !keep {
			g.unwatchLocked(c, user)
		}
	}
	c.roster, c.shareLastSeen = visible, shares
	for user := range visible {
		key := userKey{c.companyID, user}
		if g.watchers[key] == nil {
			g.watchers[key] = map[uint64]*gatewayConn{}
		}
		g.watchers[key][c.id] = c
		delete(c.presencePending, user)
	}
	frame := g.presenceFrameLocked(c, setKeys(rosterUsers(visible)), now, true)
	g.mu.Unlock()
	g.enqueuePresence(presenceQueued{c, frame})
	return true
}

func rosterUsers(roster map[string]rosterEntry) map[string]bool {
	out := make(map[string]bool, len(roster))
	for user := range roster {
		out[user] = true
	}
	return out
}

// presenceVisibility is, per watcher, the requested people the watcher may
// see, and whether each watcher shares their own last seen.
type presenceVisibility struct {
	visible map[string]map[string]rosterEntry
	shares  map[string]bool
}

// loadPresenceVisibility applies T002 to presence: same company, active
// membership, no block in either direction. It reads memberships, blocks and
// last-seen settings in one snapshot, with a bounded number of queries.
func loadPresenceVisibility(tx *gorm.DB, company string, rosters map[string][]string) (presenceVisibility, error) {
	out := presenceVisibility{visible: map[string]map[string]rosterEntry{}, shares: map[string]bool{}}
	all := map[string]bool{}
	for watcher, users := range rosters {
		all[watcher] = true
		for _, user := range users {
			all[user] = true
		}
	}
	people := setKeys(all)
	active := map[string]bool{}
	settings := map[string]CommunicationPresenceSetting{}
	blocked := map[[2]string]bool{}
	for _, chunk := range chunkStrings(people, authorityChunk) {
		var memberships []Membership
		if e := tx.Where("company_id = ? AND user_id IN ? AND active = ?", company, chunk, true).Find(&memberships).Error; e != nil {
			return out, e
		}
		for _, m := range memberships {
			active[m.UserID] = true
		}
		var rows []CommunicationPresenceSetting
		if e := tx.Where("company_id = ? AND user_id IN ?", company, chunk).Find(&rows).Error; e != nil {
			return out, e
		}
		for _, row := range rows {
			settings[row.UserID] = row
		}
	}
	watchers := make([]string, 0, len(rosters))
	for watcher := range rosters {
		watchers = append(watchers, watcher)
	}
	sort.Strings(watchers)
	for _, chunk := range chunkStrings(watchers, authorityChunk) {
		var blocks []CommunicationBlock
		if e := tx.Where("company_id = ? AND (user_id IN ? OR blocked_user_id IN ?)", company, chunk, chunk).Find(&blocks).Error; e != nil {
			return out, e
		}
		for _, b := range blocks {
			blocked[[2]string{b.UserID, b.BlockedUserID}] = true
		}
	}
	for watcher, users := range rosters {
		out.shares[watcher] = settings[watcher].ShareLastSeen
		visible := map[string]rosterEntry{}
		if active[watcher] {
			for _, user := range users {
				if !active[user] || blocked[[2]string{watcher, user}] || blocked[[2]string{user, watcher}] {
					continue
				}
				entry := rosterEntry{}
				if s, ok := settings[user]; ok && s.ShareLastSeen {
					entry.shares = true
					if s.LastSeenAt != nil {
						entry.lastSeen, _ = time.Parse(time.RFC3339Nano, *s.LastSeenAt)
					}
				}
				visible[user] = entry
			}
		}
		out.visible[watcher] = visible
	}
	return out, nil
}

// revalidatePresence re-applies visibility to every roster (part of the
// revalidation pass). People who are no longer visible are sent as
// "unknown"; changed last-seen sharing is re-sent.
func (g *realtimeGateway) revalidatePresence(ctx context.Context) {
	g.mu.Lock()
	byCompany := map[string][]*gatewayConn{}
	rosters := map[string]map[string][]string{}
	for _, c := range g.conns {
		if len(c.roster) == 0 {
			continue
		}
		byCompany[c.companyID] = append(byCompany[c.companyID], c)
		if rosters[c.companyID] == nil {
			rosters[c.companyID] = map[string][]string{}
		}
		users := rosters[c.companyID][c.userID]
		for user := range c.roster {
			users = append(users, user)
		}
		rosters[c.companyID][c.userID] = users
	}
	g.mu.Unlock()
	for company, conns := range byCompany {
		var result presenceVisibility
		e := g.readSnapshot(ctx, func(tx *gorm.DB) error {
			var e error
			result, e = loadPresenceVisibility(tx, company, rosters[company])
			return e
		})
		if e != nil {
			if ctx.Err() == nil {
				slog.Warn("realtime presence revalidation failed; retrying", "error_class", "database")
			}
			continue
		}
		now := time.Now()
		out := []presenceQueued{}
		g.mu.Lock()
		for _, c := range conns {
			if g.conns[c.id] != c {
				continue
			}
			visible := result.visible[c.userID]
			shares := result.shares[c.userID]
			changed := []string{}
			for user, old := range c.roster {
				entry, ok := visible[user]
				if !ok {
					delete(c.roster, user)
					g.unwatchLocked(c, user)
					changed = append(changed, user)
					continue
				}
				if entry.shares != old.shares || shares != c.shareLastSeen || entry.lastSeen.After(old.lastSeen) {
					changed = append(changed, user)
				}
				if old.lastSeen.After(entry.lastSeen) && entry.shares {
					entry.lastSeen = old.lastSeen
				}
				c.roster[user] = entry
			}
			c.shareLastSeen = shares
			for _, user := range changed {
				if q, ok := g.markPresencePendingLocked(c, user, now); ok {
					out = append(out, q)
				}
			}
		}
		g.mu.Unlock()
		g.enqueuePresence(out...)
	}
}

// presencePreferenceChanged applies a user's new last-seen choice on this
// replica at once (the broker carries it to the others).
func (g *realtimeGateway) presencePreferenceChanged(company, user string, shares bool, now time.Time) {
	out := []presenceQueued{}
	key := userKey{company, user}
	g.mu.Lock()
	if !shares {
		if state := g.presence[key]; state != nil {
			state.lastSeen = time.Time{}
		}
	}
	for _, c := range g.users[key] {
		c.shareLastSeen = shares
		for watched := range c.roster {
			if q, ok := g.markPresencePendingLocked(c, watched, now); ok {
				out = append(out, q)
			}
		}
	}
	for _, c := range g.watchers[key] {
		if entry, ok := c.roster[user]; ok {
			entry.shares = shares
			if !shares {
				entry.lastSeen = time.Time{}
			}
			c.roster[user] = entry
			if q, ok := g.markPresencePendingLocked(c, user, now); ok {
				out = append(out, q)
			}
		}
	}
	g.mu.Unlock()
	g.enqueuePresence(out...)
}

// sweepEphemeral expires held devices and typing entries, prunes idle state
// and republishes local devices to the broker. It reads no database.
func (g *realtimeGateway) sweepEphemeral(now time.Time) {
	out := []presenceQueued{}
	type device struct {
		c *gatewayConn
		d presenceDevice
	}
	refresh := []device{}
	g.mu.Lock()
	for key, state := range g.presence {
		expired := false
		for id, h := range state.held {
			if !h.expires.After(now) {
				delete(state.held, id)
				expired = true
			}
		}
		if expired {
			out = append(out, g.recomputeLocked(key, now)...)
		}
		if len(state.held) == 0 && len(g.users[key]) == 0 && len(g.watchers[key]) == 0 {
			delete(g.presence, key)
		}
	}
	g.sweepTypingLocked(now)
	if g.broker.configured() && now.Sub(g.presenceRefreshedAt) >= g.cfg.PresenceRefresh {
		g.presenceRefreshedAt = now
		for _, c := range g.conns {
			refresh = append(refresh, device{c, connDevice(c)})
		}
	}
	g.mu.Unlock()
	g.enqueuePresence(out...)
	for _, r := range refresh {
		g.publishDevice(r.c, r.d, g.cfg.PresenceDeviceTTL, false, now)
	}
}

// publishDevice tells other replicas about a local device (refresh, change
// or disconnect) and how long to hold it: the device TTL, the grace window
// after a close, or 0 after a revocation (drop it now). Nothing is published
// without a configured broker.
func (g *realtimeGateway) publishDevice(c *gatewayConn, d presenceDevice, ttl time.Duration, gone bool, now time.Time) {
	if !g.broker.configured() {
		return
	}
	fields := []string{"c", c.companyID, "k", "p", "u", c.userID, "d", g.replicaID + ":" + strconv.FormatUint(c.id, 10), "a", d.Activity, "n", boolFlag(d.DND), "i", boolFlag(d.InCall), "x", strconv.FormatInt(ttl.Milliseconds(), 10), "o", g.replicaID}
	if gone {
		fields = append(fields, "g", "1", "l", strconv.FormatInt(now.UnixMilli(), 10))
	}
	g.broker.publishEphemeral(fields...)
}

func boolFlag(v bool) string {
	if v {
		return "1"
	}
	return "0"
}

// receiveEphemeral applies a presence, typing or setting entry from another
// replica. Entries this replica published are ignored.
func (g *realtimeGateway) receiveEphemeral(fields map[string]string) {
	if fields["o"] == g.replicaID || fields["c"] == "" || fields["u"] == "" {
		return
	}
	company, user := fields["c"], fields["u"]
	now := time.Now()
	ttl, _ := strconv.ParseInt(fields["x"], 10, 64)
	switch fields["k"] {
	case "p":
		if !validActivity(fields["a"]) || ttl < 0 || fields["d"] == "" || ttl == 0 && fields["g"] != "1" {
			return
		}
		key := userKey{company, user}
		g.mu.Lock()
		state := g.presenceStateLocked(key)
		if ttl == 0 {
			// Revoked on its replica: no grace here either.
			delete(state.held, fields["d"])
		} else {
			state.held[fields["d"]] = presenceHeld{device: presenceDevice{Activity: fields["a"], DND: fields["n"] == "1", InCall: fields["i"] == "1"}, expires: now.Add(time.Duration(min(ttl, g.cfg.PresenceDeviceTTL.Milliseconds())) * time.Millisecond)}
		}
		if fields["g"] == "1" {
			if at, e := strconv.ParseInt(fields["l"], 10, 64); e == nil && at > 0 {
				if seen := time.UnixMilli(at); seen.After(state.lastSeen) && !seen.After(now.Add(time.Minute)) {
					state.lastSeen = seen
				}
			}
		}
		out := g.recomputeLocked(key, now)
		g.mu.Unlock()
		g.enqueuePresence(out...)
	case "t":
		g.receiveRemoteTyping(company, fields["e"], user, fields["s"], time.Duration(ttl)*time.Millisecond, now)
	case "s":
		g.presencePreferenceChanged(company, user, fields["s"] == "1", now)
	}
}

// CommunicationPresenceSetting is a user's choice to share last seen in a
// company (T025.04). No row means the default: not shared. LastSeenAt is kept
// only while the user shares it.
type CommunicationPresenceSetting struct {
	CompanyID     string  `gorm:"primaryKey;size:80"`
	UserID        string  `gorm:"primaryKey;size:80"`
	ShareLastSeen bool    `gorm:"not null;default:false"`
	LastSeenAt    *string `gorm:"size:40"`
	UpdatedAt     string  `gorm:"not null"`
}

// recordLastSeen stores the time a device of the user was last connected,
// only for users who share last seen.
func (s *Server) recordLastSeen(company, user string, at time.Time) {
	stamp := at.UTC().Format(time.RFC3339Nano)
	if e := s.db.Model(&CommunicationPresenceSetting{}).Where("company_id = ? AND user_id = ? AND share_last_seen = ?", company, user, true).Update("last_seen_at", stamp).Error; e != nil {
		slog.Warn("realtime last seen not recorded", "error_class", "database")
	}
}

// presencePreference (GET/PATCH /api/companies/{cid}/connect/v2/presence/
// preference) reads or changes the caller's own last-seen choice only.
func (s *Server) presencePreference(w http.ResponseWriter, r *http.Request) error {
	var input struct {
		ShareLastSeen *bool `json:"shareLastSeen"`
	}
	if r.Method == http.MethodPatch {
		if e := decode(w, r, &input); e != nil {
			return e
		}
		if input.ShareLastSeen == nil {
			return invalid("Choose whether to share when you were last online.")
		}
	}
	run := s.withCommunicationRead
	if input.ShareLastSeen != nil {
		run = func(r *http.Request, fn func(*gorm.DB, *conversationScope) error) error {
			return s.withCommunicationTransaction(r, nil, fn)
		}
	}
	share := false
	var user string
	e := run(r, func(tx *gorm.DB, a *conversationScope) error {
		user = a.UserID
		if input.ShareLastSeen != nil {
			// Opting out erases the stored time; opting in starts from now.
			var seen any
			if *input.ShareLastSeen {
				seen = nowString()
			}
			return tx.Exec(`INSERT INTO communication_presence_settings (company_id, user_id, share_last_seen, last_seen_at, updated_at) VALUES (?, ?, ?, ?, ?)
ON CONFLICT (company_id, user_id) DO UPDATE SET share_last_seen = excluded.share_last_seen, last_seen_at = excluded.last_seen_at, updated_at = excluded.updated_at`,
				a.CompanyID, a.UserID, *input.ShareLastSeen, seen, nowString()).Error
		}
		var row CommunicationPresenceSetting
		e := tx.Where("company_id = ? AND user_id = ?", a.CompanyID, a.UserID).Limit(1).Find(&row).Error
		share = row.ShareLastSeen
		return e
	})
	if e != nil {
		return e
	}
	if input.ShareLastSeen != nil {
		share = *input.ShareLastSeen
		company := r.PathValue("cid")
		s.realtime.presencePreferenceChanged(company, user, share, time.Now())
		s.realtime.broker.publishEphemeral("c", company, "k", "s", "u", user, "s", boolFlag(share), "o", s.realtime.replicaID)
	}
	return respond(w, 200, map[string]any{"shareLastSeen": share})
}

func (s *Server) presenceRoutes() {
	s.route("GET /api/companies/{cid}/connect/v2/presence/preference", s.presencePreference)
	s.route("PATCH /api/companies/{cid}/connect/v2/presence/preference", s.presencePreference)
}
