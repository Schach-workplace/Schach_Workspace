package platform

import (
	"cmp"
	"time"
)

// The segmenter cuts one speaker's continuous audio into utterances by
// energy: an utterance ends after captionSilence without speech, when it is
// long already after a shorter pause (captionLong, captionBreath), at
// captionMaxUtterance, or when the stream skips. The engine understands whole
// sentences much better than pieces, so nothing is cut early. Stretches without speech
// never reach the engine (it would invent words for them). It holds at most
// one utterance of audio.
const (
	captionRate         = 16000
	captionFrame        = captionRate * 30 / 1000 // 30 ms
	captionSilence      = 600 * time.Millisecond
	captionLeadIn       = 300 * time.Millisecond
	captionMinSpeech    = 240 * time.Millisecond
	captionLong         = 10 * time.Second
	captionBreath       = 240 * time.Millisecond
	captionMaxUtterance = 20 * time.Second
	// captionSkip: chunks are timed by their arrival, so sound that comes late
	// and in a burst looks like a pause.
	captionSkip = time.Second
	// minutesSkip: nobody waits for the minutes, so they allow more of it before
	// they cut a sentence in two.
	minutesSkip = 1200 * time.Millisecond
	// captionSpeechPower is the mean square of a frame that counts as speech
	// (an RMS of 330, about -40 dBFS).
	captionSpeechPower = 330 * 330
)

// captionSpeech is one utterance, captured from At until End. End follows the
// chunks' own times (when they arrived), never the sample count: a stream
// with small gaps holds fewer samples than the time it spans, and a burst of
// late chunks holds more than the time since the last one. Nothing is
// captured after it arrived, so End is never earlier than the truth.
type captionSpeech struct {
	At, End time.Time
	PCM     []int16
}

type captionSegmenter struct {
	skip    time.Duration // how long the stream may be silent within an utterance; 0: captionSkip
	at      time.Time     // capture time of buffer[0]
	end     time.Time     // capture time after the last sample
	buffer  []int16
	scanned int // samples already classified
	speech  int // frames of speech in the buffer
	quiet   int // silent frames since the last speech
}

func samplesOf(d time.Duration) int { return int(d * captionRate / time.Second) }
func lengthOf(samples int) time.Duration {
	return time.Duration(samples) * time.Second / captionRate
}

func (g *captionSegmenter) discard() {
	clear(g.buffer[:cap(g.buffer)])
	*g = captionSegmenter{skip: g.skip}
}

// finish closes the utterance being spoken, if any.
func (g *captionSegmenter) finish() *captionSpeech {
	var out *captionSpeech
	if g.speech*captionFrame >= samplesOf(captionMinSpeech) {
		out = &captionSpeech{At: g.at, End: g.end, PCM: append([]int16(nil), g.buffer...)}
	}
	g.discard()
	return out
}

func (g *captionSegmenter) push(chunk CaptionChunk) []captionSpeech {
	out := []captionSpeech{}
	if len(chunk.PCM) == 0 {
		return out
	}
	if len(g.buffer) > 0 && chunk.At.Sub(g.end) > cmp.Or(g.skip, captionSkip) {
		if u := g.finish(); u != nil {
			out = append(out, *u)
		}
	}
	for offset := 0; offset < len(chunk.PCM); {
		if len(g.buffer) == 0 {
			g.at = chunk.At.Add(lengthOf(offset))
			g.end = g.at
		}
		// One frame at a time, so the buffer never exceeds its bound however
		// large the chunk is.
		n := min(captionFrame-(len(g.buffer)-g.scanned), len(chunk.PCM)-offset)
		g.buffer = append(g.buffer, chunk.PCM[offset:offset+n]...)
		offset += n
		if real := chunk.At.Add(lengthOf(offset)); real.After(g.end) {
			g.end = real
		}
		if len(g.buffer)-g.scanned < captionFrame {
			continue
		}
		power := int64(0)
		for _, v := range g.buffer[g.scanned:] {
			power += int64(v) * int64(v)
		}
		g.scanned = len(g.buffer)
		if power/captionFrame >= captionSpeechPower {
			g.speech++
			g.quiet = 0
		} else {
			g.quiet++
		}
		switch {
		case g.speech == 0 && len(g.buffer) > samplesOf(captionLeadIn):
			// Keep only a short lead-in before speech.
			drop := len(g.buffer) - samplesOf(captionLeadIn)
			g.buffer = append(g.buffer[:0], g.buffer[drop:]...)
			g.scanned = len(g.buffer)
			g.at = g.at.Add(lengthOf(drop))
		case g.speech > 0 && (g.quiet*captionFrame >= samplesOf(captionSilence) || len(g.buffer) >= samplesOf(captionMaxUtterance) ||
			len(g.buffer) >= samplesOf(captionLong) && g.quiet*captionFrame >= samplesOf(captionBreath)):
			if u := g.finish(); u != nil {
				out = append(out, *u)
			}
		}
	}
	return out
}
