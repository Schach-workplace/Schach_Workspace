package platform

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"gorm.io/gorm"
)

// nextMeeting is another meeting of the room, whose host is not in the call.
func (f *minutesFixture) nextMeeting(take bool) (ConnectMeeting, ConnectMeetingOccurrence) {
	f.t.Helper()
	now := time.Now().UTC()
	m := ConnectMeeting{ID: newID("mtg"), CompanyID: f.cid, ConversationID: f.room, OrganizerID: f.peer, RetryKey: "next", RequestHash: payloadHash("next"), Title: "Next", Kind: "one_time", TimeZone: "UTC", LocalStart: "2027-01-02T11:00", DurationMinutes: 30, State: "scheduled", Version: 1, TakeMinutes: take, CreatedAt: nowString(), UpdatedAt: nowString()}
	if e := createMeetingRow(f.s.db, &m); e != nil {
		f.t.Fatal(e)
	}
	o := ConnectMeetingOccurrence{ID: newID("occ"), CompanyID: f.cid, MeetingID: m.ID, ConversationID: f.room, RecurrenceLocal: "2027-01-02T11:00", TimeZone: "UTC", LocalStart: "2027-01-02T11:00", StartAt: now, EndAt: now.Add(time.Hour), Resolution: "exact", State: "scheduled", Version: 1}
	if e := f.s.db.Create(&o).Error; e != nil {
		f.t.Fatal(e)
	}
	return m, o
}

// moveTo gives the running call to another meeting, as its start does.
func (f *minutesFixture) moveTo(m ConnectMeeting, o ConnectMeetingOccurrence) {
	f.t.Helper()
	if e := f.s.db.Transaction(func(tx *gorm.DB) error {
		if e := tx.Model(&ConnectMeetingOccurrence{}).Where("id=?", o.ID).Update("call_id", f.call).Error; e != nil {
			return e
		}
		return bindMeetingLobbyCall(tx, m, o, f.call, time.Now().UTC())
	}); e != nil {
		f.t.Fatal(e)
	}
}

func (f *minutesFixture) minutesOf(occurrence string) ConnectCaptionSession {
	f.t.Helper()
	row, e := minutesSession(f.s.db, f.cid, f.call, occurrence, false)
	if e != nil {
		f.t.Fatal(e)
	}
	return row
}

// The host moves the running call to the next meeting: each of the two has
// minutes of its own, with its own readers.
func TestMinutesOfTwoMeetingsInOneCall(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	f.hear(f.member, 2000)
	m, o := f.nextMeeting(true)
	f.moveTo(m, o)
	first := f.minutes()
	if first.ID != id || first.State != captionEnded || first.Reason != minutesReasonMoved || first.EndedAt == nil {
		t.Fatalf("the first meeting goes on: %+v", first)
	}
	f.released()
	f.written(id)
	f.look()
	f.look()
	second := f.minutesOf(o.ID)
	if second.ID == "" || second.ID == id || second.State != captionActive || second.OccurrenceID != o.ID || second.RequestedBy != f.peer || second.NoticeMessageID == "" || second.NoticeMessageID == first.NoticeMessageID {
		t.Fatalf("minutes of the next meeting %+v", second)
	}
	f.set(second.ID, map[string]any{"started_at": time.Now().UTC().Add(-time.Second)})
	f.say(f.owner, 1000)
	eventually(t, "the sentence of the next meeting", func() bool {
		f.turn(time.Now().UTC())
		return len(f.texts(second.ID)) == 1
	})
	if !slices.Equal(f.texts(id), []string{"words 2000"}) || !slices.Equal(f.texts(second.ID), []string{"words 1000"}) {
		t.Fatalf("texts %v and %v", f.texts(id), f.texts(second.ID))
	}
	// Without a question for one of them the answer is about the meeting that
	// runs now.
	view := func(c *http.Cookie, occurrence string) map[string]any {
		t.Helper()
		b := financeOK(t, f.s, "GET", f.root+"?occurrence="+occurrence, nil, c)
		checkMinutesFields(t, b)
		return b
	}
	if b := f.view(f.ownerC); b["state"] != minutesListening || b["canControl"] != false {
		t.Fatalf("now %v", b)
	}
	if b := view(f.peerC, o.ID); b["state"] != minutesListening || b["canControl"] != true {
		t.Fatalf("the host of the next meeting %v", b)
	}
	if b := view(f.memberC, f.occurrence); b["state"] != minutesWriting || b["transcriptId"] != id {
		t.Fatalf("the first meeting for somebody of it %v", b)
	}
	// The host of the next meeting was not in the first one.
	if b := view(f.peerC, f.occurrence); b["transcriptId"] != "" || b["canControl"] != false {
		t.Fatalf("the first meeting for the host of the next one %v", b)
	}
	readers, _, e := transcriptStore{}.Participants(f.s.db, f.cid, id)
	if e != nil || slices.Contains(readers, f.peer) || !slices.Contains(readers, f.owner) || !slices.Contains(readers, f.member) {
		t.Fatalf("readers of the first meeting %v %v", readers, e)
	}
	for _, occurrence := range []string{"occ_missing", m.ID} {
		if st, _, _ := req(t, f.s, "GET", f.root+"?occurrence="+occurrence, nil, f.ownerC); st != 404 {
			t.Fatalf("occurrence %q: %d", occurrence, st)
		}
	}
	// The first meeting is over, so its summary does not wait for the call.
	if ok, e := minutesFinished(f.s.db, f.minutes()); e != nil || !ok {
		t.Fatalf("the first meeting is not finished: %v", e)
	}
	if ok, e := minutesFinished(f.s.db, f.minutesOf(o.ID)); e != nil || ok {
		t.Fatalf("the running meeting is finished: %v", e)
	}
	f.s.opts.Transcripts = transcriptStore{}
	if worked, e := f.s.RunMinutesSummary(t.Context()); e != nil || !worked || f.minutes().MinutesState != summaryDone {
		t.Fatalf("summary while the call runs: %v %v %q", worked, e, f.minutes().MinutesState)
	}
	// Stop and start for the first meeting change nothing any more.
	if b := financeOK(t, f.s, "POST", f.root+"/stop?occurrence="+f.occurrence, nil, f.ownerC); b["state"] != minutesDone {
		t.Fatalf("stop %v", b)
	}
	if st, _, _ := req(t, f.s, "POST", f.root+"/start?occurrence="+f.occurrence, nil, f.ownerC); st < 400 || f.minutes().State != captionEnded {
		t.Fatalf("start of a meeting that is over: %d", st)
	}
	financeOK(t, f.s, "POST", f.root+"/stop?occurrence="+o.ID, nil, f.peerC)
	if row := f.minutesOf(o.ID); row.State != captionEnded || row.Reason != minutesReasonStopped {
		t.Fatalf("stop by the host of the next meeting %+v", row)
	}
}

// The switch of the next meeting counts for the next meeting, and minutes that
// the host stopped before the move are finished too.
func TestMinutesNextMeetingWithoutMinutes(t *testing.T) {
	f := newMinutesFixture(t)
	f.running()
	financeOK(t, f.s, "POST", f.root+"/stop", nil, f.ownerC)
	f.released()
	if ok, e := minutesFinished(f.s.db, f.minutes()); e != nil || ok {
		t.Fatalf("finished while the meeting runs: %v", e)
	}
	m, o := f.nextMeeting(false)
	f.moveTo(m, o)
	f.look()
	f.look()
	if row := f.minutesOf(o.ID); row.ID != "" {
		t.Fatalf("minutes although the next meeting has them off: %+v", row)
	}
	if b := f.view(f.ownerC); b["state"] != minutesOff || b["reason"] != minutesWhyMeeting {
		t.Fatalf("the next meeting %v", b)
	}
	if ok, e := minutesFinished(f.s.db, f.minutes()); e != nil || !ok || f.minutes().Reason != minutesReasonStopped {
		t.Fatalf("not finished after the move: %v %+v", e, f.minutes())
	}
}

// --- old sound -------------------------------------------------------------

// Old sound is deleted although minutes and captions are switched off.
func TestMinutesSweepWhenSwitchedOff(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	f.wait(id, time.Now().UTC(), spoken{f.member, 2001, 30, 1})
	f.endCall()
	f.released()
	f.s.captions.line.close()
	// The next start of the server, with both switches off.
	for name, value := range map[string]string{"MINUTES_ENABLED": "false", "CAPTIONS_ENABLED": "false", "MINUTES_SPOOL_ROOT": f.spoolRoot, "MINUTES_SPOOL_MAX_BYTES": "", "INTELLIGENCE_SCRATCH_ROOT": ""} {
		t.Setenv(name, value)
	}
	options := Options{}
	if e := configureCaptions(&options); e != nil || options.MinutesEnabled || options.CaptionEngine != nil || options.MinutesSpoolRoot != f.spoolRoot {
		t.Fatalf("%q %v", options.MinutesSpoolRoot, e)
	}
	f.s.opts.MinutesEnabled, f.s.opts.CaptionEngine, f.s.opts.CaptionAudio, f.s.opts.MinutesSpoolRoot = false, nil, nil, options.MinutesSpoolRoot
	f.s.captions = newCaptionRuntime(f.s)
	now := time.Now().UTC()
	f.step(f.s.captions, now.Add(time.Minute))
	if f.files() != 1 {
		t.Fatal("deleted too early")
	}
	f.step(f.s.captions, now.Add(minutesKept+time.Minute))
	if row := f.minutes(); f.files() != 0 || row.Pending != 0 || row.Gaps != 1 {
		t.Fatalf("%d files, %+v", f.files(), row)
	}
	// A server that never had minutes gets no folder, and a wrong setting does
	// not stop it.
	for _, root := range []string{filepath.Join(t.TempDir(), "never"), "relative", ""} {
		t.Setenv("MINUTES_SPOOL_ROOT", root)
		options = Options{}
		if e := configureCaptions(&options); e != nil || options.MinutesSpoolRoot != "" {
			t.Fatalf("%q: %q %v", root, options.MinutesSpoolRoot, e)
		}
		if _, e := os.Stat(root); root != "" && e == nil {
			t.Fatal("a folder was made")
		}
	}
}

// Old sound is deleted although the database does not answer; it is counted
// when the database is back.
func TestMinutesSweepWithoutTheDatabase(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	f.wait(id, time.Now().UTC(), spoken{f.member, 2001, 30, 1}, spoken{f.member, 2002, 20, 1})
	f.endCall()
	f.released()
	away := atomic.Bool{}
	fail := func(tx *gorm.DB) {
		if away.Load() {
			_ = tx.AddError(errors.New("database away"))
		}
	}
	if e := errors.Join(f.s.db.Callback().Query().Before("gorm:query").Register("minutes:away", fail), f.s.db.Callback().Update().Before("gorm:update").Register("minutes:away", fail)); e != nil {
		t.Fatal(e)
	}
	late := time.Now().UTC().Add(minutesKept + time.Minute)
	away.Store(true)
	for _, at := range []time.Time{late, late.Add(time.Minute)} {
		if e := f.s.captions.line.step(t.Context(), context.Background(), at); e == nil {
			t.Fatal("the database answered")
		}
	}
	if f.files() != 0 {
		t.Fatalf("%d files stay without the database", f.files())
	}
	away.Store(false)
	f.step(f.s.captions, late.Add(2*time.Minute))
	if row := f.minutes(); row.Pending != 0 || row.Gaps != 2 {
		t.Fatalf("not counted afterwards: %+v", row)
	}
	f.step(f.s.captions, late.Add(4*time.Minute))
	if row := f.minutes(); row.Gaps != 2 {
		t.Fatalf("counted twice: %+v", row)
	}
}

// --- nobody is heard -------------------------------------------------------

// brokenAudio refuses every line while down is set, and finds no microphone
// while noMic is set.
type brokenAudio struct {
	*fakeCaptionAudio
	down, noMic atomic.Bool
}

func (a *brokenAudio) Open(ctx context.Context, request CaptionAudioRequest) (CaptionAudioStream, error) {
	if a.noMic.Load() {
		return nil, errCaptionNoTrack
	}
	if a.down.Load() {
		return nil, errors.New("egress refused")
	}
	return a.fakeCaptionAudio.Open(ctx, request)
}

// age makes the run of the minutes and its broken lines older, and says how
// many lines are broken.
func (f *minutesFixture) age(by time.Duration) (broken int) {
	f.t.Helper()
	id := f.minutes().ID
	c := f.s.captions
	c.mu.Lock()
	defer c.mu.Unlock()
	run := c.runs[id]
	if run == nil {
		f.t.Fatal("no run")
	}
	run.claimed = run.claimed.Add(-by)
	for user, ear := range run.ears {
		if !ear.broken.IsZero() {
			broken++
			run.ears[user] = captionEar{broken: ear.broken.Add(-by)}
		}
	}
	return broken
}

// reopen lets the next tick open the lines that ended.
func (f *minutesFixture) reopen() {
	f.t.Helper()
	id := f.minutes().ID
	c := f.s.captions
	c.mu.Lock()
	for _, sp := range c.runs[id].speakers {
		if !sp.endedAt.IsZero() {
			sp.endedAt = time.Now().UTC().Add(-captionReopenDelay)
		}
	}
	c.mu.Unlock()
	f.tick()
}

// Minutes that hear nobody say so, and they recover.
func TestMinutesSayThatNobodyIsHeard(t *testing.T) {
	f := newMinutesFixture(t)
	audio := &brokenAudio{fakeCaptionAudio: f.audio}
	audio.down.Store(true)
	f.s.opts.CaptionAudio = audio
	f.running()
	eventually(t, "two broken lines", func() bool { return f.age(0) == 2 })
	f.tick()
	if b := f.view(f.ownerC); b["state"] != minutesListening {
		t.Fatalf("given up after a moment: %v", b)
	}
	f.age(minutesDeaf)
	f.tick()
	if b := f.view(f.ownerC); !f.minutes().Unheard || b["state"] != minutesUnavailable {
		t.Fatalf("nobody is heard: %v %+v", b, f.minutes())
	}
	// The provider works again.
	audio.down.Store(false)
	time.Sleep(20 * time.Millisecond)
	f.reopen()
	f.hear(f.member, 2000)
	f.tick()
	if b := f.view(f.ownerC); f.minutes().Unheard || b["state"] != minutesListening || b["gaps"] != float64(1) {
		t.Fatalf("heard again: %v %+v", b, f.minutes())
	}
}

// A meeting of which nothing was heard did not simply stay silent.
func TestMinutesFailWhenNobodyWasHeard(t *testing.T) {
	f := newMinutesFixture(t)
	audio := &brokenAudio{fakeCaptionAudio: f.audio}
	audio.down.Store(true)
	f.s.opts.CaptionAudio = audio
	f.running()
	eventually(t, "two broken lines", func() bool { return f.age(0) == 2 })
	f.age(minutesDeaf)
	f.tick()
	f.endCall()
	f.released()
	if b := f.view(f.ownerC); b["state"] != minutesFailed || b["reason"] != minutesWhySpeech {
		t.Fatalf("after the meeting %v", b)
	}
}

// People without a microphone are not broken lines.
func TestMinutesWithoutMicrophones(t *testing.T) {
	f := newMinutesFixture(t)
	audio := &brokenAudio{fakeCaptionAudio: f.audio}
	audio.noMic.Store(true)
	f.s.opts.CaptionAudio = audio
	f.running()
	time.Sleep(20 * time.Millisecond)
	f.age(time.Hour)
	f.tick()
	f.endCall()
	f.released()
	if b := f.view(f.ownerC); b["state"] != minutesNone || b["reason"] != minutesWhySilence {
		t.Fatalf("a silent meeting %v", b)
	}
}

// No process takes the meeting, because 16 others are heard or none is set up
// for it. When one takes it, it counts as heard again.
func TestMinutesThatNoProcessTakes(t *testing.T) {
	f := newMinutesFixture(t)
	id := f.running()
	c := f.s.captions
	c.mu.Lock()
	run := c.runs[id]
	c.mu.Unlock()
	run.cancel()
	run.pending.Wait()
	c.release(run)
	c.mu.Lock()
	for i := range minutesMaxSessions {
		other := ConnectCaptionSession{ID: fmt.Sprint("other", i), Purpose: captionPurposeMinutes}
		c.runs[other.ID] = &captionRun{session: other, ears: map[string]captionEar{}, cancel: func() {}}
	}
	c.mu.Unlock()
	now := time.Now().UTC()
	f.set(id, map[string]any{"updated_at": now.Add(-captionUnclaimedLimit / 2)})
	if e := c.reconcile(t.Context(), now); e != nil || f.minutes().Unheard {
		t.Fatalf("too early: %v", e)
	}
	f.set(id, map[string]any{"updated_at": now.Add(-captionUnclaimedLimit - time.Second)})
	for range 2 {
		if e := errors.Join(c.reconcile(t.Context(), now), c.claim(t.Context(), now, captionPurposeMinutes)); e != nil {
			t.Fatal(e)
		}
	}
	if row := f.minutes(); !row.Unheard || row.Gaps != 1 || f.view(f.ownerC)["state"] != minutesUnavailable {
		t.Fatalf("nobody takes it: %+v", row)
	}
	c.mu.Lock()
	clear(c.runs)
	c.mu.Unlock()
	f.look()
	f.hear(f.member, 2000)
	f.tick()
	if row := f.minutes(); row.Unheard || f.view(f.ownerC)["state"] != minutesListening {
		t.Fatalf("taken again: %+v", row)
	}
}

// --- lines that break ------------------------------------------------------

// A line that breaks while the person is still there is opened again at once,
// and the log says why. What was lost meanwhile counts as a gap.
func TestCaptionLineIsOpenedAgainAtOnce(t *testing.T) {
	f := newMinutesFixture(t)
	logs := speechLogs(t)
	f.running()
	identity := f.identity(f.member)
	mine := func() (n int) {
		for _, opened := range f.audio.opens() {
			if opened == identity {
				n++
			}
		}
		return n
	}
	f.hear(f.member, 2000)
	before := mine()
	close(f.audio.stream(identity).chunks)
	eventually(t, "a new line without a tick", func() bool { return mine() == before+1 })
	if out := logs.String(); !strings.Contains(out, "caption audio line broke") || !strings.Contains(out, "error_class=closed") || strings.Contains(out, f.member) || strings.Contains(out, identity) {
		t.Fatalf("log:\n%s", out)
	}
	// It was away for a moment only.
	f.hear(f.member, 2001)
	if row := f.minutes(); row.Gaps != 0 {
		t.Fatalf("a moment counts as a gap: %+v", row)
	}
	// A line that breaks again at once is not opened in a loop.
	before = mine()
	close(f.audio.stream(identity).chunks)
	eventually(t, "the end of the line", func() bool { return f.audio.stream(identity) == nil })
	time.Sleep(50 * time.Millisecond)
	if mine() != before {
		t.Fatal("opened in a loop")
	}
	if f.age(minutesAway) != 1 {
		t.Fatal("the line does not count as broken")
	}
	f.reopen()
	f.hear(f.member, 2002)
	eventually(t, "the gap", func() bool { return f.minutes().Gaps == 1 })
}

// Our own end of a line is no fault, and the reason of every other end is a
// short class.
func TestLiveKitCaptionLineSaysWhyItBroke(t *testing.T) {
	s, _ := testServer(t)
	livekit := httptest.NewServer(&captionLiveKit{})
	defer livekit.Close()
	app := httptest.NewServer(s)
	defer app.Close()
	source := newLiveKitCaptionAudio(Options{LiveKitURL: livekit.URL, LiveKitAPIKey: testLiveKitKey, LiveKitAPISecret: testLiveKitSecret}, "ws"+strings.TrimPrefix(app.URL, "http"), 48000, 2)
	s.opts.CaptionAudio = source
	line := func() (*liveKitCaptionStream, *websocket.Conn) {
		t.Helper()
		opened, e := source.Open(t.Context(), CaptionAudioRequest{Room: "room", Identity: "speaker"})
		if e != nil {
			t.Fatal(e)
		}
		stream := opened.(*liveKitCaptionStream)
		ws, _, e := websocket.Dial(t.Context(), source.base+captionAudioPath+stream.token, nil)
		if e != nil {
			t.Fatal(e)
		}
		t.Cleanup(func() { _ = ws.CloseNow() })
		return stream, ws
	}
	for want, end := range map[string]func(*websocket.Conn){
		"closed":          func(ws *websocket.Conn) { _ = ws.Close(websocket.StatusNormalClosure, "secret words") },
		"closed_1011":     func(ws *websocket.Conn) { _ = ws.Close(websocket.StatusInternalError, "secret words") },
		"connection_lost": func(ws *websocket.Conn) { _ = ws.CloseNow() },
	} {
		stream, ws := line()
		end(ws)
		for range stream.Chunks() {
		}
		if got := captionFaultOf(stream); got != want {
			t.Errorf("fault %q, want %q", got, want)
		}
		stream.Close()
	}
	stream, _ := line()
	stream.Close()
	for range stream.Chunks() {
	}
	if got := stream.Fault(); got != "" {
		t.Fatalf("our own end is the fault %q", got)
	}
}

// The people of a session are looked up once for all of them, and somebody who
// leaves meanwhile does not spoil the answer for the others.
func TestLiveKitListsTheRoomOnce(t *testing.T) {
	var asked atomic.Int32
	release := make(chan struct{})
	livekit := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/ListParticipants") {
			w.WriteHeader(500)
			return
		}
		asked.Add(1)
		<-release
		_ = json.NewEncoder(w).Encode(map[string]any{"participants": []map[string]any{{"identity": "p7", "tracks": []map[string]any{{"sid": "TR_7", "source": "MICROPHONE"}}}}})
	}))
	defer livekit.Close()
	source := newLiveKitCaptionAudio(Options{LiveKitURL: livekit.URL, LiveKitAPIKey: testLiveKitKey, LiveKitAPISecret: testLiveKitSecret}, "ws://app", 48000, 2)
	leaving, leave := context.WithCancel(t.Context())
	var first sync.WaitGroup
	first.Go(func() {
		if _, e := source.microphoneTrack(leaving, "room", "p0"); !errors.Is(e, context.Canceled) {
			t.Errorf("who left: %v", e)
		}
	})
	eventually(t, "the question", func() bool { return asked.Load() == 1 })
	leave()
	first.Wait()
	var people sync.WaitGroup
	for i := range 40 {
		people.Go(func() {
			track, e := source.microphoneTrack(t.Context(), "room", fmt.Sprint("p", i))
			if e != nil || (track == "TR_7") != (i == 7) {
				t.Errorf("p%d: %q %v", i, track, e)
			}
		})
	}
	time.Sleep(50 * time.Millisecond)
	close(release)
	people.Wait()
	if n := asked.Load(); n != 1 {
		t.Fatalf("%d questions for one room", n)
	}
	// The next look asks again, and another room has its own answer.
	source.mu.Lock()
	source.rooms["room"].asked = time.Now().Add(-2 * captionRoomLook)
	source.mu.Unlock()
	for _, room := range []string{"room", "other"} {
		if _, e := source.microphoneTrack(t.Context(), room, "p7"); e != nil {
			t.Fatal(e)
		}
	}
	if n := asked.Load(); n != 3 {
		t.Fatalf("%d questions", n)
	}
}

// For minutes, sound that comes late in a burst stays one sentence.
func TestMinutesAllowLateSound(t *testing.T) {
	at := time.Date(2027, 1, 2, 9, 0, 0, 0, time.UTC)
	for _, c := range []struct {
		skip, late time.Duration
		want       int
	}{{0, 900 * time.Millisecond, 0}, {0, 1100 * time.Millisecond, 1}, {minutesSkip, 1100 * time.Millisecond, 0}, {minutesSkip, 1300 * time.Millisecond, 1}} {
		g := &captionSegmenter{skip: c.skip}
		g.push(CaptionChunk{At: at, PCM: tone(1000, time.Second)})
		if out := g.push(CaptionChunk{At: at.Add(time.Second + c.late), PCM: tone(1000, time.Second)}); len(out) != c.want {
			t.Errorf("%v late with %v: %d sentences closed", c.late, c.skip, len(out))
		}
		g.discard()
		if g.skip != c.skip {
			t.Error("the segmenter forgot its limit")
		}
	}
	// And as capture uses it: two halves that come 900 ms apart.
	f := newMinutesFixture(t)
	id := f.running()
	identity := f.identity(f.member)
	eventually(t, "stream", func() bool { return f.audio.stream(identity) != nil })
	stream := f.audio.stream(identity)
	stream.chunks <- heardNow(tone(2000, 500*time.Millisecond))
	time.Sleep(900 * time.Millisecond)
	stream.chunks <- CaptionChunk{At: time.Now().UTC(), PCM: append(tone(2000, 500*time.Millisecond), make([]int16, samplesOf(captionSilence+100*time.Millisecond))...)}
	eventually(t, "the sentence", func() bool { return f.minutes().Pending > 0 })
	time.Sleep(50 * time.Millisecond)
	waiting := f.s.captions.line.current().oldest(id, -1)
	if len(waiting) != 1 || waiting[0].length() < time.Second {
		t.Fatalf("%d sentences, the first of %v", len(waiting), waiting[0].length())
	}
}

// The line in the room at the start of minutes alerts nobody: who is in the
// meeting sees the sign, and the others have nothing to do.
func TestMinutesNoticeSendsNoAlert(t *testing.T) {
	f := newMinutesFixture(t)
	push := &matrixPush{}
	f.s.opts.PushSender = push
	devices := []string{pushDevice(t, f.s, f.memberC, "member"), pushDevice(t, f.s, f.peerC, "peer")}
	f.running()
	if f.minutes().NoticeMessageID == "" {
		t.Fatal("no notice")
	}
	if _, e := f.s.RunCommunicationOutbox(t.Context(), 1000); e != nil {
		t.Fatal(e)
	}
	if _, e := f.s.RunCommunicationPush(t.Context(), time.Now().UTC()); e != nil {
		t.Fatal(e)
	}
	for _, device := range devices {
		for _, hint := range push.hints(device) {
			if strings.HasPrefix(hint.alertKind, "message") {
				t.Fatalf("the notice alerted %+v", hint)
			}
		}
	}
	var silent int64
	f.s.db.Table("communication_pushes p").Joins("JOIN communication_events ev ON ev.id=p.event_id").Where("ev.message_id=? AND p.done=? AND p.outcome=?", f.minutes().NoticeMessageID, true, pushOutcomePolicy).Count(&silent)
	if silent == 0 {
		t.Fatal("the notice was not handled")
	}
}
