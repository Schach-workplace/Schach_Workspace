package platform

import (
	"context"
	"log/slog"
	"net/http"
	"slices"
	"sort"
	"strconv"
	"strings"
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
// the broker, refreshed every PresenceRefresh (one heartbeat entry per
// replica) and dropped after PresenceDeviceTTL without a refresh, so a crashed
// replica's devices expire. A replica that starts consuming the broker asks
// its peers for a heartbeat and, for PresenceWarmup, reports people without a
// known device as "unknown" (not offline); so does a replica with a
// configured broker that is not consuming it.
//
// Aggregation per company and user (presence is never shared across
// companies, so activity in one tenant is invisible in another): offline
// without a live device; otherwise in_call if any device is in a call, dnd if
// any device is in do-not-disturb, online if any device is active, else away.
//
// Visibility (T002). {"type":"presence_subscribe","users":[...]} replaces the
// connection's roster (at most PresenceRosterMax). Only active members of the
// same company are accepted; others are left out silently, so the answer is
// no oracle for other tenants. A person blocked in either direction is
// reported exactly like an offline person without last seen, and none of
// their changes are sent, so a block is not revealed. The requested roster is
// re-checked with every revalidation pass: a person who left is sent as
// "unknown", and an unblock or a reactivation is picked up there too. The
// watcher's own access is re-checked by the 1 s authority pass, which closes
// the socket and discards queued frames. A roster request above the rate
// limit is not lost: the latest one is applied when a token frees up.
//
// Last seen (T025.04) is opt-in and reciprocal, like receipts: it is stored
// (in the database, in memory and on the broker) only for people who share
// it, and shown only to watchers who share their own, only while the person
// is offline, at minute precision. Opting in or out drops earlier values.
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
	// blocked: a block in either direction. The person stays on the roster
	// but is always reported offline without last seen and is not watched.
	blocked bool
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

// wait is how long until the next token, right after a refused allow.
func (b *tokenBucket) wait(rate float64) time.Duration {
	if b.tokens >= 1 {
		return 0
	}
	return time.Duration((1-b.tokens)/rate*float64(time.Second)) + 5*time.Millisecond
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
		status := presenceOffline
		if !entry.blocked {
			status = g.userStatusLocked(key, now)
		}
		if status == presenceOffline && !g.presenceRemoteKnown {
			// Other replicas' devices are not known yet (or no longer).
			status = presenceUnknown
		}
		item := map[string]any{"userId": user, "status": status}
		if status == presenceOffline && !entry.blocked && c.shareLastSeen && entry.shares {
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
		if g.enqueue(q.conn, gatewayFrame{data: q.frame, ephemeral: true}) {
			g.stats.presenceFrames.Add(1)
		}
	}
}

// throttled counts a dropped client frame and tells the client at most once
// per rateLimitedNoticeGap. Only the connection's read loop calls it.
func (g *realtimeGateway) throttled(c *gatewayConn, now time.Time) {
	if now.Sub(c.rateLimitedAt) >= rateLimitedNoticeGap {
		c.rateLimitedAt = now
		g.enqueue(c, gatewayFrame{data: realtimeFrame(map[string]any{"type": "error", "code": "rate_limited"}), ephemeral: true})
	}
}

// presenceConnected counts a new socket as a live device.
func (g *realtimeGateway) presenceConnected(c *gatewayConn) {
	now := time.Now()
	g.mu.Lock()
	out := g.recomputeLocked(userKey{c.companyID, c.userID}, now)
	// Published under g.mu (it never blocks), so a heartbeat built before or
	// after this change is ordered with it on the broker.
	g.publishDevice(c, connDevice(c), g.cfg.PresenceDeviceTTL, false, time.Time{})
	g.mu.Unlock()
	g.enqueuePresence(out...)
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
	g.publishDevice(c, device, g.cfg.PresenceDeviceTTL, false, time.Time{})
	g.mu.Unlock()
	g.enqueuePresence(out...)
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
	if c.shareLastSeen {
		// Kept in memory only for people who share it.
		state.lastSeen = now
	}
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

// subscribePresence validates a roster request and applies it, or, above the
// rate limit, keeps it as the latest request and applies it when a token
// frees up (latest wins, nothing is lost). It returns false only when the
// socket must end.
func (g *realtimeGateway) subscribePresence(c *gatewayConn, requested []string) bool {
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
	c.rosterMu.Lock()
	defer c.rosterMu.Unlock()
	if !c.rosterBucket.allow(time.Now(), rosterFrameRate, rosterFrameBurst) {
		g.stats.presenceThrottled.Add(1)
		c.rosterLatest, c.rosterHasLatest = users, true
		g.armRosterLocked(c)
		return true
	}
	c.rosterLatest, c.rosterHasLatest = nil, false
	return g.applyRosterLocked(c, users)
}

// armRosterLocked schedules the deferred roster. Callers hold c.rosterMu.
func (g *realtimeGateway) armRosterLocked(c *gatewayConn) {
	if c.rosterTimer {
		return
	}
	c.rosterTimer = true
	time.AfterFunc(c.rosterBucket.wait(rosterFrameRate), func() { g.applyDeferredRoster(c) })
}

// applyDeferredRoster applies the latest throttled roster request.
func (g *realtimeGateway) applyDeferredRoster(c *gatewayConn) {
	c.rosterMu.Lock()
	defer c.rosterMu.Unlock()
	c.rosterTimer = false
	if !c.rosterHasLatest || c.ctx.Err() != nil {
		return
	}
	if !c.rosterBucket.allow(time.Now(), rosterFrameRate, rosterFrameBurst) {
		g.armRosterLocked(c)
		return
	}
	users := c.rosterLatest
	c.rosterLatest, c.rosterHasLatest = nil, false
	g.applyRosterLocked(c, users)
}

// applyRosterLocked replaces the connection's roster and sends a snapshot.
// Callers hold c.rosterMu (roster changes are applied in order).
func (g *realtimeGateway) applyRosterLocked(c *gatewayConn, users []string) bool {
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
	now := time.Now()
	g.mu.Lock()
	if g.conns[c.id] != c {
		g.mu.Unlock()
		return false
	}
	for user := range c.roster {
		g.unwatchLocked(c, user)
	}
	c.roster, c.shareLastSeen, c.rosterRequested = visible, shares, users
	for user, entry := range visible {
		if !entry.blocked {
			g.watchLocked(c, user)
		}
		delete(c.presencePending, user)
	}
	frame := g.presenceFrameLocked(c, setKeys(rosterUsers(visible)), now, true)
	g.mu.Unlock()
	g.enqueuePresence(presenceQueued{c, frame})
	return true
}

func (g *realtimeGateway) watchLocked(c *gatewayConn, user string) {
	key := userKey{c.companyID, user}
	if g.watchers[key] == nil {
		g.watchers[key] = map[uint64]*gatewayConn{}
	}
	g.watchers[key][c.id] = c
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

// loadPresenceVisibility applies T002 to presence: same company and active
// membership; a block in either direction marks the entry blocked. It reads
// memberships, blocks and last-seen settings in one snapshot, with a bounded
// number of queries.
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
				if !active[user] {
					continue
				}
				if blocked[[2]string{watcher, user}] || blocked[[2]string{user, watcher}] {
					visible[user] = rosterEntry{blocked: true}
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

// revalidatePresence re-applies visibility to every requested roster (part of
// the revalidation pass). People who are no longer visible are sent as
// "unknown"; people who became visible again (unblock, reactivation), a new
// block and changed last-seen sharing are re-sent.
func (g *realtimeGateway) revalidatePresence(ctx context.Context) {
	g.mu.Lock()
	byCompany := map[string][]*gatewayConn{}
	rosters := map[string]map[string][]string{}
	for _, c := range g.conns {
		if len(c.rosterRequested) == 0 {
			continue
		}
		byCompany[c.companyID] = append(byCompany[c.companyID], c)
		if rosters[c.companyID] == nil {
			rosters[c.companyID] = map[string][]string{}
		}
		rosters[c.companyID][c.userID] = append(rosters[c.companyID][c.userID], c.rosterRequested...)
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
			for _, user := range c.rosterRequested {
				old, had := c.roster[user]
				entry, ok := visible[user]
				switch {
				case !ok && !had:
					continue
				case !ok:
					delete(c.roster, user)
					g.unwatchLocked(c, user)
					changed = append(changed, user)
					continue
				case !had || entry.blocked != old.blocked || entry.shares != old.shares || shares != c.shareLastSeen || entry.lastSeen.After(old.lastSeen):
					changed = append(changed, user)
				}
				if had && old.lastSeen.After(entry.lastSeen) && entry.shares {
					entry.lastSeen = old.lastSeen
				}
				c.roster[user] = entry
				if entry.blocked {
					g.unwatchLocked(c, user)
				} else {
					g.watchLocked(c, user)
				}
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
// replica at once (the broker carries it to the others). Either way, a time
// kept from before the change is dropped: after an opt-out nothing is kept,
// after an opt-in only times from then on count.
func (g *realtimeGateway) presencePreferenceChanged(company, user string, shares bool, now time.Time) {
	out := []presenceQueued{}
	key := userKey{company, user}
	g.mu.Lock()
	if state := g.presence[key]; state != nil {
		state.lastSeen = time.Time{}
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
		if entry, ok := c.roster[user]; ok && !entry.blocked {
			entry.shares, entry.lastSeen = shares, time.Time{}
			c.roster[user] = entry
			if q, ok := g.markPresencePendingLocked(c, user, now); ok {
				out = append(out, q)
			}
		}
	}
	g.mu.Unlock()
	g.enqueuePresence(out...)
}

// remoteKnownLocked: other replicas' devices are known, because there is no
// broker, or this replica consumes it and its warm-up is over.
func (g *realtimeGateway) remoteKnownLocked(now time.Time) bool {
	return !g.broker.configured() || g.broker.consuming() && !now.Before(g.presenceWarmUntil)
}

// presenceConsumerStarted runs when this replica starts consuming the broker:
// it asks its peers to republish their devices and reports people without a
// known device as unknown until the warm-up ends.
func (g *realtimeGateway) presenceConsumerStarted() {
	now := time.Now()
	g.mu.Lock()
	g.presenceWarmUntil = now.Add(g.cfg.PresenceWarmup)
	out := g.setRemoteKnownLocked(false, now)
	g.mu.Unlock()
	g.enqueuePresence(out...)
	g.broker.publishEphemeral("k", "q", "o", g.replicaID)
}

// resetRemoteKnownLocked runs when the run loop, and with it the broker
// consumer, starts or stops: with a broker, other replicas' devices are
// unknown again until the next consumer has started and warmed up, so a
// snapshot in between reports unknown rather than a false offline. No socket
// has a roster at either point, so nothing needs re-sending. Callers hold g.mu.
//
// The cached aggregates (presenceState.status) are forgotten as well: devices
// expire while no sweep runs, so a cached "online" can outlive its last
// device, and the peers' answer to the next consumer's request (the same
// device, online again) would then look like no change and reach watchers
// only when the warm-up ends, possibly after it expired again. With nothing
// cached, the next recompute always announces the current status.
func (g *realtimeGateway) resetRemoteKnownLocked() {
	g.presenceRemoteKnown = !g.broker.configured()
	for _, state := range g.presence {
		state.status = ""
	}
}

// setRemoteKnownLocked records a change of remoteKnown and re-sends every
// roster, so offline and unknown are corrected. Callers hold g.mu.
func (g *realtimeGateway) setRemoteKnownLocked(known bool, now time.Time) []presenceQueued {
	if g.presenceRemoteKnown == known {
		return nil
	}
	g.presenceRemoteKnown = known
	out := []presenceQueued{}
	for _, c := range g.conns {
		for user := range c.roster {
			if q, ok := g.markPresencePendingLocked(c, user, now); ok {
				out = append(out, q)
			}
		}
	}
	return out
}

// presenceHeartbeatChunk bounds the devices in one heartbeat entry.
const presenceHeartbeatChunk = 100

// sweepEphemeral expires held devices and typing entries, prunes idle state,
// re-evaluates whether remote devices are known and sends this replica's
// heartbeat to the broker. It reads no database.
func (g *realtimeGateway) sweepEphemeral(now time.Time) {
	out := []presenceQueued{}
	records := []string{}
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
	out = append(out, g.setRemoteKnownLocked(g.remoteKnownLocked(now), now)...)
	since := now.Sub(g.presenceRefreshedAt)
	if g.broker.configured() && (since >= g.cfg.PresenceRefresh || g.heartbeatDue && since >= time.Second) {
		g.presenceRefreshedAt, g.heartbeatDue = now, false
		for _, c := range g.conns {
			records = append(records, heartbeatRecord(c.companyID, c.userID, strconv.FormatUint(c.id, 10), connDevice(c), g.cfg.PresenceDeviceTTL))
		}
		// Local sockets within their grace window, with the time left.
		for key, state := range g.presence {
			for id, h := range state.held {
				if local, ok := strings.CutPrefix(id, "local:"); ok {
					records = append(records, heartbeatRecord(key.company, key.user, local, h.device, h.expires.Sub(now)))
				}
			}
		}
	}
	// Published under g.mu, like every device change, so a heartbeat never
	// overtakes a later disconnect of the same device on the broker.
	for chunk := range slices.Chunk(records, presenceHeartbeatChunk) {
		g.broker.publishEphemeral("k", "h", "o", g.replicaID, "v", strings.Join(chunk, "\n"))
	}
	g.mu.Unlock()
	g.enqueuePresence(out...)
}

// heartbeatRecord is one device in a heartbeat entry: company, user, device
// (unique within the replica), activity, dnd, in call and TTL in ms,
// tab-separated (IDs never contain tabs or newlines).
func heartbeatRecord(company, user, device string, d presenceDevice, ttl time.Duration) string {
	return strings.Join([]string{company, user, device, d.Activity, boolFlag(d.DND), boolFlag(d.InCall), strconv.FormatInt(max(ttl.Milliseconds(), 1), 10)}, "\t")
}

// publishDevice tells other replicas about one local device change (connect,
// report or disconnect) and how long to hold it: the device TTL, the grace
// window after a close, or 0 after a revocation (drop it now). seen is set
// only for a person who shares last seen. Nothing is published without a
// configured broker. Callers hold g.mu (publishing never blocks), which
// orders device changes with heartbeats.
func (g *realtimeGateway) publishDevice(c *gatewayConn, d presenceDevice, ttl time.Duration, gone bool, seen time.Time) {
	if !g.broker.configured() {
		return
	}
	fields := []string{"c", c.companyID, "k", "p", "u", c.userID, "d", g.replicaID + ":" + strconv.FormatUint(c.id, 10), "a", d.Activity, "n", boolFlag(d.DND), "i", boolFlag(d.InCall), "x", strconv.FormatInt(ttl.Milliseconds(), 10), "o", g.replicaID}
	if gone {
		fields = append(fields, "g", "1")
		if !seen.IsZero() {
			fields = append(fields, "l", strconv.FormatInt(seen.UnixMilli(), 10))
		}
	}
	g.broker.publishEphemeral(fields...)
}

func boolFlag(v bool) string {
	if v {
		return "1"
	}
	return "0"
}

// receiveEphemeral applies a presence, heartbeat, typing or setting entry
// from another replica, or a peer's request for a heartbeat. Entries this
// replica published are ignored.
func (g *realtimeGateway) receiveEphemeral(fields map[string]string) {
	if fields["o"] == "" || fields["o"] == g.replicaID {
		return
	}
	now := time.Now()
	switch fields["k"] {
	case "q":
		g.mu.Lock()
		g.heartbeatDue = true
		g.mu.Unlock()
		return
	case "h":
		g.receiveHeartbeat(fields["o"], fields["v"], now)
		return
	}
	if fields["k"] == "c" {
		g.receiveRemoteCaption(fields, now)
		return
	}
	if fields["c"] == "" || fields["u"] == "" {
		return
	}
	company, user := fields["c"], fields["u"]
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
			// Sent only for people who share last seen.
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
	case "m":
		// T040: a meeting live change or reaction (realtime_meeting.go).
		g.receiveRemoteMeetingLive(fields)
	case "d":
		// T033: a call of this person moved to another of their devices.
		epoch, _ := strconv.ParseInt(fields["e"], 10, 64)
		g.deliverCallMoved(company, user, fields["i"], fields["d"], epoch)
	}
}

// receiveHeartbeat holds every device of a peer's heartbeat.
func (g *realtimeGateway) receiveHeartbeat(origin, body string, now time.Time) {
	out := []presenceQueued{}
	g.mu.Lock()
	for _, line := range strings.Split(body, "\n") {
		parts := strings.Split(line, "\t")
		if len(parts) != 7 || parts[0] == "" || parts[1] == "" || parts[2] == "" || !validActivity(parts[3]) {
			continue
		}
		ttl, e := strconv.ParseInt(parts[6], 10, 64)
		if e != nil || ttl <= 0 {
			continue
		}
		key := userKey{parts[0], parts[1]}
		g.presenceStateLocked(key).held[origin+":"+parts[2]] = presenceHeld{device: presenceDevice{Activity: parts[3], DND: parts[4] == "1", InCall: parts[5] == "1"}, expires: now.Add(time.Duration(min(ttl, g.cfg.PresenceDeviceTTL.Milliseconds())) * time.Millisecond)}
		out = append(out, g.recomputeLocked(key, now)...)
	}
	g.mu.Unlock()
	g.enqueuePresence(out...)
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
// only for users who share last seen. A socket whose owner does not share it
// (kept current by presencePreferenceChanged) causes no write at all; the
// WHERE clause still guards a concurrent opt-out.
func (s *Server) recordLastSeen(c *gatewayConn, at time.Time) {
	g := s.realtime
	g.mu.Lock()
	shares := c.shareLastSeen
	g.mu.Unlock()
	if !shares {
		return
	}
	stamp := at.UTC().Format(time.RFC3339Nano)
	if e := s.db.Model(&CommunicationPresenceSetting{}).Where("company_id = ? AND user_id = ? AND share_last_seen = ?", c.companyID, c.userID, true).Update("last_seen_at", stamp).Error; e != nil {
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
