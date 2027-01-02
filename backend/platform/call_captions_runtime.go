package platform

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
)

// T045.02: the caption runtime. One process at a time captures a session: it
// holds the session's lease, renews it every tick and is the only one whose
// text the storing transaction accepts.
//
//	audio source -> one capture goroutine per consenting speaker -> segmenter
//	(utterances) -> bounded queue -> engine workers -> storing transaction
//
// Consent is enforced at every step: a stream is opened only for a person
// with a current granted decision who is connected to the call; a withdrawal
// closes the stream and clears the unfinished utterance; and an utterance
// goes to the engine, and its text into the database, only if all of its
// audio was captured while the person agreed (captionAdmitted). How long the
// engine takes does not matter: capture times decide.
//
// Capture is never unsupervised: it ends by itself when the session was not
// confirmed (tick) for captionLease, whatever keeps the ticks from running.
//
// Bounds: captionMaxSessions sessions per process, captionMaxSpeakers
// speakers per session, captionMaxUtterance of audio per speaker buffer and
// utterance, captionQueue queued utterances and CaptionConcurrency engine
// runs. A full queue drops the newest utterance and counts a gap on the
// session: captions fall behind visibly, memory does not grow.
//
// A session of purpose minutes runs here too, with its own rules for the
// start, the end and who is heard (meeting_minutes_capture.go). Its utterances
// go to the waiting line on disk (meeting_minutes_line.go) instead of the
// queue, and its sessions do not count against captionMaxSessions.
const (
	captionTick               = time.Second
	captionLease              = 15 * time.Second
	captionUnclaimedLimit     = time.Minute
	captionReopenDelay        = 3 * time.Second
	captionTranscribeTimeout  = 90 * time.Second
	captionTickTimeout        = 10 * time.Second
	captionShutdownWait       = 5 * time.Second
	captionMaxSpeakers        = 32
	captionQueue              = 32
	defaultCaptionMaxSessions = 4
	defaultCaptionConcurrency = 2
)

// CaptionAudioRequest names one participant's microphone. Identity is the
// provider identity this server minted into the join grant; the speaker label
// comes from that grant, never from the audio.
type CaptionAudioRequest struct {
	Room, Identity, SessionID string
}

// CaptionChunk is 16 kHz mono PCM; At is when its first sample was captured.
type CaptionChunk struct {
	At  time.Time
	PCM []int16
}

// CaptionAudioStream delivers one speaker's audio. The channel closes when
// the stream ends; Close ends the capture and is idempotent.
type CaptionAudioStream interface {
	Chunks() <-chan CaptionChunk
	Close()
}

// CaptionAudioSource is the audio input seam. The production source is
// LiveKit track egress (call_captions_livekit.go); tests use a fake.
type CaptionAudioSource interface {
	Open(ctx context.Context, request CaptionAudioRequest) (CaptionAudioStream, error)
}

// errCaptionNoTrack: the person has no microphone track yet; tried again.
var errCaptionNoTrack = errors.New("caption speaker has no audio track")

type captionRuntime struct {
	s       *Server
	mu      sync.Mutex
	runs    map[string]*captionRun
	queue   chan *captionUtterance
	lineMu  sync.Mutex // held while the queue is filled or sorted
	started bool
	work    sync.WaitGroup
	// slots are the engine runs of this process, for live captions and minutes
	// together, so the engine never gets more than concurrency at once.
	slots  chan struct{}
	slotMu sync.Mutex   // whoever takes a run asks first whether there is one
	due    atomic.Int32 // live captions that wait for a run
	// line is the waiting line of the minutes. looked is when the runtime last
	// looked for meetings to write down; fullSaid when it last logged that
	// minutesMaxSessions is reached.
	line             *minutesLine
	looked, fullSaid time.Time
}

// captionRun is one session this process captures.
type captionRun struct {
	session  ConnectCaptionSession
	room     string
	token    string
	ctx      context.Context
	cancel   context.CancelFunc
	speakers map[string]*captionSpeaker // by user id; guarded by captionRuntime.mu
	// ears are the audio lines by user id (call_captions_ears.go); guarded by
	// captionRuntime.mu. claimed is when this process took the session.
	ears    map[string]captionEar
	claimed time.Time
	ending  bool
	// confirmed is until when (Unix ns) capture may run without another
	// successful tick.
	confirmed atomic.Int64
	// pending counts capture goroutines and utterances not settled yet.
	pending sync.WaitGroup
}

type captionSpeaker struct {
	user, identity string
	version        int64
	ctx            context.Context
	cancel         context.CancelFunc // withdrawal: the unfinished utterance is dropped
	flush          chan struct{}      // ordinary end: what was said is kept
	flushed        bool
	done           chan struct{}
	endedAt        time.Time // when the capture goroutine ended
	spoke          string    // the language of the last words; guarded by captionRuntime.lineMu
}

// captionUtterance was captured from at until end.
type captionUtterance struct {
	run     *captionRun
	speaker *captionSpeaker
	at, end time.Time
	pcm     []int16
}

func (run *captionRun) minutes() bool { return run.session.Purpose == captionPurposeMinutes }

func (run *captionRun) confirm() { run.confirmed.Store(time.Now().Add(captionLease).UnixNano()) }
func (run *captionRun) supervised() bool {
	return time.Now().UnixNano() < run.confirmed.Load()
}

func newCaptionRuntime(s *Server) *captionRuntime {
	c := &captionRuntime{s: s, runs: map[string]*captionRun{}, queue: make(chan *captionUtterance, captionQueue)}
	c.slots = make(chan struct{}, c.concurrency())
	c.line = newMinutesLine(c)
	return c
}

// captionSlotLook is how often a live caption looks for a free engine run.
const captionSlotLook = 20 * time.Millisecond

// concurrency is how many engine runs this process starts at once, for live
// captions and minutes together.
func (c *captionRuntime) concurrency() int {
	if n := c.s.opts.CaptionConcurrency; n > 0 {
		return n
	}
	return defaultCaptionConcurrency
}

// takeSlot takes an engine run when more than kept are free. There are never
// more runs than the engine has workers: what waits there could lose its place
// to somebody who came later.
func (c *captionRuntime) takeSlot(kept func(room int) int) bool {
	c.slotMu.Lock()
	defer c.slotMu.Unlock()
	room := cap(c.slots)
	if engine, ok := c.s.opts.CaptionEngine.(captionWorkersEngine); ok && engine.Workers() > 0 {
		room = min(room, engine.Workers())
	}
	if len(c.slots) >= room-kept(room) {
		return false
	}
	c.slots <- struct{}{}
	return true
}

// slotForMinutes takes an engine run for a waiting sentence of the minutes
// when live captions do not need it: they are read while people speak,
// minutes are not. While live captions run here, one of several runs stays
// free for them.
func (c *captionRuntime) slotForMinutes() bool {
	return len(c.queue) == 0 && c.due.Load() == 0 && c.takeSlot(func(room int) int {
		if room > 1 && c.free(captionPurposeCaptions) < c.maxSessions() {
			return 1
		}
		return 0
	})
}

// slotForCaptions waits for an engine run; false when the session ends before.
func (c *captionRuntime) slotForCaptions(ctx context.Context) bool {
	c.due.Add(1)
	defer c.due.Add(-1)
	for !c.takeSlot(func(int) int { return 0 }) {
		select {
		case <-ctx.Done():
			return false
		case <-time.After(captionSlotLook):
		}
	}
	return true
}

func (c *captionRuntime) maxSessions() int {
	if n := c.s.opts.CaptionMaxSessions; n > 0 {
		return n
	}
	return defaultCaptionMaxSessions
}

// start launches the engine workers, which live until ctx ends.
func (c *captionRuntime) start(ctx context.Context) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.started {
		return
	}
	c.started = true
	for range c.concurrency() {
		c.work.Add(1)
		go func() {
			defer c.work.Done()
			for {
				select {
				case <-ctx.Done():
					return
				case u := <-c.queue:
					c.transcribe(u)
				}
			}
		}()
	}
}

// runCaptionWorker drives the runtime until ctx ends. Sessions of a process
// that stops are released at once, so another process continues them.
func (s *Server) runCaptionWorker(ctx context.Context) {
	s.captions.start(ctx)
	line := make(chan struct{})
	go func() { defer close(line); s.captions.line.run(ctx) }()
	ticker := time.NewTicker(captionTick)
	defer ticker.Stop()
	for {
		bounded, cancel := context.WithTimeout(ctx, captionTickTimeout)
		e := s.captions.tick(bounded, time.Now().UTC())
		cancel()
		if e != nil && ctx.Err() == nil {
			slog.Warn("caption tick failed", "error_class", workerErrorClass(e, "database"))
		}
		select {
		case <-ctx.Done():
			s.captions.shutdown()
			<-line
			s.captions.line.close()
			return
		case <-ticker.C:
		}
	}
}

// shutdown drops what live captions still hold. What was said for minutes is
// put on disk, where the next process finds it.
func (c *captionRuntime) shutdown() {
	c.mu.Lock()
	runs, written := make([]*captionRun, 0, len(c.runs)), []*captionRun{}
	for _, run := range c.runs {
		if run.minutes() {
			written = append(written, run)
		} else {
			run.cancel()
		}
		runs = append(runs, run)
	}
	c.mu.Unlock()
	for _, run := range written {
		c.stopSpeakers(run, true)
	}
	c.work.Wait()
	c.discardQueue()
	for _, run := range runs {
		// An audio source that does not answer must not hold the server up.
		impatient := time.AfterFunc(captionShutdownWait, run.cancel)
		run.pending.Wait()
		impatient.Stop()
		run.cancel()
		c.release(run)
	}
}

// discardQueue settles utterances no worker will take any more.
func (c *captionRuntime) discardQueue() {
	for {
		select {
		case u := <-c.queue:
			u.settle()
		default:
			return
		}
	}
}

func (u *captionUtterance) settle() {
	clear(u.pcm)
	u.pcm = nil
	u.run.pending.Done()
}

// tick reconciles the open sessions, claims unowned ones and brings every
// owned session's speakers in line with the database.
func (c *captionRuntime) tick(ctx context.Context, now time.Time) error {
	var failures []error
	failures = append(failures, c.reconcile(ctx, now))
	if c.s.opts.CaptionEngine != nil && c.s.opts.CaptionAudio != nil {
		failures = append(failures, c.startMinutes(ctx, now), c.claim(ctx, now, captionPurposeCaptions), c.claim(ctx, now, captionPurposeMinutes))
	}
	c.mu.Lock()
	runs := make([]*captionRun, 0, len(c.runs))
	for _, run := range c.runs {
		runs = append(runs, run)
	}
	c.mu.Unlock()
	for _, run := range runs {
		failures = append(failures, c.sync(ctx, run, now))
	}
	return errors.Join(failures...)
}

// captionEndReason is why an active session must end now, or "".
func (c *captionRuntime) captionEndReason(tx *gorm.DB, call CommunicationCall, session ConnectCaptionSession, now time.Time) (string, error) {
	if session.Purpose == captionPurposeMinutes {
		return minutesEndReason(tx, call, session, now)
	}
	if !meetingCallLive(call) {
		return "call_ended", nil
	}
	enabled, e := captionsEnabled(tx, session.CompanyID)
	if e != nil {
		return "", e
	}
	if !enabled {
		return "company_disabled", nil
	}
	host, e := captionStarterAllowed(tx, call, session)
	if e != nil {
		return "", e
	}
	if !host {
		return "host_lost_permission", nil
	}
	// Guests cannot consent yet, so captions do not run with one in the call.
	guest, e := captionGuestInCall(tx, session.CompanyID, call.ID)
	if e != nil {
		return "", e
	}
	if guest {
		return "guest_joined", nil
	}
	// No process captures it (no engine anywhere, or no capacity): the
	// failure is explicit instead of captions that never appear.
	last := session.StartedAt
	if session.LeaseUntil != nil {
		last = *session.LeaseUntil
	}
	if now.Sub(last) > captionUnclaimedLimit {
		return "capture_unavailable", nil
	}
	return "", nil
}

func (c *captionRuntime) reconcile(ctx context.Context, now time.Time) error {
	var rows []ConnectCaptionSession
	if e := c.s.db.WithContext(ctx).Where("state=? OR (state=? AND lease_token<>'' AND lease_until<?)", captionActive, captionEnded, now).Order("updated_at,id").Limit(200).Find(&rows).Error; e != nil {
		return e
	}
	var failures []error
	for _, row := range rows {
		if row.State == captionActive {
			var call CommunicationCall
			if e := c.s.db.WithContext(ctx).First(&call, "company_id=? AND id=?", row.CompanyID, row.CallID).Error; e != nil {
				failures = append(failures, e)
				continue
			}
			// Cheap check without locks; the change below re-checks.
			if reason, e := c.captionEndReason(c.s.db.WithContext(ctx), call, row, now); e != nil {
				failures = append(failures, e)
				continue
			} else if reason == "" {
				failures = append(failures, c.noteUnclaimed(ctx, row, now))
				continue
			}
		}
		failures = append(failures, c.s.withCaptionsLocked(ctx, row.ID, func(tx *gorm.DB, scope *conversationScope, call CommunicationCall, session *ConnectCaptionSession) error {
			switch {
			case session.State == captionActive:
				reason, e := c.captionEndReason(tx, call, *session, now)
				if e != nil || reason == "" {
					return e
				}
				if _, e := endCaptionSession(tx, session, reason, "", now); e != nil {
					return e
				}
			case session.State == captionEnded && session.LeaseToken != "" && session.LeaseUntil != nil && session.LeaseUntil.Before(now):
				// The capturing process is gone: the transcript is complete.
				if e := tx.Model(&ConnectCaptionSession{}).Where("id=?", session.ID).Updates(map[string]any{"lease_token": "", "lease_until": nil}).Error; e != nil {
					return e
				}
			default:
				return nil
			}
			return appendCommunicationEventWithCall(tx, scope, eventCallCaptionsChanged, "", 0, session.CallID)
		}))
	}
	return errors.Join(failures...)
}

// free is how many more sessions of a purpose this process may capture.
func (c *captionRuntime) free(purpose string) int {
	free := c.maxSessions()
	if purpose == captionPurposeMinutes {
		free = minutesMaxSessions
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, run := range c.runs {
		if run.session.Purpose == purpose {
			free--
		}
	}
	return free
}

// mayCapture: this process is set up for the session.
func (c *captionRuntime) mayCapture(session ConnectCaptionSession) bool {
	if session.Purpose == captionPurposeMinutes {
		return c.s.minutesReady(session.CompanyID) && c.line.mayHear(session.ID)
	}
	return c.s.captionsConfigured(session.CompanyID)
}

func (c *captionRuntime) claim(ctx context.Context, now time.Time, purpose string) error {
	free := c.free(purpose)
	if free <= 0 && purpose == captionPurposeCaptions {
		return nil
	}
	// One more minutes session than fits is read, to say that it does not.
	limit := free
	if purpose == captionPurposeMinutes {
		limit = max(free, 0) + 1
	}
	var rows []ConnectCaptionSession
	if e := c.s.db.WithContext(ctx).Where("state=? AND purpose=? AND (lease_until IS NULL OR lease_until<?)", captionActive, purpose, now).Order("started_at,id").Limit(limit).Find(&rows).Error; e != nil {
		return e
	}
	for i, row := range rows {
		if !c.mayCapture(row) {
			continue
		}
		if i >= free {
			c.minutesCapacityReached(now)
			return nil
		}
		token, until := newID("lease"), now.Add(captionLease)
		claimed := c.s.db.WithContext(ctx).Model(&ConnectCaptionSession{}).Where("id=? AND state=? AND (lease_until IS NULL OR lease_until<?)", row.ID, captionActive, now).
			Updates(map[string]any{"lease_token": token, "lease_until": until})
		if claimed.Error != nil {
			return claimed.Error
		}
		if claimed.RowsAffected != 1 {
			continue
		}
		var call CommunicationCall
		if e := c.s.db.WithContext(ctx).First(&call, "company_id=? AND id=?", row.CompanyID, row.CallID).Error; e != nil {
			return e
		}
		row.LeaseToken = token
		run := &captionRun{session: row, room: call.Room, token: token, speakers: map[string]*captionSpeaker{}, ears: map[string]captionEar{}, claimed: time.Now()}
		run.ctx, run.cancel = context.WithCancel(context.Background())
		run.confirm()
		c.mu.Lock()
		// A run of an earlier lease of this session no longer counts.
		if old := c.runs[row.ID]; old != nil {
			old.cancel()
		}
		c.runs[row.ID] = run
		c.mu.Unlock()
	}
	return nil
}

// captionTarget is one person to capture.
type captionTarget struct {
	user, identity string
	version        int64
}

// includeEveryone takes in who is in the call and was not decided on yet: the
// people there at the start, and everybody who joins later. Their row says
// "requester", because the person who turned captions on decided it. A person
// who declined while people were still asked stays out.
func (s *Server) includeEveryone(tx *gorm.DB, session ConnectCaptionSession, now time.Time) error {
	if s.opts.CaptionAsk {
		return nil
	}
	missing := func(tx *gorm.DB) ([]string, error) {
		var users []string
		e := tx.Model(&CommunicationCallParticipant{}).Where("call_id=? AND state IN ?", session.CallID, recordingSubjectStates).
			Where("user_id IN (?)", tx.Model(&Membership{}).Select("user_id").Where("company_id=? AND active=?", session.CompanyID, true)).
			Where("user_id NOT IN (?)", tx.Model(&ConnectCaptionConsent{}).Select("user_id").Where("session_id=?", session.ID)).
			Distinct().Order("user_id").Pluck("user_id", &users).Error
		return users, e
	}
	if users, e := missing(tx); e != nil || len(users) == 0 {
		return e
	}
	return tx.Transaction(func(tx *gorm.DB) error {
		var locked ConnectCaptionSession
		if e := lockCommunicationRow(tx, "UPDATE").First(&locked, "id=?", session.ID).Error; e != nil || locked.State != captionActive {
			return e
		}
		users, e := missing(tx)
		if e != nil {
			return e
		}
		for _, user := range users {
			if e := tx.Create(&ConnectCaptionConsent{SessionID: session.ID, UserID: user, CompanyID: session.CompanyID, Decision: transcriptConsentGranted, Source: "requester", Version: 1, DecidedAt: now}).Error; e != nil {
				return e
			}
			if e := captionAudit(tx, session, session.RequestedBy, "connect_call_captions_consent", map[string]any{"decision": ""}, map[string]any{"decision": transcriptConsentGranted, "source": "requester", "userId": user}); e != nil {
				return e
			}
		}
		return nil
	})
}

// captionTargets are the people who consented and are connected to the call,
// with the identity of their active join grant.
func captionTargets(tx *gorm.DB, session ConnectCaptionSession) (map[string]captionTarget, map[string]int64, error) {
	var consents []ConnectCaptionConsent
	if e := tx.Where("session_id=? AND decision=?", session.ID, transcriptConsentGranted).Order("decided_at,user_id").Find(&consents).Error; e != nil {
		return nil, nil, e
	}
	granted := map[string]int64{}
	users := []string{}
	for _, consent := range consents {
		granted[consent.UserID] = consent.Version
		users = append(users, consent.UserID)
	}
	out := map[string]captionTarget{}
	if len(users) == 0 {
		return out, granted, nil
	}
	limit := captionMaxSpeakers
	if session.Purpose == captionPurposeMinutes {
		limit = minutesMaxSpeakers
	}
	var participants []CommunicationCallParticipant
	if e := tx.Where("call_id=? AND user_id IN ? AND state IN ?", session.CallID, users, recordingSubjectStates).Find(&participants).Error; e != nil {
		return nil, nil, e
	}
	connected := map[string]bool{}
	for _, p := range participants {
		connected[p.UserID] = true
	}
	var members []Membership
	if e := tx.Where("company_id=? AND user_id IN ? AND active=?", session.CompanyID, users, true).Find(&members).Error; e != nil {
		return nil, nil, e
	}
	active := map[string]bool{}
	for _, m := range members {
		active[m.UserID] = true
	}
	var grants []CommunicationCallGrant
	if e := tx.Where("call_id=? AND user_id IN ? AND active=?", session.CallID, users, true).Order("expires_at,id").Find(&grants).Error; e != nil {
		return nil, nil, e
	}
	identities := map[string]string{}
	for _, g := range grants {
		identities[g.UserID] = g.Identity
	}
	var call CommunicationCall
	if e := tx.Select("id", "stage").Where("company_id=? AND id=?", session.CompanyID, session.CallID).Limit(1).Find(&call).Error; e != nil {
		return nil, nil, e
	}
	for _, user := range users {
		// On a stage only speakers are subjects (product owner 2026-12-17):
		// a listener publishes nothing, so nothing of theirs is captured.
		if call.Stage && connected[user] && active[user] && identities[user] != "" {
			listener, e := recordingStageListener(tx, session.CompanyID, session.CallID, user)
			if e != nil {
				return nil, nil, e
			}
			if listener {
				continue
			}
		}
		if connected[user] && active[user] && identities[user] != "" && len(out) < limit {
			out[user] = captionTarget{user: user, identity: identities[user], version: granted[user]}
		}
	}
	if len(users) > limit && len(out) == limit {
		slog.Warn("caption speaker limit reached", "session", session.ID, "limit", limit)
	}
	return out, granted, nil
}

// sync renews the lease of an owned session and opens and closes speaker
// streams. A lost lease or an unreadable database stops capture.
func (c *captionRuntime) sync(ctx context.Context, run *captionRun, now time.Time) error {
	renewed := c.s.db.WithContext(ctx).Model(&ConnectCaptionSession{}).Where("id=? AND lease_token=?", run.session.ID, run.token).Update("lease_until", now.Add(captionLease))
	if renewed.Error != nil {
		// Consent cannot be confirmed: stop until it can (fail closed).
		c.unconfirmed(run)
		return renewed.Error
	}
	if renewed.RowsAffected == 0 {
		c.finish(run.session.ID, false)
		return nil
	}
	var session ConnectCaptionSession
	if e := c.s.db.WithContext(ctx).First(&session, "id=?", run.session.ID).Error; e != nil {
		c.unconfirmed(run)
		return e
	}
	if session.State != captionActive {
		c.finish(run.session.ID, captionDrains(session))
		return nil
	}
	if run.minutes() {
		if e := admitMinutesPeople(c.s.db.WithContext(ctx), session, now); e != nil {
			return e
		}
	} else if e := c.s.includeEveryone(c.s.db.WithContext(ctx), session, now.UTC()); e != nil {
		c.stopSpeakers(run, false)
		return e
	}
	targets, granted, e := captionTargets(c.s.db.WithContext(ctx), session)
	if e != nil {
		c.unconfirmed(run)
		return e
	}
	// Who is captured may read the transcript (captured_at, T044's rule):
	// stamped before their stream opens, fail closed.
	captured := make([]string, 0, len(targets))
	for user := range targets {
		captured = append(captured, user)
	}
	if e := markCaptionsCaptured(c.s.db.WithContext(ctx), session.ID, captured, now); e != nil {
		c.unconfirmed(run)
		return e
	}
	run.confirm()
	c.forgetEars(run, targets)
	if run.minutes() {
		if e := c.noteHearing(ctx, run, session); e != nil {
			slog.Warn("minutes: not noted whether a meeting is heard", "session", session.ID, "error_class", workerErrorClass(e, "database"))
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.runs[run.session.ID] != run || run.ending {
		return nil
	}
	for user, sp := range run.speakers {
		target, wanted := targets[user]
		if granted[user] != sp.version {
			sp.cancel()
		} else if !wanted || target.identity != sp.identity {
			sp.flushLocked()
		} else if sp.endedAt.IsZero() || now.Sub(sp.endedAt) < captionReopenDelay {
			continue
		}
		delete(run.speakers, user)
	}
	for user, target := range targets {
		if run.speakers[user] != nil {
			continue
		}
		sp := &captionSpeaker{user: user, identity: target.identity, version: target.version, flush: make(chan struct{}), done: make(chan struct{})}
		sp.ctx, sp.cancel = context.WithCancel(run.ctx)
		run.speakers[user] = sp
		run.pending.Add(1)
		go c.capture(run, sp)
	}
	return nil
}

func (sp *captionSpeaker) flushLocked() {
	if !sp.flushed {
		sp.flushed = true
		close(sp.flush)
	}
}

// unconfirmed: the database did not answer. Live captions stop at once, since
// somebody may have withdrawn. Nobody is asked about minutes, so they go on
// until the run is no longer supervised.
func (c *captionRuntime) unconfirmed(run *captionRun) {
	if !run.minutes() {
		c.stopSpeakers(run, false)
	}
}

func (c *captionRuntime) stopSpeakers(run *captionRun, drain bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for user, sp := range run.speakers {
		if drain {
			sp.flushLocked()
		} else {
			sp.cancel()
		}
		delete(run.speakers, user)
	}
}

// revoke ends one person's capture in this process now. It returns once the
// audio stream is closed and the buffered audio is gone.
func (c *captionRuntime) revoke(sessionID, user string) {
	c.mu.Lock()
	var sp *captionSpeaker
	if run := c.runs[sessionID]; run != nil {
		if sp = run.speakers[user]; sp != nil {
			sp.cancel()
			delete(run.speakers, user)
		}
	}
	c.mu.Unlock()
	if sp != nil {
		<-sp.done
	}
}

// finish ends a session's capture in this process. With drain, what was
// already said is still transcribed; otherwise everything held is dropped.
// The lease is released once nothing is pending, which completes the
// transcript.
func (c *captionRuntime) finish(sessionID string, drain bool) {
	c.mu.Lock()
	run := c.runs[sessionID]
	if run == nil {
		c.mu.Unlock()
		return
	}
	first := !run.ending
	run.ending = true
	c.mu.Unlock()
	c.stopSpeakers(run, drain)
	if !drain {
		run.cancel()
	}
	if !first {
		return
	}
	go func() {
		settled := make(chan struct{})
		go func() { run.pending.Wait(); close(settled) }()
		timer := time.NewTimer(captionDrainWindow)
		defer timer.Stop()
		select {
		case <-settled:
		case <-run.ctx.Done():
		case <-timer.C:
		}
		run.cancel()
		<-settled
		c.release(run)
	}()
}

// release gives the lease back. For an ended session this completes the
// transcript, so its readers are told.
func (c *captionRuntime) release(run *captionRun) {
	c.forgetEars(run, nil)
	ctx, cancel := workerFinishContext(context.Background())
	defer cancel()
	e := c.s.withCaptionsLocked(ctx, run.session.ID, func(tx *gorm.DB, scope *conversationScope, _ CommunicationCall, session *ConnectCaptionSession) error {
		if session.LeaseToken != run.token {
			return nil
		}
		if e := tx.Model(&ConnectCaptionSession{}).Where("id=?", session.ID).Updates(map[string]any{"lease_token": "", "lease_until": nil, "updated_at": time.Now().UTC()}).Error; e != nil {
			return e
		}
		if session.State != captionEnded {
			return nil
		}
		return appendCommunicationEventWithCall(tx, scope, eventCallCaptionsChanged, "", 0, session.CallID)
	})
	if e != nil {
		// The lease runs out by itself; reconcile completes the session.
		slog.Warn("caption lease not released", "session", run.session.ID, "error_class", workerErrorClass(e, "database"))
	}
	c.mu.Lock()
	if c.runs[run.session.ID] == run {
		delete(c.runs, run.session.ID)
	}
	c.mu.Unlock()
}

func (c *captionRuntime) enqueue(run *captionRun, sp *captionSpeaker, audio *captionSpeech) {
	if audio == nil || sp.ctx.Err() != nil {
		return
	}
	run.pending.Add(1)
	u := &captionUtterance{run: run, speaker: sp, at: audio.At, end: audio.End, pcm: audio.PCM}
	if run.minutes() {
		c.line.take(u)
		return
	}
	c.lineMu.Lock()
	queued := false
	select {
	case c.queue <- u:
		queued = true
	default:
	}
	c.lineMu.Unlock()
	if !queued {
		u.settle()
		c.gap(run)
	}
}

// captionPackLimit and captionPackSilence: the model works through a window of
// 30 s in any case, so what one person said meanwhile goes together.
const (
	captionPackLimit   = 28 * time.Second
	captionPackSilence = time.Second
)

// companions takes what the same person said after u and still waits, in
// order, as long as it fits into one window. So a person who speaks fast does
// not fill the queue, and the model hears whole thoughts.
func (c *captionRuntime) companions(u *captionUtterance) []*captionUtterance {
	if _, ok := c.s.opts.CaptionEngine.(captionPackEngine); !ok {
		return nil
	}
	c.lineMu.Lock()
	defer c.lineMu.Unlock()
	var mine, rest []*captionUtterance
	size, full := len(u.pcm), false
	for n := len(c.queue); n > 0; n-- {
		select {
		case w := <-c.queue:
			more := samplesOf(captionPackSilence) + len(w.pcm)
			if w.speaker != u.speaker || full || size+more > samplesOf(captionPackLimit) {
				full = full || w.speaker == u.speaker
				rest = append(rest, w)
				continue
			}
			size += more
			mine = append(mine, w)
		default: // another worker took it
		}
	}
	for _, w := range rest {
		c.queue <- w // there is room: nobody adds while lineMu is held
	}
	return mine
}

// hear gives one text for each utterance of one person.
func (c *captionRuntime) hear(ctx context.Context, pack []*captionUtterance) ([]CaptionText, error) {
	audio := CaptionAudio{PCM: pack[0].pcm, Language: pack[0].run.session.Language}
	if audio.Language == "" {
		c.lineMu.Lock()
		audio.Before = pack[0].speaker.spoke
		c.lineMu.Unlock()
	}
	if len(pack) == 1 {
		text, e := c.s.opts.CaptionEngine.Transcribe(ctx, audio)
		return []CaptionText{text}, e
	}
	pcm, clips := []int16{}, []CaptionClip{}
	for i, u := range pack {
		if i > 0 {
			pcm = append(pcm, make([]int16, samplesOf(captionPackSilence))...)
		}
		clips = append(clips, CaptionClip{Start: len(pcm), End: len(pcm) + len(u.pcm)})
		pcm = append(pcm, u.pcm...)
	}
	audio.PCM = pcm
	texts, e := c.s.opts.CaptionEngine.(captionPackEngine).TranscribeClips(ctx, audio, clips)
	if e == nil && len(texts) != len(pack) {
		e = errors.New("the speech engine answered another number of sentences")
	}
	return texts, e
}

// gap counts an utterance that was heard but not transcribed.
func (c *captionRuntime) gap(run *captionRun) {
	ctx, cancel := workerFinishContext(context.Background())
	defer cancel()
	if e := c.s.db.WithContext(ctx).Model(&ConnectCaptionSession{}).Where("id=? AND lease_token=?", run.session.ID, run.token).UpdateColumn("gaps", gorm.Expr("gaps+1")).Error; e != nil {
		slog.Warn("caption gap not recorded", "session", run.session.ID)
	}
}

func (c *captionRuntime) transcribe(first *captionUtterance) {
	pack := []*captionUtterance{first}
	defer func() {
		for _, u := range pack {
			u.settle()
		}
	}()
	run := first.run
	if !c.slotForCaptions(run.ctx) {
		return
	}
	defer func() { <-c.slots }()
	// Sentences that came while this one waited for its turn go along.
	pack = append(pack, c.companions(first)...)
	ctx, cancel := context.WithTimeout(run.ctx, captionTranscribeTimeout)
	defer cancel()
	// Not even the local engine hears audio that may not be stored.
	heard := make([]*captionUtterance, 0, len(pack))
	for _, u := range pack {
		admitted, e := false, error(nil)
		if ctx.Err() == nil {
			_, admitted, e = captionAdmitted(c.s.db.WithContext(ctx), u, time.Now().UTC(), false)
		}
		if e != nil && ctx.Err() == nil {
			slog.Warn("caption not checked", "session", run.session.ID, "error_class", workerErrorClass(e, "database"))
			c.gap(run)
		}
		if e == nil && admitted {
			heard = append(heard, u)
		}
	}
	if len(heard) == 0 {
		return
	}
	texts, e := c.hear(ctx, heard)
	if run.ctx.Err() != nil {
		return
	}
	if e != nil {
		slog.Warn("caption transcription failed", "session", run.session.ID)
		for range heard {
			c.gap(run)
		}
		return
	}
	for i, u := range heard {
		c.keep(u, texts[i])
	}
}

// keep stores the text of one utterance and tells the people in the call.
func (c *captionRuntime) keep(u *captionUtterance, text CaptionText) {
	text, spoken := boundedCaptionText(text)
	if !spoken {
		return
	}
	c.lineMu.Lock()
	u.speaker.spoke = text.Language
	c.lineMu.Unlock()
	sequence, e := c.store(u, text, time.Now().UTC())
	if e != nil {
		slog.Warn("caption not stored", "session", u.run.session.ID, "error_class", workerErrorClass(e, "database"))
		c.gap(u.run)
		return
	}
	if sequence > 0 {
		c.s.realtime.publishCaption(u.run.session.CompanyID, u.run.session.ConversationID, u.run.session.CallID, sequence)
	}
}

// boundedCaptionText is the engine's answer as it is stored; false when it
// holds no words.
func boundedCaptionText(text CaptionText) (CaptionText, bool) {
	text.Text = captionText(text.Text)
	if utf8.RuneCountInString(text.Text) > captionTextLimit {
		text.Text = string([]rune(text.Text)[:captionTextLimit])
	}
	return text, text.Text != ""
}

// captionAdmitted decides whether an utterance may be transcribed and
// stored: this process still holds the session's lease, the session runs (or
// ended ordinarily a moment ago, after the audio), the company allows
// captions, and the speaker agreed during the whole utterance. After a
// withdrawal only audio that ended before it counts, also when the person
// has agreed again since; a decision older than that is refused.
func captionAdmitted(tx *gorm.DB, u *captionUtterance, now time.Time, lock bool) (ConnectCaptionSession, bool, error) {
	var session ConnectCaptionSession
	var consent ConnectCaptionConsent
	q := tx
	if lock {
		q = lockCommunicationRow(tx, "UPDATE")
	}
	if e := q.First(&session, "id=?", u.run.session.ID).Error; e != nil {
		return session, false, e
	}
	if session.LeaseToken != u.run.token {
		return session, false, nil
	}
	drains := captionDrains(session) && session.EndedAt != nil &&
		u.at.Before(*session.EndedAt) && !u.end.After(session.EndedAt.Add(captionEndSlack)) && now.Sub(*session.EndedAt) < captionDrainWindow
	if session.State != captionActive && !drains {
		return session, false, nil
	}
	// The switch of minutes ends their session; the one of captions does not
	// concern them.
	if session.Purpose != captionPurposeMinutes {
		if enabled, e := captionsEnabled(tx, session.CompanyID); e != nil || !enabled {
			return session, false, e
		}
	}
	if e := tx.Limit(1).Find(&consent, "session_id=? AND user_id=?", session.ID, u.speaker.user).Error; e != nil {
		return session, false, e
	}
	return session, captionConsentCovers(consent, u.speaker.version, u.end), nil
}

// captionConsentCovers: an utterance that was heard under the decision
// version, and ended at end, is covered by what the person decided since.
func captionConsentCovers(consent ConnectCaptionConsent, version int64, end time.Time) bool {
	if consent.Version == version {
		return consent.Decision == transcriptConsentGranted
	}
	// Decisions alternate, so WithdrawnAt ended this utterance's agreement
	// only when at most one withdrawal and one new agreement followed it.
	newer := consent.Version - version
	return (newer == 1 || newer == 2) && consent.WithdrawnAt != nil && !end.After(*consent.WithdrawnAt)
}

// captionSpoken is one utterance as it is stored: who said it from at until
// end, in how many samples, under which decision.
type captionSpoken struct {
	id, user string
	version  int64
	at, end  time.Time
	samples  int
}

// insertCaption writes the next segment of a session, whose row is locked,
// with its first revision. The caller moves the session's last_sequence.
func insertCaption(tx *gorm.DB, session ConnectCaptionSession, said captionSpoken, text CaptionText, now time.Time) (ConnectCaptionSegment, error) {
	// The end counts back from the utterance's real end, so gaps and
	// bursts in the stream make speech look neither older nor newer.
	spoken := said.end.Add(min(time.Duration(text.EndMS)*time.Millisecond-lengthOf(said.samples), 0))
	start := max(said.at.Sub(session.StartedAt).Milliseconds()+max(text.StartMS, 0), 0)
	row := ConnectCaptionSegment{ID: said.id, CompanyID: session.CompanyID, SessionID: session.ID, Sequence: session.LastSequence + 1, SpeakerID: said.user, ConsentVersion: said.version, ConsentState: transcriptConsentGranted,
		StartMS: start, EndMS: max(spoken.Sub(session.StartedAt).Milliseconds(), start), Language: text.Language, Revision: 1, Text: text.Text, TextHash: transcriptTextHash(text.Text), CreatedAt: now, UpdatedAt: now}
	if e := tx.Create(&row).Error; e != nil {
		return row, e
	}
	return row, tx.Create(&ConnectCaptionRevision{SegmentID: row.ID, Revision: 1, CompanyID: row.CompanyID, Source: "engine", Text: row.Text, TextHash: row.TextHash, CreatedAt: now}).Error
}

// store writes one caption. Everything that could have changed since the
// audio was captured is re-checked under the session row lock (which a
// withdrawal, an end and a deletion take too). It returns 0 when the text
// must not be stored.
func (c *captionRuntime) store(u *captionUtterance, text CaptionText, now time.Time) (int64, error) {
	sequence := int64(0)
	ctx, cancel := workerFinishContext(context.Background())
	defer cancel()
	e := c.s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		session, admitted, e := captionAdmitted(tx, u, now, true)
		if e != nil || !admitted {
			return e
		}
		row, e := insertCaption(tx, session, captionSpoken{id: newID("seg"), user: u.speaker.user, version: u.speaker.version, at: u.at, end: u.end, samples: len(u.pcm)}, text, now)
		if e != nil {
			return e
		}
		sequence = row.Sequence
		return tx.Model(&ConnectCaptionSession{}).Where("id=?", session.ID).Updates(map[string]any{"last_sequence": row.Sequence, "revision": session.Revision + 1, "updated_at": now}).Error
	})
	if e != nil {
		return 0, e
	}
	return sequence, nil
}
