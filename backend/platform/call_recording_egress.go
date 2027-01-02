package platform

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// RecordingEgress is the recorder provider seam (T044.01). The production
// implementation drives LiveKit Egress (room composite to an MP4 file on a
// staging volume shared with this server); tests use a fake. Without a
// configured provider recording is unavailable: start requests are refused
// (503 recording_unavailable) and nothing is ever captured.
type RecordingEgress interface {
	// Start begins capturing the room and returns the provider egress id.
	Start(ctx context.Context, request RecordingEgressRequest) (string, error)
	// Find returns every egress of the room that writes this recording's
	// output, ended or not. A start whose answer was lost is adopted, never
	// started twice, and a stop ends all of them.
	Find(ctx context.Context, request RecordingEgressRequest) ([]RecordingEgressMatch, error)
	// Stop ends the egress; stopping an egress that already ended is not an
	// error.
	Stop(ctx context.Context, egressID string) error
	// Status reports the egress state and, once complete, its output.
	Status(ctx context.Context, egressID string) (RecordingEgressStatus, error)
	// OpenOutput opens a finished output named by Status for ingest;
	// fs.ErrNotExist when it is gone.
	OpenOutput(ctx context.Context, name string) (io.ReadCloser, error)
	// DiscardOutput removes the staged output after ingest (idempotent).
	DiscardOutput(ctx context.Context, name string) error
}

type RecordingEgressRequest struct {
	Room        string
	RecordingID string
	AudioOnly   bool
}

// Egress states as this server classifies them.
const (
	egressStarting = "starting"
	egressActive   = "active"
	egressEnding   = "ending"
	egressComplete = "complete"
	egressFailed   = "failed"
	// egressMissing: the provider does not know the egress (it crashed or
	// was lost); a running recording fails.
	egressMissing = "missing"
)

// RecordingEgressStatus: StartedAt and EndedAt are the recorder's own times
// of the output file (zero when it reports none).
type RecordingEgressStatus struct {
	State     string
	Output    string
	Size      int64
	StartedAt time.Time
	EndedAt   time.Time
}

// RecordingEgressMatch is one egress Find returned.
type RecordingEgressMatch struct{ ID, State string }

// liveKitEgressState maps a provider EgressStatus (protojson name or number).
func liveKitEgressState(raw any) string {
	switch v := raw.(type) {
	case string:
		switch strings.TrimPrefix(v, "EGRESS_") {
		case "STARTING":
			return egressStarting
		case "ACTIVE":
			return egressActive
		case "ENDING":
			return egressEnding
		case "COMPLETE", "LIMIT_REACHED":
			// A limit ends the egress with a finished file.
			return egressComplete
		case "FAILED", "ABORTED":
			return egressFailed
		}
	case float64:
		switch int(v) {
		case 0:
			return egressStarting
		case 1:
			return egressActive
		case 2:
			return egressEnding
		case 3, 6:
			return egressComplete
		case 4, 5:
			return egressFailed
		}
	case nil:
		// protojson omits the zero value (EGRESS_STARTING).
		return egressStarting
	}
	// An unknown status changes nothing.
	return ""
}

// liveKitEgressInfo is the part of a provider EgressInfo this server reads
// (from API responses and egress_* webhooks). Both protojson spellings are
// accepted.
type liveKitEgressInfo struct {
	EgressID         string              `json:"egressId"`
	EgressIDSnake    string              `json:"egress_id"`
	RoomName         string              `json:"roomName"`
	RoomNameSnake    string              `json:"room_name"`
	Status           any                 `json:"status"`
	FileResults      []liveKitEgressFile `json:"fileResults"`
	FileResultsSnake []liveKitEgressFile `json:"file_results"`
	Track            *liveKitTrackEgress `json:"track"`
}

// liveKitTrackEgress is the request of an egress of one single track.
type liveKitTrackEgress struct {
	WebsocketURL      string `json:"websocketUrl"`
	WebsocketURLSnake string `json:"websocket_url"`
}

// liveKitEgressFile is a FileInfo; its times are unix nanoseconds.
type liveKitEgressFile struct {
	Filename       string      `json:"filename"`
	Size           providerInt `json:"size"`
	StartedAt      providerInt `json:"startedAt"`
	StartedAtSnake providerInt `json:"started_at"`
	EndedAt        providerInt `json:"endedAt"`
	EndedAtSnake   providerInt `json:"ended_at"`
}

func providerNanos(values ...providerInt) time.Time {
	for _, v := range values {
		if v > 0 {
			return time.Unix(0, int64(v)).UTC()
		}
	}
	return time.Time{}
}

func (i liveKitEgressInfo) id() string {
	if i.EgressID != "" {
		return i.EgressID
	}
	return i.EgressIDSnake
}

func (i liveKitEgressInfo) status() RecordingEgressStatus {
	out := RecordingEgressStatus{State: liveKitEgressState(i.Status)}
	results := i.FileResults
	if len(results) == 0 {
		results = i.FileResultsSnake
	}
	if len(results) > 0 {
		f := results[0]
		out.Output, out.Size = filepath.Base(f.Filename), int64(f.Size)
		out.StartedAt, out.EndedAt = providerNanos(f.StartedAt, f.StartedAtSnake), providerNanos(f.EndedAt, f.EndedAtSnake)
	}
	return out
}

// recordingOutputPattern: outputs are named after the recording id only.
var recordingOutputPattern = regexp.MustCompile(`^rec_[0-9a-f]{32}\.mp4$`)

// LiveKitRecordingEgress drives LiveKit Egress over its server API. The
// egress service writes <OutputDir>/<recording id>.mp4; StagingRoot is the
// same volume as mounted on this server. Credentials are the LiveKit API key
// and secret already used for calls (environment only).
type LiveKitRecordingEgress struct {
	URL, APIKey, APISecret string
	OutputDir              string
	StagingRoot            string
	// ViewURL is the page that shows the call in a recording; "" is LiveKit's.
	ViewURL string
}

func (l *LiveKitRecordingEgress) call(ctx context.Context, operation string, grants map[string]any, body any) ([]byte, error) {
	target, e := url.Parse(l.URL)
	if e != nil {
		return nil, e
	}
	target.Path = "/twirp/livekit.Egress/" + operation
	token, e := signCallToken(liveKitClaims{Issuer: l.APIKey, Subject: "schach-recorder", NotBefore: time.Now().Unix() - 1, Expires: time.Now().Unix() + 60, Video: grants}, l.APISecret)
	if e != nil {
		return nil, e
	}
	data, e := json.Marshal(body)
	if e != nil {
		return nil, e
	}
	request, e := http.NewRequestWithContext(ctx, "POST", target.String(), strings.NewReader(string(data)))
	if e != nil {
		return nil, e
	}
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("Content-Type", "application/json")
	response, e := (&http.Client{Timeout: 15 * time.Second}).Do(request)
	if e != nil {
		return nil, e
	}
	defer response.Body.Close()
	data, _ = io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if response.StatusCode == 404 {
		return nil, errEgressNotFound
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		// Provider bodies are never logged or stored (fixed class only).
		return nil, errors.New("recording provider operation failed")
	}
	return data, nil
}

var errEgressNotFound = errors.New("recording egress not found")

func (l *LiveKitRecordingEgress) Start(ctx context.Context, request RecordingEgressRequest) (string, error) {
	name := request.RecordingID + ".mp4"
	if !recordingOutputPattern.MatchString(name) {
		return "", errors.New("invalid recording id")
	}
	body := map[string]any{
		"room_name": request.Room, "audio_only": request.AudioOnly,
		"file_outputs": []map[string]any{{"file_type": "MP4", "filepath": strings.TrimRight(l.OutputDir, "/") + "/" + name}},
	}
	if !request.AudioOnly && l.viewReady(ctx) {
		body["custom_base_url"] = l.ViewURL
	}
	data, e := l.call(ctx, "StartRoomCompositeEgress", map[string]any{"room": request.Room, "roomRecord": true}, body)
	if e != nil {
		return "", e
	}
	var info liveKitEgressInfo
	if json.Unmarshal(data, &info) != nil || info.id() == "" || len(info.id()) > 120 {
		return "", errors.New("recording provider answer unreadable")
	}
	return info.id(), nil
}

// viewReady: our own page of the recording answers. LiveKit's page leaves out
// everybody without a camera, but a recording with it is better than none.
func (l *LiveKitRecordingEgress) viewReady(ctx context.Context) bool {
	if l.ViewURL == "" {
		return false
	}
	request, e := http.NewRequestWithContext(ctx, "GET", l.ViewURL, nil)
	if e == nil {
		var response *http.Response
		if response, e = (&http.Client{Timeout: 3 * time.Second}).Do(request); e == nil {
			response.Body.Close()
			if response.StatusCode == 200 {
				return true
			}
		}
	}
	slog.Warn("recording page not reachable: this recording shows only people with a camera")
	return false
}

// Find looks for the egresses of the room that write this recording's file
// (the name is the recording's random id).
func (l *LiveKitRecordingEgress) Find(ctx context.Context, request RecordingEgressRequest) ([]RecordingEgressMatch, error) {
	data, e := l.call(ctx, "ListEgress", map[string]any{"roomRecord": true}, map[string]any{"room_name": request.Room})
	if errors.Is(e, errEgressNotFound) {
		return nil, nil
	}
	if e != nil {
		return nil, e
	}
	var listed struct {
		Items []json.RawMessage `json:"items"`
	}
	if json.Unmarshal(data, &listed) != nil {
		return nil, errors.New("recording provider answer unreadable")
	}
	var out []RecordingEgressMatch
	for _, raw := range listed.Items {
		var info liveKitEgressInfo
		if strings.Contains(string(raw), request.RecordingID) && json.Unmarshal(raw, &info) == nil && info.id() != "" && len(info.id()) <= 120 {
			out = append(out, RecordingEgressMatch{ID: info.id(), State: info.status().State})
		}
	}
	return out, nil
}

func (l *LiveKitRecordingEgress) Stop(ctx context.Context, egressID string) error {
	_, e := l.call(ctx, "StopEgress", map[string]any{"roomRecord": true}, map[string]any{"egress_id": egressID})
	if errors.Is(e, errEgressNotFound) {
		return nil
	}
	if e != nil {
		// LiveKit answers a stop of an egress that already ended with a
		// failed precondition; the status poll settles the state.
		status, statusErr := l.Status(ctx, egressID)
		if statusErr == nil && (egressEnded(status.State) || status.State == egressEnding) {
			return nil
		}
	}
	return e
}

func (l *LiveKitRecordingEgress) Status(ctx context.Context, egressID string) (RecordingEgressStatus, error) {
	data, e := l.call(ctx, "ListEgress", map[string]any{"roomRecord": true}, map[string]any{"egress_id": egressID})
	if errors.Is(e, errEgressNotFound) {
		return RecordingEgressStatus{State: egressMissing}, nil
	}
	if e != nil {
		return RecordingEgressStatus{}, e
	}
	var listed struct {
		Items []liveKitEgressInfo `json:"items"`
	}
	if json.Unmarshal(data, &listed) != nil {
		return RecordingEgressStatus{}, errors.New("recording provider answer unreadable")
	}
	for _, item := range listed.Items {
		if item.id() == egressID {
			return item.status(), nil
		}
	}
	return RecordingEgressStatus{State: egressMissing}, nil
}

func (l *LiveKitRecordingEgress) outputPath(name string) (string, error) {
	if !recordingOutputPattern.MatchString(name) || l.StagingRoot == "" {
		return "", errors.New("invalid recording output")
	}
	return filepath.Join(l.StagingRoot, name), nil
}

func (l *LiveKitRecordingEgress) OpenOutput(ctx context.Context, name string) (io.ReadCloser, error) {
	path, e := l.outputPath(name)
	if e != nil {
		return nil, fs.ErrNotExist
	}
	info, e := os.Lstat(path)
	if e != nil {
		return nil, e
	}
	if !info.Mode().IsRegular() {
		return nil, errors.New("invalid recording output")
	}
	return os.Open(path)
}

func (l *LiveKitRecordingEgress) DiscardOutput(ctx context.Context, name string) error {
	path, e := l.outputPath(name)
	if e != nil {
		return nil
	}
	if e := os.Remove(path); e != nil && !errors.Is(e, os.ErrNotExist) {
		return e
	}
	return nil
}

// configureRecording reads RECORDING_EGRESS (empty or "livekit"),
// RECORDING_EGRESS_OUTPUT_DIR (the output directory inside the egress
// service, default /out), RECORDING_STAGING_ROOT (the same volume on this
// server), RECORDING_COMPANY_IDS (the approved companies, comma separated,
// or * for all), RECORDING_RETENTION_DAYS (1 to 90, default 10),
// RECORDING_MAX_BYTES and RECORDING_KEEP_PART_BEFORE_WITHDRAWAL (false by
// default: a withdrawal discards the whole recording). RECORDING_VIEW_URL is
// the private address of recording.html, the page that shows the call in the
// recording, as the egress service reaches it. Empty: LiveKit's own page.
// LiveKit Egress needs the calling configuration (LIVEKIT_*). Anything
// inconsistent refuses to start; an empty RECORDING_EGRESS leaves recording
// unavailable (fail closed).
func configureRecording(options *Options) error {
	if raw := strings.TrimSpace(os.Getenv("RECORDING_RETENTION_DAYS")); raw != "" {
		n, e := strconv.Atoi(raw)
		if e != nil || n < 1 || n > maxRecordingRetentionDays {
			return invalid("RECORDING_RETENTION_DAYS must be between 1 and 90.")
		}
		options.RecordingRetentionDays = n
	}
	if raw := strings.TrimSpace(os.Getenv("RECORDING_MAX_BYTES")); raw != "" {
		n, e := strconv.ParseInt(raw, 10, 64)
		if e != nil || n < 1<<20 {
			return invalid("RECORDING_MAX_BYTES must be at least 1048576.")
		}
		options.RecordingMaxBytes = n
	}
	switch provider := strings.TrimSpace(os.Getenv("RECORDING_EGRESS")); provider {
	case "":
		return nil
	case "livekit":
		if options.LiveKitURL == "" || options.LiveKitAPIKey == "" || len(options.LiveKitAPISecret) < 32 {
			return invalid("RECORDING_EGRESS=livekit needs LIVEKIT_INTERNAL_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET.")
		}
		if options.MediaStore == nil || options.MediaScanner == nil {
			return invalid("RECORDING_EGRESS=livekit needs the media store (MEDIA_ROOT or S3) and the scanner (CLAMAV_ADDRESS).")
		}
		root := strings.TrimSpace(os.Getenv("RECORDING_STAGING_ROOT"))
		if root == "" || !filepath.IsAbs(root) {
			return invalid("RECORDING_EGRESS=livekit needs RECORDING_STAGING_ROOT, an absolute path to the egress output volume.")
		}
		output := strings.TrimSpace(os.Getenv("RECORDING_EGRESS_OUTPUT_DIR"))
		if output == "" {
			output = "/out"
		}
		if !strings.HasPrefix(output, "/") {
			return invalid("RECORDING_EGRESS_OUTPUT_DIR must be an absolute path inside the egress service.")
		}
		for _, id := range strings.Split(os.Getenv("RECORDING_COMPANY_IDS"), ",") {
			if id = strings.TrimSpace(id); id != "" {
				options.RecordingCompanies = append(options.RecordingCompanies, id)
			}
		}
		if len(options.RecordingCompanies) == 0 {
			return invalid("RECORDING_EGRESS=livekit needs RECORDING_COMPANY_IDS, the companies approved for recording (or *).")
		}
		view := strings.TrimSpace(os.Getenv("RECORDING_VIEW_URL"))
		if address, e := url.Parse(view); view != "" && (e != nil || !in(address.Scheme, "http", "https") || address.User != nil || address.RawQuery != "" || address.Fragment != "" || !privateHost(address.Hostname())) {
			return invalid("RECORDING_VIEW_URL must be the private http:// or https:// address of recording.html.")
		}
		options.RecordingEgress = &LiveKitRecordingEgress{URL: options.LiveKitURL, APIKey: options.LiveKitAPIKey, APISecret: options.LiveKitAPISecret, OutputDir: output, StagingRoot: root, ViewURL: view}
		switch strings.TrimSpace(os.Getenv("RECORDING_KEEP_PART_BEFORE_WITHDRAWAL")) {
		case "", "false":
		case "true":
			options.RecordingKeepPart = true
		default:
			return invalid("RECORDING_KEEP_PART_BEFORE_WITHDRAWAL must be true or false.")
		}
		// Without ffmpeg and ffprobe a recording somebody withdrew from is
		// always discarded in full.
		options.RecordingTrimmer = newFFmpegTrimmer()
		options.RecordingWorkDir = filepath.Join(root, ".work")
		return nil
	default:
		return invalid(fmt.Sprintf("RECORDING_EGRESS must be empty or livekit, not %q.", provider))
	}
}
