package platform

import (
	"context"
	"errors"
	"log/slog"
	"sync"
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
// cancels that speaker's context (the stream closes, the buffered audio is
// cleared, a running transcription is killed); and the storing transaction
// accepts an utterance only under the exact decision version it was captured
// with.
//
// Bounds: captionMaxSessions sessions per process, captionMaxSpeakers
// speakers per session, captionMaxUtterance of audio per speaker buffer and
// utterance, captionQueue queued utterances and CaptionConcurrency engine
// runs. A full queue drops the newest utterance and counts a gap on the
// session: captions fall behind visibly, memory does not grow.
const (
	captionTick               = time.Second
	captionLease              = 15 * time.Second
	captionUnclaimedLimit     = time.Minute
	captionReopenDelay        = 3 * time.Second
	captionTranscribeTimeout  = 45 * time.Second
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
	started bool
	work    sync.WaitGroup
}

// captionRun is one session this process captures.
type captionRun struct {
	session  ConnectCaptionSession
	room     string
	token    string
	ctx      context.Context
	cancel   context.CancelFunc
	speakers map[string]*captionSpeaker // by user id; guarded by captionRuntime.mu
	ending   bool
	// pending counts capture goroutines and utterances not settled yet.
	pending sync.WaitGroup
}

type captionSpeaker struct {
	user, identity string
	version        int64
	ctx            context.Context
	cancel         context.CancelFunc // revocation: everything held is dropped
	flush          chan struct{}      // ordinary end: what was said is kept
	flushed        bool
	done           chan struct{}
	endedAt        time.Time // when the capture goroutine ended
}

type captionUtterance struct {
	run     *captionRun
	speaker *captionSpeaker
	at      time.Time
	pcm     []int16
}

func newCaptionRuntime(s *Server) *captionRuntime {
	return &captionRuntime{s: s, runs: map[string]*captionRun{}, queue: make(chan *captionUtterance, captionQueue)}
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
	n := c.s.opts.CaptionConcurrency
	if n <= 0 {
		n = defaultCaptionConcurrency
	}
	for range n {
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
	ticker := time.NewTicker(captionTick)
	defer ticker.Stop()
	for {
		if e := s.captions.tick(ctx, time.Now().UTC()); e != nil && ctx.Err() == nil {
			slog.Warn("caption tick failed", "error_class", workerErrorClass(e, "database"))
		}
		select {
		case <-ctx.Done():
			s.captions.shutdown()
			return
		case <-ticker.C:
		}
	}
}

func (c *captionRuntime) shutdown() {
	c.mu.Lock()
	runs := make([]*captionRun, 0, len(c.runs))
	for _, run := range c.runs {
		run.cancel()
		runs = append(runs, run)
	}
	c.mu.Unlock()
	c.work.Wait()
	c.discardQueue()
	for _, run := range runs {
		run.pending.Wait()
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
		failures = append(failures, c.claim(ctx, now))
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
	// The T044 rule without a session: still the host, still allowed here.
	host, e := recordingHostAllowed(tx, call, ConnectCallRecording{CompanyID: session.CompanyID, ConversationID: session.ConversationID, RequestedBy: session.RequestedBy})
	if e != nil {
		return "", e
	}
	if !host {
		return "host_lost_permission", nil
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

func (c *captionRuntime) claim(ctx context.Context, now time.Time) error {
	c.mu.Lock()
	free := c.maxSessions() - len(c.runs)
	c.mu.Unlock()
	if free <= 0 {
		return nil
	}
	var rows []ConnectCaptionSession
	if e := c.s.db.WithContext(ctx).Where("state=? AND (lease_until IS NULL OR lease_until<?)", captionActive, now).Order("started_at,id").Limit(free).Find(&rows).Error; e != nil {
		return e
	}
	for _, row := range rows {
		if !c.s.captionsConfigured(row.CompanyID) {
			continue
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
		run := &captionRun{session: row, room: call.Room, token: token, speakers: map[string]*captionSpeaker{}}
		run.ctx, run.cancel = context.WithCancel(context.Background())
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
	for _, user := range users {
		if connected[user] && active[user] && identities[user] != "" && len(out) < captionMaxSpeakers {
			out[user] = captionTarget{user: user, identity: identities[user], version: granted[user]}
		}
	}
	if len(users) > captionMaxSpeakers && len(out) == captionMaxSpeakers {
		slog.Warn("caption speaker limit reached", "session", session.ID, "limit", captionMaxSpeakers)
	}
	return out, granted, nil
}

// sync renews the lease of an owned session and opens and closes speaker
// streams. A lost lease or an unreadable database stops capture.
func (c *captionRuntime) sync(ctx context.Context, run *captionRun, now time.Time) error {
	renewed := c.s.db.WithContext(ctx).Model(&ConnectCaptionSession{}).Where("id=? AND lease_token=?", run.session.ID, run.token).Update("lease_until", now.Add(captionLease))
	if renewed.Error != nil {
		// Consent cannot be confirmed: stop until it can (fail closed).
		c.stopSpeakers(run, false)
		return renewed.Error
	}
	if renewed.RowsAffected == 0 {
		c.finish(run.session.ID, false)
		return nil
	}
	var session ConnectCaptionSession
	if e := c.s.db.WithContext(ctx).First(&session, "id=?", run.session.ID).Error; e != nil {
		c.stopSpeakers(run, false)
		return e
	}
	if session.State != captionActive {
		c.finish(run.session.ID, session.State == captionEnded && in(session.Reason, captionDrainReasons...))
		return nil
	}
	targets, granted, e := captionTargets(c.s.db.WithContext(ctx), session)
	if e != nil {
		c.stopSpeakers(run, false)
		return e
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
	ctx, cancel := workerFinishContext(context.Background())
	defer cancel()
	e := c.s.withCaptionsLocked(ctx, run.session.ID, func(tx *gorm.DB, scope *conversationScope, _ CommunicationCall, session *ConnectCaptionSession) error {
		if session.LeaseToken != run.token {
			return nil
		}
		if e := tx.Model(&ConnectCaptionSession{}).Where("id=?", session.ID).Updates(map[string]any{"lease_token": "", "lease_until": nil}).Error; e != nil {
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

// capture reads one speaker's stream until it ends, is flushed or revoked.
func (c *captionRuntime) capture(run *captionRun, sp *captionSpeaker) {
	defer run.pending.Done()
	defer close(sp.done)
	defer func() {
		c.mu.Lock()
		sp.endedAt = time.Now().UTC()
		c.mu.Unlock()
	}()
	stream, e := c.s.opts.CaptionAudio.Open(sp.ctx, CaptionAudioRequest{Room: run.room, Identity: sp.identity, SessionID: run.session.ID})
	if e != nil {
		if !errors.Is(e, errCaptionNoTrack) && sp.ctx.Err() == nil {
			slog.Warn("caption audio unavailable", "session", run.session.ID)
		}
		return
	}
	defer stream.Close()
	segmenter := &captionSegmenter{}
	defer segmenter.discard()
	// A muted microphone delivers nothing: the sentence before it is closed
	// by the clock.
	idle := time.NewTicker(captionSilence)
	defer idle.Stop()
	heard := time.Now()
	for {
		select {
		case <-sp.ctx.Done():
			return
		case <-sp.flush:
			c.enqueue(run, sp, segmenter.finish())
			return
		case chunk, open := <-stream.Chunks():
			if sp.ctx.Err() != nil {
				clear(chunk.PCM)
				return
			}
			if !open {
				c.enqueue(run, sp, segmenter.finish())
				return
			}
			heard = time.Now()
			for _, utterance := range segmenter.push(chunk) {
				c.enqueue(run, sp, &utterance)
			}
			clear(chunk.PCM)
		case <-idle.C:
			if time.Since(heard) > captionSilence {
				c.enqueue(run, sp, segmenter.finish())
			}
		}
	}
}

func (c *captionRuntime) enqueue(run *captionRun, sp *captionSpeaker, audio *captionSpeech) {
	if audio == nil || sp.ctx.Err() != nil {
		return
	}
	run.pending.Add(1)
	u := &captionUtterance{run: run, speaker: sp, at: audio.At, pcm: audio.PCM}
	select {
	case c.queue <- u:
	default:
		u.settle()
		c.gap(run)
	}
}

// gap counts an utterance that was heard but not transcribed.
func (c *captionRuntime) gap(run *captionRun) {
	ctx, cancel := workerFinishContext(context.Background())
	defer cancel()
	if e := c.s.db.WithContext(ctx).Model(&ConnectCaptionSession{}).Where("id=? AND lease_token=?", run.session.ID, run.token).UpdateColumn("gaps", gorm.Expr("gaps+1")).Error; e != nil {
		slog.Warn("caption gap not recorded", "session", run.session.ID)
	}
}

func (c *captionRuntime) transcribe(u *captionUtterance) {
	defer u.settle()
	if u.speaker.ctx.Err() != nil {
		return
	}
	// Derived from the speaker: a withdrawal kills a running transcription.
	ctx, cancel := context.WithTimeout(u.speaker.ctx, captionTranscribeTimeout)
	defer cancel()
	text, e := c.s.opts.CaptionEngine.Transcribe(ctx, CaptionAudio{PCM: u.pcm, Language: u.run.session.Language})
	if u.speaker.ctx.Err() != nil {
		return
	}
	if e != nil {
		slog.Warn("caption transcription failed", "session", u.run.session.ID)
		c.gap(u.run)
		return
	}
	text.Text = captionText(text.Text)
	if text.Text == "" {
		return
	}
	if utf8.RuneCountInString(text.Text) > captionTextLimit {
		text.Text = string([]rune(text.Text)[:captionTextLimit])
	}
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

// store writes one caption. Everything that could have changed since the
// audio was captured is re-checked under the session row lock (which a
// withdrawal and an end take too): the lease, the session state, the company
// switch and the speaker's decision version. It returns 0 when the text must
// not be stored.
func (c *captionRuntime) store(u *captionUtterance, text CaptionText, now time.Time) (int64, error) {
	sequence := int64(0)
	ctx, cancel := workerFinishContext(context.Background())
	defer cancel()
	e := c.s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var session ConnectCaptionSession
		if e := lockCommunicationRow(tx, "UPDATE").First(&session, "id=?", u.run.session.ID).Error; e != nil {
			return e
		}
		if session.LeaseToken != u.run.token {
			return nil
		}
		drains := session.State == captionEnded && in(session.Reason, captionDrainReasons...) && session.EndedAt != nil && u.at.Before(*session.EndedAt) && now.Sub(*session.EndedAt) < captionDrainWindow
		if session.State != captionActive && !drains {
			return nil
		}
		if enabled, e := captionsEnabled(tx, session.CompanyID); e != nil || !enabled {
			return e
		}
		var consent ConnectCaptionConsent
		if e := tx.Limit(1).Find(&consent, "session_id=? AND user_id=?", session.ID, u.speaker.user).Error; e != nil {
			return e
		}
		if consent.Decision != transcriptConsentGranted || consent.Version != u.speaker.version {
			return nil
		}
		offset := max(u.at.Sub(session.StartedAt).Milliseconds(), 0)
		start := offset + max(text.StartMS, 0)
		row := ConnectCaptionSegment{ID: newID("seg"), CompanyID: session.CompanyID, SessionID: session.ID, Sequence: session.LastSequence + 1, SpeakerID: u.speaker.user, ConsentVersion: consent.Version, ConsentState: transcriptConsentGranted,
			StartMS: start, EndMS: max(offset+text.EndMS, start), Language: text.Language, Revision: 1, Text: text.Text, TextHash: transcriptTextHash(text.Text), CreatedAt: now, UpdatedAt: now}
		if e := tx.Create(&row).Error; e != nil {
			return e
		}
		if e := tx.Create(&ConnectCaptionRevision{SegmentID: row.ID, Revision: 1, CompanyID: row.CompanyID, Source: "engine", Text: row.Text, TextHash: row.TextHash, CreatedAt: now}).Error; e != nil {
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
