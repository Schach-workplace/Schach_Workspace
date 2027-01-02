package platform

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"log/slog"
	"maps"
	"strconv"
	"sync"
	"time"

	"gorm.io/gorm"
)

// The worker of the minutes' waiting line (M2-T02). Capture puts finished
// sentences into the line (keep); one loop (run) writes them down:
//
//	line on disk -> engine, some at once -> stored in the order of their time
//
// The database counts the line in the session's pending. A sentence is stored
// under an id made from its session, speaker and start, in the same commit
// that takes it out of pending. So a process that dies after that commit, and
// before its file is gone, never stores it twice.
//
// The files of a session lie with the process that heard them. When another
// process takes the session's lease, it hears the rest into its own line, and
// each process writes down what it has: storing needs no lease, only a
// session that was not deleted. A process that never comes back leaves its
// part in pending; nobody touches that session for minutesLost, then the part
// is counted as gaps and the minutes are finished without it.

const (
	minutesStep = 500 * time.Millisecond
	// minutesLookAhead is how many sentences of one session are heard before the
	// oldest of them is stored.
	minutesLookAhead = 4
	// minutesCertain: a sentence is stored when none that began earlier can
	// still arrive. A sentence is at most captionMaxUtterance long.
	// The sound of one may come late, in several bursts.
	minutesCertain = captionMaxUtterance + 4*time.Second
	// A sentence that cannot be heard now is lost after minutesTries tries
	// over at least minutesTrying.
	minutesTries  = 20
	minutesTrying = 10 * time.Minute
	// The service broke off or has no room for its model: that is mostly not
	// the fault of the sentence. It has an end too, because one sentence could
	// be what breaks the service.
	minutesAwayTries  = 200
	minutesRetryBase  = 2 * time.Second
	minutesRetryLimit = time.Minute
	// minutesKept is how long sound may wait at all.
	minutesKept = 24 * time.Hour
	// minutesLost: nobody has the files of a session any more. The process
	// that has them touches the session every minute.
	minutesLost = 30 * time.Minute
	// minutesTranscribeTimeout is long, because a pass takes up to a minute on
	// a busy computer and may have to wait for the one before it. Giving up
	// early makes it worse: the same work is then done twice.
	minutesTranscribeTimeout = 4 * time.Minute
	minutesWriters           = 32
	// minutesRootLook is how long a look at the root counts.
	minutesRootLook   = 30 * time.Second
	minutesCountTries = 3
	// minutesForeignLease: a lease from before a crash has run out by then, so
	// a lease that still lives belongs to another process.
	minutesForeignLease = captionLease + 5*time.Second
)

// minutesHeard is the answer of the engine for one sentence; done is false
// while the engine still listens.
type minutesHeard struct {
	done    bool
	text    CaptionText
	samples int
	err     error
	// packed: the sentence was heard together with others; tries is how often
	// the one of them that was tried most had failed before.
	packed bool
	tries  int
}

type minutesLine struct {
	c        *captionRuntime
	certain  time.Duration
	patience time.Duration // minutesPackWait
	wake     chan struct{}
	writers  chan struct{}
	work     sync.WaitGroup
	stepMu   sync.Mutex // one step at a time

	mu       sync.Mutex
	spool    *minutesSpool
	openedAt time.Time
	// uncounted are sessions from before the start of this process whose
	// pending was not compared with the files yet.
	uncounted map[string]bool
	heard     map[string]*minutesHeard // by sentence key
	alone     map[string]bool          // by sentence key: goesAlone
	// passes are the engine runs for minutes now. Until narrowUntil there is
	// one at a time.
	passes      int
	narrowUntil time.Time
	// crowdedUntil is when to ask again after the engine had no free worker.
	// full: there is no room for another pass in this step, so a younger
	// sentence does not get the one that becomes free meanwhile.
	crowdedUntil time.Time
	full         bool
	// swept are sentences that were deleted because of their age and are not
	// counted in the database yet, by session.
	swept   map[string]int
	problem string // the last problem with the root, logged once
	// rootUsable is the answer of the last look at the root, at rootChecked.
	rootUsable  bool
	rootChecked time.Time
	cleaned     time.Time
	lostSaid    time.Time
}

func newMinutesLine(c *captionRuntime) *minutesLine {
	return &minutesLine{c: c, certain: minutesCertain, patience: minutesPackWait, wake: make(chan struct{}, 1), writers: make(chan struct{}, minutesWriters), uncounted: map[string]bool{}, heard: map[string]*minutesHeard{}, alone: map[string]bool{}, swept: map[string]int{}}
}

// run writes the line down until ctx ends. Sentences that are not stored by
// then stay on disk.
func (l *minutesLine) run(ctx context.Context) {
	ticker := time.NewTicker(minutesStep)
	defer ticker.Stop()
	for {
		bounded, cancel := context.WithTimeout(ctx, captionTickTimeout)
		e := l.step(bounded, ctx, time.Now().UTC())
		cancel()
		if e != nil && ctx.Err() == nil {
			slog.Warn("minutes line step failed", "error_class", workerErrorClass(e, "database"))
		}
		select {
		case <-ctx.Done():
			l.work.Wait()
			return
		case <-l.wake:
		case <-ticker.C:
		}
	}
}

// close gives the root to the next process.
func (l *minutesLine) close() {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.spool != nil {
		l.spool.close()
		l.spool = nil
	}
}

func (l *minutesLine) nudge() {
	select {
	case l.wake <- struct{}{}:
	default:
	}
}

// current is the open spool, or nil.
func (l *minutesLine) current() *minutesSpool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.spool
}

// open takes the root when this process does not have it yet. A root that
// cannot be used is tried again at the next step: minutes wait for it, and
// nothing else does.
func (l *minutesLine) open(now time.Time) *minutesSpool {
	l.mu.Lock()
	defer l.mu.Unlock()
	root := l.c.s.opts.MinutesSpoolRoot
	if l.spool != nil || root == "" {
		return l.spool
	}
	spool, e := openMinutesSpool(root, l.c.s.opts.MinutesSpoolMaxBytes)
	l.report(e)
	if e != nil {
		return nil
	}
	l.spool, l.openedAt = spool, now
	for _, session := range spool.sessions() {
		l.uncounted[session] = true
	}
	return spool
}

// report logs a problem with the root once, until it changes. It needs mu.
func (l *minutesLine) report(e error) {
	problem := ""
	if e != nil {
		problem = e.Error()
	}
	if problem != "" && problem != l.problem {
		if errors.Is(e, errMinutesSpoolTaken) {
			slog.Info("meeting minutes are written down by another process")
		} else {
			slog.Warn("meeting minutes unavailable: " + problem)
		}
	}
	l.problem = problem
}

// usable: the root can hold the line, of this process or of the one that
// writes minutes down. The answer is good for minutesRootLook.
func (l *minutesLine) usable(now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	root := l.c.s.opts.MinutesSpoolRoot
	if l.spool != nil || root == "" {
		return l.spool != nil
	}
	if l.rootChecked.IsZero() || now.Sub(l.rootChecked) >= minutesRootLook {
		e := checkMinutesRoot(root)
		l.rootChecked, l.rootUsable = now, e == nil
		if e != nil {
			l.report(e)
		}
	}
	return l.rootUsable
}

// mayHear: this process can capture the session into its line.
func (l *minutesLine) mayHear(session string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.spool != nil && !l.uncounted[session]
}

// take puts a finished sentence into the line without holding up the stream
// it came from.
func (l *minutesLine) take(u *captionUtterance) {
	select {
	case l.writers <- struct{}{}:
	default:
		u.settle()
		l.lost(u, "busy")
		return
	}
	go func() {
		defer func() { <-l.writers }()
		defer u.settle()
		l.keep(u)
	}()
}

// keep writes the sentence to disk, counts it in pending under the session
// lock, where everything that could have changed since it was said is checked
// again, and only then lets it join the line.
func (l *minutesLine) keep(u *captionUtterance) {
	spool := l.current()
	if spool == nil {
		l.lost(u, "disk")
		return
	}
	draft, e := spool.write(minutesSentence{Session: u.run.session.ID, User: u.speaker.user, Version: u.speaker.version, At: u.at, End: u.end}, u.pcm)
	if e != nil {
		class := "disk"
		if errors.Is(e, errMinutesSpoolFull) {
			class = "full"
		}
		l.lost(u, class)
		return
	}
	admitted, e := l.countWaiting(u)
	if e != nil || !admitted {
		draft.discard()
		if e != nil {
			l.lost(u, workerErrorClass(e, "database"))
		}
		return
	}
	if e := draft.commit(); e != nil {
		draft.discard()
		if e := l.uncount(context.Background(), u.run.session.ID, 1, 1); e != nil {
			slog.Warn("minutes gap not recorded", "session", u.run.session.ID)
		}
		return
	}
	l.nudge()
}

// lost counts a sentence that could not be kept and logs that at most once a
// minute.
func (l *minutesLine) lost(u *captionUtterance, class string) {
	l.c.gap(u.run)
	now := time.Now()
	l.mu.Lock()
	quiet := now.Sub(l.lostSaid) < time.Minute
	if !quiet {
		l.lostSaid = now
	}
	l.mu.Unlock()
	if !quiet {
		slog.Warn("minutes: a sentence could not be kept and is counted as a gap", "session", u.run.session.ID, "error_class", class)
	}
}

func (l *minutesLine) countWaiting(u *captionUtterance) (admitted bool, e error) {
	for try := 1; ; try++ {
		if admitted, e = l.countWaitingOnce(u); e == nil || try == minutesCountTries {
			return admitted, e
		}
		time.Sleep(time.Second)
	}
}

func (l *minutesLine) countWaitingOnce(u *captionUtterance) (admitted bool, e error) {
	ctx, cancel := workerFinishContext(context.Background())
	defer cancel()
	now := time.Now().UTC()
	e = l.c.s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		session, ok, e := captionAdmitted(tx, u, now, true)
		if admitted = ok; e != nil || !ok {
			return e
		}
		return tx.Model(&ConnectCaptionSession{}).Where("id=?", session.ID).Updates(map[string]any{"pending": gorm.Expr("pending+1"), "updated_at": now}).Error
	})
	return admitted && e == nil, e
}

// uncount takes n sentences out of pending and counts gaps lost ones.
func (l *minutesLine) uncount(ctx context.Context, session string, n, gaps int) error {
	ctx, cancel := workerFinishContext(ctx)
	defer cancel()
	return l.c.s.db.WithContext(ctx).Model(&ConnectCaptionSession{}).Where("id=? AND state IN ?", session, []string{captionActive, captionEnded}).
		Updates(map[string]any{"pending": gorm.Expr("CASE WHEN pending>? THEN pending-? ELSE 0 END", n, n), "gaps": gorm.Expr("gaps+?", gaps), "updated_at": time.Now().UTC()}).Error
}

// step looks at every session with waiting sentences once. life is the
// worker's own context: an engine run outlives the step.
func (l *minutesLine) step(ctx, life context.Context, now time.Time) error {
	l.stepMu.Lock()
	defer l.stepMu.Unlock()
	spool := l.open(now)
	if spool == nil {
		return nil
	}
	l.mu.Lock()
	l.full = false
	l.mu.Unlock()
	// Old sound goes first, and without the database: nothing that fails there
	// may keep it longer.
	due := now.Sub(l.cleaned) >= time.Minute
	if due {
		l.sweep(spool, now)
	}
	var failures []error
	waiting := spool.sessions()
	rows, e := l.rows(ctx, waiting)
	if e != nil {
		return e
	}
	for _, id := range waiting {
		row, known := rows[id]
		if !known || row.Purpose != captionPurposeMinutes || !in(row.State, captionActive, captionEnded) {
			// Deleted, or its time is over: nothing of it may be written down.
			l.forget(id)
			continue
		}
		counted, e := l.recount(ctx, spool, row, now)
		if e == nil && counted {
			e = l.advance(ctx, life, spool, row, now)
		}
		failures = append(failures, e)
	}
	// After the first recount, so the clean-up never takes files that were
	// just found for lost ones.
	if due {
		l.cleaned = now
		failures = append(failures, l.clean(ctx, spool, now))
	}
	return errors.Join(failures...)
}

func (l *minutesLine) rows(ctx context.Context, ids []string) (map[string]ConnectCaptionSession, error) {
	out := map[string]ConnectCaptionSession{}
	for _, chunk := range chunkStrings(ids, 500) {
		var rows []ConnectCaptionSession
		if e := l.c.s.db.WithContext(ctx).Where("id IN ?", chunk).Find(&rows).Error; e != nil {
			return nil, e
		}
		for _, row := range rows {
			out[row.ID] = row
		}
	}
	return out, nil
}

// forget deletes what waits for a session.
func (l *minutesLine) forget(session string) {
	spool := l.current()
	if spool == nil {
		return
	}
	spool.drop(session)
	l.mu.Lock()
	delete(l.uncounted, session)
	l.mu.Unlock()
}

// recount brings pending of a session from before the start of this process
// in line with the files: a crash may have come between the two. It waits
// until the lease from before the crash has run out. When another process
// captures the session by then, its sentences are in pending too, and the
// number stays as it is.
func (l *minutesLine) recount(ctx context.Context, spool *minutesSpool, row ConnectCaptionSession, now time.Time) (bool, error) {
	l.mu.Lock()
	uncounted, openedAt := l.uncounted[row.ID], l.openedAt
	l.mu.Unlock()
	if !uncounted {
		return true, nil
	}
	leased := row.LeaseUntil != nil && !row.LeaseUntil.Before(now)
	if leased && now.Sub(openedAt) < minutesForeignLease {
		return false, nil
	}
	db := l.c.s.db.WithContext(ctx)
	for _, m := range spool.oldest(row.ID, -1) {
		var stored int64
		if e := db.Model(&ConnectCaptionSegment{}).Where("id=?", minutesSegmentID(m)).Count(&stored).Error; e != nil {
			return false, e
		}
		if stored > 0 {
			_ = spool.delete(m)
		}
	}
	if !leased {
		n := spool.count(row.ID)
		if e := db.Model(&ConnectCaptionSession{}).Where("id=? AND (lease_until IS NULL OR lease_until<?)", row.ID, now).
			Updates(map[string]any{"pending": n, "gaps": gorm.Expr("gaps + CASE WHEN pending>? THEN pending-? ELSE 0 END", n, n), "updated_at": now}).Error; e != nil {
			return false, e
		}
		if n == 0 {
			l.told(ctx, row.ID)
		}
	}
	l.mu.Lock()
	delete(l.uncounted, row.ID)
	l.mu.Unlock()
	return true, nil
}

// minutesComplete: no more sentence of the session can come.
func minutesComplete(row ConnectCaptionSession) bool {
	return row.State == captionEnded && row.LeaseToken == ""
}

// advance sends the next sentences of a session to the engine and stores
// those that were heard, in the order of their time.
func (l *minutesLine) advance(ctx, life context.Context, spool *minutesSpool, row ConnectCaptionSession, now time.Time) error {
	ahead := minutesLookAhead
	if l.packs() {
		ahead = minutesPackAhead
	}
	// What was not heard does not wait for its turn: nothing of it is stored,
	// and the sentences of a pack are tried again together.
	for _, m := range spool.oldest(row.ID, ahead) {
		if heard := l.answer(m); heard != nil && heard.err != nil {
			if _, e := l.settle(ctx, spool, m, *heard, now); e != nil {
				return e
			}
		}
	}
	waiting := spool.oldest(row.ID, ahead)
	l.send(life, spool, row, waiting, now)
	for _, m := range waiting {
		if !minutesComplete(row) && now.Sub(m.At) < l.certain {
			return nil
		}
		heard := l.answer(m)
		if heard == nil {
			return nil
		}
		settled, e := l.settle(ctx, spool, m, *heard, now)
		if e != nil || !settled {
			return e
		}
	}
	return nil
}

// answer is the engine's finished answer for a sentence, or nil.
func (l *minutesLine) answer(m minutesSentence) *minutesHeard {
	l.mu.Lock()
	defer l.mu.Unlock()
	heard := l.heard[m.key()]
	if heard == nil || !heard.done {
		return nil
	}
	answer := *heard
	return &answer
}

func (l *minutesLine) unhear(m minutesSentence) {
	l.mu.Lock()
	delete(l.heard, m.key())
	l.mu.Unlock()
}

// settle ends a sentence: its text is stored, it held no words, or it is
// lost. It answers false when the sentence stays in the line.
func (l *minutesLine) settle(ctx context.Context, spool *minutesSpool, m minutesSentence, heard minutesHeard, now time.Time) (bool, error) {
	var e error
	switch {
	case heard.err == nil:
		if text, spoken := boundedCaptionText(heard.text); spoken {
			e = l.store(ctx, m, text, heard.samples, now)
		} else {
			e = l.uncount(ctx, m.Session, 1, 0)
		}
	case errors.Is(heard.err, context.Canceled), errors.Is(heard.err, errSpeechCrowded):
		l.unhear(m)
		return false, nil
	case heard.packed && minutesHopeless(m, heard.err, now):
		l.mu.Lock()
		l.alone[m.key()] = true
		l.mu.Unlock()
		l.again(spool, m, now, now)
		return false, nil
	case !minutesHopeless(m, heard.err, now):
		l.again(spool, m, now, now.Add(workerRetryDelay(max(m.Tries, heard.tries)+1, minutesRetryBase, minutesRetryLimit)))
		return false, nil
	default:
		slog.Warn("minutes: a sentence could not be written down and is counted as a gap", "session", m.Session, "tries", m.Tries+1)
		e = l.uncount(ctx, m.Session, 1, 1)
	}
	if e != nil {
		return false, e // The answer is kept for the next step.
	}
	l.unhear(m)
	l.mu.Lock()
	delete(l.alone, m.key())
	l.mu.Unlock()
	if e := spool.delete(m); e != nil {
		slog.Warn("minutes sound not deleted", "session", m.Session)
	}
	if spool.count(m.Session) == 0 {
		l.told(ctx, m.Session)
	}
	return true, nil
}

// again leaves a sentence in the line for another try at next.
func (l *minutesLine) again(spool *minutesSpool, m minutesSentence, now, next time.Time) {
	if e := spool.retry(m, now, next); e != nil {
		slog.Warn("minutes try not recorded", "session", m.Session)
	}
	l.unhear(m)
}

// minutesHopeless: the sentence will not be heard by another try.
func minutesHopeless(m minutesSentence, e error, now time.Time) bool {
	tries := minutesTries
	if errors.Is(e, errSpeechAway) {
		tries = minutesAwayTries
	}
	return errors.Is(e, errSpeechRefused) || errors.Is(e, errMinutesSound) ||
		m.Tries+1 >= tries && !m.First.IsZero() && now.Sub(m.First) >= minutesTrying
}

// minutesSegmentID is the same for the same sentence, whenever it is stored.
func minutesSegmentID(m minutesSentence) string {
	sum := sha256.Sum256([]byte(m.Session + "|" + m.User + "|" + strconv.FormatInt(m.At.UnixMicro(), 10)))
	return "seg_" + hex.EncodeToString(sum[:16])
}

// store writes one sentence of the minutes, unless it is stored already or
// its session was deleted meanwhile.
func (l *minutesLine) store(ctx context.Context, m minutesSentence, text CaptionText, samples int, now time.Time) error {
	ctx, cancel := workerFinishContext(ctx)
	defer cancel()
	return l.c.s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var session ConnectCaptionSession
		if e := lockCommunicationRow(tx, "UPDATE").First(&session, "id=?", m.Session).Error; e != nil {
			return e
		}
		if !in(session.State, captionActive, captionEnded) {
			return nil
		}
		id := minutesSegmentID(m)
		var stored int64
		if e := tx.Model(&ConnectCaptionSegment{}).Where("id=?", id).Count(&stored).Error; e != nil || stored > 0 {
			return e
		}
		changes := map[string]any{"pending": max(session.Pending-1, 0), "updated_at": now}
		if session.Engine == "" {
			// The speech service was not ready when the session started.
			changes["engine"] = l.c.s.opts.CaptionEngine.Identity()
		}
		var consent ConnectCaptionConsent
		if e := tx.Limit(1).Find(&consent, "session_id=? AND user_id=?", session.ID, m.User).Error; e != nil {
			return e
		}
		if captionConsentCovers(consent, m.Version, m.End) {
			row, e := insertCaption(tx, session, captionSpoken{id: id, user: m.User, version: m.Version, at: m.At, end: m.End, samples: samples}, text, now)
			if e != nil {
				return e
			}
			changes["last_sequence"], changes["revision"] = row.Sequence, session.Revision+1
		}
		return tx.Model(&ConnectCaptionSession{}).Where("id=?", session.ID).Updates(changes).Error
	})
}

// told tells the clients of an ended session that its line is empty.
func (l *minutesLine) told(ctx context.Context, session string) {
	ctx, cancel := workerFinishContext(ctx)
	defer cancel()
	if e := l.c.s.withCaptionsLocked(ctx, session, func(tx *gorm.DB, scope *conversationScope, _ CommunicationCall, row *ConnectCaptionSession) error {
		if row.State != captionEnded || row.Pending > 0 {
			return nil
		}
		return appendCommunicationEventWithCall(tx, scope, eventCallCaptionsChanged, "", 0, row.CallID)
	}); e != nil {
		slog.Warn("minutes change not announced", "session", session, "error_class", workerErrorClass(e, "database"))
	}
}

// sweep deletes sound that waited too long. clean counts it in the database.
func (l *minutesLine) sweep(spool *minutesSpool, now time.Time) {
	for session, n := range spool.sweep(now.Add(-minutesKept)) {
		slog.Warn("minutes: sound waited too long and was deleted", "session", session, "sentences", n)
		left := spool.count(session)
		l.mu.Lock()
		if l.uncounted[session] && left > 0 {
			// recount compares the whole session with its files.
			l.mu.Unlock()
			continue
		}
		delete(l.uncounted, session)
		l.swept[session] += n
		l.mu.Unlock()
	}
}

// clean counts what was swept, shows the other processes that this one has
// files, and ends the waiting for files that nobody has.
func (l *minutesLine) clean(ctx context.Context, spool *minutesSpool, now time.Time) error {
	var failures []error
	l.mu.Lock()
	swept := maps.Clone(l.swept)
	l.mu.Unlock()
	for session, n := range swept {
		e := l.uncount(ctx, session, n, n)
		if failures = append(failures, e); e == nil {
			l.mu.Lock()
			delete(l.swept, session)
			l.mu.Unlock()
			l.told(ctx, session)
		}
	}
	l.dropAnswers(spool)
	mine := spool.sessions()
	db := l.c.s.db.WithContext(ctx)
	for _, chunk := range chunkStrings(mine, 500) {
		failures = append(failures, db.Model(&ConnectCaptionSession{}).Where("id IN ? AND pending>0", chunk).UpdateColumn("updated_at", now).Error)
	}
	orphans := []string{}
	q := db.Model(&ConnectCaptionSession{}).Where("purpose=? AND state=? AND lease_token='' AND pending>0 AND updated_at<?", captionPurposeMinutes, captionEnded, now.Add(-minutesLost))
	if e := q.Order("id").Limit(100).Pluck("id", &orphans).Error; e != nil {
		return errors.Join(append(failures, e)...)
	}
	for _, session := range orphans {
		if spool.count(session) > 0 {
			continue
		}
		e := db.Model(&ConnectCaptionSession{}).Where("id=? AND updated_at<?", session, now.Add(-minutesLost)).
			Updates(map[string]any{"gaps": gorm.Expr("gaps+pending"), "pending": 0, "updated_at": now}).Error
		if failures = append(failures, e); e == nil {
			l.told(ctx, session)
		}
	}
	return errors.Join(failures...)
}

// dropAnswers forgets answers for sentences that are no longer in the line.
func (l *minutesLine) dropAnswers(spool *minutesSpool) {
	waiting := map[string]bool{}
	for _, session := range spool.sessions() {
		for _, m := range spool.oldest(session, -1) {
			waiting[m.key()] = true
		}
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	for key, heard := range l.heard {
		if heard.done && !waiting[key] {
			delete(l.heard, key)
		}
	}
	for key := range l.alone {
		if !waiting[key] {
			delete(l.alone, key)
		}
	}
}
