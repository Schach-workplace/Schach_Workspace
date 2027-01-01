package platform

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Meeting minutes M1-T03: the second speech engine. It sends every sentence
// to the speech service of docs/meeting-minutes/DECISIONS.md, a container on
// the company's own private network that loads its model once. Sound and text
// never leave that network and are never logged, and neither is the token.

const (
	// speechAudioLimit is 30 s of 16 kHz mono 16 bit sound, the most the
	// service takes in one request.
	speechAudioLimit     = 960000
	speechAnswerLimit    = 64 << 10
	speechRequestTimeout = 60 * time.Second
	speechVerifyTimeout  = 5 * time.Second
	// speechVerifyPause is the time between two questions to a service that
	// is not ready.
	speechVerifyPause = 3 * time.Second
)

var (
	// errSpeechBusy: the service could not hear this sentence right now (it
	// is busy, still loads its model, failed or cannot be reached). The same
	// sentence may be sent again later.
	errSpeechBusy = errors.New("speech service busy")
	// errSpeechRefused: the service will never take this request as it is.
	errSpeechRefused = errors.New("speech service refused")

	speechLabelPattern = regexp.MustCompile(`^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$`)
	speechCodePattern  = regexp.MustCompile(`^[a-z_]{1,40}$`)
)

// speechHost: a loopback or private address, an internal domain, or the
// single-label name of a container on the same private network.
func speechHost(host string) bool {
	if net.ParseIP(host) == nil && !strings.Contains(host, ".") && !speechLabelPattern.MatchString(host) {
		return false
	}
	return privateHost(host)
}

// speechAddress checks SPEECH_URL and SPEECH_TOKEN. Its errors name the
// setting and never repeat its value.
func speechAddress(rawURL, token string) (*url.URL, error) {
	base, e := url.Parse(strings.TrimSpace(rawURL))
	if e != nil || !in(base.Scheme, "http", "https") || base.Opaque != "" || base.User != nil || base.RawQuery != "" || base.ForceQuery || base.Fragment != "" ||
		!in(base.Path, "", "/") || strings.HasSuffix(base.Host, ":") || !speechHost(base.Hostname()) {
		return nil, invalid("SPEECH_URL must be the private http:// or https:// address of the speech service, without a path.")
	}
	if len(token) > 512 {
		return nil, invalid("SPEECH_TOKEN must be at most 512 characters.")
	}
	for _, c := range []byte(token) {
		if c < 0x21 || c > 0x7e {
			return nil, invalid("SPEECH_TOKEN must be printable characters without spaces.")
		}
	}
	return base, nil
}

// httpCaptionEngine is the speech service as a CaptionEngine. The service
// loads its model for minutes and may restart, so the engine is never lost:
// it asks /health and /languages in the background until both answer, and
// again after the service went away. While the service is not verified no
// sound is sent.
type httpCaptionEngine struct {
	base, host, token string
	client            *http.Client
	pause             time.Duration

	mu        sync.Mutex
	ready     bool
	identity  string
	languages []string

	wake chan struct{}
	stop context.CancelFunc
	done chan struct{}
	once sync.Once
}

// newSpeechCaptionEngine fails only for a badly formed address or token. The
// engine it returns verifies the service by itself.
func newSpeechCaptionEngine(rawURL, token string) (CaptionEngine, error) {
	engine, e := startSpeechCaptionEngine(rawURL, token, speechVerifyPause)
	if e != nil {
		return nil, e
	}
	return engine, nil
}

func startSpeechCaptionEngine(rawURL, token string, pause time.Duration) (*httpCaptionEngine, error) {
	base, e := speechAddress(rawURL, token)
	if e != nil {
		return nil, e
	}
	// No proxy from the environment: the sound goes straight to the private
	// address. The service closes idle connections after 60 s.
	transport := &http.Transport{
		Proxy:               nil,
		DialContext:         (&net.Dialer{Timeout: 5 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		TLSHandshakeTimeout: 5 * time.Second,
		MaxIdleConns:        16,
		MaxIdleConnsPerHost: 16,
		IdleConnTimeout:     30 * time.Second,
		DisableCompression:  true,
	}
	ctx, cancel := context.WithCancel(context.Background())
	h := &httpCaptionEngine{base: base.Scheme + "://" + base.Host, host: base.Hostname(), token: token, pause: pause,
		client: &http.Client{Transport: transport, Timeout: speechRequestTimeout,
			// A redirect could lead the sound anywhere: it is never followed.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		wake: make(chan struct{}, 1), stop: cancel, done: make(chan struct{})}
	go h.watch(ctx)
	return h, nil
}

// Close ends the background verification. A closed engine stays not ready.
func (h *httpCaptionEngine) Close() {
	h.once.Do(func() {
		h.stop()
		<-h.done
		h.mu.Lock()
		h.ready = false
		h.mu.Unlock()
		h.client.CloseIdleConnections()
	})
}

// Ready: the service answered /health and /languages and has not gone away
// since. Identity and Languages keep their last good values while it is away.
func (h *httpCaptionEngine) Ready() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.ready
}

func (h *httpCaptionEngine) Identity() string {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.identity
}

func (h *httpCaptionEngine) Languages() []string {
	h.mu.Lock()
	defer h.mu.Unlock()
	return append([]string{}, h.languages...)
}

// lost: the service went away; no sound is sent until it is verified again.
func (h *httpCaptionEngine) lost() {
	h.mu.Lock()
	h.ready = false
	h.mu.Unlock()
	select {
	case h.wake <- struct{}{}:
	default:
	}
}

// watch verifies at once, then every pause until the service answers, and
// again whenever lost wakes it.
func (h *httpCaptionEngine) watch(ctx context.Context) {
	defer close(h.done)
	said := ""
	for {
		problem := h.verify(ctx)
		if ctx.Err() != nil {
			return
		}
		if problem == "" {
			if said != "ready" {
				slog.Info("speech service ready", "host", h.host)
			}
			said = "ready"
			select {
			case <-ctx.Done():
				return
			case <-h.wake:
			}
			continue
		}
		if said != problem {
			slog.Warn("live captions wait: the speech service is not ready", "host", h.host, "reason", problem)
		}
		said = problem
		wait := time.NewTimer(h.pause)
		select {
		case <-ctx.Done():
			wait.Stop()
			return
		case <-wait.C:
		}
	}
}

// verify asks the service who it is and which languages its model supports.
// It answers "" when both are known, else a short reason for the log.
func (h *httpCaptionEngine) verify(ctx context.Context) string {
	ctx, cancel := context.WithTimeout(ctx, speechVerifyTimeout)
	defer cancel()
	var health struct {
		OK       bool   `json:"ok"`
		Identity string `json:"identity"`
	}
	var list struct {
		Languages []string `json:"languages"`
	}
	problem := h.ask(ctx, "/health", &health)
	if problem == "" && (!health.OK || !speechIdentity(health.Identity)) {
		problem = "invalid_answer"
	}
	if problem == "" {
		problem = h.ask(ctx, "/languages", &list)
	}
	if problem == "" && (len(list.Languages) == 0 || len(list.Languages) > 200 || slices.ContainsFunc(list.Languages, func(code string) bool { return !captionLanguagePattern.MatchString(code) })) {
		problem = "invalid_answer"
	}
	if problem != "" {
		h.mu.Lock()
		h.ready = false
		h.mu.Unlock()
		return problem
	}
	slices.Sort(list.Languages)
	h.mu.Lock()
	old := h.identity
	h.identity, h.languages, h.ready = health.Identity, slices.Compact(list.Languages), true
	h.mu.Unlock()
	if old != "" && old != health.Identity {
		slog.Warn("the speech service loaded another model", "old", old, "new", health.Identity)
	}
	return ""
}

// speechIdentity: a name that fits the session's engine column and a log line.
func speechIdentity(identity string) bool {
	if identity == "" || !utf8.ValidString(identity) || utf8.RuneCountInString(identity) > 200 {
		return false
	}
	return !strings.ContainsFunc(identity, func(r rune) bool { return r < 0x20 || r == 0x7f })
}

func (h *httpCaptionEngine) ask(ctx context.Context, path string, out any) string {
	request, e := http.NewRequestWithContext(ctx, http.MethodGet, h.base+path, nil)
	if e != nil {
		return "unreachable"
	}
	if h.token != "" {
		request.Header.Set("Authorization", "Bearer "+h.token)
	}
	response, e := h.client.Do(request)
	if e != nil {
		return "unreachable"
	}
	defer response.Body.Close()
	raw, e := io.ReadAll(io.LimitReader(response.Body, speechAnswerLimit+1))
	if response.StatusCode != http.StatusOK {
		return speechErrorCode(response.StatusCode, raw)
	}
	if e != nil || len(raw) > speechAnswerLimit || json.Unmarshal(raw, out) != nil {
		return "invalid_answer"
	}
	return ""
}

// speechErrorCode is the service's own error code when it is well formed,
// else the status. Nothing else of an answer reaches an error or the log.
func speechErrorCode(status int, raw []byte) string {
	var body struct {
		Error string `json:"error"`
	}
	if json.Unmarshal(raw, &body) == nil && speechCodePattern.MatchString(body.Error) {
		return body.Error
	}
	return "http_" + strconv.Itoa(status)
}

// Transcribe sends the sentence as raw samples (signed 16 bit, little endian,
// mono, 16 kHz). An error that wraps errSpeechBusy means "later": the same
// sentence may be sent again. An error that wraps errSpeechRefused is final.
// A cancelled or expired ctx comes back as the ctx's own error.
func (h *httpCaptionEngine) Transcribe(ctx context.Context, audio CaptionAudio) (CaptionText, error) {
	size := len(audio.PCM) * 2
	if size > speechAudioLimit {
		return CaptionText{}, fmt.Errorf("%w: too_long", errSpeechRefused)
	}
	h.mu.Lock()
	ready, known := h.ready, slices.Contains(h.languages, audio.Language)
	h.mu.Unlock()
	if !ready {
		return CaptionText{}, fmt.Errorf("%w: not_ready", errSpeechBusy)
	}
	sound := make([]byte, 0, size)
	for _, v := range audio.PCM {
		sound = binary.LittleEndian.AppendUint16(sound, uint16(v))
	}
	target := h.base + "/transcribe"
	// The service takes only a language of its own list; without one it
	// detects the language.
	if audio.Language != "" && known {
		target += "?language=" + url.QueryEscape(audio.Language)
	}
	// A bytes.Reader gives the request its Content-Length, which the service
	// requires.
	request, e := http.NewRequestWithContext(ctx, http.MethodPost, target, bytes.NewReader(sound))
	if e != nil {
		return CaptionText{}, fmt.Errorf("%w: invalid_request", errSpeechRefused)
	}
	request.Header.Set("Content-Type", "application/octet-stream")
	if h.token != "" {
		request.Header.Set("Authorization", "Bearer "+h.token)
	}
	// CaptionAudio has no hint words yet: the X-Speech-Hints header is added by the minutes task.
	response, e := h.client.Do(request)
	if e != nil {
		return CaptionText{}, h.failed(ctx)
	}
	defer response.Body.Close()
	raw, e := io.ReadAll(io.LimitReader(response.Body, speechAnswerLimit+1))
	if response.StatusCode != http.StatusOK {
		code := speechErrorCode(response.StatusCode, raw)
		switch {
		case response.StatusCode == http.StatusServiceUnavailable:
			h.lost()
			return CaptionText{}, fmt.Errorf("%w: %s", errSpeechBusy, code)
		case response.StatusCode == http.StatusTooManyRequests || response.StatusCode >= 500:
			return CaptionText{}, fmt.Errorf("%w: %s", errSpeechBusy, code)
		}
		return CaptionText{}, fmt.Errorf("%w: %s", errSpeechRefused, code)
	}
	if e != nil {
		return CaptionText{}, h.failed(ctx)
	}
	var heard struct {
		Language string  `json:"language"`
		Text     string  `json:"text"`
		StartMS  float64 `json:"startMs"`
		EndMS    float64 `json:"endMs"`
	}
	if len(raw) > speechAnswerLimit || json.Unmarshal(raw, &heard) != nil {
		return CaptionText{}, fmt.Errorf("%w: invalid_answer", errSpeechRefused)
	}
	// The same bounds as the local engine: times lie within the sentence.
	duration := lengthOf(len(audio.PCM)).Milliseconds()
	out := CaptionText{Text: heard.Text, Language: heard.Language}
	if !captionLanguagePattern.MatchString(out.Language) {
		out.Language = ""
	}
	out.StartMS = int64(min(max(heard.StartMS, 0), float64(duration)))
	out.EndMS = int64(min(max(heard.EndMS, float64(out.StartMS)), float64(duration)))
	return out, nil
}

// failed: the request did not get its answer. When the caller gave up, that
// is the caller's error; else the service is away and is verified again.
func (h *httpCaptionEngine) failed(ctx context.Context) error {
	if e := ctx.Err(); e != nil {
		return e
	}
	h.lost()
	return fmt.Errorf("%w: unreachable", errSpeechBusy)
}
