package platform

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"
	"gorm.io/gorm"
)

// Connect 2.0 T015.01/.02: the v2 company/device stream.
//
// GET /api/companies/{cid}/connect/v2/stream (WebSocket; session cookie or
// native bearer header, Origin checked, never a URL token).
//
// Server frames (all carry "v":2 and "type"):
//
//	hello            protocol, schemaVersion, heartbeatMs, queueLimit, maxSubscriptions, resumeLimit
//	subscribed       inbox: true, rooms: N (rooms of the inbox subscription)
//	ready            conversationId, eventSequence (authorized high-water mark); inbox: true for joined rooms
//	hint             conversationId, eventId, eventSequence, eventKind (IDs and kinds only)
//	refetch_required conversationId, or none for every room: re-read over HTTP
//	revoked          conversationId, or none when the whole socket lost access (then close 1008)
//	ping / pong      heartbeat
//	error            code (e.g. too_many_subscriptions, rate_limited), conversationId
//	presence         users: [{userId, status, lastSeenAt?}], snapshot: true for a roster answer (T025)
//	typing           conversationId, userId, state start|stop, ttlMs (T025)
//
// Client frames:
//
//	{"type":"subscribe","inbox":true,"rooms":[{"id":"c1","after":42}]}
//	{"type":"unsubscribe","rooms":[{"id":"c1"}]}
//	{"type":"ping"} / {"type":"pong"}
//	{"type":"presence","activity":"active|idle|background","dnd":false,"inCall":false}
//	{"type":"presence_subscribe","users":["u1","u2"]}
//	{"type":"typing","conversationId":"c1","state":"start|stop"}
//
// "after" is the last event sequence the client applied; the server resumes
// from it (at most resumeLimit events) or answers refetch_required. It is a
// position, never authorization.

const realtimeRoomsPerFrame = 50

type realtimeClientFrame struct {
	Type  string `json:"type"`
	Inbox bool   `json:"inbox"`
	Rooms []struct {
		ID    string `json:"id"`
		After *int64 `json:"after"`
	} `json:"rooms"`
	// T025 presence and typing.
	Activity       string   `json:"activity"`
	DND            bool     `json:"dnd"`
	InCall         bool     `json:"inCall"`
	Users          []string `json:"users"`
	ConversationID string   `json:"conversationId"`
	State          string   `json:"state"`
}

func realtimeFrame(fields map[string]any) []byte {
	fields["v"] = realtimeProtocolVersion
	b, _ := json.Marshal(fields)
	return b
}

func (g *realtimeGateway) helloFrame() []byte {
	return realtimeFrame(map[string]any{"type": "hello", "protocol": realtimeProtocolVersion, "schemaVersion": communicationEventSchemaVersion, "heartbeatMs": g.cfg.Heartbeat.Milliseconds(), "queueLimit": g.cfg.QueueLimit, "maxSubscriptions": g.cfg.MaxSubscriptions, "resumeLimit": g.cfg.ResumeLimit, "typingTtlMs": g.cfg.TypingTTL.Milliseconds(), "presenceRosterMax": g.cfg.PresenceRosterMax})
}

func (s *Server) streamRealtime(w http.ResponseWriter, r *http.Request) error {
	g := s.realtime
	if g.cfg.Disabled {
		return &apiError{404, "not_found", "Realtime v2 is not available; use the conversation stream.", nil}
	}
	if !s.communicationOriginAllowed(r) {
		return &apiError{403, "origin_rejected", "Request origin is not allowed.", nil}
	}
	if r.URL.Query().Has("token") {
		return invalid("Use a session cookie, never a URL token.")
	}
	if g.isDraining() {
		return &apiError{503, "unavailable", "Realtime is restarting; reconnect shortly.", nil}
	}
	u, hash, e := s.authenticate(r)
	if e != nil {
		return e
	}
	var accessEpoch, moderationRevision int64
	shareLastSeen, capability := false, requestClientCapability(r)
	if e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		var m Membership
		if e := tx.Where("company_id = ? AND user_id = ? AND active = ?", a.CompanyID, a.UserID, true).First(&m).Error; e != nil {
			if e == gorm.ErrRecordNotFound {
				return missing()
			}
			return e
		}
		accessEpoch = m.AccessEpoch
		// T056: the release cohort gates v2 per tenant after the membership
		// check (outsiders keep the uniform 404). Outside the cohort the
		// answer is the gateway-disabled 404, so clients use v1.
		if !s.releaseOn(tx, a.CompanyID, capability).Enabled {
			return &apiError{404, "not_found", "Realtime v2 is not available; use the conversation stream.", nil}
		}
		// T025.04: whether this person shares last seen (no row: not shared).
		var setting CommunicationPresenceSetting
		if e := tx.Where("company_id = ? AND user_id = ?", a.CompanyID, a.UserID).Limit(1).Find(&setting).Error; e != nil {
			return e
		}
		shareLastSeen = setting.ShareLastSeen
		// T039: a new socket starts at the user's current moderation notice
		// revision, so it is never replayed actions from before it connected
		// (its client reads the moderation state over HTTP).
		var counter ConnectMeetingNoticeCounter
		if e := tx.Where("company_id = ? AND user_id = ?", a.CompanyID, a.UserID).Limit(1).Find(&counter).Error; e != nil {
			return e
		}
		moderationRevision = counter.Revision
		return nil
	}); e != nil {
		return e
	}
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
	ws, e := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if e != nil {
		return nil
	}
	ws.SetReadLimit(64 << 10)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	c := &gatewayConn{companyID: r.PathValue("cid"), userID: u.ID, sessionHash: hash, accessEpoch: accessEpoch, capability: capability, request: r, ws: ws, ctx: ctx, cancel: cancel, subs: map[string]*gatewaySub{}, notify: make(chan struct{}, 1), done: make(chan struct{}), shareLastSeen: shareLastSeen, moderationRevision: moderationRevision}
	c.lastSeen.Store(time.Now().UnixNano())
	if hook := g.beforeRegister.Load(); hook != nil && *hook != nil {
		(*hook)()
	}
	if !g.register(c) {
		_ = ws.Close(websocket.StatusGoingAway, "Server restarting.")
		return nil
	}
	defer g.unregister(c)
	go g.writeLoop(c)
	// T056: the gate was read before the socket was registered. Read it again
	// now, so a kill switch engaged in between closes this socket at once: it
	// is either registered in time for that sweep or refused here.
	if !s.releaseOn(s.db.WithContext(r.Context()), c.companyID, capability).Enabled {
		g.releaseClose(c)
		<-c.done
		ws.CloseNow()
		return nil
	}
	ended := s.observeReleaseSocket(c)
	defer ended()
	g.enqueue(c, gatewayFrame{data: g.helloFrame()})
	// T025: a new live device; last seen is stored only for people who share it.
	g.presenceConnected(c)
	s.recordLastSeen(c, time.Now())
	g.readLoop(c)
	cancel()
	<-c.done
	ws.CloseNow()
	s.recordLastSeen(c, time.Now())
	return nil
}

func (g *realtimeGateway) readLoop(c *gatewayConn) {
	for {
		_, b, e := c.ws.Read(c.ctx)
		if e != nil {
			c.cut.Store(websocket.CloseStatus(e) == -1 && c.ctx.Err() == nil)
			return
		}
		c.lastSeen.Store(time.Now().UnixNano())
		var frame realtimeClientFrame
		if json.Unmarshal(b, &frame) != nil {
			continue
		}
		switch frame.Type {
		case "ping":
			g.enqueue(c, gatewayFrame{data: framePong})
		case "subscribe":
			if !g.subscribe(c, frame) {
				return
			}
		case "presence":
			g.reportPresence(c, frame)
		case "presence_subscribe":
			if !g.subscribePresence(c, frame.Users) {
				return
			}
		case "typing":
			g.receiveTyping(c, frame)
		case "unsubscribe":
			g.mu.Lock()
			for _, room := range frame.Rooms {
				if sub := c.subs[room.ID]; sub != nil {
					sub.explicit = false
					if !sub.inbox {
						g.detach(c, room.ID)
					} else {
						// Still followed through the inbox, but no longer
						// open: this socket's typing there ends (T025).
						g.typingDetachedLocked(c, room.ID)
					}
				}
			}
			g.mu.Unlock()
		}
	}
}

// subscribeError maps an authorization failure: 401 ends the socket, a room
// the user cannot read is revoked without detail, anything else is transient
// and the client reconnects (with backoff) and resubscribes.
func (g *realtimeGateway) subscribeError(c *gatewayConn, room string, e error) bool {
	var ae *apiError
	if errors.As(e, &ae) && ae.Status == 401 {
		g.revokeConn(c)
		return false
	}
	if room != "" && errors.As(e, &ae) && (ae.Status == 403 || ae.Status == 404) {
		g.revokeSub(c, room)
		return true
	}
	if room == "" && errors.As(e, &ae) && (ae.Status == 403 || ae.Status == 404) {
		g.revokeConn(c)
		return false
	}
	c.fault.Store(true)
	g.closeWith(c, websocket.StatusTryAgainLater, "Retry shortly.", true)
	return false
}

// subscribe authorizes each room at subscribe time with the same fail-closed
// read boundary as every room read, then resumes from the client's cursor.
func (g *realtimeGateway) subscribe(c *gatewayConn, frame realtimeClientFrame) bool {
	if frame.Inbox && !g.subscribeInbox(c) {
		return false
	}
	seen := map[string]bool{}
	for i, room := range frame.Rooms {
		if i >= realtimeRoomsPerFrame {
			g.enqueue(c, gatewayFrame{data: realtimeFrame(map[string]any{"type": "error", "code": "too_many_rooms_in_frame"})})
			break
		}
		id := room.ID
		if id == "" || len(id) > 80 || seen[id] {
			continue
		}
		seen[id] = true
		r := c.request.Clone(context.WithoutCancel(c.ctx))
		r.SetPathValue("id", id)
		var high, epoch, access int64
		e := g.s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
			if a.previewOnly() {
				// T020: a from_join non-member reads nothing; a live
				// subscription would only reveal the room's activity (its
				// event high-water mark and refetch bursts).
				return denied()
			}
			high, epoch, access = a.Conversation.NextEvent, a.Epoch, a.AccessEpoch
			return nil
		})
		if e != nil {
			if !g.subscribeError(c, id, e) {
				return false
			}
			continue
		}
		if access != c.accessEpoch {
			g.revokeConn(c)
			return false
		}
		key := roomKey{c.companyID, id}
		g.mu.Lock()
		sub := c.subs[id]
		if sub == nil && len(c.subs) >= g.cfg.MaxSubscriptions {
			g.mu.Unlock()
			g.enqueue(c, gatewayFrame{data: realtimeFrame(map[string]any{"type": "error", "code": "too_many_subscriptions", "conversationId": id})})
			continue
		}
		if sub == nil {
			sub = &gatewaySub{}
			c.subs[id] = sub
			g.attach(c, id)
		}
		// A new generation: frames queued under an earlier authorization of
		// this room are not written, and an in-flight pass cannot move the cursor.
		g.nextGen++
		sub.gen, sub.roomEpoch, sub.explicit, sub.after = g.nextGen, epoch, true, high
		refetch := false
		if room.After != nil {
			after := *room.After
			if after < 0 || after > high || high-after > g.cfg.ResumeLimit {
				refetch = true
			} else {
				sub.after = after
			}
		}
		pending := sub.after < high
		// Queued under g.mu so no hint of this generation can precede ready.
		g.enqueue(c, gatewayFrame{room: id, gen: sub.gen, data: realtimeFrame(map[string]any{"type": "ready", "conversationId": id, "eventSequence": high})})
		if refetch {
			g.enqueue(c, gatewayFrame{room: id, gen: sub.gen, data: realtimeFrame(map[string]any{"type": "refetch_required", "conversationId": id})})
		}
		if epoch > 0 {
			// T025: a member sees who is typing there now.
			for _, f := range g.typingSnapshotLocked(c, id, sub.gen, time.Now()) {
				g.enqueue(c, f)
			}
		}
		if pending {
			g.dirty[key] = true
		}
		g.mu.Unlock()
		if pending {
			g.signal()
		}
	}
	return true
}

// subscribeInbox subscribes the connection to every room the user is an
// active member of (bounded by MaxSubscriptions). Rooms joined later are
// added by revalidation.
func (g *realtimeGateway) subscribeInbox(c *gatewayConn) bool {
	var rows []struct {
		ConversationID string
		Epoch          int64
		NextEvent      int64
	}
	var access int64
	e := g.s.withCommunicationRead(c.request.Clone(context.WithoutCancel(c.ctx)), func(tx *gorm.DB, a *conversationScope) error {
		var m Membership
		if e := tx.Where("company_id = ? AND user_id = ? AND active = ?", a.CompanyID, a.UserID, true).First(&m).Error; e != nil {
			return e
		}
		access = m.AccessEpoch
		return tx.Table("conversation_members AS cm").Select("cm.conversation_id, cm.epoch, c.next_event").
			Joins("JOIN conversations c ON c.company_id = cm.company_id AND c.id = cm.conversation_id").
			Where("cm.company_id = ? AND cm.user_id = ? AND cm.active = ?", a.CompanyID, a.UserID, true).
			Order("cm.conversation_id").Limit(g.cfg.MaxSubscriptions).Scan(&rows).Error
	})
	if e != nil {
		return g.subscribeError(c, "", e)
	}
	if access != c.accessEpoch {
		g.revokeConn(c)
		return false
	}
	g.mu.Lock()
	c.inbox = true
	for _, row := range rows {
		g.addInboxSub(c, row.ConversationID, row.Epoch, row.NextEvent)
	}
	count := 0
	for _, sub := range c.subs {
		if sub.inbox {
			count++
		}
	}
	g.mu.Unlock()
	g.enqueue(c, gatewayFrame{data: realtimeFrame(map[string]any{"type": "subscribed", "inbox": true, "rooms": count})})
	return true
}

// realtimeGatewayAdmin (GET/PUT /api/platform/realtime-gateway) reports the
// gateway and broker lag, and switches the broker at runtime (T015.04). Only
// platform administrators may use it. It acts on the replica that serves the
// request. "inprocess" pins the replica: it stops consuming Redis and is not
// re-promoted automatically, but keeps publishing wake-ups best effort for
// peers that still consume Redis. "redis" requires a configured, reachable
// broker (it probes first) and clears the pin; otherwise nothing changes.
func (s *Server) realtimeGatewayAdmin(w http.ResponseWriter, r *http.Request) error {
	u, _, e := s.authenticate(r)
	if e != nil {
		return e
	}
	if !u.IsPlatformAdmin {
		return denied()
	}
	if r.Method == http.MethodPut {
		var input struct {
			Broker string `json:"broker"`
		}
		if e := decode(w, r, &input); e != nil {
			return e
		}
		if e := s.realtime.broker.selectMode(input.Broker); e != nil {
			return e
		}
	}
	return respond(w, 200, s.RealtimeStats())
}

// configureRealtime reads CONNECT_GATEWAY_V2, CONNECT_REALTIME_BROKER,
// CONNECT_REDIS_URL and CONNECT_REDIS_STREAM. The default needs no Redis.
// CONNECT_REALTIME_BROKER chooses how this replica receives wake-ups; with
// CONNECT_REDIS_URL set it always publishes them to Redis (best effort while
// in-process), so replicas in different modes still wake each other.
func configureRealtime(options *Options) error {
	if raw := strings.TrimSpace(os.Getenv("CONNECT_GATEWAY_V2")); raw != "" {
		enabled, e := strconv.ParseBool(raw)
		if e != nil {
			return invalid("CONNECT_GATEWAY_V2 must be true or false")
		}
		options.Realtime.Disabled = !enabled
	}
	if raw := strings.TrimSpace(os.Getenv("CONNECT_REDIS_URL")); raw != "" {
		u, e := url.Parse(raw)
		if e != nil || u.Scheme != "redis" || u.Hostname() == "" || u.Port() == "" || u.RawQuery != "" || u.Fragment != "" {
			return invalid("CONNECT_REDIS_URL must be redis://[[user]:password@]host:port[/db] on a private network (TLS is not supported)")
		}
		options.Realtime.RedisAddr = u.Host
		if u.User != nil {
			password, ok := u.User.Password()
			if !ok || password == "" {
				// Never drop a configured user silently.
				return invalid("CONNECT_REDIS_URL names a Redis user without a password; use redis://user:password@host:port")
			}
			options.Realtime.RedisUsername, options.Realtime.RedisPassword = u.User.Username(), password
		}
		if path := strings.Trim(u.Path, "/"); path != "" {
			db, e := strconv.Atoi(path)
			if e != nil || db < 0 || db > 15 {
				return invalid("CONNECT_REDIS_URL database must be 0–15")
			}
			options.Realtime.RedisDB = db
		}
	}
	options.Realtime.RedisStream = strings.TrimSpace(os.Getenv("CONNECT_REDIS_STREAM"))
	switch broker := strings.TrimSpace(os.Getenv("CONNECT_REALTIME_BROKER")); broker {
	case "":
	case realtimeBrokerInProcess:
		options.Realtime.Broker = broker
	case realtimeBrokerRedis:
		if options.Realtime.RedisAddr == "" {
			return invalid("CONNECT_REALTIME_BROKER=redis needs CONNECT_REDIS_URL")
		}
		options.Realtime.Broker = broker
	default:
		return invalid("CONNECT_REALTIME_BROKER must be inprocess or redis")
	}
	return nil
}
