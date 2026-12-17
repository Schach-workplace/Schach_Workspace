package platform

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"gorm.io/gorm"

	"schach.local/workspace/backend/migrations"
)

// fakeCaptionAudio is the test audio source: one stream per Open, fed by say.
type fakeCaptionAudio struct {
	mu      sync.Mutex
	opened  []string
	streams map[string]*fakeCaptionStream // by identity
}

type fakeCaptionStream struct {
	chunks chan CaptionChunk
	once   sync.Once
	closed chan struct{}
}

func (s *fakeCaptionStream) Chunks() <-chan CaptionChunk { return s.chunks }
func (s *fakeCaptionStream) Close()                      { s.once.Do(func() { close(s.closed) }) }

func (a *fakeCaptionAudio) Open(_ context.Context, request CaptionAudioRequest) (CaptionAudioStream, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	stream := &fakeCaptionStream{chunks: make(chan CaptionChunk, 64), closed: make(chan struct{})}
	a.opened = append(a.opened, request.Identity)
	a.streams[request.Identity] = stream
	return stream, nil
}

func (a *fakeCaptionAudio) stream(identity string) *fakeCaptionStream {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.streams[identity]
}

func (a *fakeCaptionAudio) opens() []string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return slices.Clone(a.opened)
}

// fakeCaptionEngine hears the amplitude of the audio: "words <amplitude>".
type fakeCaptionEngine struct {
	mu    sync.Mutex
	heard []int
	lang  map[int]string
	block chan struct{} // when set, Transcribe waits for it (or the context)
	busy  chan struct{}
	fail  bool
}

func (e *fakeCaptionEngine) Languages() []string { return []string{"en", "hi", "ta"} }
func (e *fakeCaptionEngine) Identity() string    { return "fake-local-engine" }
func (e *fakeCaptionEngine) Transcribe(ctx context.Context, audio CaptionAudio) (CaptionText, error) {
	amplitude := 0
	for _, v := range audio.PCM {
		amplitude = max(amplitude, int(v))
	}
	e.mu.Lock()
	e.heard = append(e.heard, amplitude)
	block, busy, fail, language := e.block, e.busy, e.fail, e.lang[amplitude]
	e.mu.Unlock()
	if busy != nil {
		busy <- struct{}{}
	}
	if block != nil {
		select {
		case <-block:
		case <-ctx.Done():
			return CaptionText{}, ctx.Err()
		}
	}
	if fail {
		return CaptionText{}, errors.New("engine failed")
	}
	if language == "" {
		language = "en"
	}
	return CaptionText{Text: fmt.Sprintf("  words\n%d ", amplitude), Language: language, EndMS: lengthOf(len(audio.PCM)).Milliseconds()}, nil
}

func (e *fakeCaptionEngine) amplitudes() []int {
	e.mu.Lock()
	defer e.mu.Unlock()
	return slices.Clone(e.heard)
}

type captionFixture struct {
	*recordingFixture
	audio  *fakeCaptionAudio
	engine *fakeCaptionEngine
}

func tone(amplitude int16, d time.Duration) []int16 {
	pcm := make([]int16, samplesOf(d))
	for i := range pcm {
		if pcm[i] = amplitude; i%2 == 1 {
			pcm[i] = -amplitude
		}
	}
	return pcm
}

// newCaptionFixture is the recording fixture (owner: host; member: in the
// call; peer: in the room, not in the call; Eve: another company) with the
// owner connected too, the call linked to a meeting occurrence, and a fake
// engine and audio source.
func newCaptionFixture(t *testing.T) *captionFixture {
	t.Helper()
	f := &captionFixture{recordingFixture: newRecordingFixture(t), audio: &fakeCaptionAudio{streams: map[string]*fakeCaptionStream{}}, engine: &fakeCaptionEngine{lang: map[int]string{}}}
	f.s.opts.CaptionEngine, f.s.opts.CaptionAudio, f.s.opts.CaptionCompanies = f.engine, f.audio, []string{f.cid}
	device := financeOK(t, f.s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Owner"}, f.ownerC)["id"].(string)
	f.join(f.ownerC, device)
	if e := f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=?", f.call).Update("joined_at", time.Now().UTC()).Error; e != nil {
		t.Fatal(e)
	}
	ctx, cancel := context.WithCancel(context.Background())
	f.s.captions.start(ctx)
	t.Cleanup(func() {
		cancel()
		f.s.captions.shutdown()
	})
	return f
}

func (f *captionFixture) join(c *http.Cookie, device string) {
	f.t.Helper()
	token := financeOK(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/token", map[string]any{"deviceId": device, "lifecycleReports": true}, c)
	reservation := token["participant"].(map[string]any)["reservationId"].(string)
	financeOK(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/participant", map[string]any{"deviceId": device, "reservationId": reservation, "seq": 1, "event": "media_active", "reason": ""}, c)
}

func (f *captionFixture) startCaptions() string {
	f.t.Helper()
	return financeOK(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/captions", map[string]any{"retryKey": newID("rk")}, f.ownerC)["session"].(map[string]any)["id"].(string)
}

func (f *captionFixture) decide(c *http.Cookie, session, decision string) (int, map[string]any) {
	f.t.Helper()
	st, b, _ := req(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/captions/consent", map[string]any{"sessionId": session, "decision": decision}, c)
	return st, b
}

func (f *captionFixture) tick() {
	f.t.Helper()
	if e := f.s.captions.tick(f.t.Context(), time.Now().UTC()); e != nil {
		f.t.Fatal(e)
	}
}

func (f *captionFixture) identity(user string) string {
	f.t.Helper()
	var grant CommunicationCallGrant
	if e := f.s.db.First(&grant, "call_id=? AND user_id=? AND active=?", f.call, user, true).Error; e != nil {
		f.t.Fatal(e)
	}
	return grant.Identity
}

func eventually(t *testing.T, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out: %s", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// say speaks one utterance (with the silence that ends it) as a user.
func (f *captionFixture) say(user string, amplitude int16) {
	f.t.Helper()
	identity := f.identity(user)
	eventually(f.t, "stream of "+user, func() bool { return f.audio.stream(identity) != nil })
	f.audio.stream(identity).chunks <- CaptionChunk{At: time.Now().UTC(), PCM: append(tone(amplitude, time.Second), make([]int16, samplesOf(captionSilence+100*time.Millisecond))...)}
}

func (f *captionFixture) segments(session string) []ConnectCaptionSegment {
	f.t.Helper()
	var rows []ConnectCaptionSegment
	if e := f.s.db.Where("session_id=?", session).Order("sequence").Find(&rows).Error; e != nil {
		f.t.Fatal(e)
	}
	return rows
}

func (f *captionFixture) waitSegments(session string, n int) []ConnectCaptionSegment {
	f.t.Helper()
	eventually(f.t, fmt.Sprintf("%d segments", n), func() bool { return len(f.segments(session)) >= n })
	return f.segments(session)
}

func (f *captionFixture) session(id string) ConnectCaptionSession {
	f.t.Helper()
	var row ConnectCaptionSession
	if e := f.s.db.First(&row, "id=?", id).Error; e != nil {
		f.t.Fatal(e)
	}
	return row
}

// captioned runs a session in which the owner (1000) and the consenting
// member (2000) each said one thing, then stops it.
func (f *captionFixture) captioned() (string, []ConnectCaptionSegment) {
	f.t.Helper()
	id := f.startCaptions()
	if st, b := f.decide(f.memberC, id, "granted"); st != 200 {
		f.t.Fatal(st, b)
	}
	f.tick()
	f.say(f.owner, 1000)
	f.waitSegments(id, 1)
	f.say(f.member, 2000)
	rows := f.waitSegments(id, 2)
	f.stopCaptions(id)
	return id, rows
}

func (f *captionFixture) stopCaptions(id string) {
	f.t.Helper()
	financeOK(f.t, f.s, "POST", f.root+"/calls/"+f.call+"/captions/stop", map[string]any{"sessionId": id}, f.ownerC)
	eventually(f.t, "complete transcript", func() bool { return transcriptComplete(f.session(id)) })
}

func (f *captionFixture) status(c *http.Cookie) map[string]any {
	f.t.Helper()
	return financeOK(f.t, f.s, "GET", f.root+"/calls/"+f.call+"/captions", nil, c)
}

func (f *captionFixture) transcript(id string, c *http.Cookie) (int, map[string]any) {
	f.t.Helper()
	st, b, _ := req(f.t, f.s, "GET", f.root+"/transcripts/"+id, nil, c)
	return st, b
}

// scopeRead runs fn with a person's real read scope of the room.
func (f *captionFixture) scopeRead(c *http.Cookie, fn func(tx *gorm.DB, a *conversationScope) error) error {
	r := httptest.NewRequest("GET", "/", nil)
	r.AddCookie(c)
	r.SetPathValue("cid", f.cid)
	r.SetPathValue("id", f.room)
	return f.s.withCommunicationRead(r, fn)
}

// recordTranscriptChanges stands in for T046's hook.
func recordTranscriptChanges(t *testing.T) *[]string {
	t.Helper()
	out, previous := &[]string{}, transcriptSourceChanged
	transcriptSourceChanged = func(_ *gorm.DB, _, _ string, segments []string, reason string) error {
		*out = append(*out, reason+":"+strings.Join(segments, ","))
		return nil
	}
	t.Cleanup(func() { transcriptSourceChanged = previous })
	return out
}

func apiStatus(e error) int {
	var api *apiError
	if errors.As(e, &api) {
		return api.Status
	}
	return 0
}

// QA-045-01: captions of consenting speakers in several languages are
// visible to the people in the call, labelled by server identity, and the
// transcript is linked to the meeting occurrence and readable only by the
// people permitted to it.
func TestCaptionsVisibleAndTranscriptLinkedToOccurrence(t *testing.T) {
	f := newCaptionFixture(t)
	meeting := financeOK(t, f.s, "POST", f.root+"/meetings", map[string]any{"conversationId": f.room, "retryKey": "captions", "title": "Review", "kind": "one_time",
		"timeZone": "UTC", "localStart": time.Now().UTC().Add(time.Hour).Format(wallTimeLayout), "durationMinutes": 30}, f.ownerC)
	occurrence := asList(meeting["occurrences"])[0].(map[string]any)["id"].(string)
	if e := f.s.db.Model(&ConnectMeetingOccurrence{}).Where("id=?", occurrence).Update("call_id", f.call).Error; e != nil {
		t.Fatal(e)
	}
	f.engine.lang[2000] = "hi"
	before := f.status(f.ownerC)
	if before["canStart"] != true || before["available"] != true || before["session"] != nil || len(asList(before["languages"])) != 3 {
		t.Fatalf("host status %v", before)
	}
	if st := f.status(f.memberC); st["canStart"] != false {
		t.Fatalf("a member may not start: %v", st)
	}
	id := f.startCaptions()
	f.tick()
	if opens := f.audio.opens(); len(opens) > 1 {
		t.Fatalf("captured before consent: %v", opens)
	}
	if st := f.status(f.memberC)["session"].(map[string]any); st["myConsent"] != "pending" || st["language"] != "" {
		t.Fatalf("member view %v", st)
	}
	if st, b := f.decide(f.memberC, id, "granted"); st != 200 || b["session"].(map[string]any)["myConsent"] != "granted" {
		t.Fatal(st, b)
	}
	f.tick()
	f.say(f.owner, 1000)
	f.waitSegments(id, 1)
	f.say(f.member, 2000)
	rows := f.waitSegments(id, 2)
	if rows[0].SpeakerID != f.owner || rows[1].SpeakerID != f.member || rows[1].Text != "words 2000" || rows[0].Language != "en" || rows[1].Language != "hi" {
		t.Fatalf("segments %+v", rows)
	}
	for _, row := range rows {
		if row.EndMS <= row.StartMS || row.Revision != 1 || row.TextHash != transcriptTextHash(row.Text) || row.ConsentState != "granted" {
			t.Fatalf("segment %+v", row)
		}
	}
	for _, c := range []*http.Cookie{f.ownerC, f.memberC} {
		st := f.status(c)
		lines := asList(st["captions"])
		if st["live"] != true || len(lines) != 2 || lines[1].(map[string]any)["text"] != "words 2000" || lines[1].(map[string]any)["speakerId"] != f.member || lines[1].(map[string]any)["speakerName"] == "" {
			t.Fatalf("live captions %v", st)
		}
	}
	after := financeOK(t, f.s, "GET", f.root+"/calls/"+f.call+"/captions?after=1", nil, f.memberC)
	if len(asList(after["captions"])) != 1 {
		t.Fatalf("after=1: %v", after)
	}
	// In the room but not in the call: the state, never the words.
	if st := f.status(f.peerC); st["live"] != false || len(asList(st["captions"])) != 0 {
		t.Fatalf("not in the call: %v", st)
	}
	// Agreeing without ever joining the call buys no transcript.
	if st, _ := f.decide(f.peerC, id, "granted"); st != 200 {
		t.Fatal(st)
	}
	f.stopCaptions(id)
	if got := f.session(id).OccurrenceID; got != occurrence {
		t.Fatalf("occurrence %q, want %q", got, occurrence)
	}
	for _, c := range []*http.Cookie{f.ownerC, f.memberC} {
		st, b := f.transcript(id, c)
		if st != 200 || b["transcript"].(map[string]any)["occurrenceId"] != occurrence || b["transcript"].(map[string]any)["complete"] != true || len(asList(b["segments"])) != 2 {
			t.Fatalf("transcript %d %v", st, b)
		}
		list := financeOK(t, f.s, "GET", f.root+"/conversations/"+f.room+"/transcripts?occurrence="+occurrence, nil, c)
		if len(asList(list["transcripts"])) != 1 {
			t.Fatalf("list %v", list)
		}
	}
	if st, _ := f.transcript(id, f.peerC); st != 404 {
		t.Fatalf("outsider of the call: %d", st)
	}
	if list := financeOK(t, f.s, "GET", f.root+"/conversations/"+f.room+"/transcripts", nil, f.peerC); len(asList(list["transcripts"])) != 0 {
		t.Fatalf("outsider list %v", list)
	}
	for _, root := range []string{f.root, "/api/companies/" + f.otherCID} {
		for _, path := range []string{"/transcripts/" + id, "/calls/" + f.call + "/captions", "/conversations/" + f.room + "/transcripts"} {
			if st, _, _ := req(t, f.s, "GET", root+path, nil, f.eveC); st != 404 {
				t.Fatalf("cross tenant %s%s: %d", root, path, st)
			}
		}
	}
	if len(connectAudits(t, f.s, f.cid, "connect_call_captions_consent")) != 3 {
		t.Fatal("consent ledger incomplete")
	}
	var notice Message
	if e := f.s.db.First(&notice, "id=?", f.session(id).NoticeMessageID).Error; e != nil || !strings.Contains(notice.Body, "deleted after 90 days") {
		t.Fatalf("notice %v %v", notice.Body, e)
	}
	// The read contract T046 uses follows the same rule.
	if e := f.scopeRead(f.memberC, func(tx *gorm.DB, a *conversationScope) error {
		snapshot, e := readTranscript(tx, a, id)
		if e != nil {
			return e
		}
		if !snapshot.Complete || snapshot.OccurrenceID != occurrence || len(snapshot.Segments) != 2 || snapshot.Segments[1].OccurrenceID != occurrence || snapshot.Segments[1].CallID != f.call {
			t.Errorf("snapshot %+v", snapshot)
		}
		return nil
	}); e != nil {
		t.Fatal(e)
	}
	if e := f.scopeRead(f.peerC, func(tx *gorm.DB, a *conversationScope) error {
		_, e := readTranscript(tx, a, id)
		return e
	}); apiStatus(e) != 404 {
		t.Fatalf("contract for an outsider: %v", e)
	}
	for c, want := range map[*http.Cookie]int{f.memberC: 1, f.peerC: 0} {
		if e := f.scopeRead(c, func(tx *gorm.DB, a *conversationScope) error {
			list, e := transcriptStore{}.ForCall(tx, a, f.call)
			if e != nil || len(list) != want || want == 1 && (list[0].ID != id || len(list[0].Segments) != 0) {
				t.Errorf("transcripts of the call %+v %v", list, e)
			}
			readable, e := transcriptStore{}.CanRead(tx, a, id)
			if readable != (want == 1) {
				t.Errorf("can read: %v", readable)
			}
			return e
		}); e != nil {
			t.Fatal(e)
		}
	}
	if _, reason, e := (transcriptStore{}).Current(f.s.db, f.otherCID, id); reason != "source_deleted" || e != nil {
		t.Fatalf("another company's transcript: %q %v", reason, e)
	}
}

// QA-045-02: a person who has not consented, or refuses, is never captured,
// and a company that switched captions off has no capture and no transcript.
func TestCaptionsRefusedConsentAndDisabledCompany(t *testing.T) {
	f := newCaptionFixture(t)
	id := f.startCaptions()
	f.tick()
	f.say(f.owner, 1000)
	f.waitSegments(id, 1)
	if st, _ := f.decide(f.memberC, id, "declined"); st != 200 {
		t.Fatal(st)
	}
	f.tick()
	f.tick()
	if opens := f.audio.opens(); !slices.Equal(opens, []string{f.identity(f.owner)}) {
		t.Fatalf("captured someone who refused: %v", opens)
	}
	// Refusing does not remove anyone from the call or its live captions.
	if st := f.status(f.memberC); st["live"] != true || len(asList(st["captions"])) != 1 {
		t.Fatalf("refusing person %v", st)
	}
	// Only leadership may switch; a member gets a real 403.
	if st, _, _ := req(t, f.s, "PUT", f.root+"/caption-settings", map[string]any{"enabled": false}, f.memberC); st != 403 {
		t.Fatalf("member setting: %d", st)
	}
	stream := f.audio.stream(f.identity(f.owner))
	if b := financeOK(t, f.s, "PUT", f.root+"/caption-settings", map[string]any{"enabled": false}, f.ownerC); b["enabled"] != false {
		t.Fatal(b)
	}
	select {
	case <-stream.closed:
	case <-time.After(2 * time.Second):
		t.Fatal("capture continued after the company switched captions off")
	}
	if row := f.session(id); row.State != captionEnded || row.Reason != "company_disabled" {
		t.Fatalf("session %+v", row)
	}
	st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/captions", map[string]any{"retryKey": "again"}, f.ownerC)
	if st != 503 || errorCode(b) != "captions_unavailable" {
		t.Fatalf("start while disabled: %d %v", st, b)
	}
	if status := f.status(f.ownerC); status["available"] != false || status["canStart"] != false {
		t.Fatalf("status while disabled %v", status)
	}
	if heard := f.engine.amplitudes(); !slices.Equal(heard, []int{1000}) {
		t.Fatalf("engine heard %v", heard)
	}
	if len(connectAudits(t, f.s, f.cid, "connect_captions_setting")) != 1 {
		t.Fatal("setting not audited")
	}
}

// Without a configured local engine, audio source or company approval,
// captions are unavailable and a start is refused.
func TestCaptionsFailClosedWithoutEngine(t *testing.T) {
	f := newCaptionFixture(t)
	engine, audio := f.s.opts.CaptionEngine, f.s.opts.CaptionAudio
	for name, set := range map[string]func(){
		"engine":  func() { f.s.opts.CaptionEngine = nil },
		"audio":   func() { f.s.opts.CaptionAudio = nil },
		"company": func() { f.s.opts.CaptionCompanies = []string{"another"} },
	} {
		f.s.opts.CaptionEngine, f.s.opts.CaptionAudio, f.s.opts.CaptionCompanies = engine, audio, []string{"*"}
		set()
		if st := f.status(f.ownerC); st["available"] != false || st["canStart"] != false {
			t.Errorf("no %s: status %v", name, st)
		}
		st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/captions", map[string]any{"retryKey": "x" + name}, f.ownerC)
		if st != 503 || errorCode(b) != "captions_unavailable" {
			t.Errorf("no %s: start %d %v", name, st, b)
		}
	}
	var n int64
	if f.s.db.Model(&ConnectCaptionSession{}).Count(&n); n != 0 {
		t.Fatalf("%d sessions", n)
	}
}

func TestCaptionStartRules(t *testing.T) {
	f := newCaptionFixture(t)
	path := f.root + "/calls/" + f.call + "/captions"
	if st, _, _ := req(t, f.s, "POST", path, map[string]any{"retryKey": "m"}, f.memberC); st != 403 {
		t.Fatalf("member start %d", st)
	}
	if st, _, _ := req(t, f.s, "POST", path, map[string]any{"retryKey": "m"}, f.eveC); st != 404 {
		t.Fatalf("outsider start %d", st)
	}
	if st, _, _ := req(t, f.s, "POST", path, map[string]any{"retryKey": "l", "language": "xx"}, f.ownerC); st != 422 {
		t.Fatalf("unsupported language %d", st)
	}
	first := financeOK(t, f.s, "POST", path, map[string]any{"retryKey": "a", "language": "ta"}, f.ownerC)["session"].(map[string]any)
	if first["language"] != "ta" || first["myConsent"] != "granted" || first["retentionDays"] != float64(90) {
		t.Fatalf("start %v", first)
	}
	if again := financeOK(t, f.s, "POST", path, map[string]any{"retryKey": "a", "language": "ta"}, f.ownerC)["session"].(map[string]any); again["id"] != first["id"] {
		t.Fatal("a retry started a second session")
	}
	if st, b, _ := req(t, f.s, "POST", path, map[string]any{"retryKey": "b"}, f.ownerC); st != 409 || errorCode(b) != "captions_active" {
		t.Fatalf("second start %d %v", st, b)
	}
	if st, _, _ := req(t, f.s, "POST", path+"/stop", map[string]any{"sessionId": first["id"]}, f.memberC); st != 403 {
		t.Fatalf("member stop %d", st)
	}
	if st, _ := f.decide(f.eveC, first["id"].(string), "granted"); st != 404 {
		t.Fatalf("outsider consent %d", st)
	}
}

// Withdrawn consent stops capture at once: the stream closes before the
// answer, a running transcription is dropped, the stored words are withheld
// from everyone, and agreeing again does not bring them back.
func TestCaptionWithdrawalStopsCaptureAndWithholdsText(t *testing.T) {
	f := newCaptionFixture(t)
	id := f.startCaptions()
	f.decide(f.memberC, id, "granted")
	f.tick()
	f.say(f.member, 2000)
	stored := f.waitSegments(id, 1)[0]
	usable := func() bool {
		snapshot, reason, e := transcriptStore{}.Current(f.s.db, f.cid, id)
		if e != nil || reason != "" || len(snapshot.Segments) == 0 || snapshot.Segments[0].SegmentID != stored.ID {
			t.Fatalf("current %+v %q %v", snapshot, reason, e)
		}
		source := snapshot.Segments[0]
		return source.ConsentState == "granted" && source.TextHash == stored.TextHash && source.Text == stored.Text
	}
	if !usable() {
		t.Fatal("a fresh source is not usable")
	}
	changes := recordTranscriptChanges(t)
	f.engine.mu.Lock()
	f.engine.block, f.engine.busy = make(chan struct{}), make(chan struct{}, 4)
	f.engine.mu.Unlock()
	f.say(f.member, 3000)
	<-f.engine.busy
	stream := f.audio.stream(f.identity(f.member))
	if st, b := f.decide(f.memberC, id, "declined"); st != 200 || b["session"].(map[string]any)["myConsent"] != "declined" {
		t.Fatal(st, b)
	}
	select {
	case <-stream.closed:
	default:
		t.Fatal("the stream was still open when the withdrawal was answered")
	}
	f.engine.mu.Lock()
	close(f.engine.block)
	f.engine.block, f.engine.busy = nil, nil
	f.engine.mu.Unlock()
	if usable() || !slices.Equal(*changes, []string{"consent_withdrawn:" + stored.ID}) {
		t.Fatalf("a withdrawn source is still usable, changes %v", *changes)
	}
	st, b := f.transcript(id, f.ownerC)
	line := asList(b["segments"])[0].(map[string]any)
	if st != 200 || line["text"] != "" || line["textHash"] != "" || line["consentState"] != "withdrawn" {
		t.Fatalf("withheld line %v", line)
	}
	if st, _ := f.transcript(id, f.memberC); st != 404 {
		t.Fatalf("a person who withdrew reads the transcript: %d", st)
	}
	if lines := asList(f.status(f.ownerC)["captions"]); len(lines) != 0 {
		t.Fatalf("live view after withdrawal %v", lines)
	}
	// Agreeing again captures new speech only.
	if st, _ := f.decide(f.memberC, id, "granted"); st != 200 {
		t.Fatal(st)
	}
	f.tick()
	eventually(t, "a new stream", func() bool { return f.audio.stream(f.identity(f.member)) != stream })
	f.say(f.member, 4000)
	rows := f.waitSegments(id, 2)
	if len(rows) != 2 || rows[0].ConsentState != "withdrawn" || rows[1].Text != "words 4000" || rows[1].ConsentVersion != 3 {
		t.Fatalf("after agreeing again %+v", rows)
	}
	// Withdrawing still works after the captions ended.
	f.stopCaptions(id)
	if st, _ := f.decide(f.memberC, id, "declined"); st != 200 {
		t.Fatal(st)
	}
	if rows := f.segments(id); rows[1].ConsentState != "withdrawn" {
		t.Fatalf("after the end %+v", rows[1])
	}
	if st, b := f.decide(f.memberC, id, "granted"); st != 409 || errorCode(b) != "captions_not_active" {
		t.Fatalf("granting an ended session %d %v", st, b)
	}
}

// An utterance captured under an earlier decision can never be stored, also
// when the process that holds it never heard of the withdrawal.
func TestCaptionStoreRechecksConsentLeaseAndState(t *testing.T) {
	f := newCaptionFixture(t)
	id := f.startCaptions()
	if e := f.s.db.Model(&ConnectCaptionSession{}).Where("id=?", id).Update("lease_token", "mine").Error; e != nil {
		t.Fatal(e)
	}
	utterance := func(token, user string, version int64) *captionUtterance {
		return &captionUtterance{run: &captionRun{session: f.session(id), token: token}, speaker: &captionSpeaker{user: user, version: version}, at: time.Now().UTC()}
	}
	store := func(u *captionUtterance) int64 {
		n, e := f.s.captions.store(u, CaptionText{Text: "hello", EndMS: 500}, time.Now().UTC())
		if e != nil {
			t.Fatal(e)
		}
		return n
	}
	if n := store(utterance("other", f.owner, 1)); n != 0 {
		t.Fatal("stored without the lease")
	}
	if n := store(utterance("mine", f.member, 1)); n != 0 {
		t.Fatal("stored without consent")
	}
	held := utterance("mine", f.owner, 1)
	if n := store(held); n != 1 {
		t.Fatal("a consented utterance was refused")
	}
	f.decide(f.ownerC, id, "declined")
	f.decide(f.ownerC, id, "granted")
	if n := store(held); n != 0 {
		t.Fatal("stored audio from before a withdrawal")
	}
	// Audio captured after the end is refused, before it is kept.
	late := utterance("mine", f.owner, 3)
	if e := f.s.endCaptions(t.Context(), id, "call_ended"); e != nil {
		t.Fatal(e)
	}
	if n := store(late); n != 2 {
		t.Fatal("the last words before the end were lost")
	}
	late.at = time.Now().UTC()
	if n := store(late); n != 0 {
		t.Fatal("stored audio from after the end")
	}
}

// T045.03: corrections are audited revisions by the speaker or the host.
func TestTranscriptCorrections(t *testing.T) {
	f := newCaptionFixture(t)
	id, rows := f.captioned()
	path := func(segment string) string {
		return f.root + "/transcripts/" + id + "/segments/" + segment + "/corrections"
	}
	ownerLine, memberLine := rows[0], rows[1]
	changes := recordTranscriptChanges(t)
	if st, _, _ := req(t, f.s, "POST", path(ownerLine.ID), map[string]any{"revision": 1, "text": "not mine"}, f.memberC); st != 403 {
		t.Fatalf("correcting someone else: %d", st)
	}
	for _, c := range []*http.Cookie{f.peerC, f.eveC} {
		if st, _, _ := req(t, f.s, "POST", path(memberLine.ID), map[string]any{"revision": 1, "text": "no"}, c); st != 404 {
			t.Fatalf("outsider correction: %d", st)
		}
	}
	fixed := financeOK(t, f.s, "POST", path(memberLine.ID), map[string]any{"revision": 1, "text": " Budget \n is 2000 "}, f.memberC)["segment"].(map[string]any)
	if fixed["revision"] != float64(2) || fixed["text"] != "Budget is 2000" || fixed["textHash"] != transcriptTextHash("Budget is 2000") || fixed["segmentId"] != memberLine.ID {
		t.Fatalf("corrected %v", fixed)
	}
	if st, _, _ := req(t, f.s, "POST", path(memberLine.ID), map[string]any{"revision": 1, "text": "lost update"}, f.ownerC); st != 409 {
		t.Fatalf("stale correction: %d", st)
	}
	financeOK(t, f.s, "POST", path(memberLine.ID), map[string]any{"revision": 2, "text": "The budget is 2000."}, f.ownerC)
	var history []ConnectCaptionRevision
	f.s.db.Where("segment_id=?", memberLine.ID).Order("revision").Find(&history)
	if len(history) != 3 || history[0].Source != "engine" || history[0].Text != "words 2000" || history[1].EditorID != f.member || history[2].EditorID != f.owner {
		t.Fatalf("history %+v", history)
	}
	_, b := f.transcript(id, f.memberC)
	line := asList(b["segments"])[1].(map[string]any)
	if line["originalText"] != "words 2000" || line["editedBy"] != f.owner || line["canCorrect"] != true || asList(b["segments"])[0].(map[string]any)["canCorrect"] != false {
		t.Fatalf("line %v", line)
	}
	audits := connectAudits(t, f.s, f.cid, "connect_call_caption_corrected")
	if len(audits) != 2 || strings.Contains(fmt.Sprint(audits), "budget") || strings.Contains(fmt.Sprint(audits), "Budget") {
		t.Fatalf("audit %v", audits)
	}
	if !slices.Equal(*changes, []string{"source_corrected:" + memberLine.ID, "source_corrected:" + memberLine.ID}) {
		t.Fatalf("changes %v", *changes)
	}
	snapshot, reason, e := transcriptStore{}.Current(f.s.db, f.cid, id)
	if e != nil || reason != "" || snapshot.Segments[0].TextHash != ownerLine.TextHash || snapshot.Segments[1].Revision != 3 || snapshot.Segments[1].TextHash != transcriptTextHash("The budget is 2000.") {
		t.Fatalf("current after corrections %+v %q %v", snapshot, reason, e)
	}
}

// T045.04: the text is deleted 90 days after the captions ended, by the same
// cleanup job as recordings; access ends at the same moment.
func TestTranscriptRetentionAndDeletion(t *testing.T) {
	f := newCaptionFixture(t)
	id, _ := f.captioned()
	row := f.session(id)
	if row.ExpiresAt == nil || row.ExpiresAt.Sub(*row.EndedAt) != 90*24*time.Hour {
		t.Fatalf("retention %v %v", row.EndedAt, row.ExpiresAt)
	}
	if n, e := f.s.RunCaptionRetention(t.Context(), row.ExpiresAt.Add(-time.Second)); n != 0 || e != nil {
		t.Fatal("deleted early", n, e)
	}
	// Past the expiry nobody reads it, also before the job ran.
	f.s.db.Model(&ConnectCaptionSession{}).Where("id=?", id).Update("expires_at", time.Now().UTC().Add(-time.Second))
	if st, _ := f.transcript(id, f.ownerC); st != 404 {
		t.Fatalf("expired transcript readable: %d", st)
	}
	changes := recordTranscriptChanges(t)
	if n, e := f.s.RunCaptionRetention(t.Context(), time.Now()); n != 1 || e != nil {
		t.Fatal(n, e)
	}
	if _, reason, e := (transcriptStore{}).Current(f.s.db, f.cid, id); reason != "source_expired" || e != nil {
		t.Fatalf("expired source: %q %v", reason, e)
	}
	var revisions int64
	f.s.db.Model(&ConnectCaptionRevision{}).Count(&revisions)
	if len(f.segments(id)) != 0 || revisions != 0 || f.session(id).State != captionExpired {
		t.Fatal("text survived its retention")
	}
	if len(connectAudits(t, f.s, f.cid, "connect_call_transcript_deleted")) != 1 {
		t.Fatal("deletion not audited")
	}
	second, _ := f.captioned()
	if st, _, _ := req(t, f.s, "DELETE", f.root+"/transcripts/"+second, nil, f.memberC); st != 403 {
		t.Fatalf("member delete %d", st)
	}
	financeOK(t, f.s, "DELETE", f.root+"/transcripts/"+second, nil, f.ownerC)
	if st, _ := f.transcript(second, f.ownerC); st != 404 || len(f.segments(second)) != 0 {
		t.Fatalf("deleted transcript %d", st)
	}
	if !slices.Equal(*changes, []string{"source_expired:", "source_deleted:"}) {
		t.Fatalf("changes %v", *changes)
	}
}

// Stopping keeps the sentence that was being spoken; ending the call ends
// the captions in the same commit.
func TestCaptionEndKeepsLastWords(t *testing.T) {
	f := newCaptionFixture(t)
	id := f.startCaptions()
	f.tick()
	identity := f.identity(f.owner)
	eventually(t, "stream", func() bool { return f.audio.stream(identity) != nil })
	f.audio.stream(identity).chunks <- CaptionChunk{At: time.Now().UTC(), PCM: tone(1500, time.Second)}
	eventually(t, "chunk read", func() bool { return len(f.audio.stream(identity).chunks) == 0 })
	f.stopCaptions(id)
	if rows := f.segments(id); len(rows) != 1 || rows[0].Text != "words 1500" {
		t.Fatalf("last words %+v", rows)
	}
	id = f.startCaptions()
	var call CommunicationCall
	f.s.db.First(&call, "id=?", f.call)
	financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/end", map[string]any{"expectedVersion": call.Version}, f.ownerC)
	if row := f.session(id); row.State != captionEnded || row.Reason != "call_ended" || row.ExpiresAt == nil {
		t.Fatalf("after the call %+v", row)
	}
}

// Overload is bounded and visible: the queue never grows, dropped
// utterances count as gaps, and so do engine failures.
func TestCaptionOverloadCountsGaps(t *testing.T) {
	f := newCaptionFixture(t)
	f.engine.block, f.engine.busy = make(chan struct{}), make(chan struct{}, 64)
	id := f.startCaptions()
	f.tick()
	for range defaultCaptionConcurrency + captionQueue + 3 {
		f.say(f.owner, 1000)
	}
	eventually(t, "gaps", func() bool { return f.session(id).Gaps >= 3 })
	if n := len(f.s.captions.queue); n > captionQueue {
		t.Fatalf("queue %d", n)
	}
	f.engine.mu.Lock()
	f.engine.fail = true
	close(f.engine.block)
	f.engine.block = nil
	f.engine.mu.Unlock()
	f.waitSegments(id, 0)
	eventually(t, "queue drained", func() bool { return len(f.s.captions.queue) == 0 })
	gaps := f.session(id).Gaps
	f.say(f.owner, 1000)
	eventually(t, "a failed transcription counts", func() bool { return f.session(id).Gaps > gaps })
}

// A session is captured by one process; another takes over when its lease
// runs out, and a session nobody can capture ends explicitly.
func TestCaptionLeaseAndReconcile(t *testing.T) {
	f := newCaptionFixture(t)
	id := f.startCaptions()
	f.tick()
	token := f.session(id).LeaseToken
	other := newCaptionRuntime(f.s)
	if e := other.tick(t.Context(), time.Now().UTC()); e != nil || len(other.runs) != 0 {
		t.Fatalf("a second process captured a leased session: %v", e)
	}
	if token == "" || f.session(id).LeaseToken != token {
		t.Fatal("lease lost")
	}
	// The lease was taken over: this process stops and stores nothing more.
	stream := f.audio.stream(f.identity(f.owner))
	f.s.db.Model(&ConnectCaptionSession{}).Where("id=?", id).Updates(map[string]any{"lease_token": "other", "lease_until": time.Now().UTC().Add(time.Minute)})
	f.tick()
	eventually(t, "capture ended", func() bool {
		select {
		case <-stream.closed:
			return true
		default:
			return false
		}
	})
	// The other process died and nobody can capture any more.
	engine := f.s.opts.CaptionEngine
	f.s.opts.CaptionEngine = nil
	f.s.db.Model(&ConnectCaptionSession{}).Where("id=?", id).Update("lease_until", time.Now().UTC().Add(-2*captionUnclaimedLimit))
	f.tick()
	if row := f.session(id); row.State != captionEnded || row.Reason != "capture_unavailable" {
		t.Fatalf("unowned session %+v", row)
	}
	f.tick()
	if !transcriptComplete(f.session(id)) {
		t.Fatal("a dead process's lease blocks the transcript")
	}
	f.s.opts.CaptionEngine = engine
	// The host who lost the room can no longer caption it.
	id = f.startCaptions()
	if e := f.s.db.Model(&User{}).Where("id=?", f.owner).Update("suspended", true).Error; e != nil {
		t.Fatal(e)
	}
	f.tick()
	if row := f.session(id); row.Reason != "host_lost_permission" {
		t.Fatalf("suspended host %+v", row)
	}
}

// A speaker who left the call, or whose grant was replaced, is not captured.
func TestCaptionCaptureFollowsParticipants(t *testing.T) {
	f := newCaptionFixture(t)
	id := f.startCaptions()
	f.decide(f.memberC, id, "granted")
	f.tick()
	identity := f.identity(f.member)
	eventually(t, "stream", func() bool { return f.audio.stream(identity) != nil })
	stream := f.audio.stream(identity)
	financeOK(t, f.s, "POST", f.root+"/calls/"+f.call+"/participant", map[string]any{"deviceId": f.memberDevice, "reservationId": f.memberReservation, "seq": 2, "event": "left", "reason": "user_left"}, f.memberC)
	f.tick()
	select {
	case <-stream.closed:
	case <-time.After(2 * time.Second):
		t.Fatal("captured a person who left the call")
	}
	if st := f.status(f.memberC); st["live"] != false || len(asList(st["captions"])) != 0 {
		t.Fatalf("live captions after leaving %v", st)
	}
}

func TestCaptionSegmenter(t *testing.T) {
	at := time.Date(2026, 12, 17, 9, 0, 0, 0, time.UTC)
	chunk := func(offset time.Duration, parts ...[]int16) CaptionChunk {
		return CaptionChunk{At: at.Add(offset), PCM: slices.Concat(parts...)}
	}
	g := &captionSegmenter{}
	if out := g.push(chunk(0, make([]int16, samplesOf(20*time.Second)))); len(out) != 0 || len(g.buffer) > samplesOf(captionLeadIn)+captionFrame {
		t.Fatalf("silence: %d utterances, %d samples held", len(out), len(g.buffer))
	}
	g = &captionSegmenter{}
	out := g.push(chunk(0, make([]int16, samplesOf(3*time.Second)), tone(1000, time.Second), make([]int16, samplesOf(time.Second)), tone(1000, 100*time.Millisecond), make([]int16, samplesOf(time.Second))))
	if len(out) != 1 {
		t.Fatalf("%d utterances, want the sentence without the click", len(out))
	}
	if start := out[0].At.Sub(at); start < 2700*time.Millisecond || start > 3*time.Second {
		t.Fatalf("utterance starts at %v", start)
	}
	// Endless speech is cut at the bound, whatever the chunk size.
	g = &captionSegmenter{}
	out = g.push(chunk(0, tone(1000, 25*time.Second)))
	if len(out) != 2 || len(out[0].PCM) > samplesOf(captionMaxUtterance)+captionFrame || len(g.buffer) > samplesOf(captionMaxUtterance) {
		t.Fatalf("long speech: %d utterances, %d held", len(out), len(g.buffer))
	}
	// A skip in time closes the utterance.
	g = &captionSegmenter{}
	g.push(chunk(0, tone(1000, time.Second)))
	if out := g.push(chunk(5*time.Second, tone(1000, time.Second))); len(out) != 1 {
		t.Fatalf("skip: %d", len(out))
	}
	if last := g.finish(); last == nil || last.At != at.Add(5*time.Second) {
		t.Fatalf("after the skip %+v", last)
	}
	if g.finish() != nil {
		t.Fatal("an empty segmenter finished an utterance")
	}
}

// Migration 100 is mirrored byte for byte for Encore, declares every column
// the GORM models write, and registers its NOT VALID constraints.
func TestMigration100MirrorsAndCoversModels(t *testing.T) {
	up, e := os.ReadFile("../migrations/100_call_captions.up.sql")
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range []string{"100_call_captions.up.sql", "100_call_captions.down.sql"} {
		a, e1 := os.ReadFile("../migrations/" + name)
		b, e2 := os.ReadFile("../../encore/api/migrations/" + name)
		if e1 != nil || e2 != nil || !bytes.Equal(a, b) {
			t.Fatalf("%s is not mirrored: %v %v", name, e1, e2)
		}
	}
	online, e := os.ReadFile("../migrations/online.go")
	if e != nil {
		t.Fatal(e)
	}
	added := 0
	for _, line := range strings.Split(string(up), "\n") {
		if !strings.HasPrefix(line, "ALTER TABLE ") {
			continue
		}
		words := strings.Fields(line)
		if added++; !strings.HasSuffix(strings.TrimSpace(line), "NOT VALID;") || !bytes.Contains(online, []byte(`{100, "`+words[2]+`", "`+words[5]+`"}`)) {
			t.Errorf("not an online constraint: %s", line)
		}
	}
	if added != 7 || strings.Count(string(online), "{100, ") != added {
		t.Errorf("%d constraints", added)
	}
	s, _ := testServer(t)
	for _, model := range []any{&ConnectCaptionSession{}, &ConnectCaptionConsent{}, &ConnectCaptionSegment{}, &ConnectCaptionRevision{}, &ConnectCaptionSettings{}} {
		statement := &gorm.Statement{DB: s.db}
		if e := statement.Parse(model); e != nil {
			t.Fatal(e)
		}
		if !bytes.Contains(up, []byte("CREATE TABLE "+statement.Schema.Table+" (")) {
			t.Fatalf("table %s missing", statement.Schema.Table)
		}
		for _, field := range statement.Schema.Fields {
			if field.DBName != "" && !bytes.Contains(up, []byte("\n "+field.DBName+" ")) {
				t.Errorf("%s.%s is not created by migration 100", statement.Schema.Table, field.DBName)
			}
		}
	}
}

// On PostgreSQL migration 100 goes down, up, down and up again, its NOT VALID
// constraints hold at once and validate, and captions work on that schema.
func TestMigration100DownUpOnPostgres(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("needs TEST_DATABASE_URL")
	}
	up, e1 := os.ReadFile("../migrations/100_call_captions.up.sql")
	down, e2 := os.ReadFile("../migrations/100_call_captions.down.sql")
	if e1 != nil || e2 != nil {
		t.Fatal(e1, e2)
	}
	f := newCaptionFixture(t)
	f.captioned()
	for _, sql := range [][]byte{down, up, down, up} {
		if e := f.s.db.Exec(string(sql)).Error; e != nil {
			t.Fatal(e)
		}
	}
	for _, c := range migrations.OnlineConstraints {
		if c.Version != 100 {
			continue
		}
		var validated bool
		if e := f.s.db.Raw("SELECT convalidated FROM pg_constraint WHERE conname=? AND connamespace=current_schema()::regnamespace", c.Name).Scan(&validated).Error; e != nil || validated {
			t.Errorf("%s was not added NOT VALID: %v", c.Name, e)
		}
	}
	id, rows := f.captioned()
	if len(rows) != 2 {
		t.Fatalf("captions after down/up: %+v", rows)
	}
	if e := f.s.db.Exec("UPDATE connect_caption_sessions SET state='paused' WHERE id=?", id).Error; e == nil {
		t.Fatal("unknown session state accepted")
	}
	if e := f.s.db.Exec("UPDATE connect_caption_segments SET speaker_id='nobody' WHERE id=?", rows[0].ID).Error; e == nil {
		t.Fatal("a speaker outside the company accepted")
	}
	for _, c := range migrations.OnlineConstraints {
		if c.Version == 100 {
			if e := f.s.db.Exec("ALTER TABLE " + c.Table + " VALIDATE CONSTRAINT " + c.Name).Error; e != nil {
				t.Errorf("validate %s: %v", c.Name, e)
			}
		}
	}
	if n, e := f.s.RunCaptionRetention(t.Context(), time.Now().Add(91*24*time.Hour)); n != 1 || e != nil {
		t.Fatal("retention after down/up", n, e)
	}
}
