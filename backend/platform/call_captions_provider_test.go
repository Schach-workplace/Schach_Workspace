package platform

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// whisperScript is a stand-in for the Python engine: it answers --languages
// and a transcription like backend/tools/whisper_transcribe.py. The real
// engine is Pending lab.
func whisperScript(t *testing.T, body string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "engine")
	if e := os.WriteFile(path, []byte("#!/bin/sh\ncase \"$*\" in\n*--languages*) printf '%s' '{\"languages\":[\"ta\",\"en\",\"hi\"]}';;\n*) "+body+";;\nesac\n"), 0700); e != nil {
		t.Fatal(e)
	}
	return path
}

func TestLocalCaptionEngineUsesTheLocalWhisper(t *testing.T) {
	root, seen := t.TempDir(), filepath.Join(t.TempDir(), "arguments")
	script := whisperScript(t, `printf '%s ' "$@" > `+seen+`; printf '%s' '{"language":"hi","segments":[{"startMs":100,"endMs":600,"text":"one","sourceKey":"caption"},{"startMs":700,"endMs":99000,"text":"two","sourceKey":"caption"}]}'`)
	whisper := &LocalWhisper{Python: script, Script: "script", Model: "/model"}
	languages, e := whisper.Languages(t.Context())
	if e != nil || !slices.Equal(languages, []string{"en", "hi", "ta"}) {
		t.Fatalf("languages %v %v", languages, e)
	}
	engine := &localCaptionEngine{whisper: whisper, root: root, languages: languages}
	text, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: tone(1000, time.Second), Language: "hi"})
	if e != nil || text != (CaptionText{Text: "one two", Language: "hi", StartMS: 100, EndMS: 1000}) {
		t.Fatalf("%+v %v", text, e)
	}
	arguments, _ := os.ReadFile(seen)
	if !strings.Contains(string(arguments), "--audio "+root) || !strings.Contains(string(arguments), "--language hi") {
		t.Fatalf("arguments %s", arguments)
	}
	// A revoked speaker's transcription is killed and leaves no audio.
	engine.whisper = &LocalWhisper{Python: whisperScript(t, "sleep 60"), Script: "script", Model: "/model"}
	ctx, cancel := context.WithCancel(t.Context())
	time.AfterFunc(100*time.Millisecond, cancel)
	begin := time.Now()
	if _, e := engine.Transcribe(ctx, CaptionAudio{PCM: tone(1000, time.Second)}); !errors.Is(e, context.Canceled) || time.Since(begin) > 5*time.Second {
		t.Fatalf("cancelled after %v: %v", time.Since(begin), e)
	}
	if left, _ := os.ReadDir(root); len(left) != 0 {
		t.Fatalf("audio left behind: %v", left)
	}
	stale := filepath.Join(root, captionScratchPrefix+"old")
	keep := filepath.Join(root, "schach-intelligence-old")
	for _, dir := range []string{stale, keep} {
		_ = os.Mkdir(dir, 0700)
		_ = os.Chtimes(dir, time.Now().Add(-time.Hour), time.Now().Add(-time.Hour))
	}
	sweepCaptionScratch(root, time.Now().Add(-10*time.Minute))
	if _, e := os.Stat(stale); !os.IsNotExist(e) {
		t.Fatal("stale audio kept")
	}
	if _, e := os.Stat(keep); e != nil {
		t.Fatal("swept another job's directory")
	}
}

func TestConfigureCaptionsFailsClosed(t *testing.T) {
	calls := Options{LiveKitURL: "http://livekit:7880", LiveKitAPIKey: testLiveKitKey, LiveKitAPISecret: testLiveKitSecret}
	root, model := t.TempDir(), t.TempDir()
	if e := os.Chmod(root, 0700); e != nil {
		t.Fatal(e)
	}
	settings := map[string]string{"CAPTIONS_ENABLED": "true", "CAPTIONS_COMPANY_IDS": "one, two", "CAPTIONS_AUDIO_URL": "ws://app:8080",
		"INTELLIGENCE_SCRATCH_ROOT": root, "INTELLIGENCE_PYTHON": whisperScript(t, "exit 2"), "INTELLIGENCE_WHISPER_SCRIPT": filepath.Join(model), "INTELLIGENCE_WHISPER_MODEL": model}
	configure := func(change map[string]string, options Options) (Options, error) {
		for name, value := range settings {
			if v, ok := change[name]; ok {
				value = v
			}
			t.Setenv(name, value)
		}
		return options, configureCaptions(&options)
	}
	options, e := configure(nil, calls)
	if e != nil || options.CaptionEngine == nil || options.CaptionAudio == nil || !slices.Equal(options.CaptionCompanies, []string{"one", "two"}) || !slices.Equal(options.CaptionEngine.Languages(), []string{"en", "hi", "ta"}) {
		t.Fatalf("configured %+v %v", options.CaptionEngine, e)
	}
	if _, local := options.CaptionEngine.(*localCaptionEngine); !local {
		t.Fatal("not the local engine")
	}
	// No engine: the application starts, captions stay unavailable.
	for _, change := range []map[string]string{{"CAPTIONS_ENABLED": ""}, {"INTELLIGENCE_WHISPER_MODEL": "/missing"}, {"INTELLIGENCE_PYTHON": ""}, {"INTELLIGENCE_PYTHON": "/bin/false"}, {"INTELLIGENCE_SCRATCH_ROOT": "/missing"}} {
		if options, e := configure(change, calls); e != nil || options.CaptionEngine != nil || options.CaptionAudio != nil {
			t.Errorf("%v: engine %v, error %v", change, options.CaptionEngine, e)
		}
	}
	// Audio must never be pointed at an address outside the company.
	for _, address := range []string{"", "ws://captions.example.com", "wss://8.8.8.8", "http://app:8080", "ws://app:8080/elsewhere", "ws://user:secret@app:8080"} {
		if options, e := configure(map[string]string{"CAPTIONS_AUDIO_URL": address}, calls); e == nil || options.CaptionAudio != nil {
			t.Errorf("accepted audio address %q", address)
		}
	}
	if _, e := configure(map[string]string{"CAPTIONS_COMPANY_IDS": " "}, calls); e == nil {
		t.Error("accepted captions without approved companies")
	}
	if _, e := configure(nil, Options{}); e == nil {
		t.Error("accepted captions without calling")
	}
}

func TestCaptionResampler(t *testing.T) {
	frame := func(samples ...int16) []byte {
		out := []byte{}
		for _, v := range samples {
			out = binary.LittleEndian.AppendUint16(out, uint16(v))
		}
		return out
	}
	stereo := captionResampler{factor: 3, channels: 2}
	data := frame(1, 3, 2, 4, 3, 5, -10, -10, -10, -10, -10, -10)
	// Split inside a sample: nothing is lost or misaligned.
	got := append(stereo.convert(data[:7]), stereo.convert(data[7:])...)
	if !slices.Equal(got, []int16{3, -10}) || len(stereo.rest) != 0 {
		t.Fatalf("%v, %d bytes left", got, len(stereo.rest))
	}
	mono := captionResampler{factor: 1, channels: 1}
	if got := mono.convert(frame(7, -8)); !slices.Equal(got, []int16{7, -8}) {
		t.Fatal(got)
	}
}

// captionLiveKit is a stand-in for the LiveKit API; the real egress service
// is Pending lab.
type captionLiveKit struct {
	mu      sync.Mutex
	started []map[string]any
	stopped []string
	failing int // StopEgress calls still to refuse
}

func (l *captionLiveKit) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	_ = json.NewDecoder(r.Body).Decode(&body)
	l.mu.Lock()
	defer l.mu.Unlock()
	switch {
	case strings.HasSuffix(r.URL.Path, "/ListParticipants"):
		_ = json.NewEncoder(w).Encode(map[string]any{"participants": []map[string]any{
			{"identity": "other", "tracks": []map[string]any{{"sid": "TR_other", "type": "AUDIO", "source": "MICROPHONE"}}},
			{"identity": "speaker", "tracks": []map[string]any{{"sid": "TR_screen", "type": "AUDIO", "source": "SCREEN_SHARE_AUDIO"}, {"sid": "TR_mic", "type": "AUDIO", "source": "MICROPHONE"}}},
			{"identity": "muted", "tracks": []map[string]any{}},
		}})
	case strings.HasSuffix(r.URL.Path, "/StartTrackEgress"):
		l.started = append(l.started, body)
		_ = json.NewEncoder(w).Encode(map[string]any{"egress_id": "EG_captions"})
	case strings.HasSuffix(r.URL.Path, "/ListEgress"):
		_ = json.NewEncoder(w).Encode(map[string]any{"items": []map[string]any{{"egress_id": "EG_captions", "status": "EGRESS_ACTIVE"}}})
	case strings.HasSuffix(r.URL.Path, "/StopEgress") && l.failing > 0:
		l.failing--
		w.WriteHeader(503)
	case strings.HasSuffix(r.URL.Path, "/StopEgress"):
		l.stopped = append(l.stopped, body["egress_id"].(string))
		_ = json.NewEncoder(w).Encode(map[string]any{"egress_id": "EG_captions"})
	default:
		w.WriteHeader(500)
	}
}

func TestLiveKitCaptionAudioStreamsOneTrack(t *testing.T) {
	s, _ := testServer(t)
	// The first two stops fail: they are retried.
	provider := &captionLiveKit{failing: 2}
	previous := captionStopRetry
	captionStopRetry = 10 * time.Millisecond
	defer func() { captionStopRetry = previous }()
	livekit := httptest.NewServer(provider)
	defer livekit.Close()
	app := httptest.NewServer(s)
	defer app.Close()
	base := "ws" + strings.TrimPrefix(app.URL, "http")
	source := newLiveKitCaptionAudio(Options{LiveKitURL: livekit.URL, LiveKitAPIKey: testLiveKitKey, LiveKitAPISecret: testLiveKitSecret}, base, 48000, 2)
	s.opts.CaptionAudio = source
	if _, e := source.Open(t.Context(), CaptionAudioRequest{Room: "room", Identity: "muted"}); !errors.Is(e, errCaptionNoTrack) {
		t.Fatalf("no microphone: %v", e)
	}
	stream, e := source.Open(t.Context(), CaptionAudioRequest{Room: "room", Identity: "speaker"})
	if e != nil {
		t.Fatal(e)
	}
	provider.mu.Lock()
	request := provider.started[0]
	provider.mu.Unlock()
	address := request["websocket_url"].(string)
	if request["track_id"] != "TR_mic" || request["room_name"] != "room" || !strings.HasPrefix(address, base+captionAudioPath) {
		t.Fatalf("egress request %v", request)
	}
	if _, response, e := websocket.Dial(t.Context(), base+captionAudioPath+strings.Repeat("a", 64), nil); e == nil || response == nil || response.StatusCode != 404 {
		t.Fatalf("guessed address: %v %v", response, e)
	}
	ws, _, e := websocket.Dial(t.Context(), address, nil)
	if e != nil {
		t.Fatal(e)
	}
	defer ws.CloseNow()
	// The address is single-use.
	if _, response, e := websocket.Dial(t.Context(), address, nil); e == nil || response == nil || response.StatusCode != 404 {
		t.Fatalf("address used twice: %v", e)
	}
	_ = ws.Write(t.Context(), websocket.MessageText, []byte(`{"muted":false}`))
	if e := ws.Write(t.Context(), websocket.MessageBinary, make([]byte, 48000*2*2/100)); e != nil {
		t.Fatal(e)
	}
	select {
	case chunk := <-stream.Chunks():
		if len(chunk.PCM) != captionRate/100 || chunk.At.After(time.Now()) {
			t.Fatalf("%d samples at %v", len(chunk.PCM), chunk.At)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("no audio")
	}
	// Closing ends the socket and the egress.
	stream.Close()
	stream.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	if _, _, e := ws.Read(ctx); e == nil || ctx.Err() != nil {
		t.Fatalf("socket still open: %v", e)
	}
	eventually(t, "egress stopped", func() bool {
		provider.mu.Lock()
		defer provider.mu.Unlock()
		return slices.Equal(provider.stopped, []string{"EG_captions"})
	})
	if _, open := <-stream.Chunks(); open {
		t.Fatal("stream still open")
	}
	// Closed before the egress connected: the address is dead.
	unused, e := source.Open(t.Context(), CaptionAudioRequest{Room: "room", Identity: "speaker"})
	if e != nil {
		t.Fatal(e)
	}
	provider.mu.Lock()
	address = provider.started[1]["websocket_url"].(string)
	provider.mu.Unlock()
	unused.Close()
	if _, response, e := websocket.Dial(t.Context(), address, nil); e == nil || response == nil || response.StatusCode != 404 {
		t.Fatalf("closed address accepted: %v", e)
	}
}

// T045.02: the live hint goes only to people connected to the call, and
// carries no words.
func TestCaptionHintReachesOnlyPeopleInTheCall(t *testing.T) {
	f := newCaptionFixture(t)
	f.s.useRealtime(RealtimeOptions{PollInterval: 50 * time.Millisecond, RevalidateInterval: 100 * time.Millisecond, Heartbeat: 5 * time.Second})
	server := httptest.NewServer(f.s)
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = f.s.DrainRealtime(ctx)
		server.Close()
	})
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	clients := map[string]*v2Client{}
	for user, cookie := range map[string]*http.Cookie{f.member: f.memberC, f.peer: f.peerC} {
		c := mustDialV2(t, ctx, server, f.cid, cookie)
		c.send(map[string]any{"type": "subscribe", "rooms": []map[string]any{{"id": f.room}}})
		c.waitFor(isRoomType("ready", f.room), 3*time.Second)
		clients[user] = c
	}
	id := f.startCaptions()
	f.tick()
	f.say(f.owner, 1000)
	f.waitSegments(id, 1)
	frame := clients[f.member].waitFor(isRoomType("captions", f.room), 3*time.Second)
	if frame.body["callId"] != f.call || frame.body["sequence"] != float64(1) || strings.Contains(frame.raw, "words") || strings.Contains(frame.raw, f.owner) {
		t.Fatalf("frame %s", frame.raw)
	}
	sent := f.s.realtime.deliverCaption(ctx, captionHint{company: f.cid, room: f.room, call: f.call, sequence: 2, at: time.Now()})
	if !slices.Equal(sent, []string{f.member}) {
		t.Fatalf("sent to %v", sent)
	}
	if n := clients[f.peer].count(isRoomType("captions", f.room), 0); n != 0 {
		t.Fatal("a person outside the call got a hint")
	}
}

// Review fix: reading live captions needs the same live join grant as the
// hint. A connected person whose grant was revoked (an archive, an
// announcement-only switch, a DM block) reads no live captions.
func TestLiveCaptionsNeedACurrentCallGrant(t *testing.T) {
	f := newCaptionFixture(t)
	id := f.startCaptions()
	f.tick()
	f.say(f.owner, 1000)
	f.waitSegments(id, 1)
	path := "/api/companies/" + f.cid + "/calls/" + f.call + "/captions"
	out := financeOK(t, f.s, "GET", path, nil, f.memberC)
	if out["live"] != true || len(out["captions"].([]any)) == 0 {
		t.Fatalf("a member in the call reads no live captions: %v", out)
	}
	if e := f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND user_id=?", f.call, f.member).Update("active", false).Error; e != nil {
		t.Fatal(e)
	}
	out = financeOK(t, f.s, "GET", path, nil, f.memberC)
	if out["live"] == true || len(out["captions"].([]any)) != 0 {
		t.Fatalf("a revoked grant still reads live captions: %v", out)
	}
}
