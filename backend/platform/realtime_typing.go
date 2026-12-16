package platform

import (
	"context"
	"log/slog"
	"strconv"
	"time"

	"gorm.io/gorm"
)

// Connect 2.0 T025.03: typing indicators over the v2 gateway (ephemeral).
//
// Client: {"type":"typing","conversationId":"c1","state":"start"|"stop"}.
// Server: {"type":"typing","conversationId":"c1","userId":"u1","state":"start"|"stop","ttlMs":6000}.
//
// Who may type: a socket with the room open (an explicit, current member
// subscription; public-room readers who are not members neither send nor see
// typing) that passes a read boundary check (session, company access epoch,
// room epoch, and permission to post: not a viewer, not an archived room, not
// a blocked DM). The check is cached on the subscription for its generation
// and typingAuthTTL, and runs before the room's limiter, so a denied socket
// can neither drain the room's budget nor force a read per frame. Rooms with
// more than TypingMaxRoomMembers active members get no typing at all.
//
// Who sees it: current members of the room who have it open (an explicit
// subscription; the passive inbox gets no typing), re-checked against the database
// at delivery (active member row with the subscription's room epoch and the
// socket's company access epoch), never the sender's own devices. Frames carry
// the subscription generation, so a subscription revoked after queueing drops
// them at write time like hints.
//
// Expiry: an indicator lasts TypingTTL (6 s) after the last start; clients
// refresh at most every 3 s while typing and the server forwards at most one
// start per person and room per TypingMinGap, across all of the person's
// sockets. Stop is sent on an explicit stop, when the person posts a message,
// when the room is closed on that socket (unsubscribe, also while the inbox
// still follows it), when the subscription ends (leaving, removal,
// revocation), when the socket closes, and by the sweep when the indicator
// expires on the server (TypingTTL after the last start). Clients expire it on
// their own clock as well, so a lost stop never leaves a typist behind.
//
// Bounded fan-out: per-socket token bucket (burst 10, 2/s), per-room token
// bucket (burst 5, 5/s), one delivery job queue of fixed size; jobs older than
// typingJobMaxAge are dropped instead of delivered late.

const (
	typingStart = "start"
	typingStop  = "stop"

	typingFrameRate, typingFrameBurst = 2.0, 10.0
	typingRoomRate, typingRoomBurst   = 5.0, 5.0
	typingJobQueue                    = 1024
	typingJobBatch                    = 64
	typingJobMaxAge                   = 2 * time.Second
	// typingAuthTTL is how long a sender's typing authorization is reused.
	typingAuthTTL = 5 * time.Second
)

// typingEntry is one person typing in one room. conn is the local socket that
// started it (0 for another replica). Guarded by realtimeGateway.mu.
type typingEntry struct {
	conn    uint64
	sent    time.Time
	expires time.Time
}

// typingJob is one typing change to deliver to local subscribers (and, for a
// local origin, to publish for other replicas).
type typingJob struct {
	company, room, user, state string
	ttl                        time.Duration
	publish                    bool
	at                         time.Time
}

// queueTypingLocked hands a job to the delivery worker without blocking (it
// may run under g.mu). A full queue drops the job: typing is ephemeral and
// clients expire indicators on their own.
func (g *realtimeGateway) queueTyping(job typingJob) {
	select {
	case g.typingJobs <- job:
	default:
		g.stats.ephemeralDropped.Add(1)
	}
}

// receiveTyping handles a client typing frame.
func (g *realtimeGateway) receiveTyping(c *gatewayConn, frame realtimeClientFrame) {
	now := time.Now()
	room, state := frame.ConversationID, frame.State
	if state == "" {
		state = typingStart
	}
	if room == "" || len(room) > 80 || (state != typingStart && state != typingStop) {
		return
	}
	key := roomKey{c.companyID, room}
	g.mu.Lock()
	sub := c.subs[room]
	if g.conns[c.id] != c || sub == nil || sub.roomEpoch == 0 || !sub.explicit {
		g.mu.Unlock()
		g.stats.typingDenied.Add(1)
		return
	}
	epoch, gen := sub.roomEpoch, sub.gen
	entry := g.typing[key][c.userID]
	if state == typingStop {
		if entry == nil || entry.conn != c.id {
			g.mu.Unlock()
			return
		}
		delete(g.typing[key], c.userID)
		g.mu.Unlock()
		g.queueTyping(typingJob{company: c.companyID, room: room, user: c.userID, state: typingStop, publish: true, at: now})
		return
	}
	if !c.typingBucket.allow(now, typingFrameRate, typingFrameBurst) {
		g.mu.Unlock()
		g.stats.typingThrottled.Add(1)
		g.throttled(c, now)
		return
	}
	if entry != nil && now.Sub(entry.sent) < g.cfg.TypingMinGap {
		// Already forwarded for this person (from any of their devices).
		g.mu.Unlock()
		g.stats.typingThrottled.Add(1)
		return
	}
	cached := sub.typingAuthGen == gen && now.Sub(sub.typingAuthAt) < typingAuthTTL
	allowed, members := sub.typingAllowed, sub.typingRoomMembers
	g.mu.Unlock()
	if !cached {
		// A fresh read boundary for the sender: session, company access
		// epoch, room epoch and the right to post.
		r := c.request.Clone(context.WithoutCancel(c.ctx))
		r.SetPathValue("id", room)
		allowed, members = false, 0
		g.stats.typingAuthReads.Add(1)
		e := g.s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
			allowed = a.Epoch > 0 && a.Epoch == epoch && a.AccessEpoch == c.accessEpoch && a.canPost()
			if !allowed {
				return nil
			}
			return tx.Model(&ConversationMember{}).Where("company_id = ? AND conversation_id = ? AND active = ?", a.CompanyID, room, true).Count(&members).Error
		})
		if e != nil {
			// Not cached: a failed read says nothing about the sender.
			g.stats.typingDenied.Add(1)
			return
		}
		g.mu.Lock()
		if current := c.subs[room]; current != nil && current.gen == gen {
			current.typingAuthGen, current.typingAuthAt, current.typingAllowed, current.typingRoomMembers = gen, now, allowed, members
		}
		g.mu.Unlock()
	}
	if !allowed {
		g.stats.typingDenied.Add(1)
		return
	}
	if members > int64(g.cfg.TypingMaxRoomMembers) {
		g.stats.typingSuppressed.Add(1)
		return
	}
	g.mu.Lock()
	if current := c.subs[room]; g.conns[c.id] != c || current == nil || current.gen != gen {
		g.mu.Unlock()
		g.stats.typingDenied.Add(1)
		return
	}
	// The room's limiter is spent only by authorized senders.
	bucket := g.typingRooms[key]
	if bucket == nil {
		bucket = &tokenBucket{}
		g.typingRooms[key] = bucket
	}
	if !bucket.allow(now, typingRoomRate, typingRoomBurst) {
		g.mu.Unlock()
		g.stats.typingThrottled.Add(1)
		return
	}
	if entry := g.typing[key][c.userID]; entry != nil && now.Sub(entry.sent) < g.cfg.TypingMinGap {
		g.mu.Unlock()
		g.stats.typingThrottled.Add(1)
		return
	}
	if g.typing[key] == nil {
		g.typing[key] = map[string]*typingEntry{}
	}
	g.typing[key][c.userID] = &typingEntry{conn: c.id, sent: now, expires: now.Add(g.cfg.TypingTTL)}
	g.mu.Unlock()
	g.stats.typingAccepted.Add(1)
	g.queueTyping(typingJob{company: c.companyID, room: room, user: c.userID, state: typingStart, ttl: g.cfg.TypingTTL, publish: true, at: now})
}

// clearTypingLocked ends a person's indicator in a room (any device) and
// queues the stop. Callers hold g.mu.
func (g *realtimeGateway) clearTypingLocked(key roomKey, user string, now time.Time) {
	if g.typing[key][user] == nil {
		return
	}
	delete(g.typing[key], user)
	if len(g.typing[key]) == 0 {
		delete(g.typing, key)
	}
	g.queueTyping(typingJob{company: key.company, room: key.room, user: user, state: typingStop, publish: true, at: now})
}

// clearTyping runs after a message from user was committed in the room.
func (g *realtimeGateway) clearTyping(company, room, user string) {
	if g == nil || company == "" || room == "" || user == "" {
		return
	}
	g.mu.Lock()
	g.clearTypingLocked(roomKey{company, room}, user, time.Now())
	g.mu.Unlock()
}

// typingDetachedLocked runs when a socket's subscription to a room ends
// (unsubscribe, revocation, leaving, close): its indicator there ends too.
// Callers hold g.mu.
func (g *realtimeGateway) typingDetachedLocked(c *gatewayConn, room string) {
	key := roomKey{c.companyID, room}
	if entry := g.typing[key][c.userID]; entry != nil && entry.conn == c.id {
		g.clearTypingLocked(key, c.userID, time.Now())
	}
}

// receiveRemoteTyping records a typing change from another replica and
// delivers it to local subscribers.
func (g *realtimeGateway) receiveRemoteTyping(company, room, user, state string, ttl time.Duration, now time.Time) {
	if room == "" || (state != typingStart && state != typingStop) {
		return
	}
	key := roomKey{company, room}
	g.mu.Lock()
	if state == typingStart {
		if ttl <= 0 || ttl > g.cfg.TypingTTL {
			ttl = g.cfg.TypingTTL
		}
		if g.typing[key] == nil {
			g.typing[key] = map[string]*typingEntry{}
		}
		g.typing[key][user] = &typingEntry{sent: now, expires: now.Add(ttl)}
	} else if g.typing[key] != nil {
		delete(g.typing[key], user)
		if len(g.typing[key]) == 0 {
			delete(g.typing, key)
		}
	}
	g.mu.Unlock()
	g.queueTyping(typingJob{company: company, room: room, user: user, state: state, ttl: ttl, at: now})
}

// sweepTypingLocked ends expired indicators and forgets idle room limiters.
// A local indicator's stop is sent (and published); one from another replica
// is only forgotten here, its own replica sends the stop. Clients expire
// indicators on their own clock too. Callers hold g.mu.
func (g *realtimeGateway) sweepTypingLocked(now time.Time) {
	for key, entries := range g.typing {
		for user, entry := range entries {
			if !entry.expires.After(now) {
				delete(entries, user)
				if entry.conn != 0 {
					g.queueTyping(typingJob{company: key.company, room: key.room, user: user, state: typingStop, publish: true, at: now})
				}
			}
		}
		if len(entries) == 0 {
			delete(g.typing, key)
		}
	}
	for key, bucket := range g.typingRooms {
		if now.Sub(bucket.last) > 10*time.Second {
			delete(g.typingRooms, key)
		}
	}
}

// typingSnapshotLocked queues the current typists of a room for a socket that
// just subscribed to it as a member. Callers hold g.mu.
func (g *realtimeGateway) typingSnapshotLocked(c *gatewayConn, room string, gen uint64, now time.Time) []gatewayFrame {
	out := []gatewayFrame{}
	for user, entry := range g.typing[roomKey{c.companyID, room}] {
		if user == c.userID || !entry.expires.After(now) {
			continue
		}
		out = append(out, gatewayFrame{room: room, gen: gen, data: typingFrame(room, user, typingStart, entry.expires.Sub(now)), ephemeral: true})
	}
	return out
}

func typingFrame(room, user, state string, ttl time.Duration) []byte {
	fields := map[string]any{"type": "typing", "conversationId": room, "userId": user, "state": state}
	if state == typingStart {
		fields["ttlMs"] = ttl.Milliseconds()
	}
	return realtimeFrame(fields)
}

// typingWorker delivers typing jobs in batches until ctx ends.
func (g *realtimeGateway) typingWorker(ctx context.Context) {
	for {
		var first typingJob
		select {
		case <-ctx.Done():
			return
		case first = <-g.typingJobs:
		}
		batch := []typingJob{first}
		for drained := false; !drained && len(batch) < typingJobBatch; {
			select {
			case job := <-g.typingJobs:
				batch = append(batch, job)
			default:
				drained = true
			}
		}
		g.deliverTyping(ctx, batch)
	}
}

type typingRecipient struct {
	conn  *gatewayConn
	gen   uint64
	epoch int64
}

// deliverTyping publishes local changes for other replicas and delivers every
// job to the local member subscriptions that are still authorized.
func (g *realtimeGateway) deliverTyping(ctx context.Context, batch []typingJob) {
	now := time.Now()
	byCompany := map[string][]typingJob{}
	for _, job := range batch {
		if now.Sub(job.at) > typingJobMaxAge {
			g.stats.ephemeralDropped.Add(1)
			continue
		}
		if job.publish {
			fields := []string{"c", job.company, "k", "t", "e", job.room, "u", job.user, "s", job.state, "o", g.replicaID}
			if job.state == typingStart {
				fields = append(fields, "x", strconv.FormatInt(job.ttl.Milliseconds(), 10))
			}
			g.broker.publishEphemeral(fields...)
		}
		byCompany[job.company] = append(byCompany[job.company], job)
	}
	for company, jobs := range byCompany {
		recipients := map[string][]typingRecipient{}
		rooms, users := map[string]bool{}, map[string]bool{}
		g.mu.Lock()
		for _, job := range jobs {
			if _, done := recipients[job.room]; done {
				continue
			}
			list := []typingRecipient{}
			for _, c := range g.rooms[roomKey{company, job.room}] {
				// Only rooms a screen has open (explicit), not the passive
				// inbox: typing is not fanned out to every device of every member.
				if sub := c.subs[job.room]; sub != nil && sub.roomEpoch > 0 && sub.explicit {
					list = append(list, typingRecipient{c, sub.gen, sub.roomEpoch})
					users[c.userID] = true
				}
			}
			recipients[job.room] = list
			if len(list) > 0 {
				rooms[job.room] = true
				users[job.user] = true
			}
		}
		g.mu.Unlock()
		if len(rooms) == 0 {
			continue
		}
		members := map[string]map[string]int64{} // room -> user -> epoch
		access := map[string]int64{}
		e := g.readSnapshot(ctx, func(tx *gorm.DB) error {
			for _, roomChunk := range chunkStrings(setKeys(rooms), 500) {
				for _, userChunk := range chunkStrings(setKeys(users), 500) {
					var rows []ConversationMember
					if e := tx.Where("company_id = ? AND conversation_id IN ? AND user_id IN ? AND active = ?", company, roomChunk, userChunk, true).Find(&rows).Error; e != nil {
						return e
					}
					for _, row := range rows {
						if members[row.ConversationID] == nil {
							members[row.ConversationID] = map[string]int64{}
						}
						members[row.ConversationID][row.UserID] = row.Epoch
					}
				}
			}
			for _, chunk := range chunkStrings(setKeys(users), 500) {
				var rows []Membership
				if e := tx.Where("company_id = ? AND user_id IN ? AND active = ?", company, chunk, true).Find(&rows).Error; e != nil {
					return e
				}
				for _, row := range rows {
					access[row.UserID] = row.AccessEpoch
				}
			}
			return nil
		})
		if e != nil {
			if ctx.Err() == nil {
				slog.Warn("realtime typing delivery skipped", "error_class", "database")
			}
			continue
		}
		for _, job := range jobs {
			// A start needs a sender who is still a member; a stop is always
			// delivered (it is how a removed member's indicator ends).
			if _, member := members[job.room][job.user]; job.state == typingStart && !member {
				g.stats.typingDenied.Add(1)
				continue
			}
			frame := typingFrame(job.room, job.user, job.state, job.ttl)
			for _, r := range recipients[job.room] {
				if r.conn.userID == job.user {
					continue
				}
				epoch, member := members[job.room][r.conn.userID]
				current, ok := access[r.conn.userID]
				if !member || epoch != r.epoch || !ok || current != r.conn.accessEpoch {
					continue
				}
				g.enqueue(r.conn, gatewayFrame{room: job.room, gen: r.gen, data: frame, ephemeral: true})
			}
		}
	}
}
