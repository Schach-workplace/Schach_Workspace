package platform

import (
	"context"
	"encoding/binary"
	"log/slog"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// T045.01: the speech engine. There are two production engines, both
// self-hosted. The first is the Whisper integration already used for voice
// notes (LocalWhisper): a pinned, offline, multilingual faster-whisper model
// run as a local process for every sentence. The second (SPEECH_URL,
// call_captions_speech.go) sends the sentence to the company's own speech
// service on the private network, which keeps its model loaded. There is no
// cloud engine and no setting to name one.

// CaptionAudio is one utterance: 16 kHz mono PCM. Language "" lets the engine
// detect it. Before is the language that this person spoke just now ("": not
// known): a short sentence alone says little about its language.
type CaptionAudio struct {
	PCM      []int16
	Language string
	Before   string
}

// CaptionText is what the engine heard; times count from the utterance start.
type CaptionText struct {
	Text, Language string
	StartMS, EndMS int64
}

type CaptionEngine interface {
	Transcribe(ctx context.Context, audio CaptionAudio) (CaptionText, error)
	// Languages are the language codes the loaded model really supports.
	Languages() []string
	// Identity names the engine and model in the session and the audit.
	Identity() string
}

// CaptionClip is one utterance within an audio that holds several, in samples:
// from Start until before End.
type CaptionClip struct{ Start, End int }

// captionPackEngine is an engine that hears several utterances of one person at
// once, with silence between them. The model always works through a window of
// 30 s, so six short sentences together cost hardly more than one, and it hears
// each of them better. The answer has one text for each clip, whose times count
// from the start of the clip.
type captionPackEngine interface {
	CaptionEngine
	TranscribeClips(ctx context.Context, audio CaptionAudio, clips []CaptionClip) ([]CaptionText, error)
}

// captionWorkersEngine is an engine that knows how many utterances it hears at
// the same time (0: it does not know). More would only wait there.
type captionWorkersEngine interface{ Workers() int }

// localCaptionEngine feeds utterances to LocalWhisper through short-lived
// private files in the scratch root.
type localCaptionEngine struct {
	whisper   *LocalWhisper
	root      string
	languages []string
}

const captionScratchPrefix = "schach-captions-"

var captionLanguagePattern = regexp.MustCompile(`^[a-z]{2,3}$`)

// Languages asks the installed engine which languages its model supports.
func (p *LocalWhisper) Languages(ctx context.Context) ([]string, error) {
	raw, e := intelligenceCommand(ctx, p.Python, p.Script, "--model", p.Model, "--languages")
	if e != nil {
		return nil, e
	}
	var body struct {
		Languages []string `json:"languages"`
	}
	if strictIntelligenceJSON(raw, &body) != nil || len(body.Languages) == 0 || len(body.Languages) > 200 {
		return nil, intelligenceError(422, "invalid_output")
	}
	for _, code := range body.Languages {
		if !captionLanguagePattern.MatchString(code) {
			return nil, intelligenceError(422, "invalid_output")
		}
	}
	slices.Sort(body.Languages)
	return slices.Compact(body.Languages), nil
}

func (l *localCaptionEngine) Languages() []string { return slices.Clone(l.languages) }
func (l *localCaptionEngine) Identity() string {
	return l.whisper.Identity.Name + "@" + l.whisper.Identity.Digest
}

func (l *localCaptionEngine) Transcribe(ctx context.Context, audio CaptionAudio) (CaptionText, error) {
	dir, e := os.MkdirTemp(l.root, captionScratchPrefix)
	if e != nil {
		return CaptionText{}, e
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "audio.wav")
	if e := os.WriteFile(path, captionWAV(audio.PCM), 0600); e != nil {
		return CaptionText{}, e
	}
	duration := lengthOf(len(audio.PCM)).Milliseconds()
	heard, e := l.whisper.Transcribe(ctx, TranscriptionInput{Path: path, SourceKey: "caption", Language: audio.Language, DurationMS: duration})
	if e != nil {
		return CaptionText{}, e
	}
	out := CaptionText{Language: heard.Language}
	if !captionLanguagePattern.MatchString(out.Language) {
		out.Language = ""
	}
	parts := make([]string, 0, len(heard.Segments))
	for i, segment := range heard.Segments {
		if i == 0 {
			out.StartMS = min(max(segment.StartMS, 0), duration)
		}
		out.EndMS = min(max(segment.EndMS, out.StartMS), duration)
		parts = append(parts, segment.Text)
	}
	out.Text = strings.Join(parts, " ")
	return out, nil
}

// captionWAV is a canonical 16 kHz mono 16-bit WAV file.
func captionWAV(pcm []int16) []byte {
	size := len(pcm) * 2
	out := make([]byte, 0, 44+size)
	out = append(out, "RIFF"...)
	out = binary.LittleEndian.AppendUint32(out, uint32(36+size))
	out = append(out, "WAVEfmt "...)
	out = binary.LittleEndian.AppendUint32(out, 16)
	out = binary.LittleEndian.AppendUint16(out, 1)
	out = binary.LittleEndian.AppendUint16(out, 1)
	out = binary.LittleEndian.AppendUint32(out, captionRate)
	out = binary.LittleEndian.AppendUint32(out, captionRate*2)
	out = binary.LittleEndian.AppendUint16(out, 2)
	out = binary.LittleEndian.AppendUint16(out, 16)
	out = append(out, "data"...)
	out = binary.LittleEndian.AppendUint32(out, uint32(size))
	for _, v := range pcm {
		out = binary.LittleEndian.AppendUint16(out, uint16(v))
	}
	return out
}

// sweepCaptionScratch removes audio files a killed process left behind (a
// running transcription is far younger than the cutoff).
func sweepCaptionScratch(root string, cutoff time.Time) {
	rows, e := os.ReadDir(root)
	if e != nil {
		return
	}
	for _, entry := range rows {
		if info, e := entry.Info(); e == nil && entry.IsDir() && strings.HasPrefix(entry.Name(), captionScratchPrefix) && info.ModTime().Before(cutoff) {
			_ = os.RemoveAll(filepath.Join(root, entry.Name()))
		}
	}
}

// privateHost: the address stays inside the company's own infrastructure: a
// loopback or private address, a bare service name, or an internal domain.
func privateHost(host string) bool {
	if ip := net.ParseIP(host); ip != nil {
		return ip.IsLoopback() || ip.IsPrivate()
	}
	if host == "" {
		return false
	}
	if !strings.Contains(host, ".") {
		return true
	}
	for _, suffix := range []string{".internal", ".local", ".localhost", ".svc"} {
		if strings.HasSuffix(strings.ToLower(host), suffix) {
			return true
		}
	}
	return false
}

func captionSetting(name string, fallback, low, high int) (int, error) {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return fallback, nil
	}
	n, e := strconv.Atoi(raw)
	if e != nil || n < low || n > high {
		return 0, invalid(name + " must be between " + strconv.Itoa(low) + " and " + strconv.Itoa(high) + ".")
	}
	return n, nil
}

// configureCaptions reads CAPTIONS_ENABLED ("true"), CAPTIONS_COMPANY_IDS
// (the approved companies, comma separated, or * for all), CAPTIONS_AUDIO_URL
// (the private ws:// or wss:// address under which the LiveKit egress service
// reaches this server process), CAPTIONS_AUDIO_RATE and
// CAPTIONS_AUDIO_CHANNELS (the PCM format of track egress), and the bounds
// CAPTIONS_CONCURRENCY and CAPTIONS_MAX_SESSIONS.
// CAPTIONS_ASK_EACH_PERSON=true asks each person before they are captioned.
//
// With SPEECH_URL the engine is the speech service at that private http://
// or https:// address (SPEECH_TOKEN: the secret shared with it). Without it
// the engine is the voice note Whisper (INTELLIGENCE_PYTHON,
// INTELLIGENCE_WHISPER_SCRIPT, INTELLIGENCE_WHISPER_MODEL,
// INTELLIGENCE_SCRATCH_ROOT), started once for every sentence.
//
// MINUTES_ENABLED ("true") switches on the minutes of meetings and needs
// CAPTIONS_ENABLED. MINUTES_COMPANY_IDS are the companies that may use them
// (comma separated; empty or *: every company approved for captions); each
// of them must be approved for captions too.
//
// Inconsistent settings refuse to start, and so does a SPEECH_URL that is
// not a private address without a path. A local engine that is missing or
// does not verify leaves captions unavailable (fail closed) without keeping
// the application from starting, like the other local providers. A speech
// service that does not answer yet leaves captions unavailable until it
// does: the engine keeps asking.
func configureCaptions(options *Options) error {
	minutes := os.Getenv("MINUTES_ENABLED") == "true"
	if !minutes {
		keepMinutesSwept(options)
	}
	if os.Getenv("CAPTIONS_ENABLED") != "true" {
		if minutes {
			return invalid("MINUTES_ENABLED needs CAPTIONS_ENABLED: minutes are written from what the captions hear.")
		}
		return nil
	}
	if options.LiveKitURL == "" || options.LiveKitAPIKey == "" || len(options.LiveKitAPISecret) < 32 {
		return invalid("CAPTIONS_ENABLED needs LIVEKIT_INTERNAL_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET.")
	}
	companies := []string{}
	for _, id := range strings.Split(os.Getenv("CAPTIONS_COMPANY_IDS"), ",") {
		if id = strings.TrimSpace(id); id != "" {
			companies = append(companies, id)
		}
	}
	if len(companies) == 0 {
		return invalid("CAPTIONS_ENABLED needs CAPTIONS_COMPANY_IDS, the companies approved for captions (or *).")
	}
	base, e := url.Parse(strings.TrimSpace(os.Getenv("CAPTIONS_AUDIO_URL")))
	if e != nil || !in(base.Scheme, "ws", "wss") || base.User != nil || base.RawQuery != "" || base.Fragment != "" || strings.Trim(base.Path, "/") != "" || !privateHost(base.Hostname()) {
		return invalid("CAPTIONS_AUDIO_URL must be the private ws:// or wss:// address of this server, without a path.")
	}
	rate, e := captionSetting("CAPTIONS_AUDIO_RATE", 48000, captionRate, 48000)
	if e != nil {
		return e
	}
	if rate%captionRate != 0 {
		return invalid("CAPTIONS_AUDIO_RATE must be 16000, 32000 or 48000.")
	}
	channels, e := captionSetting("CAPTIONS_AUDIO_CHANNELS", 2, 1, 2)
	if e != nil {
		return e
	}
	concurrency, e := captionSetting("CAPTIONS_CONCURRENCY", defaultCaptionConcurrency, 1, 16)
	if e != nil {
		return e
	}
	sessions, e := captionSetting("CAPTIONS_MAX_SESSIONS", defaultCaptionMaxSessions, 1, 32)
	if e != nil {
		return e
	}
	minutesCompanies := []string{}
	if minutes {
		for _, id := range strings.Split(os.Getenv("MINUTES_COMPANY_IDS"), ",") {
			if id = strings.TrimSpace(id); id == "" {
				continue
			}
			if id != "*" && !in("*", companies...) && !in(id, companies...) {
				return invalid("MINUTES_COMPANY_IDS names a company that CAPTIONS_COMPANY_IDS does not approve for captions.")
			}
			minutesCompanies = append(minutesCompanies, id)
		}
	}
	speech, token := strings.TrimSpace(os.Getenv("SPEECH_URL")), strings.TrimSpace(os.Getenv("SPEECH_TOKEN"))
	if speech != "" {
		// Every setting is checked before the engine starts its background work.
		if _, e := speechAddress(speech, token); e != nil {
			return e
		}
	}
	options.MinutesEnabled, options.MinutesCompanies = minutes, minutesCompanies
	if minutes {
		if e := configureMinutesSpool(options); e != nil {
			return e
		}
		if options.MinutesSpoolRoot == "" {
			slog.Warn("meeting minutes unavailable: MINUTES_SPOOL_ROOT is not set")
		}
	}
	var engine CaptionEngine
	if speech != "" {
		if engine, e = newSpeechCaptionEngine(speech, token); e != nil {
			return e
		}
	} else if engine = newLocalCaptionEngine(); engine == nil {
		slog.Warn("live captions unavailable: the local speech engine is not configured or did not verify")
		return nil
	}
	options.CaptionEngine = engine
	options.CaptionAudio = newLiveKitCaptionAudio(*options, strings.TrimSuffix(base.String(), "/"), rate, channels)
	options.CaptionAsk = os.Getenv("CAPTIONS_ASK_EACH_PERSON") == "true"
	options.CaptionCompanies, options.CaptionConcurrency, options.CaptionMaxSessions = companies, concurrency, sessions
	return nil
}

// configureMinutesSpool reads where sentences of the minutes wait: a folder of
// its own, or "minutes" in the scratch folder. A server without one starts all
// the same; it has no minutes then.
func configureMinutesSpool(options *Options) error {
	root := strings.TrimSpace(os.Getenv("MINUTES_SPOOL_ROOT"))
	if scratch := strings.TrimSpace(os.Getenv("INTELLIGENCE_SCRATCH_ROOT")); root == "" && scratch != "" {
		root = filepath.Join(scratch, "minutes")
	}
	if root != "" && !filepath.IsAbs(root) {
		return invalid("MINUTES_SPOOL_ROOT must be an absolute path.")
	}
	options.MinutesSpoolRoot = root
	raw := strings.TrimSpace(os.Getenv("MINUTES_SPOOL_MAX_BYTES"))
	if raw == "" {
		return nil
	}
	limit, e := strconv.ParseInt(raw, 10, 64)
	if e != nil || limit < minutesSpoolLeastBytes {
		return invalid("MINUTES_SPOOL_MAX_BYTES must be a number of bytes, at least 16777216 (16 MiB).")
	}
	options.MinutesSpoolMaxBytes = limit
	return nil
}

// keepMinutesSwept: minutes are switched off on this server, but sentences from
// before may still wait in the folder. The line goes on with it, so that they
// are deleted in time. A folder that is not there is not made, and a setting
// that is wrong does not stop a server without minutes.
func keepMinutesSwept(options *Options) {
	left := Options{}
	if configureMinutesSpool(&left) != nil || left.MinutesSpoolRoot == "" {
		return
	}
	if info, e := os.Lstat(left.MinutesSpoolRoot); e == nil && info.IsDir() {
		options.MinutesSpoolRoot, options.MinutesSpoolMaxBytes = left.MinutesSpoolRoot, left.MinutesSpoolMaxBytes
	}
}

// newLocalCaptionEngine builds the engine from the voice note Whisper
// settings, or returns nil when any part is missing or fails verification.
func newLocalCaptionEngine() CaptionEngine {
	root := os.Getenv("INTELLIGENCE_SCRATCH_ROOT")
	real, e := filepath.EvalSymlinks(root)
	info, statErr := os.Lstat(root)
	if !filepath.IsAbs(root) || e != nil || real != filepath.Clean(root) || statErr != nil || !info.IsDir() || info.Mode().Perm() != 0700 {
		return nil
	}
	whisper := &LocalWhisper{Python: os.Getenv("INTELLIGENCE_PYTHON"), Script: os.Getenv("INTELLIGENCE_WHISPER_SCRIPT"), Model: os.Getenv("INTELLIGENCE_WHISPER_MODEL"),
		Identity: ProviderIdentity{Name: "local-whisper-tiny", Digest: localWhisperModelDigest}}
	for _, path := range []string{whisper.Python, whisper.Script, whisper.Model} {
		if !filepath.IsAbs(path) {
			return nil
		}
		if _, e := os.Stat(path); e != nil {
			return nil
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	// --languages verifies the pinned versions and model files first, like
	// --verify, then reads the loaded model's own language list.
	languages, e := whisper.Languages(ctx)
	if e != nil {
		return nil
	}
	sweepCaptionScratch(root, time.Now().Add(-10*time.Minute))
	return &localCaptionEngine{whisper: whisper, root: root, languages: languages}
}

// localWhisperModelDigest is the SHA-256 of the pinned model.bin
// (backend/tools/whisper_transcribe.py checks the file).
const localWhisperModelDigest = "dcb76c6586fc06cbdac6dd21f14cfd129cc4cdd9dce19bf4ffa62e59cbe6e6d1"
