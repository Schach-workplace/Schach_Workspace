package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const speechTestIdentity = "faster-whisper/1.1.0/small/0123456789ab"

type speechCall struct {
	method, path, query string
	header              http.Header
	length              int64
	chunked             bool
	body                []byte
}

// speechStub stands in for the speech service of
// docs/meeting-minutes/DECISIONS.md. The real service is Python.
type speechStub struct {
	server *httptest.Server

	mu         sync.Mutex
	loading    bool // the model still loads: 503 not_ready
	hang       bool // no answer until the client gives up
	identity   string
	languages  string
	token      string
	transcribe http.HandlerFunc
	calls      []speechCall
}

func newSpeechStub(t *testing.T) *speechStub {
	t.Helper()
	stub := &speechStub{identity: speechTestIdentity, languages: `["ta","en","hi","en"]`}
	stub.server = httptest.NewServer(http.HandlerFunc(stub.serve))
	t.Cleanup(stub.server.Close)
	return stub
}

func speechAnswer(status int, body string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}
}

func (s *speechStub) serve(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	s.mu.Lock()
	s.calls = append(s.calls, speechCall{method: r.Method, path: r.URL.Path, query: r.URL.RawQuery, header: r.Header.Clone(), length: r.ContentLength, chunked: len(r.TransferEncoding) > 0, body: body})
	loading, hang, token, transcribe := s.loading, s.hang, s.token, s.transcribe
	identity, _ := json.Marshal(s.identity)
	languages := s.languages
	s.mu.Unlock()
	if hang {
		<-r.Context().Done()
		return
	}
	// The order of the real service: 401, then 404 and 405, then 503.
	switch {
	case token != "" && r.Header.Get("Authorization") != "Bearer "+token:
		speechAnswer(401, `{"error":"unauthorized"}`)(w, r)
	case !in(r.URL.Path, "/health", "/languages", "/transcribe", "/rest"):
		speechAnswer(404, `{"error":"not_found"}`)(w, r)
	case in(r.URL.Path, "/transcribe", "/rest") != (r.Method == http.MethodPost):
		speechAnswer(405, `{"error":"method_not_allowed"}`)(w, r)
	case loading:
		speechAnswer(503, `{"error":"not_ready"}`)(w, r)
	case r.URL.Path == "/health":
		speechAnswer(200, `{"ok":true,"identity":`+string(identity)+`,"workers":3}`)(w, r)
	case r.URL.Path == "/rest":
		speechAnswer(200, `{"resting":true}`)(w, r)
	case r.URL.Path == "/languages":
		speechAnswer(200, `{"languages":`+languages+`}`)(w, r)
	case transcribe != nil:
		transcribe(w, r)
	default:
		speechAnswer(200, `{"language":"hi","text":"namaste","startMs":0,"endMs":900}`)(w, r)
	}
}

func (s *speechStub) set(change func(*speechStub)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	change(s)
}

func (s *speechStub) seen(path string) []speechCall {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []speechCall{}
	for _, call := range s.calls {
		if call.path == path {
			out = append(out, call)
		}
	}
	return out
}

// speechEngine asks every 10 ms instead of every few seconds and is closed
// before the stub.
func speechEngine(t *testing.T, address, token string) *httpCaptionEngine {
	t.Helper()
	engine, e := startSpeechCaptionEngine(address, token, 10*time.Millisecond)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(engine.Close)
	return engine
}

func speechWait(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); !ok(); time.Sleep(2 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("waited in vain: %s", what)
		}
	}
}

type speechLog struct {
	mu   sync.Mutex
	text bytes.Buffer
}

func (l *speechLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.text.Write(p)
}

func (l *speechLog) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.text.String()
}

func speechLogs(t *testing.T) *speechLog {
	t.Helper()
	previous, logs := slog.Default(), &speechLog{}
	slog.SetDefault(slog.New(slog.NewTextHandler(logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	return logs
}

func TestSpeechCaptionEngineSendsRawSound(t *testing.T) {
	stub := newSpeechStub(t)
	stub.transcribe = speechAnswer(200, `{"language":"hi","text":"ek do","startMs":120,"endMs":99000,"model":"a later field"}`)
	engine := speechEngine(t, stub.server.URL, "")
	speechWait(t, "ready", engine.Ready)
	if engine.Identity() != speechTestIdentity || engine.Workers() != 3 || !slices.Equal(engine.Languages(), []string{"en", "hi", "ta"}) {
		t.Fatalf("identity %q, %d workers, languages %v", engine.Identity(), engine.Workers(), engine.Languages())
	}
	pcm := tone(1000, time.Second)
	copy(pcm, []int16{1, -2, 258, -32768, 32767, 0})
	want := make([]byte, 0, len(pcm)*2)
	for _, v := range pcm {
		want = append(want, byte(uint16(v)), byte(uint16(v)>>8))
	}
	if !bytes.HasPrefix(want, []byte{0x01, 0x00, 0xfe, 0xff, 0x02, 0x01, 0x00, 0x80, 0xff, 0x7f, 0x00, 0x00}) {
		t.Fatalf("the test's own bytes % x", want[:12])
	}
	text, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: pcm, Language: "hi"})
	if e != nil || text != (CaptionText{Text: "ek do", Language: "hi", StartMS: 120, EndMS: 1000}) {
		t.Fatalf("%+v %v", text, e)
	}
	calls := stub.seen("/transcribe")
	if len(calls) != 1 {
		t.Fatalf("%d requests", len(calls))
	}
	call := calls[0]
	if call.method != http.MethodPost || call.query != "language=hi" || !bytes.Equal(call.body, want) {
		t.Fatalf("%s ?%s, %d bytes, first % x", call.method, call.query, len(call.body), call.body[:min(len(call.body), 12)])
	}
	if call.header.Get("Content-Type") != "application/octet-stream" || call.length != int64(len(want)) || call.chunked ||
		call.header.Get("Authorization") != "" || call.header.Get("X-Speech-Hints") != "" || call.header.Get("Accept-Encoding") != "" {
		t.Fatalf("length %d, chunked %v, header %v", call.length, call.chunked, call.header)
	}
	// No language, or one the service does not list: the service detects it.
	for _, language := range []string{"", "fr", "hi&x=1"} {
		if _, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: pcm, Language: language}); e != nil {
			t.Fatal(e)
		}
		if calls = stub.seen("/transcribe"); calls[len(calls)-1].query != "" {
			t.Errorf("language %q sent as %q", language, calls[len(calls)-1].query)
		}
	}
	// The answer is bounded like the local engine's.
	for answer, want := range map[string]CaptionText{
		`{"language":"HINDI","text":"one","startMs":-5,"endMs":400}`:   {Text: "one", StartMS: 0, EndMS: 400},
		`{"language":"ta","text":"two","startMs":700,"endMs":300}`:     {Text: "two", Language: "ta", StartMS: 700, EndMS: 700},
		`{"language":"en","text":"three","startMs":5000,"endMs":9000}`: {Text: "three", Language: "en", StartMS: 1000, EndMS: 1000},
		`{"language":"en","text":"","startMs":10.0,"endMs":20.5}`:      {Language: "en", StartMS: 10, EndMS: 20},
		`{}`: {},
	} {
		stub.set(func(s *speechStub) { s.transcribe = speechAnswer(200, answer) })
		if text, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: pcm}); e != nil || text != want {
			t.Errorf("%s: %+v %v", answer, text, e)
		}
	}
	for _, answer := range []string{"", "heard words", `["heard words"]`, `{"language":"en","text":7}`} {
		stub.set(func(s *speechStub) { s.transcribe = speechAnswer(200, answer) })
		if _, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: pcm}); !errors.Is(e, errSpeechRefused) || strings.Contains(e.Error(), "heard") {
			t.Errorf("%q: %v", answer, e)
		}
	}
	if !engine.Ready() {
		t.Fatal("a wrong answer took the engine away")
	}
}

// Several sentences in one sound: each may have its own language. A service
// that names only one language for all of them still works.
func TestSpeechCaptionEngineLanguageOfEachSentence(t *testing.T) {
	stub := newSpeechStub(t)
	engine := speechEngine(t, stub.server.URL, "")
	speechWait(t, "ready", engine.Ready)
	audio := CaptionAudio{PCM: tone(1000, 3*time.Second), Before: "mr"}
	clips := []CaptionClip{{End: 16000}, {Start: 32000, End: 48000}}
	for answer, want := range map[string][]string{
		`{"language":"en","clips":[{"text":"ek","endMs":900,"language":"hi"},{"text":"one","endMs":900,"language":"en"}]}`: {"hi", "en"},
		`{"language":"hi","clips":[{"text":"ek","endMs":900},{"text":"do","endMs":900}]}`:                                  {"hi", "hi"},
	} {
		stub.set(func(s *speechStub) { s.transcribe = speechAnswer(200, answer) })
		texts, e := engine.TranscribeClips(t.Context(), audio, clips)
		if e != nil || len(texts) != 2 || texts[0].Language != want[0] || texts[1].Language != want[1] {
			t.Errorf("%+v %v, want %v", texts, e, want)
		}
	}
	if _, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: audio.PCM}); e != nil {
		t.Fatal(e)
	}
	calls := stub.seen("/transcribe")
	if first := calls[0].header; first.Get("X-Speech-Before") != "mr" || first.Get("X-Speech-Clips") != "0-16000,32000-48000" {
		t.Errorf("header %v", first)
	}
	if _, sent := calls[2].header["X-Speech-Before"]; sent {
		t.Error("an unknown language was sent")
	}
}

func TestSpeechCaptionEngineSendsTheToken(t *testing.T) {
	stub := newSpeechStub(t)
	stub.token = "shared-secret"
	engine := speechEngine(t, stub.server.URL, "shared-secret")
	speechWait(t, "ready", engine.Ready)
	if _, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: tone(1000, time.Second)}); e != nil {
		t.Fatal(e)
	}
	for _, path := range []string{"/health", "/languages", "/transcribe"} {
		calls := stub.seen(path)
		if len(calls) == 0 {
			t.Fatalf("no request for %s", path)
		}
		for _, call := range calls {
			if call.header.Get("Authorization") != "Bearer shared-secret" {
				t.Errorf("%s sent %q", path, call.header.Get("Authorization"))
			}
		}
	}
	// Without the token the service is never verified and gets no sound.
	asked := len(stub.seen("/health"))
	stranger := speechEngine(t, stub.server.URL, "")
	speechWait(t, "two refused questions", func() bool { return len(stub.seen("/health")) >= asked+2 })
	if _, e := stranger.Transcribe(t.Context(), CaptionAudio{PCM: tone(1000, time.Second)}); !errors.Is(e, errSpeechBusy) || stranger.Ready() || stranger.Identity() != "" {
		t.Fatalf("ready %v, identity %q, %v", stranger.Ready(), stranger.Identity(), e)
	}
	if len(stub.seen("/transcribe")) != 1 {
		t.Fatal("sound was sent to a service that refused the token")
	}
}

func TestSpeechCaptionEngineBusyOrRefused(t *testing.T) {
	stub := newSpeechStub(t)
	engine := speechEngine(t, stub.server.URL, "")
	pcm := tone(1000, time.Second)
	for _, c := range []struct {
		status int
		code   string
		busy   bool
	}{
		{429, "busy", true}, {503, "not_ready", true}, {500, "failed", true}, {502, "", true},
		{400, "invalid_audio", false}, {400, "invalid_language", false}, {400, "invalid_clips", false}, {401, "unauthorized", true}, {403, "", true}, {404, "not_found", true},
		{405, "method_not_allowed", true}, {413, "too_long", false}, {418, "", false},
	} {
		speechWait(t, "ready", engine.Ready)
		body, want := `{"error":"`+c.code+`"}`, c.code
		if c.code == "" {
			body, want = `{"error":"Heard Words"}`, "http_"+strconv.Itoa(c.status)
		}
		stub.set(func(s *speechStub) { s.transcribe = speechAnswer(c.status, body) })
		asked := len(stub.seen("/health"))
		_, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: pcm})
		if e == nil || errors.Is(e, errSpeechBusy) != c.busy || errors.Is(e, errSpeechRefused) == c.busy || errors.Is(e, errSpeechCrowded) != (c.status == 429) || !strings.HasSuffix(e.Error(), ": "+want) {
			t.Errorf("%d %s: %v", c.status, c.code, e)
		}
		// "Not ready" and a wrong secret, address or proxy take the service
		// away: it is asked again, and no sound is sent meanwhile.
		if in(strconv.Itoa(c.status), "401", "403", "404", "405", "503") {
			speechWait(t, "asked again after "+strconv.Itoa(c.status), func() bool { return len(stub.seen("/health")) > asked })
		} else if !engine.Ready() {
			t.Errorf("%d %s took the engine away", c.status, c.code)
		}
	}
}

func TestSpeechCaptionEngineRefusesLongSound(t *testing.T) {
	stub := newSpeechStub(t)
	engine := speechEngine(t, stub.server.URL, "")
	speechWait(t, "ready", engine.Ready)
	if _, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: make([]int16, speechAudioLimit/2+1)}); !errors.Is(e, errSpeechRefused) || errors.Is(e, errSpeechBusy) {
		t.Fatalf("long sound: %v", e)
	}
	if n := len(stub.seen("/transcribe")); n != 0 {
		t.Fatalf("%d requests for sound that is too long", n)
	}
	if _, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: make([]int16, speechAudioLimit/2)}); e != nil {
		t.Fatalf("30 seconds: %v", e)
	}
	if calls := stub.seen("/transcribe"); len(calls) != 1 || len(calls[0].body) != 960000 {
		t.Fatalf("30 seconds: %d requests", len(calls))
	}
	// Too long is refused even while the service is away.
	stub.set(func(s *speechStub) { s.loading = true })
	away := speechEngine(t, stub.server.URL, "")
	if _, e := away.Transcribe(t.Context(), CaptionAudio{PCM: make([]int16, speechAudioLimit/2+1)}); !errors.Is(e, errSpeechRefused) {
		t.Fatalf("long sound while away: %v", e)
	}
}

func TestSpeechCaptionEngineFollowsNoRedirect(t *testing.T) {
	var elsewhere atomic.Int64
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		elsewhere.Add(1)
		speechAnswer(200, `{"ok":true,"identity":"elsewhere","languages":["en"],"language":"en","text":"elsewhere"}`)(w, r)
	}))
	t.Cleanup(other.Close)
	stub := newSpeechStub(t)
	engine := speechEngine(t, stub.server.URL, "")
	speechWait(t, "ready", engine.Ready)
	for _, status := range []int{301, 302, 307, 308} {
		stub.set(func(s *speechStub) {
			s.transcribe = func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, other.URL+"/transcribe", status) }
		})
		if text, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: tone(1000, time.Second)}); !errors.Is(e, errSpeechRefused) || text != (CaptionText{}) {
			t.Errorf("%d: %+v %v", status, text, e)
		}
	}
	// A service that redirects its health is not verified.
	var asked atomic.Int64
	redirecting := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked.Add(1)
		http.Redirect(w, r, other.URL+r.URL.Path, http.StatusTemporaryRedirect)
	}))
	t.Cleanup(redirecting.Close)
	lost := speechEngine(t, redirecting.URL, "")
	speechWait(t, "two questions", func() bool { return asked.Load() >= 2 })
	if lost.Ready() || lost.Identity() != "" {
		t.Fatal("verified through a redirect")
	}
	if n := elsewhere.Load(); n != 0 {
		t.Fatalf("%d requests followed a redirect", n)
	}
}

func TestSpeechCaptionEngineBoundsTheAnswer(t *testing.T) {
	stub := newSpeechStub(t)
	engine := speechEngine(t, stub.server.URL, "")
	speechWait(t, "ready", engine.Ready)
	pcm := tone(1000, time.Second)
	long := func(n int) string {
		return `{"language":"hi","text":"` + strings.Repeat("a", n) + `","startMs":0,"endMs":900}`
	}
	stub.set(func(s *speechStub) { s.transcribe = speechAnswer(200, long(60000)) })
	if text, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: pcm}); e != nil || len(text.Text) != 60000 {
		t.Fatalf("an answer within the limit: %d %v", len(text.Text), e)
	}
	stub.set(func(s *speechStub) { s.transcribe = speechAnswer(200, long(speechAnswerLimit)) })
	if _, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: pcm}); !errors.Is(e, errSpeechRefused) {
		t.Fatalf("an answer over the limit: %v", e)
	}
	// An answer without end: the engine stops reading and hangs up.
	const most = 256 << 20
	var written atomic.Int64
	ended := make(chan struct{})
	stub.set(func(s *speechStub) {
		s.transcribe = func(w http.ResponseWriter, r *http.Request) {
			defer close(ended)
			_, _ = io.WriteString(w, `{"language":"hi","text":"`)
			chunk := bytes.Repeat([]byte("a"), 32<<10)
			for written.Load() < most && r.Context().Err() == nil {
				n, e := w.Write(chunk)
				written.Add(int64(n))
				if e != nil {
					return
				}
			}
		}
	})
	begin := time.Now()
	if _, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: pcm}); !errors.Is(e, errSpeechRefused) {
		t.Fatalf("an endless answer: %v", e)
	}
	select {
	case <-ended:
	case <-time.After(10 * time.Second):
		t.Fatal("the service still writes")
	}
	if n := written.Load(); n >= most || time.Since(begin) > 10*time.Second {
		t.Fatalf("read %d bytes in %v", n, time.Since(begin))
	}
	// The same bound holds while the service is verified.
	stub.set(func(s *speechStub) { s.languages = `["en","` + strings.Repeat("a", speechAnswerLimit) + `"]` })
	fresh := speechEngine(t, stub.server.URL, "")
	speechWait(t, "two questions", func() bool { return len(stub.seen("/languages")) >= 3 })
	if fresh.Ready() || len(fresh.Languages()) != 0 {
		t.Fatal("verified with an answer over the limit")
	}
}

func TestSpeechCaptionEngineWaitsForTheService(t *testing.T) {
	stub := newSpeechStub(t)
	stub.loading = true
	engine := speechEngine(t, stub.server.URL, "")
	speechWait(t, "two questions", func() bool { return len(stub.seen("/health")) >= 2 })
	if engine.Ready() || engine.Identity() != "" || engine.Languages() == nil || len(engine.Languages()) != 0 {
		t.Fatalf("ready %v, identity %q, languages %v", engine.Ready(), engine.Identity(), engine.Languages())
	}
	pcm := tone(1000, time.Second)
	if _, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: pcm}); !errors.Is(e, errSpeechBusy) || errors.Is(e, errSpeechRefused) {
		t.Fatalf("while the model loads: %v", e)
	}
	if n := len(stub.seen("/transcribe")); n != 0 {
		t.Fatalf("%d sentences sent to a service that is not ready", n)
	}
	// The model is loaded: the engine notices by itself.
	stub.set(func(s *speechStub) { s.loading = false })
	speechWait(t, "ready", engine.Ready)
	if engine.Identity() != speechTestIdentity || !slices.Equal(engine.Languages(), []string{"en", "hi", "ta"}) {
		t.Fatalf("identity %q, languages %v", engine.Identity(), engine.Languages())
	}
	if text, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: pcm}); e != nil || text.Text != "namaste" {
		t.Fatalf("%+v %v", text, e)
	}
	// An answer that is not the contract's never verifies.
	for _, wrong := range []func(*speechStub){
		func(s *speechStub) { s.identity = "" },
		func(s *speechStub) { s.identity = "two\nlines" },
		func(s *speechStub) { s.identity = strings.Repeat("a", 201) },
		func(s *speechStub) { s.languages = `[]` },
		func(s *speechStub) { s.languages = `["en","english"]` },
		func(s *speechStub) { s.languages = `"en"` },
	} {
		other := newSpeechStub(t)
		wrong(other)
		unknown := speechEngine(t, other.server.URL, "")
		speechWait(t, "two questions", func() bool { return len(other.seen("/health")) >= 3 })
		if unknown.Ready() || unknown.Identity() != "" || len(unknown.Languages()) != 0 {
			t.Errorf("verified %q %s", other.identity, other.languages)
		}
	}
	// Nothing listens at the address: still an engine, still waiting.
	dead := httptest.NewServer(http.NotFoundHandler())
	address := dead.URL
	dead.Close()
	nobody := speechEngine(t, address, "")
	time.Sleep(50 * time.Millisecond)
	if _, e := nobody.Transcribe(t.Context(), CaptionAudio{PCM: pcm}); !errors.Is(e, errSpeechBusy) || nobody.Ready() {
		t.Fatalf("nobody listens: ready %v, %v", nobody.Ready(), e)
	}
}

func TestSpeechCaptionEngineSurvivesARestart(t *testing.T) {
	stub := newSpeechStub(t)
	engine := speechEngine(t, stub.server.URL, "")
	speechWait(t, "ready", engine.Ready)
	pcm := tone(1000, time.Second)
	// The service restarts and loads its model again.
	stub.set(func(s *speechStub) { s.loading = true })
	if _, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: pcm}); !errors.Is(e, errSpeechBusy) {
		t.Fatalf("the service went away: %v", e)
	}
	if engine.Ready() || engine.Identity() != speechTestIdentity || !slices.Equal(engine.Languages(), []string{"en", "hi", "ta"}) {
		t.Fatalf("away: ready %v, identity %q, languages %v", engine.Ready(), engine.Identity(), engine.Languages())
	}
	asked := len(stub.seen("/health"))
	speechWait(t, "asked again", func() bool { return len(stub.seen("/health")) >= asked+2 })
	if _, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: pcm}); !errors.Is(e, errSpeechBusy) {
		t.Fatalf("still away: %v", e)
	}
	if n := len(stub.seen("/transcribe")); n != 1 {
		t.Fatalf("%d sentences sent, one before the engine knew", n)
	}
	stub.set(func(s *speechStub) { s.loading = false })
	speechWait(t, "ready again", engine.Ready)
	if text, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: pcm}); e != nil || text.Text != "namaste" {
		t.Fatalf("back: %+v %v", text, e)
	}
	// The connection breaks in the middle of a sentence.
	stub.set(func(s *speechStub) {
		s.transcribe = func(w http.ResponseWriter, _ *http.Request) {
			if conn, _, e := w.(http.Hijacker).Hijack(); e == nil {
				_ = conn.Close()
			}
		}
	})
	asked = len(stub.seen("/health"))
	if _, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: pcm}); !errors.Is(e, errSpeechBusy) {
		t.Fatalf("broken connection: %v", e)
	}
	speechWait(t, "asked after the broken connection", func() bool { return len(stub.seen("/health")) > asked })
	speechWait(t, "ready after the broken connection", engine.Ready)
	// A speaker who is taken out stops the request: that is not "busy", and
	// the service is not away.
	stub.set(func(s *speechStub) {
		s.transcribe = func(_ http.ResponseWriter, r *http.Request) { <-r.Context().Done() }
	})
	ctx, cancel := context.WithCancel(t.Context())
	time.AfterFunc(50*time.Millisecond, cancel)
	begin := time.Now()
	if _, e := engine.Transcribe(ctx, CaptionAudio{PCM: pcm}); !errors.Is(e, context.Canceled) || errors.Is(e, errSpeechBusy) || time.Since(begin) > 5*time.Second {
		t.Fatalf("cancelled after %v: %v", time.Since(begin), e)
	}
	if !engine.Ready() {
		t.Fatal("a cancelled sentence took the engine away")
	}
}

func TestSpeechCaptionEngineReportsAnotherModel(t *testing.T) {
	logs := speechLogs(t)
	stub := newSpeechStub(t)
	stub.token = "shared-secret"
	engine := speechEngine(t, stub.server.URL, "shared-secret")
	speechWait(t, "ready", engine.Ready)
	const other = "faster-whisper/1.1.0/large-v3/ba9876543210"
	pcm := tone(1000, time.Second)
	restart := func() {
		t.Helper()
		stub.set(func(s *speechStub) { s.transcribe = speechAnswer(503, `{"error":"not_ready"}`) })
		asked := len(stub.seen("/languages"))
		if _, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: pcm}); !errors.Is(e, errSpeechBusy) {
			t.Fatalf("restart: %v", e)
		}
		stub.set(func(s *speechStub) { s.transcribe = nil })
		speechWait(t, "asked again", func() bool { return len(stub.seen("/languages")) > asked })
		speechWait(t, "ready again", engine.Ready)
	}
	// The same model after a restart: nothing to say.
	restart()
	if strings.Contains(logs.String(), "another model") {
		t.Fatalf("the same model reported as another:\n%s", logs.String())
	}
	stub.set(func(s *speechStub) { s.identity, s.languages = other, `["fr","en"]` })
	restart()
	if engine.Identity() != other || !slices.Equal(engine.Languages(), []string{"en", "fr"}) {
		t.Fatalf("identity %q, languages %v", engine.Identity(), engine.Languages())
	}
	// "hi" is not a language of the new model: it is no longer sent.
	if _, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: pcm, Language: "hi"}); e != nil {
		t.Fatal(e)
	}
	if calls := stub.seen("/transcribe"); calls[len(calls)-1].query != "" {
		t.Fatalf("sent %q", calls[len(calls)-1].query)
	}
	restart()
	text := logs.String()
	if strings.Count(text, "another model") != 1 || !strings.Contains(text, "old="+speechTestIdentity+" new="+other) {
		t.Fatalf("log:\n%s", text)
	}
	if strings.Contains(text, "shared-secret") || strings.Contains(text, stub.server.URL) || strings.Contains(text, stub.server.Listener.Addr().String()) {
		t.Fatalf("the log tells the token or the address:\n%s", text)
	}
	for _, line := range strings.Split(text, "\n") {
		if strings.Contains(line, "another model") && strings.Contains(line, "host=") {
			t.Fatalf("the line names the host: %s", line)
		}
	}
}

func TestSpeechCaptionEngineCloses(t *testing.T) {
	stub := newSpeechStub(t)
	engine := speechEngine(t, stub.server.URL, "")
	speechWait(t, "ready", engine.Ready)
	engine.Close()
	engine.Close()
	select {
	case <-engine.done:
	default:
		t.Fatal("the background work still runs")
	}
	if _, e := engine.Transcribe(t.Context(), CaptionAudio{PCM: tone(1000, time.Second)}); !errors.Is(e, errSpeechBusy) || engine.Ready() {
		t.Fatalf("closed: ready %v, %v", engine.Ready(), e)
	}
	if engine.Identity() != speechTestIdentity || len(stub.seen("/transcribe")) != 0 {
		t.Fatal("a closed engine forgot its model or sent sound")
	}
	// Close does not wait for a question the service never answers, and it
	// ends the waiting between two questions.
	stub.set(func(s *speechStub) { s.hang = true })
	asked := len(stub.seen("/health"))
	hanging := speechEngine(t, stub.server.URL, "")
	speechWait(t, "a question without an answer", func() bool { return len(stub.seen("/health")) > asked })
	stub.set(func(s *speechStub) { s.hang, s.loading = false, true })
	asked = len(stub.seen("/health"))
	waiting, e := startSpeechCaptionEngine(stub.server.URL, "", time.Hour)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(waiting.Close)
	speechWait(t, "a refused question", func() bool { return len(stub.seen("/health")) > asked })
	begin := time.Now()
	hanging.Close()
	waiting.Close()
	if time.Since(begin) > 2*time.Second {
		t.Fatalf("closing took %v", time.Since(begin))
	}
	for _, closed := range []*httpCaptionEngine{hanging, waiting} {
		select {
		case <-closed.done:
		default:
			t.Fatal("the background work still runs")
		}
	}
}

func TestSpeechAddressMustBePrivate(t *testing.T) {
	for _, address := range []string{"http://127.0.0.1:8080", "http://speech", "http://speech:8000", "http://speech:8000/", " http://speech:8000 ", "https://speech", "https://10.1.2.3:8443",
		"http://192.168.7.9", "http://[::1]:9000", "http://localhost:9000", "http://speech-2", "http://speech.internal:8000", "HTTP://Speech:8000"} {
		if base, e := speechAddress(address, "shared-secret"); e != nil || base == nil {
			t.Errorf("refused %q: %v", address, e)
		}
	}
	for _, address := range []string{"", "speech", "speech:8000", "//speech:8000", "http:speech", "http://", "http://:8000", "http://speech:", "ws://speech:8000", "ftp://speech",
		"http://speech.example.com", "https://speech.example.com", "http://8.8.8.8", "http://169.254.169.254", "http://0.0.0.0:8000", "http://[2001:db8::1]",
		"http://speech/transcribe", "http://speech:8000//", "http://speech?language=en", "http://speech/?language=en", "http://speech?", "http://speech#part",
		"http://user:hidden@speech", "http://user@speech", "http://speech_1", "http://-speech", "http://speech-", "http://spe ech", "http://speech%2eexample%2ecom"} {
		base, e := speechAddress(address, "")
		if e == nil || base != nil {
			t.Errorf("accepted %q", address)
			continue
		}
		if strings.Contains(e.Error(), "hidden") || !strings.Contains(e.Error(), "SPEECH_URL") {
			t.Errorf("%q: %v", address, e)
		}
		if engine, e := newSpeechCaptionEngine(address, ""); e == nil || engine != nil {
			t.Errorf("an engine for %q", address)
		}
	}
	for token, ok := range map[string]bool{"": true, "abc-DEF_123.~+/=": true, "two words": false, "line\nbreak": false, "tab\t": false, "caf\u00e9": false, strings.Repeat("a", 512): true, strings.Repeat("a", 513): false} {
		_, e := speechAddress("http://speech:8000", token)
		if (e == nil) != ok {
			t.Errorf("token of %d characters: %v", len(token), e)
		}
		if e != nil && (token != "" && strings.Contains(e.Error(), token) || !strings.Contains(e.Error(), "SPEECH_TOKEN")) {
			t.Errorf("the error tells the token: %v", e)
		}
	}
}

// speechSettings sets the environment of one start of the server and closes
// the engine that start made.
func speechSettings(t *testing.T, settings map[string]string) func(change map[string]string, options Options) (Options, error) {
	return func(change map[string]string, options Options) (Options, error) {
		t.Helper()
		for name, value := range settings {
			if v, ok := change[name]; ok {
				value = v
			}
			t.Setenv(name, value)
		}
		e := configureCaptions(&options)
		if engine, ok := options.CaptionEngine.(*httpCaptionEngine); ok {
			t.Cleanup(engine.Close)
		}
		return options, e
	}
}

func TestConfigureCaptionsWithTheSpeechService(t *testing.T) {
	stub := newSpeechStub(t)
	stub.token = "shared-secret"
	calls := Options{LiveKitURL: "http://livekit:7880", LiveKitAPIKey: testLiveKitKey, LiveKitAPISecret: testLiveKitSecret}
	configure := speechSettings(t, map[string]string{"CAPTIONS_ENABLED": "true", "CAPTIONS_COMPANY_IDS": "one, two", "CAPTIONS_AUDIO_URL": "ws://app:8080",
		"SPEECH_URL": stub.server.URL, "SPEECH_TOKEN": " shared-secret ", "MINUTES_ENABLED": "", "MINUTES_COMPANY_IDS": "",
		"INTELLIGENCE_SCRATCH_ROOT": "", "INTELLIGENCE_PYTHON": "", "INTELLIGENCE_WHISPER_SCRIPT": "", "INTELLIGENCE_WHISPER_MODEL": ""})
	options, e := configure(nil, calls)
	engine, speech := options.CaptionEngine.(*httpCaptionEngine)
	if e != nil || !speech || options.CaptionAudio == nil || !slices.Equal(options.CaptionCompanies, []string{"one", "two"}) || options.MinutesEnabled {
		t.Fatalf("configured %+v %v", options.CaptionEngine, e)
	}
	speechWait(t, "ready", engine.Ready)
	if engine.Identity() != speechTestIdentity || !slices.Equal(options.CaptionEngine.Languages(), []string{"en", "hi", "ta"}) {
		t.Fatalf("identity %q, languages %v", engine.Identity(), engine.Languages())
	}
	if call := stub.seen("/health")[0]; call.header.Get("Authorization") != "Bearer shared-secret" {
		t.Fatalf("token sent as %q", call.header.Get("Authorization"))
	}
	// A service that does not answer yet: the application starts with the
	// engine, and captions are not available until the service answers.
	dead := httptest.NewServer(http.NotFoundHandler())
	address := dead.URL
	dead.Close()
	options, e = configure(map[string]string{"SPEECH_URL": address}, calls)
	if engine, speech = options.CaptionEngine.(*httpCaptionEngine); e != nil || !speech || engine.Ready() || options.CaptionAudio == nil {
		t.Fatalf("a service that is away: %+v %v", options.CaptionEngine, e)
	}
	server := &Server{opts: options}
	if !server.captionsConfigured("one") || server.captionEngineReady() {
		t.Fatal("a service that is away must read as configured and not ready")
	}
	// Sound must never be pointed at an address outside the company.
	for _, address := range []string{"http://speech.example.com", "https://8.8.8.8", "ws://speech:8000", "http://speech:8000/elsewhere", "http://speech:8000?x=1", "http://user:hidden@speech:8000", "speech"} {
		options, e := configure(map[string]string{"SPEECH_URL": address}, calls)
		if e == nil || options.CaptionEngine != nil || options.CaptionAudio != nil {
			t.Errorf("accepted speech address %q", address)
		} else if strings.Contains(e.Error(), "hidden") || !strings.Contains(e.Error(), "SPEECH_URL") {
			t.Errorf("%q: %v", address, e)
		}
	}
	if options, e := configure(map[string]string{"SPEECH_TOKEN": "two words"}, calls); e == nil || options.CaptionEngine != nil || strings.Contains(e.Error(), "two words") {
		t.Errorf("accepted a token that cannot be sent: %v", e)
	}
	// No engine is started when another setting keeps the server from starting.
	asked := len(stub.seen("/health"))
	for _, change := range []map[string]string{{"CAPTIONS_AUDIO_URL": "ws://captions.example.com"}, {"CAPTIONS_COMPANY_IDS": " "}, {"MINUTES_ENABLED": "true", "MINUTES_COMPANY_IDS": "three"}} {
		if options, e := configure(change, calls); e == nil || options.CaptionEngine != nil {
			t.Errorf("%v: engine %v, error %v", change, options.CaptionEngine, e)
		}
	}
	time.Sleep(50 * time.Millisecond)
	if len(stub.seen("/health")) != asked {
		t.Error("an engine was started for settings that were refused")
	}
	// Captions off: the address is not used and not judged.
	if options, e := configure(map[string]string{"CAPTIONS_ENABLED": "", "SPEECH_URL": "http://speech.example.com"}, calls); e != nil || options.CaptionEngine != nil {
		t.Errorf("captions off: engine %v, error %v", options.CaptionEngine, e)
	}
}

func TestConfigureCaptionsForMinutes(t *testing.T) {
	stub := newSpeechStub(t)
	calls := Options{LiveKitURL: "http://livekit:7880", LiveKitAPIKey: testLiveKitKey, LiveKitAPISecret: testLiveKitSecret}
	configure := speechSettings(t, map[string]string{"CAPTIONS_ENABLED": "true", "CAPTIONS_COMPANY_IDS": "one, two", "CAPTIONS_AUDIO_URL": "ws://app:8080",
		"SPEECH_URL": stub.server.URL, "SPEECH_TOKEN": "", "MINUTES_ENABLED": "true", "MINUTES_COMPANY_IDS": "",
		"INTELLIGENCE_SCRATCH_ROOT": "", "INTELLIGENCE_PYTHON": "", "INTELLIGENCE_WHISPER_SCRIPT": "", "INTELLIGENCE_WHISPER_MODEL": ""})
	allowed := func(options Options) string {
		server, out := &Server{opts: options}, []string{}
		for _, id := range []string{"one", "two", "three", "*", ""} {
			if server.minutesAllowed(id) {
				out = append(out, id)
			}
		}
		return strings.Join(out, ",")
	}
	for _, c := range []struct {
		change  map[string]string
		stored  []string
		allowed string
	}{
		{nil, []string{}, "one,two"},
		{map[string]string{"MINUTES_COMPANY_IDS": " , "}, []string{}, "one,two"},
		{map[string]string{"MINUTES_COMPANY_IDS": "*"}, []string{"*"}, "one,two"},
		{map[string]string{"MINUTES_COMPANY_IDS": " two "}, []string{"two"}, "two"},
		{map[string]string{"MINUTES_COMPANY_IDS": "two,one"}, []string{"two", "one"}, "one,two"},
		{map[string]string{"CAPTIONS_COMPANY_IDS": "*"}, []string{}, "one,two,three,*,"},
		{map[string]string{"CAPTIONS_COMPANY_IDS": "*", "MINUTES_COMPANY_IDS": "three, four"}, []string{"three", "four"}, "three"},
		{map[string]string{"CAPTIONS_COMPANY_IDS": "*", "MINUTES_COMPANY_IDS": "*"}, []string{"*"}, "one,two,three,*,"},
	} {
		options, e := configure(c.change, calls)
		if e != nil || !options.MinutesEnabled || !slices.Equal(options.MinutesCompanies, c.stored) || allowed(options) != c.allowed {
			t.Errorf("%v: enabled %v, companies %v, allowed %q, error %v", c.change, options.MinutesEnabled, options.MinutesCompanies, allowed(options), e)
		}
	}
	// Minutes are written from captions: both switches, and no company that
	// captions do not approve.
	for _, change := range []map[string]string{{"CAPTIONS_ENABLED": ""}, {"CAPTIONS_ENABLED": "false"}, {"MINUTES_COMPANY_IDS": "three"}, {"MINUTES_COMPANY_IDS": "one, three"}} {
		options, e := configure(change, calls)
		if e == nil || options.MinutesEnabled || options.CaptionEngine != nil || allowed(options) != "" {
			t.Errorf("%v: enabled %v, error %v", change, options.MinutesEnabled, e)
		} else if !strings.Contains(e.Error(), "MINUTES_") {
			t.Errorf("%v: %v", change, e)
		}
	}
	// Minutes off: the list is not used and not judged.
	for _, off := range []string{"", "false", "TRUE", "1"} {
		options, e := configure(map[string]string{"MINUTES_ENABLED": off, "MINUTES_COMPANY_IDS": "three"}, calls)
		if e != nil || options.MinutesEnabled || len(options.MinutesCompanies) != 0 || allowed(options) != "" || options.CaptionEngine == nil {
			t.Errorf("MINUTES_ENABLED=%q: enabled %v, companies %v, error %v", off, options.MinutesEnabled, options.MinutesCompanies, e)
		}
	}
	// Without an engine there are no minutes, whatever the switches say.
	options, e := configure(map[string]string{"SPEECH_URL": ""}, calls)
	if e != nil || options.CaptionEngine != nil || allowed(options) != "" {
		t.Errorf("no engine: allowed %q, error %v", allowed(options), e)
	}
	if allowed(Options{}) != "" {
		t.Error("minutes allowed without any setting")
	}
}

// awayCaptionEngine is an engine whose speech service may be away.
type awayCaptionEngine struct {
	*fakeCaptionEngine
	ready atomic.Bool
}

func (e *awayCaptionEngine) Ready() bool { return e.ready.Load() }
func (e *awayCaptionEngine) Languages() []string {
	if !e.ready.Load() {
		return []string{}
	}
	return e.fakeCaptionEngine.Languages()
}

// While the speech service is not verified, people read "captions are not
// available" and a start is refused; nothing breaks, and it ends by itself.
func TestCaptionsWaitForTheSpeechService(t *testing.T) {
	f := newCaptionFixture(t)
	engine := &awayCaptionEngine{fakeCaptionEngine: f.engine}
	f.s.opts.CaptionEngine, f.s.opts.MinutesEnabled = engine, true
	if status := f.status(f.ownerC); status["available"] != false || status["canStart"] != false {
		t.Fatalf("status while the service is away %v", status)
	} else if languages, list := status["languages"].([]any); !list || len(languages) != 0 {
		t.Fatalf("languages while the service is away %v", status["languages"])
	}
	st, b, _ := req(t, f.s, "POST", f.root+"/calls/"+f.call+"/captions", map[string]any{"retryKey": "away"}, f.ownerC)
	if st != 503 || errorCode(b) != "captions_unavailable" {
		t.Fatalf("start while the service is away: %d %v", st, b)
	}
	if settings := financeOK(t, f.s, "GET", f.root+"/caption-settings", nil, f.ownerC); settings["configured"] != false {
		t.Fatalf("settings while the service is away %v", settings)
	}
	// The switches of the deployment do not change while the service is away.
	if !f.s.captionsConfigured(f.cid) || !f.s.minutesAllowed(f.cid) {
		t.Fatal("a service that is away changed what the deployment allows")
	}
	engine.ready.Store(true)
	if status := f.status(f.ownerC); status["available"] != true || status["canStart"] != true || len(status["languages"].([]any)) != 3 {
		t.Fatalf("status when the service is back %v", status)
	}
	if settings := financeOK(t, f.s, "GET", f.root+"/caption-settings", nil, f.ownerC); settings["configured"] != true {
		t.Fatalf("settings when the service is back %v", settings)
	}
	if id := f.startCaptions(); id == "" {
		t.Fatal("no session when the service is back")
	}
}
