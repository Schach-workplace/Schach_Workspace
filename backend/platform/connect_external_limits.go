package platform

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"time"

	"gorm.io/gorm"
)

// T052: what one external guest may use of the server. An outsider holds a
// valid credential, so access checks alone do not bound the load it can cause.
// Budgets are per guest and per server process, like the credential limits
// (attempt_limits.go); one guest's budget never affects another guest or a
// member.
const (
	externalRequestsPerMinute    = 600 // every request together
	externalPostsPerMinute       = 30
	externalUploadsPerTenMinutes = 20
	// One upload is a reservation, its bytes and its finalize; the last two
	// can be retried.
	externalUploadStepsPerTenMinutes = 4 * externalUploadsPerTenMinutes
	externalMaxSockets               = 3
	externalMaxDownloads             = 3

	externalSocketPing = 30 * time.Second
	// externalFullCheckEvery bounds how long an open socket may rely on
	// unchanged facts (externalFacts) without the complete check.
	externalFullCheckEvery = 10 * time.Second
	externalFactsBatch     = 500
)

func externalRate() error {
	return &apiError{429, "external_rate", "You are going too fast. Wait a moment and try again.", nil}
}

func externalBusy() error {
	return &apiError{429, "external_busy", "This channel is already open too many times. Close another tab or download first.", nil}
}

// externalWriteLimits names the budget of every guest route that changes
// something. A write route without one panics at startup, so a guest action
// added later (an edit or a reaction) cannot arrive unlimited. nil marks the
// routes that need none: the invitation routes have their own limit per
// address, and leaving ends the grant.
var externalWriteLimits = map[string]func(*externalLimits) *attemptLimiter{
	"POST /api/external/invitation":           nil,
	"POST /api/external/accept":               nil,
	"POST /api/external/decline":              nil,
	"POST /api/external/leave":                nil,
	"POST /api/external/messages":             func(l *externalLimits) *attemptLimiter { return l.posts },
	"POST /api/external/media":                func(l *externalLimits) *attemptLimiter { return l.uploads },
	"POST /api/external/media/{mid}/upload":   func(l *externalLimits) *attemptLimiter { return l.uploadSteps },
	"POST /api/external/media/{mid}/finalize": func(l *externalLimits) *attemptLimiter { return l.uploadSteps },
}

// externalOpenLimits caps what a guest may keep open at the same time.
var externalOpenLimits = map[string]struct {
	kind  string
	limit int
}{
	"GET /api/external/stream":               {"socket", externalMaxSockets},
	"GET /api/external/media/{mid}/download": {"download", externalMaxDownloads},
	"GET /api/external/media/{mid}/preview":  {"download", externalMaxDownloads},
}

type externalLimits struct {
	requests, posts, uploads, uploadSteps *attemptLimiter

	mu   sync.Mutex
	open map[string]int

	hub externalHub
}

func newExternalLimits() *externalLimits {
	return &externalLimits{
		requests:    newWindowLimiter(externalRequestsPerMinute, time.Minute),
		posts:       newWindowLimiter(externalPostsPerMinute, time.Minute),
		uploads:     newWindowLimiter(externalUploadsPerTenMinutes, 10*time.Minute),
		uploadSteps: newWindowLimiter(externalUploadStepsPerTenMinutes, 10*time.Minute),
		open:        map[string]int{},
		hub:         externalHub{sockets: map[*externalSocket]bool{}},
	}
}

func (l *externalLimits) acquire(key string, limit int) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.open[key] >= limit {
		return false
	}
	l.open[key]++
	return true
}

func (l *externalLimits) release(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.open[key]--; l.open[key] <= 0 {
		delete(l.open, key)
	}
}

// limitExternalGuest charges a request to its guest and runs fn. A request
// without a live session is charged to nobody: fn refuses it.
func (s *Server) limitExternalGuest(pattern string, fn endpoint) endpoint {
	write, named := externalWriteLimits[pattern]
	if !named && pattern[:4] != "GET " {
		panic("external write route without a limit: " + pattern)
	}
	open, capped := externalOpenLimits[pattern]
	return func(w http.ResponseWriter, r *http.Request) error {
		hash, e := externalSessionHash(r)
		if e != nil {
			return fn(w, r)
		}
		var ids []string
		if e := s.db.WithContext(r.Context()).Model(&ConnectExternalGuest{}).Where("session_hash=? AND state=?", hash, externalActive).Limit(1).Pluck("id", &ids).Error; e != nil {
			return e
		}
		if len(ids) == 0 {
			return fn(w, r)
		}
		if !s.external.requests.take(ids[0]) || write != nil && !write(s.external).take(ids[0]) {
			return externalRate()
		}
		if capped {
			key := open.kind + ":" + ids[0]
			if !s.external.acquire(key, open.limit) {
				return externalBusy()
			}
			defer s.external.release(key)
		}
		return fn(w, r)
	}
}

// --- Open sockets -------------------------------------------------------------------
//
// Every open socket must notice a revocation within one recheck interval
// (a second). Checking each on its own would cost a transaction of about ten
// queries per socket and second, against a pool of 20 connections. One
// goroutine per process therefore checks them all, one query at a time:
//
//   - one query reads the facts of every watched grant (externalFacts): all
//     rows its authority depends on. Expiry is compared with the clock;
//   - the complete rule (externalDenial) runs for a grant only when a fact
//     changed, when the socket is new, and every externalFullCheckEvery. So the
//     rule exists once, and the facts only decide when to ask it again;
//   - channels whose event log moved cost one more query each.

// externalFacts are the rows externalDenial reads, for one grant. A new input
// of externalDenial belongs here too; until it is, it takes effect on open
// sockets within externalFullCheckEvery.
type externalFacts struct {
	ID             string
	ConversationID string
	State          string
	SessionHash    string
	ExpiresAt      time.Time
	NextEvent      int64
	// The history floor's inputs (externalHistoryFloor). They are no authority
	// (the visibility is), but a socket's floor follows them on every recheck.
	HistoryFromSequence int64
	AcceptSequence      int64
	NextSequence        int64
	Authority           externalAuthority `gorm:"embedded"`
}

type externalAuthority struct {
	FeatureVersion    int64
	FlagEnabled       bool
	FlagVersion       int64
	Archived          bool
	Kind              string
	Public            bool
	HistoryVisibility string
	Suspended         bool
	MemberActive      bool
	MemberRole        string
	Joined            bool
	JoinedFrom        int64
	Banned            bool
	PolicyVersion     int64 // T051: the company policy (guests allowed, link limit)
	// Approved is the operator's switch (not a column). It is read from the
	// server options, which do not change in a running process: the operator
	// changes CONNECT_EXTERNAL_CHANNELS_APPROVED and restarts (runbook). It is
	// kept as a safeguard: should the option ever change while running, it is a
	// changed fact and the next recheck runs the complete rule.
	Approved bool `gorm:"-"`
}

const externalFactsSQL = `SELECT g.id, g.conversation_id, g.state, COALESCE(g.session_hash,'') AS session_hash, g.expires_at, c.next_event,
 g.history_from_sequence, g.accept_sequence, c.next_sequence,
 g.feature_version, COALESCE(f.enabled,false) AS flag_enabled, COALESCE(f.version,0) AS flag_version,
 c.archived, c.kind, c.public, c.history_visibility,
 COALESCE(u.suspended,true) AS suspended, COALESCE(m.active,false) AS member_active, COALESCE(m.role,'') AS member_role,
 COALESCE(cm.active,false) AS joined, COALESCE(cm.history_from_sequence,0) AS joined_from,
 EXISTS(SELECT 1 FROM connect_room_bans b WHERE b.company_id=g.company_id AND b.conversation_id=g.conversation_id AND b.user_id=g.invited_by) AS banned,
 COALESCE(p.version,0) AS policy_version
FROM connect_external_guests g
JOIN conversations c ON c.company_id=g.company_id AND c.id=g.conversation_id
LEFT JOIN connect_tenant_features f ON f.company_id=g.company_id AND f.feature=?
LEFT JOIN users u ON u.id=g.invited_by
LEFT JOIN memberships m ON m.company_id=g.company_id AND m.user_id=g.invited_by
LEFT JOIN conversation_members cm ON cm.company_id=g.company_id AND cm.conversation_id=g.conversation_id AND cm.user_id=g.invited_by
LEFT JOIN connect_company_policies p ON p.company_id=g.company_id
WHERE g.id IN ?`

type externalSocket struct {
	guest, session, conversation string

	// Used by the watching goroutine alone.
	from     int64 // the guest's history floor, refreshed on every recheck
	after    int64
	facts    externalAuthority
	checked  time.Time
	failures int

	changed chan struct{} // capacity 1: several changes are one hint
	ended   chan struct{}
	once    sync.Once
}

func newExternalSocket(a *conversationScope) *externalSocket {
	return &externalSocket{guest: a.UserID, session: a.sessionHash, conversation: a.Conversation.ID, from: a.HistoryFromSequence, after: a.Conversation.NextEvent,
		changed: make(chan struct{}, 1), ended: make(chan struct{})}
}

func (k *externalSocket) end() { k.once.Do(func() { close(k.ended) }) }

// fail counts a recheck the database did not answer. That is no revocation,
// but access that cannot be confirmed mediaStreamFailureLimit times in a row
// ends the socket.
func (k *externalSocket) fail() {
	if k.failures++; k.failures >= mediaStreamFailureLimit {
		k.end()
	}
}

type externalHub struct {
	mu       sync.Mutex
	sockets  map[*externalSocket]bool
	watching bool
}

// watchExternalSocket adds a socket to the recheck; the returned function
// takes it out again.
func (s *Server) watchExternalSocket(k *externalSocket) func() {
	h := &s.external.hub
	h.mu.Lock()
	defer h.mu.Unlock()
	h.sockets[k] = true
	if !h.watching {
		h.watching = true
		go s.recheckExternalSockets(s.externalRecheckEvery())
	}
	return func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		delete(h.sockets, k)
	}
}

func (s *Server) externalRecheckEvery() time.Duration {
	if s.opts.MediaStreamRecheck > 0 {
		return s.opts.MediaStreamRecheck
	}
	return time.Second
}

// recheckExternalSockets runs while any socket is open.
func (s *Server) recheckExternalSockets(every time.Duration) {
	ticker := time.NewTicker(every)
	defer ticker.Stop()
	h := &s.external.hub
	for range ticker.C {
		h.mu.Lock()
		open := make([]*externalSocket, 0, len(h.sockets))
		for k := range h.sockets {
			open = append(open, k)
		}
		if len(open) == 0 {
			h.watching = false
			h.mu.Unlock()
			return
		}
		h.mu.Unlock()
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		s.checkExternalSockets(ctx, open, time.Now().UTC())
		cancel()
	}
}

func (s *Server) checkExternalSockets(ctx context.Context, open []*externalSocket, now time.Time) {
	byGuest := map[string][]*externalSocket{}
	ids := []string{}
	for _, k := range open {
		if byGuest[k.guest] == nil {
			ids = append(ids, k.guest)
		}
		byGuest[k.guest] = append(byGuest[k.guest], k)
	}
	moved := map[string][]*externalSocket{}
	heads := map[string]int64{}
	for len(ids) > 0 {
		batch := ids[:min(len(ids), externalFactsBatch)]
		ids = ids[len(batch):]
		var rows []externalFacts
		if e := s.db.WithContext(ctx).Raw(externalFactsSQL, featureExternalChannels, batch).Scan(&rows).Error; e != nil {
			for _, id := range batch {
				for _, k := range byGuest[id] {
					k.fail()
				}
			}
			continue
		}
		facts := map[string]externalFacts{}
		for _, row := range rows {
			row.Authority.Approved = s.opts.ExternalChannelsApproved // constant in production; see Approved
			facts[row.ID] = row
		}
		for _, id := range batch {
			row, found := facts[id]
			full := false
			for _, k := range byGuest[id] {
				if found && row.State == externalActive && row.SessionHash == k.session && now.Before(row.ExpiresAt) {
					full = full || k.checked.IsZero() || k.facts != row.Authority || now.Sub(k.checked) >= externalFullCheckEvery
				} else {
					full = true
				}
			}
			if full {
				stands, e := s.externalGrantStands(ctx, id, now)
				for _, k := range byGuest[id] {
					switch {
					case e != nil:
						k.fail()
					case !stands || row.SessionHash != k.session:
						k.end()
					default:
						k.facts, k.checked = row.Authority, now
					}
				}
				if e != nil || !stands {
					continue
				}
			}
			// The floor follows the channel: narrowed to history from joining,
			// no hint is given for a message below the new floor.
			floor := externalHistoryFloor(ConnectExternalGuest{HistoryFromSequence: row.HistoryFromSequence, AcceptSequence: row.AcceptSequence},
				Conversation{HistoryVisibility: row.Authority.HistoryVisibility, NextSequence: row.NextSequence})
			for _, k := range byGuest[id] {
				k.from = floor
			}
			for _, k := range byGuest[id] {
				k.failures = 0
				if row.NextEvent > k.after {
					moved[row.ConversationID] = append(moved[row.ConversationID], k)
					heads[row.ConversationID] = max(heads[row.ConversationID], row.NextEvent)
				}
			}
		}
	}
	for room, sockets := range moved {
		s.hintExternalSockets(ctx, room, heads[room], sockets)
	}
}

// externalGrantStands is the complete check of one grant in one snapshot. A
// denial is stored, so it is final.
func (s *Server) externalGrantStands(ctx context.Context, id string, now time.Time) (bool, error) {
	reason := ""
	e := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var g ConnectExternalGuest
		if e := tx.First(&g, "id=?", id).Error; e != nil {
			return e
		}
		var c Conversation
		if e := tx.First(&c, "company_id=? AND id=?", g.CompanyID, g.ConversationID).Error; e != nil {
			return e
		}
		var e error
		reason, e = s.externalDenial(tx, g, c, now)
		return e
	}, externalSnapshot(s.db)...)
	if errors.Is(e, gorm.ErrRecordNotFound) {
		return false, nil
	}
	if e != nil || reason == "" {
		return e == nil, e
	}
	_, e = s.finalizeExternalDenial(ctx, id, now)
	return false, e
}

// hintExternalSockets wakes the sockets whose guest can read one of the
// messages that changed. Other kinds of event are not even hinted at
// (externalStreamKinds).
func (s *Server) hintExternalSockets(ctx context.Context, room string, head int64, sockets []*externalSocket) {
	after := sockets[0].after
	for _, k := range sockets {
		after = min(after, k.after)
	}
	var events []CommunicationEvent
	// A server notice (connect_external_notices.go) is not hinted at either.
	if e := s.db.WithContext(ctx).Model(&CommunicationEvent{}).Select("sequence", "message_sequence", "message_id").Where("conversation_id=? AND sequence>? AND sequence<=? AND kind IN ?", room, after, head, externalStreamKinds).
		Where("NOT EXISTS (SELECT 1 FROM connect_message_notices n WHERE n.message_id=communication_events.message_id)").Find(&events).Error; e != nil {
		return // the same events are read again on the next recheck
	}
	// Nor is a reply in a notice's thread.
	if ids := eventMessageIDs(events); len(ids) > 0 {
		var replies []Message
		if e := s.db.WithContext(ctx).Select("id", "company_id", "reply_to_id").Where("id IN ? AND reply_to_id<>''", ids).Find(&replies).Error; e != nil {
			return
		}
		if len(replies) > 0 {
			hidden, e := underNotice(s.db.WithContext(ctx), replies[0].CompanyID, replies)
			if e != nil {
				return
			}
			kept := events[:0]
			for _, event := range events {
				if !hidden[event.MessageID] {
					kept = append(kept, event)
				}
			}
			events = kept
		}
	}
	for _, k := range sockets {
		for _, event := range events {
			if event.Sequence > k.after && event.MessageSequence >= k.from {
				select {
				case k.changed <- struct{}{}:
				default:
				}
				break
			}
		}
		k.after = head
	}
}

func eventMessageIDs(events []CommunicationEvent) []string {
	ids := []string{}
	for _, event := range events {
		if event.MessageID != "" {
			ids = append(ids, event.MessageID)
		}
	}
	return ids
}
