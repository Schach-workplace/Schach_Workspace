package platform

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"gorm.io/gorm"
)

// What happens to the audio lines of a run. A line is the sound of one person
// on its way from the call to this server. It breaks when the provider refuses
// it, never connects it or closes it while the person is still there. Then it
// is opened again. The minutes count what was lost meanwhile, and say so when
// they hear nobody at all.

const (
	// minutesAway: a line that was away longer than this lost something.
	minutesAway = 5 * time.Second
	// minutesDeaf: after this time without any working line nobody is heard.
	minutesDeaf = 30 * time.Second
	// captionLineUp: a line that is open so long is connected, also when a
	// muted microphone delivers nothing.
	captionLineUp = captionConnectLimit + 5*time.Second
)

// captionEar is the line of one person; broken is since when it does not work
// (zero: it works).
type captionEar struct{ broken time.Time }

// captionFault is a stream that can say why it ended, as a short class for
// the log.
type captionFault interface{ Fault() string }

func captionFaultOf(stream CaptionAudioStream) string {
	if s, ok := stream.(captionFault); ok && s.Fault() != "" {
		return s.Fault()
	}
	return "closed"
}

// earBroke: the line does not work although the person has a microphone.
func (c *captionRuntime) earBroke(run *captionRun, user, class string) {
	slog.Warn("caption audio line broke", "session", run.session.ID, "error_class", class)
	c.mu.Lock()
	defer c.mu.Unlock()
	if ear, known := run.ears[user]; !known || ear.broken.IsZero() {
		run.ears[user] = captionEar{broken: time.Now()}
	}
}

// earWorks: the line delivers sound, or is connected to a silent microphone.
func (c *captionRuntime) earWorks(run *captionRun, user string) {
	c.mu.Lock()
	away := run.ears[user].away()
	run.ears[user] = captionEar{}
	c.mu.Unlock()
	if run.minutes() && away > minutesAway {
		c.gap(run)
	}
}

// earOff: the person has no microphone, so there is nothing to hear.
func (c *captionRuntime) earOff(run *captionRun, user string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(run.ears, user)
}

func (e captionEar) away() time.Duration {
	if e.broken.IsZero() {
		return 0
	}
	return time.Since(e.broken)
}

// forgetEars drops the lines of everybody who is not wanted any more, and
// counts those that were broken until the end as gaps.
func (c *captionRuntime) forgetEars(run *captionRun, wanted map[string]captionTarget) {
	c.mu.Lock()
	lost := 0
	for user, ear := range run.ears {
		if _, stays := wanted[user]; stays {
			continue
		}
		if ear.away() > minutesAway {
			lost++
		}
		delete(run.ears, user)
	}
	c.mu.Unlock()
	if run.minutes() {
		for range lost {
			c.gap(run)
		}
	}
}

// deaf says whether a run hears nobody: true after minutesDeaf with broken
// lines only, false as soon as one works, or when no line was ever broken for
// that long. Until then it is undecided (known is false).
func (c *captionRuntime) deaf(run *captionRun) (deaf, known bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	longest := time.Duration(0)
	for _, ear := range run.ears {
		if ear.broken.IsZero() {
			return false, true
		}
		longest = max(longest, ear.away())
	}
	if longest > 0 {
		return true, longest >= minutesDeaf
	}
	return false, time.Since(run.claimed) >= minutesDeaf
}

// noteHearing puts on the minutes session whether it hears anybody, when that
// changed.
func (c *captionRuntime) noteHearing(ctx context.Context, run *captionRun, session ConnectCaptionSession) error {
	deaf, known := c.deaf(run)
	if !known || deaf == session.Unheard {
		return nil
	}
	return c.setUnheard(ctx, session.ID, deaf, 0)
}

// noteUnclaimed marks minutes that no process hears: too many meetings at the
// same time, or none that is set up for it.
func (c *captionRuntime) noteUnclaimed(ctx context.Context, session ConnectCaptionSession, now time.Time) error {
	last := session.UpdatedAt
	if session.LeaseUntil != nil {
		last = *session.LeaseUntil
	}
	if session.Purpose != captionPurposeMinutes || session.Unheard || now.Sub(last) <= captionUnclaimedLimit {
		return nil
	}
	return c.setUnheard(ctx, session.ID, true, 1)
}

func (c *captionRuntime) setUnheard(ctx context.Context, id string, unheard bool, gaps int) error {
	return c.s.withCaptionsLocked(ctx, id, func(tx *gorm.DB, scope *conversationScope, _ CommunicationCall, session *ConnectCaptionSession) error {
		if session.State != captionActive || session.Unheard == unheard {
			return nil
		}
		if unheard {
			slog.Warn("minutes: nobody is heard in a meeting", "session", session.ID)
		} else {
			slog.Info("minutes: a meeting is heard again", "session", session.ID)
		}
		if e := tx.Model(&ConnectCaptionSession{}).Where("id=?", session.ID).UpdateColumns(map[string]any{"unheard": unheard, "gaps": gorm.Expr("gaps+?", gaps)}).Error; e != nil {
			return e
		}
		return appendCommunicationEventWithCall(tx, scope, eventCallCaptionsChanged, "", 0, session.CallID)
	})
}

// capture hears one person until the line ends, is flushed or revoked. A line
// that breaks is opened again at once; when that does not last either, the next
// try comes with a tick, after captionReopenDelay.
func (c *captionRuntime) capture(run *captionRun, sp *captionSpeaker) {
	defer run.pending.Done()
	defer close(sp.done)
	defer func() {
		c.mu.Lock()
		sp.endedAt = time.Now().UTC()
		c.mu.Unlock()
	}()
	// A stop while the source still opens ends the opening too.
	opening, cancel := context.WithCancel(sp.ctx)
	defer cancel()
	go func() {
		select {
		case <-sp.flush:
			cancel()
		case <-opening.Done():
		}
	}()
	var reopened time.Time
	for c.listen(opening, run, sp) && time.Since(reopened) >= captionReopenDelay {
		reopened = time.Now()
	}
}

// listen opens the line once and reads it. It answers true when the line broke
// while the person was still to be heard.
func (c *captionRuntime) listen(opening context.Context, run *captionRun, sp *captionSpeaker) bool {
	stream, e := c.s.opts.CaptionAudio.Open(opening, CaptionAudioRequest{Room: run.room, Identity: sp.identity, SessionID: run.session.ID})
	if e != nil {
		if errors.Is(e, errCaptionNoTrack) {
			c.earOff(run, sp.user)
		} else if opening.Err() == nil {
			slog.Warn("caption audio unavailable", "session", run.session.ID)
			c.earBroke(run, sp.user, workerErrorClass(e, "provider"))
		}
		return false
	}
	defer stream.Close()
	segmenter, pause := &captionSegmenter{}, captionSilence
	if run.minutes() {
		segmenter.skip, pause = minutesSkip, minutesSkip
	}
	defer segmenter.discard()
	// A muted microphone delivers nothing: the sentence before it is closed
	// by the clock.
	idle := time.NewTicker(captionSilence)
	defer idle.Stop()
	opened, works := time.Now(), false
	heard := opened
	working := func() {
		if !works {
			works = true
			c.earWorks(run, sp.user)
		}
	}
	for {
		select {
		case <-sp.ctx.Done():
			return false
		case <-sp.flush:
			c.enqueue(run, sp, segmenter.finish())
			return false
		case chunk, open := <-stream.Chunks():
			if sp.ctx.Err() != nil || !run.supervised() {
				clear(chunk.PCM)
				return false
			}
			if !open {
				c.enqueue(run, sp, segmenter.finish())
				if opening.Err() == nil {
					c.earBroke(run, sp.user, captionFaultOf(stream))
				}
				return opening.Err() == nil
			}
			working()
			heard = time.Now()
			for _, utterance := range segmenter.push(chunk) {
				c.enqueue(run, sp, &utterance)
			}
			clear(chunk.PCM)
		case <-idle.C:
			if !run.supervised() {
				slog.Warn("caption capture stopped: its session was not confirmed", "session", run.session.ID)
				return false
			}
			if time.Since(opened) > captionLineUp {
				working()
			}
			if time.Since(heard) > pause {
				c.enqueue(run, sp, segmenter.finish())
			}
		}
	}
}
