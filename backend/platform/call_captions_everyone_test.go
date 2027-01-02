package platform

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// newEveryoneFixture: captions as the owner wants them since 2027-01-02.
// Nobody is asked, everybody in the call is written down and told so.
func newEveryoneFixture(t *testing.T) *captionFixture {
	f := newCaptionFixture(t)
	f.s.opts.CaptionAsk = false
	return f
}

func TestCaptionsWriteDownEverybodyWithoutAQuestion(t *testing.T) {
	f := newEveryoneFixture(t)
	id := f.startCaptions()
	// Before the first look of the runtime nobody reads a question either.
	status := f.status(f.memberC)
	if status["everyone"] != true || status["session"].(map[string]any)["myConsent"] != "granted" {
		t.Fatalf("status %v", status)
	}
	f.tick()
	f.say(f.owner, 1000)
	f.waitSegments(id, 1)
	f.say(f.member, 2000)
	rows := f.waitSegments(id, 2)
	if rows[0].SpeakerID != f.owner || rows[0].Text != "words 1000" || rows[1].SpeakerID != f.member || rows[1].Text != "words 2000" || rows[1].ConsentState != "granted" {
		t.Fatalf("segments %+v", rows)
	}
	// The peer was not in the call: nothing was decided about that person.
	var consents []ConnectCaptionConsent
	f.s.db.Order("user_id").Find(&consents, "session_id=?", id)
	users := []string{}
	for _, c := range consents {
		if c.Decision != "granted" || c.Source != "requester" || c.CapturedAt == nil {
			t.Fatalf("consent %+v", c)
		}
		users = append(users, c.UserID)
	}
	want := []string{f.owner, f.member}
	slices.Sort(want)
	if !slices.Equal(users, want) {
		t.Fatalf("decided on %v, want %v", users, want)
	}
	f.tick()
	if n := len(connectAudits(t, f.s, f.cid, "connect_call_captions_consent")); n != 2 {
		t.Fatalf("%d audit rows", n)
	}
	// Everybody in the room is told, also people with an older app.
	var notice Message
	if e := f.s.db.First(&notice, "id=?", f.session(id).NoticeMessageID).Error; e != nil || !strings.Contains(notice.Body, "What everyone says is written down.") {
		t.Fatalf("notice %q %v", notice.Body, e)
	}
	// Who was written down may read it.
	f.stopCaptions(id)
	if st, b := f.transcript(id, f.memberC); st != 200 || len(asList(b["segments"])) != 2 {
		t.Fatalf("member reads %d %v", st, b)
	}
}

func TestOnlyTheHostTurnsCaptionsForEverybodyOff(t *testing.T) {
	f := newEveryoneFixture(t)
	id := f.startCaptions()
	f.tick()
	if st, b := f.decide(f.memberC, id, "declined"); st != 409 || errorCode(b) != "captions_for_everyone" {
		t.Fatalf("declined: %d %v", st, b)
	}
	// An older app may still send a yes.
	if st, b := f.decide(f.memberC, id, "granted"); st != 200 || b["session"].(map[string]any)["myConsent"] != "granted" {
		t.Fatalf("granted: %d %v", st, b)
	}
	f.say(f.member, 2000)
	if rows := f.waitSegments(id, 1); rows[0].SpeakerID != f.member {
		t.Fatalf("segments %+v", rows)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/captions/stop", map[string]any{"sessionId": id}, f.memberC); st != 403 {
		t.Fatalf("member stops: %d", st)
	}
	f.stopCaptions(id)
}

// A person who said no while people were still asked stays out, also when the
// server changes in the middle of their call.
func TestAnEarlierNoStaysWhenTheRuleChanges(t *testing.T) {
	f := newCaptionFixture(t)
	id := f.startCaptions()
	if st, _ := f.decide(f.memberC, id, "declined"); st != 200 {
		t.Fatal(st)
	}
	f.s.opts.CaptionAsk = false
	f.tick()
	f.say(f.owner, 1000)
	f.waitSegments(id, 1)
	f.tick()
	if opens := f.audio.opens(); !slices.Equal(opens, []string{f.identity(f.owner)}) {
		t.Fatalf("captured someone who refused: %v", opens)
	}
}

// packCaptionEngine hears several utterances at once, like the speech service.
// While held is locked it does not answer.
type packCaptionEngine struct {
	*fakeCaptionEngine
	held  sync.Mutex
	packs []int // how many utterances each run held
}

func (e *packCaptionEngine) Transcribe(ctx context.Context, audio CaptionAudio) (CaptionText, error) {
	texts, err := e.TranscribeClips(ctx, audio, []CaptionClip{{End: len(audio.PCM)}})
	if err != nil {
		return CaptionText{}, err
	}
	return texts[0], nil
}

func (e *packCaptionEngine) TranscribeClips(ctx context.Context, audio CaptionAudio, clips []CaptionClip) ([]CaptionText, error) {
	e.held.Lock()
	defer e.held.Unlock()
	if lengthOf(len(audio.PCM)) > captionPackLimit {
		return nil, errors.New("too long")
	}
	e.packs = append(e.packs, len(clips))
	texts := []CaptionText{}
	for _, clip := range clips {
		text, err := e.fakeCaptionEngine.Transcribe(ctx, CaptionAudio{PCM: audio.PCM[clip.Start:clip.End], Language: audio.Language})
		if err != nil {
			return nil, err
		}
		texts = append(texts, text)
	}
	return texts, nil
}

// People who speak faster than the model works lose nothing: what one person
// said meanwhile goes to the model together, in order and never mixed with the
// words of another person.
func TestCaptionsOfFastSpeakersGoTogether(t *testing.T) {
	f := newEveryoneFixture(t)
	engine := &packCaptionEngine{fakeCaptionEngine: f.engine}
	f.s.opts.CaptionEngine = engine
	id := f.startCaptions()
	f.tick()
	engine.held.Lock()
	// Both workers are busy with one sentence each.
	f.say(f.owner, 1000)
	f.say(f.member, 2000)
	eventually(t, "busy workers", func() bool { return len(f.s.captions.queue) == 0 })
	time.Sleep(50 * time.Millisecond)
	for i := int16(1); i <= 6; i++ {
		f.say(f.owner, 1000+i)
		f.say(f.member, 2000+i)
	}
	eventually(t, "a full line", func() bool { return len(f.s.captions.queue) == 12 })
	engine.held.Unlock()
	rows := f.waitSegments(id, 14)
	said := map[string][]string{}
	for _, row := range rows {
		said[row.SpeakerID] = append(said[row.SpeakerID], row.Text)
	}
	for user, first := range map[string]int{f.owner: 1000, f.member: 2000} {
		want := []string{}
		for i := range 7 {
			want = append(want, fmt.Sprintf("words %d", first+i))
		}
		if !slices.Equal(said[user], want) {
			t.Errorf("%v, want %v", said[user], want)
		}
	}
	if f.session(id).Gaps != 0 || !slices.Equal(engine.packs, []int{1, 1, 6, 6}) {
		t.Errorf("gaps %d, runs of the model %v", f.session(id).Gaps, engine.packs)
	}
}

// languageCaptionEngine notes the language that it was told for each sentence
// and hears its own list of languages, one after the other.
type languageCaptionEngine struct {
	*fakeCaptionEngine
	hears  []string
	mu     sync.Mutex
	before []string
}

func (e *languageCaptionEngine) Transcribe(ctx context.Context, audio CaptionAudio) (CaptionText, error) {
	text, err := e.fakeCaptionEngine.Transcribe(ctx, audio)
	e.mu.Lock()
	defer e.mu.Unlock()
	text.Language = e.hears[min(len(e.before), len(e.hears)-1)]
	e.before = append(e.before, audio.Before)
	return text, err
}

// A short sentence says little about its language, so the engine is told what
// this person spoke just before. Another person's language is not mixed in.
func TestCaptionsTellTheEngineTheLanguageBefore(t *testing.T) {
	f := newEveryoneFixture(t)
	engine := &languageCaptionEngine{fakeCaptionEngine: f.engine, hears: []string{"mr", "en", "hi"}}
	f.s.opts.CaptionEngine = engine
	id := f.startCaptions()
	f.tick()
	for i, user := range []string{f.owner, f.member, f.owner, f.member, f.owner} {
		f.say(user, int16(1000+i))
		f.waitSegments(id, i+1)
	}
	engine.mu.Lock()
	defer engine.mu.Unlock()
	if want := []string{"", "", "mr", "en", "hi"}; !slices.Equal(engine.before, want) {
		t.Fatalf("told %q, want %q", engine.before, want)
	}
}
