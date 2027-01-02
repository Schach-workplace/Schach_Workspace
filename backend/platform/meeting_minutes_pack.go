package platform

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"
)

// Several sentences in one pass. The model always works through a window of
// 30 s: one sentence of 1.4 s takes 17 s on four threads, six sentences with a
// second of silence between them take 19 s, and their text is better, because
// the model hears what was said around each of them. So the line waits a while
// for more of the same person before it sends the first sentence.
//
// A pack holds sentences of one person in one session. What others say in
// between goes into packs of their own, and everything is stored in the order
// of its time. Every sentence stays a segment of its own.

const (
	// minutesPackLength is the most sound of one pack, with the silence.
	minutesPackLength  = 28 * time.Second
	minutesPackSilence = time.Second
	// minutesPackFull: there is no reason to wait for more.
	minutesPackFull = 20 * time.Second
	// minutesPackWait is how long a sentence may wait for others of the same
	// person while the meeting runs, counted from its start.
	minutesPackWait = 45 * time.Second
	// minutesPackAhead is how many sentences of one session are looked at, and
	// so how many may be heard before the oldest of them is stored.
	minutesPackAhead = 64
	// minutesSlow: a pass that takes longer shows that the computer has too
	// much to do. For minutesNarrow one pass at a time is sent then.
	minutesSlow   = 45 * time.Second
	minutesNarrow = 5 * time.Minute
	// minutesCrowded is the pause after the engine had no free worker, when no
	// pass of this process runs whose end could be waited for.
	minutesCrowded = 2 * time.Second
)

func (m minutesSentence) length() time.Duration { return lengthOf(int(m.size / 2)) }

// packs: the engine takes several sentences at once.
func (l *minutesLine) packs() bool {
	_, ok := l.c.s.opts.CaptionEngine.(captionPackEngine)
	return ok
}

// send gives the engine what is due of a session, the oldest first.
func (l *minutesLine) send(life context.Context, spool *minutesSpool, row ConnectCaptionSession, waiting []minutesSentence, now time.Time) {
	complete := minutesComplete(row)
	packs := l.packs()
	for i, m := range waiting {
		if l.taken(m, now) {
			continue
		}
		if !packs {
			if !complete && now.Sub(m.At) < l.certain {
				return
			}
			if !l.hear(life, spool, []minutesSentence{m}, row.Language) {
				return
			}
			continue
		}
		pack, full := l.pack(m, waiting[i+1:], now)
		if !full && row.State == captionActive && now.Sub(m.At) < l.patience {
			continue
		}
		if !l.hear(life, spool, pack, row.Language) {
			return
		}
	}
}

// taken: the engine has the sentence already, or it is not time for its next
// try.
func (l *minutesLine) taken(m minutesSentence, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return m.Next.After(now) || l.heard[m.key()] != nil
}

// goesAlone: a pack with this sentence failed for good, so it gets one more
// try of its own before it is given up.
func (l *minutesLine) goesAlone(m minutesSentence) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return m.Tries >= minutesTries || l.alone[m.key()]
}

// pack adds the next sentences of the same person to first. full: waiting
// longer would add nothing.
func (l *minutesLine) pack(first minutesSentence, later []minutesSentence, now time.Time) (pack []minutesSentence, full bool) {
	pack = []minutesSentence{first}
	if l.goesAlone(first) {
		return pack, true
	}
	length := first.length()
	for _, m := range later {
		if m.User != first.User || l.taken(m, now) || l.goesAlone(m) {
			continue
		}
		if length+minutesPackSilence+m.length() > minutesPackLength {
			return pack, true
		}
		length += minutesPackSilence + m.length()
		pack = append(pack, m)
	}
	return pack, length >= minutesPackFull
}

// hear starts the engine on a pack, if there is room. Live captions go first:
// they are read while people speak, minutes are not.
func (l *minutesLine) hear(life context.Context, spool *minutesSpool, pack []minutesSentence, language string) bool {
	engine := l.c.s.opts.CaptionEngine
	if engine == nil || !l.c.s.captionEngineReady() || life.Err() != nil {
		return false
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	at := time.Now()
	l.full = l.full || l.passes > 0 && at.Before(l.narrowUntil) || l.passes == 0 && at.Before(l.crowdedUntil) || !l.c.slotForMinutes()
	if l.full {
		return false
	}
	l.passes++
	waits := make([]*minutesHeard, len(pack))
	for i, m := range pack {
		waits[i] = &minutesHeard{}
		l.heard[m.key()] = waits[i]
	}
	l.work.Add(1)
	go func() {
		defer l.work.Done()
		started := time.Now()
		answers := transcribePack(life, engine, spool, pack, language)
		<-l.c.slots
		l.mu.Lock()
		l.passes--
		if minutesOverloaded(answers, time.Since(started)) {
			l.narrowUntil = time.Now().Add(minutesNarrow)
		}
		if slices.ContainsFunc(answers, func(heard minutesHeard) bool { return errors.Is(heard.err, errSpeechCrowded) }) {
			l.crowdedUntil = time.Now().Add(minutesCrowded)
		}
		for i := range answers {
			*waits[i] = answers[i]
		}
		l.mu.Unlock()
		l.nudge()
	}()
	return true
}

// minutesOverloaded: the engine was slow, or did not take the work at all.
func minutesOverloaded(answers []minutesHeard, took time.Duration) bool {
	for _, heard := range answers {
		if errors.Is(heard.err, errSpeechBusy) || errors.Is(heard.err, context.DeadlineExceeded) {
			return true
		}
	}
	return took > minutesSlow
}

// transcribePack is the engine's answer for every sentence of a pack. A
// sentence whose sound cannot be read fails alone.
func transcribePack(ctx context.Context, engine CaptionEngine, spool *minutesSpool, pack []minutesSentence, language string) []minutesHeard {
	answers := make([]minutesHeard, len(pack))
	audio, clips, at := CaptionAudio{Language: language}, []CaptionClip{}, []int{}
	defer func() { clear(audio.PCM) }()
	tries := 0
	for i, m := range pack {
		answers[i].done = true
		pcm, e := spool.read(m)
		if e != nil {
			answers[i].err = e
			continue
		}
		if len(at) > 0 {
			audio.PCM = append(audio.PCM, make([]int16, samplesOf(minutesPackSilence))...)
		}
		start := len(audio.PCM)
		audio.PCM = append(audio.PCM, pcm...)
		clear(pcm)
		clips = append(clips, CaptionClip{Start: start, End: len(audio.PCM)})
		at, answers[i].samples, tries = append(at, i), len(pcm), max(tries, m.Tries)
	}
	if len(at) == 0 {
		return answers
	}
	bounded, cancel := context.WithTimeout(ctx, minutesTranscribeTimeout)
	defer cancel()
	texts, e := transcribeClips(bounded, engine, audio, clips)
	if e != nil && ctx.Err() != nil {
		e = ctx.Err() // The server stops: this was no try.
	}
	for n, i := range at {
		answers[i].err, answers[i].packed, answers[i].tries = e, len(clips) > 1, tries
		if e == nil {
			answers[i].text = texts[n]
		}
	}
	return answers
}

// transcribeClips sends one sentence as it always was, and several together.
func transcribeClips(ctx context.Context, engine CaptionEngine, audio CaptionAudio, clips []CaptionClip) ([]CaptionText, error) {
	packer, ok := engine.(captionPackEngine)
	if len(clips) == 1 || !ok {
		text, e := engine.Transcribe(ctx, audio)
		return []CaptionText{text}, e
	}
	texts, e := packer.TranscribeClips(ctx, audio, clips)
	if e == nil && len(texts) != len(clips) {
		e = fmt.Errorf("%w: clips", errSpeechRefused)
	}
	return texts, e
}
