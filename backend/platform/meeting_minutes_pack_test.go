package platform

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// packTestEngine hears several sentences at once, each like the fake engine.
type packTestEngine struct {
	*minutesTestEngine
	packMu  sync.Mutex
	packs   [][]int // the amplitudes of each pass with several sentences
	longest time.Duration
	refused error         // of every pack
	silent  int           // an amplitude without words
	gate    chan struct{} // a pack waits for it
	running int
	most    int
}

func (e *packTestEngine) Transcribe(ctx context.Context, audio CaptionAudio) (CaptionText, error) {
	defer e.pass()()
	return e.minutesTestEngine.Transcribe(ctx, audio)
}

// pass counts the passes at the same time.
func (e *packTestEngine) pass() func() {
	e.packMu.Lock()
	defer e.packMu.Unlock()
	e.running++
	e.most = max(e.most, e.running)
	return func() {
		e.packMu.Lock()
		defer e.packMu.Unlock()
		e.running--
	}
}

func (e *packTestEngine) TranscribeClips(ctx context.Context, audio CaptionAudio, clips []CaptionClip) ([]CaptionText, error) {
	defer e.pass()()
	heard, out := []int{}, []CaptionText{}
	before := 0
	for i, clip := range clips {
		if i > 0 && (clip.Start-before != captionRate || slices.ContainsFunc(audio.PCM[before:clip.Start], func(v int16) bool { return v != 0 })) {
			return nil, errors.New("no second of silence between two clips")
		}
		before = clip.End
		amplitude := int(audio.PCM[clip.Start])
		heard = append(heard, amplitude)
		text := CaptionText{Text: fmt.Sprintf("words %d", amplitude), Language: "en", EndMS: lengthOf(clip.End - clip.Start).Milliseconds()}
		if amplitude == e.silent {
			text = CaptionText{}
		}
		out = append(out, text)
	}
	if before != len(audio.PCM) {
		return nil, errors.New("sound after the last clip")
	}
	e.packMu.Lock()
	e.packs = append(e.packs, heard)
	e.longest = max(e.longest, lengthOf(len(audio.PCM)))
	refused, gate := e.refused, e.gate
	e.packMu.Unlock()
	if gate != nil {
		<-gate
	}
	return out, refused
}

func (e *packTestEngine) heardPacks() [][]int {
	e.packMu.Lock()
	defer e.packMu.Unlock()
	return slices.Clone(e.packs)
}

func packFixture(t *testing.T) (*minutesFixture, *packTestEngine, string) {
	t.Helper()
	f := newMinutesFixture(t)
	engine := &packTestEngine{minutesTestEngine: f.engine, silent: -1}
	f.s.opts.CaptionEngine = engine
	id := f.running()
	f.set(id, map[string]any{"started_at": time.Now().UTC().Add(-10 * time.Minute)})
	return f, engine, id
}

// spoken is a sentence that began ago seconds before now.
type spoken struct {
	user      string
	amplitude int16
	ago       float64
	seconds   float64
}

// wait puts sentences into the line as capture does.
func (f *minutesFixture) wait(id string, now time.Time, sentences ...spoken) {
	f.t.Helper()
	for _, said := range sentences {
		at := now.Add(-time.Duration(said.ago * float64(time.Second)))
		length := time.Duration(said.seconds * float64(time.Second))
		draft, e := f.s.captions.line.current().write(minutesSentence{Session: id, User: said.user, Version: 1, At: at, End: at.Add(length)}, tone(said.amplitude, length))
		if e != nil {
			f.t.Fatal(e)
		}
		f.set(id, map[string]any{"pending": f.minutes().Pending + 1})
		if e := draft.commit(); e != nil {
			f.t.Fatal(e)
		}
	}
}

// Several sentences of one person go to the engine together, those of others
// never with them. Each one is stored as a segment of its own, in the order of
// its time.
func TestMinutesPackOnePerson(t *testing.T) {
	f, engine, id := packFixture(t)
	engine.silent = 1002
	now := time.Now().UTC()
	f.wait(id, now, spoken{f.owner, 1001, 100, 1.4}, spoken{f.member, 2001, 98, 2}, spoken{f.owner, 1002, 95, 1}, spoken{f.owner, 1003, 90, 3}, spoken{f.member, 2002, 85, 1})
	f.turn(now)
	f.turn(now)
	if got := engine.heardPacks(); fmt.Sprint(got) != "[[1001 1002 1003] [2001 2002]]" && fmt.Sprint(got) != "[[2001 2002] [1001 1002 1003]]" {
		t.Fatalf("packs %v", got)
	}
	// The sentence without words is no gap.
	rows := f.segments(id)
	if got := f.texts(id); !slices.Equal(got, []string{"words 1001", "words 2001", "words 1003", "words 2002"}) || f.minutes().Pending != 0 || f.minutes().Gaps != 0 || f.files() != 0 {
		t.Fatalf("stored %v, %+v", got, f.minutes())
	}
	began := f.minutes().StartedAt
	for i, want := range []struct {
		user   string
		ago    float64
		length int64
	}{{f.owner, 100, 1400}, {f.member, 98, 2000}, {f.owner, 90, 3000}, {f.member, 85, 1000}} {
		start := now.Add(-time.Duration(want.ago * float64(time.Second))).Sub(began).Milliseconds()
		if row := rows[i]; row.SpeakerID != want.user || max(row.StartMS-start, start-row.StartMS) > 1 || max(row.EndMS-row.StartMS-want.length, want.length-row.EndMS+row.StartMS) > 1 {
			t.Fatalf("segment %d: %+v, want start %d and %d ms", i, row, start, want.length)
		}
	}
}

// While the meeting runs, a sentence waits for more of the same person, but
// not longer than minutesPackWait. A full pack waits for nothing. When the
// meeting is over, everything goes at once.
func TestMinutesPackWaits(t *testing.T) {
	f, engine, id := packFixture(t)
	now := time.Now().UTC()
	f.wait(id, now, spoken{f.member, 2001, 20, 1})
	f.turn(now.Add(minutesPackWait - 21*time.Second))
	if len(engine.amplitudes()) != 0 {
		t.Fatal("sent although more may come")
	}
	f.wait(id, now, spoken{f.member, 2002, 10, 1})
	f.turn(now.Add(minutesPackWait - 20*time.Second))
	if got := engine.heardPacks(); fmt.Sprint(got) != "[[2001 2002]]" || len(f.texts(id)) != 2 {
		t.Fatalf("after the wait %v %v", got, f.texts(id))
	}
	// At most 28 s with the silence; the fourth sentence needs another pack.
	f.wait(id, now, spoken{f.owner, 1001, 9, 8}, spoken{f.owner, 1002, 8, 8}, spoken{f.owner, 1003, 7, 8}, spoken{f.owner, 1004, 6, 8})
	f.turn(now)
	if got := engine.heardPacks(); len(got) != 2 || fmt.Sprint(got[1]) != "[1001 1002 1003]" || engine.longest > minutesPackLength || f.minutes().Pending != 1 {
		t.Fatalf("full pack %v of %v", got, engine.longest)
	}
	f.wait(id, now, spoken{f.owner, 1005, 5, 1}, spoken{f.member, 2003, 4, 1})
	f.endCall()
	f.released()
	f.written(id)
	if got := engine.heardPacks(); len(got) != 3 || fmt.Sprint(got[2]) != "[1004 1005]" || !slices.Equal(f.texts(id)[2:], []string{"words 1001", "words 1002", "words 1003", "words 1004", "words 1005", "words 2003"}) {
		t.Fatalf("after the end %v %v", got, f.texts(id))
	}
}

// A pack that the service will never take is split: every sentence gets one
// try alone before it is a gap.
func TestMinutesPackSplits(t *testing.T) {
	f, engine, id := packFixture(t)
	engine.refused = fmt.Errorf("%w: invalid_answer", errSpeechRefused)
	engine.answer(2002, fmt.Errorf("%w: bad", errSpeechRefused))
	now := time.Now().UTC()
	f.wait(id, now, spoken{f.member, 2001, 100, 1}, spoken{f.member, 2002, 95, 1}, spoken{f.member, 2003, 90, 1})
	for range 6 {
		f.turn(now)
	}
	if got := engine.heardPacks(); len(got) != 1 || fmt.Sprint(engine.amplitudes()) != "[2001 2002 2003]" && len(engine.amplitudes()) != 3 {
		t.Fatalf("packs %v, alone %v", got, engine.amplitudes())
	}
	if row := f.minutes(); row.Gaps != 1 || row.Pending != 0 || !slices.Equal(f.texts(id), []string{"words 2001", "words 2003"}) || len(f.s.captions.line.alone) != 0 {
		t.Fatalf("%+v %v", row, f.texts(id))
	}
}

// A pack that could not be heard for too long is split too, and until then its
// sentences stay together.
func TestMinutesPackTriesAgain(t *testing.T) {
	f, engine, id := packFixture(t)
	engine.refused = fmt.Errorf("%w: busy", errSpeechBusy)
	now := time.Now().UTC()
	f.wait(id, now, spoken{f.member, 2001, 100, 1}, spoken{f.owner, 1001, 98, 1}, spoken{f.member, 2002, 95, 1})
	f.turn(now)
	f.turn(now.Add(time.Hour))
	if got := engine.heardPacks(); fmt.Sprint(got) != "[[2001 2002] [2001 2002]]" || f.minutes().Gaps != 0 {
		t.Fatalf("tried again as %v", got)
	}
	line := f.s.captions.line.current()
	for _, m := range line.oldest(id, -1) {
		for m.User == f.member && m.Tries < minutesTries-1 {
			if e := line.retry(m, now, now); e != nil {
				t.Fatal(e)
			}
			m.Tries++
		}
	}
	for range 4 {
		f.turn(now.Add(2 * time.Hour))
	}
	if row := f.minutes(); row.Gaps != 0 || row.Pending != 0 || !slices.Equal(f.texts(id), []string{"words 2001", "words 1001", "words 2002"}) {
		t.Fatalf("the last try alone: %+v %v, packs %v", row, f.texts(id), engine.heardPacks())
	}
}

// A process that dies while it stores a pack never stores a sentence twice.
func TestMinutesPackAfterACrash(t *testing.T) {
	f, engine, id := packFixture(t)
	now := time.Now().UTC()
	f.wait(id, now, spoken{f.member, 2001, 100, 1}, spoken{f.member, 2002, 95, 1}, spoken{f.member, 2003, 90, 1})
	first := f.s.captions.line.current().oldest(id, 1)[0]
	if e := f.s.captions.line.store(t.Context(), first, CaptionText{Text: "words 2001", Language: "en", EndMS: 900}, captionRate, now); e != nil {
		t.Fatal(e)
	}
	f.endCall()
	f.released()
	f.s.captions.line.close()
	f.s.captions = newCaptionRuntime(f.s)
	f.s.captions.line.certain = 0
	f.written(id)
	if got := engine.heardPacks(); fmt.Sprint(got) != "[[2002 2003]]" || !slices.Equal(f.texts(id), []string{"words 2001", "words 2002", "words 2003"}) || f.minutes().Gaps != 0 {
		t.Fatalf("packs %v, stored %v", got, f.texts(id))
	}
}

// A service with too much to do gets one pass at a time.
func TestMinutesPackOneAtATimeWhenBusy(t *testing.T) {
	f, engine, id := packFixture(t)
	if cap(f.s.captions.slots) < 2 {
		t.Fatal("the test needs two engine runs")
	}
	now, line := time.Now().UTC(), f.s.captions.line
	both := make(chan struct{})
	engine.hold[2001], engine.hold[1001] = both, both
	engine.answer(1001, fmt.Errorf("%w: busy", errSpeechBusy))
	f.wait(id, now, spoken{f.member, 2001, 100, 1}, spoken{f.owner, 1001, 98, 1})
	f.step(f.s.captions, now)
	passes := func() int {
		engine.packMu.Lock()
		defer engine.packMu.Unlock()
		return engine.most
	}
	deadline := time.Now().Add(5 * time.Second)
	for passes() < 2 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	close(both)
	if passes() != 2 {
		t.Fatalf("%d passes at once on a free service", passes())
	}
	f.turn(now)
	line.mu.Lock()
	narrow := time.Now().Before(line.narrowUntil)
	line.mu.Unlock()
	if !narrow {
		t.Fatal("a busy service gets two passes at once")
	}
	if !minutesOverloaded([]minutesHeard{{err: context.DeadlineExceeded}}, 0) || !minutesOverloaded(nil, minutesSlow+time.Second) ||
		minutesOverloaded([]minutesHeard{{err: fmt.Errorf("%w: bad", errSpeechRefused)}}, minutesSlow/2) {
		t.Fatal("when a service is overloaded")
	}
	engine.answer(1001, nil)
	engine.packMu.Lock()
	engine.most = 0
	engine.packMu.Unlock()
	f.wait(id, now, spoken{f.member, 2002, 90, 1}, spoken{f.owner, 1002, 88, 1})
	eventually(t, "every sentence", func() bool {
		f.turn(now.Add(time.Hour))
		return f.minutes().Pending == 0
	})
	if got := f.texts(id); passes() != 1 || len(got) != 4 {
		t.Fatalf("%d passes at once, stored %v", passes(), got)
	}
}

// The limits of a pass are generous, and the last one of the connection is the
// longest: a client that gives up early makes the service do the work twice.
func TestMinutesPassHasTime(t *testing.T) {
	if minutesTranscribeTimeout < 3*time.Minute || speechRequestTimeout <= minutesTranscribeTimeout {
		t.Fatal(minutesTranscribeTimeout, speechRequestTimeout)
	}
}

// The service gets the places of the clips and answers one text for each.
func TestSpeechCaptionEngineSendsClips(t *testing.T) {
	stub := newSpeechStub(t)
	stub.transcribe = speechAnswer(200, `{"language":"hi","text":"ek do","startMs":0,"endMs":3000,"clips":[{"text":"ek","startMs":100,"endMs":99000},{"text":"","startMs":0,"endMs":0},{"text":"do","startMs":-1,"endMs":400}]}`)
	engine := speechEngine(t, stub.server.URL, "")
	speechWait(t, "ready", engine.Ready)
	audio, clips := CaptionAudio{PCM: tone(1000, 4*time.Second)}, []CaptionClip{{0, 16000}, {20000, 30000}, {40000, 64000}}
	texts, e := engine.TranscribeClips(t.Context(), audio, clips)
	if e != nil || !slices.Equal(texts, []CaptionText{{Text: "ek", Language: "hi", StartMS: 100, EndMS: 1000}, {Language: "hi"}, {Text: "do", Language: "hi", EndMS: 400}}) {
		t.Fatalf("%+v %v", texts, e)
	}
	if got := stub.seen("/transcribe")[0].header.Get("X-Speech-Clips"); got != "0-16000,20000-30000,40000-64000" {
		t.Fatalf("header %q", got)
	}
	// An older service does not know the header: its answer has no clips.
	stub.set(func(s *speechStub) { s.transcribe = nil })
	if _, e := engine.TranscribeClips(t.Context(), audio, clips); !errors.Is(e, errSpeechRefused) {
		t.Fatalf("an answer without clips: %v", e)
	}
	// One sentence is sent as before.
	if _, e := engine.Transcribe(t.Context(), audio); e != nil || stub.seen("/transcribe")[2].header.Get("X-Speech-Clips") != "" {
		t.Fatal("a request without clips changed", e)
	}
}

// The line and the client together: a speech service behind a real request.
func TestMinutesPackThroughTheService(t *testing.T) {
	f, _, id := packFixture(t)
	stub := newSpeechStub(t)
	stub.transcribe = speechAnswer(200, `{"language":"en","text":"one two","startMs":0,"endMs":3000,"clips":[{"text":"one","startMs":0,"endMs":1000},{"text":"two","startMs":0,"endMs":1000}]}`)
	engine := speechEngine(t, stub.server.URL, "")
	speechWait(t, "ready", engine.Ready)
	f.s.opts.CaptionEngine = engine
	now := time.Now().UTC()
	f.wait(id, now, spoken{f.member, 2001, 100, 1}, spoken{f.member, 2002, 95, 1})
	f.turn(now)
	if got := f.texts(id); !slices.Equal(got, []string{"one", "two"}) || len(stub.seen("/transcribe")) != 1 || !strings.Contains(stub.seen("/transcribe")[0].header.Get("X-Speech-Clips"), "0-16000,32000-48000") {
		t.Fatalf("stored %v in %d requests", got, len(stub.seen("/transcribe")))
	}
}

// oneWorker is a speech service with one slow worker: a second request at the
// same time is refused, as the real service does after its own waiting limit.
type oneWorker struct {
	*packTestEngine
	tells   bool // the service says how many workers it has
	taken   sync.Mutex
	refused atomic.Int32
	heard   []string
}

func (e *oneWorker) Workers() int {
	if e.tells {
		return 1
	}
	return 0
}

func (e *oneWorker) work(ctx context.Context, audio CaptionAudio, clips []CaptionClip) ([]CaptionText, error) {
	if !e.taken.TryLock() {
		e.refused.Add(1)
		return nil, fmt.Errorf("%w (%w): busy", errSpeechBusy, errSpeechCrowded)
	}
	defer e.taken.Unlock()
	time.Sleep(60 * time.Millisecond)
	texts, e2 := e.packTestEngine.TranscribeClips(ctx, audio, clips)
	for _, text := range texts {
		e.heard = append(e.heard, text.Text)
	}
	return texts, e2
}

func (e *oneWorker) Transcribe(ctx context.Context, audio CaptionAudio) (CaptionText, error) {
	texts, e2 := e.work(ctx, audio, []CaptionClip{{0, len(audio.PCM)}})
	if e2 != nil {
		return CaptionText{}, e2
	}
	return texts[0], nil
}

func (e *oneWorker) TranscribeClips(ctx context.Context, audio CaptionAudio, clips []CaptionClip) ([]CaptionText, error) {
	return e.work(ctx, audio, clips)
}

// With one slow worker behind two engine runs every sentence is stored in
// order and heard once. The service says that it has one, or the line learns
// it from the first refusal, which is no try of a sentence.
func TestMinutesWithOneSlowWorker(t *testing.T) {
	for _, tells := range []bool{true, false} {
		t.Run(fmt.Sprintf("tells %v", tells), func(t *testing.T) {
			f, engine, id := packFixture(t)
			slow := &oneWorker{packTestEngine: engine, tells: tells}
			f.s.opts.CaptionEngine = slow
			now := time.Now().UTC()
			people, want := []string{f.member, f.owner}, []string{}
			for i := range 24 {
				f.wait(id, now, spoken{people[i%2], int16(1001 + i), 200 - float64(i), 6})
				want = append(want, fmt.Sprintf("words %d", 1001+i))
			}
			line := f.s.captions.line
			eventually(t, "every sentence", func() bool {
				f.step(f.s.captions, time.Now().UTC())
				for _, m := range line.current().oldest(id, -1) {
					if m.Tries != 0 {
						t.Fatalf("a busy service counts as a try: %+v", m)
					}
				}
				return f.minutes().Pending == 0
			})
			if got := f.texts(id); !slices.Equal(got, want) || f.minutes().Gaps != 0 {
				t.Fatalf("stored %v", got)
			}
			slices.Sort(slow.heard)
			if !slices.Equal(slow.heard, want) {
				t.Fatalf("heard %v", slow.heard)
			}
			if n := slow.refused.Load(); tells && n != 0 || n > 1 {
				t.Fatalf("%d refused requests", n)
			}
		})
	}
}

// Live captions count too: with one worker two of them take turns.
func TestCaptionsTakeTurnsWithOneWorker(t *testing.T) {
	f := newMinutesFixture(t)
	slow := &oneWorker{packTestEngine: &packTestEngine{minutesTestEngine: f.engine, silent: -1}, tells: true}
	f.s.opts.CaptionEngine = slow
	c := f.s.captions
	if cap(c.slots) < 2 || !c.slotForCaptions(t.Context()) || c.slotForMinutes() {
		t.Fatal("a second run for one worker")
	}
	over, cancel := context.WithTimeout(t.Context(), 3*captionSlotLook)
	defer cancel()
	if c.slotForCaptions(over) {
		t.Fatal("a second live caption for one worker")
	}
	<-c.slots
	if !c.slotForMinutes() {
		t.Fatal("the free run was not given")
	}
	<-c.slots
}
