package platform

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// The production caption audio source: LiveKit track egress to a WebSocket.
// For each consenting speaker the server finds that participant's microphone
// track by the identity it minted, asks the self-hosted egress service to
// stream only that track, and receives raw PCM on captionAudioPath. No other
// track is ever subscribed for captions.
//
// The egress service authenticates with a single-use random address: it is
// valid for one connection within captionConnectLimit and only while the
// speaker's capture is open. Closing a stream closes the socket first, so no
// further audio is accepted, and then stops the egress.

const (
	captionAudioPath    = "/api/internal/connect/captions/audio/"
	captionConnectLimit = 20 * time.Second
	captionStreamChunks = 64
	captionStreamSecret = 32 // bytes
	captionFrameLimit   = 64 << 10
	captionStopAttempts = 6
)

// captionStopRetry is the first wait between attempts to stop an egress.
var captionStopRetry = time.Second

type liveKitCaptionAudio struct {
	// provider is used only for its LiveKit room service client.
	provider       *Server
	egress         *LiveKitRecordingEgress
	base           string
	rate, channels int

	mu      sync.Mutex
	waiting map[string]*liveKitCaptionStream
}

func newLiveKitCaptionAudio(options Options, base string, rate, channels int) *liveKitCaptionAudio {
	provider := Options{LiveKitURL: options.LiveKitURL, LiveKitAPIKey: options.LiveKitAPIKey, LiveKitAPISecret: options.LiveKitAPISecret}
	return &liveKitCaptionAudio{provider: &Server{opts: provider}, egress: &LiveKitRecordingEgress{URL: options.LiveKitURL, APIKey: options.LiveKitAPIKey, APISecret: options.LiveKitAPISecret},
		base: base, rate: rate, channels: channels, waiting: map[string]*liveKitCaptionStream{}}
}

// owns: the egress carries one single track, and only to this server's own
// audio address. Wherever it was started, what it captures can go nowhere
// else, and take refuses it there unless this process asked for it. So the
// recordings' search for strays leaves it alone.
func (a *liveKitCaptionAudio) owns(info liveKitEgressInfo) bool {
	if info.Track == nil {
		return false
	}
	to := info.Track.WebsocketURL
	if to == "" {
		to = info.Track.WebsocketURLSnake
	}
	token, ours := strings.CutPrefix(to, a.base+captionAudioPath)
	secret, e := hex.DecodeString(token)
	return ours && e == nil && len(secret) == captionStreamSecret
}

type liveKitCaptionStream struct {
	source *liveKitCaptionAudio
	token  string
	ctx    context.Context
	cancel context.CancelFunc
	chunks chan CaptionChunk

	mu        sync.Mutex
	egressID  string
	connected bool
	ended     bool
}

func (s *liveKitCaptionStream) Chunks() <-chan CaptionChunk { return s.chunks }

// end closes the channel once; nothing may send after it.
func (s *liveKitCaptionStream) end() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.ended {
		s.ended = true
		close(s.chunks)
	}
}

func (s *liveKitCaptionStream) Close() {
	s.cancel()
	s.source.mu.Lock()
	delete(s.source.waiting, s.token)
	s.source.mu.Unlock()
	s.mu.Lock()
	id, connected := s.egressID, s.connected
	s.egressID = ""
	s.mu.Unlock()
	if !connected {
		s.end()
	}
	if id != "" {
		go s.source.stop(id)
	}
}

// stop ends the egress, retrying while the provider does not answer. Its
// audio is refused either way: the socket is closed and the address is no
// longer valid, and a track egress whose socket is gone ends by itself.
func (a *liveKitCaptionAudio) stop(id string) {
	wait := captionStopRetry
	for attempt := 1; ; attempt++ {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		e := a.egress.Stop(ctx, id)
		cancel()
		if e == nil {
			return
		}
		if attempt == captionStopAttempts {
			slog.Error("caption egress not stopped; its stream is closed and its address refused", "attempts", attempt)
			return
		}
		time.Sleep(wait)
		wait *= 2
	}
}

// microphoneTrack is the participant's live microphone track id, or "".
func (a *liveKitCaptionAudio) microphoneTrack(ctx context.Context, room, identity string) (string, error) {
	raw, e := a.provider.liveKitRoomService(ctx, "ListParticipants", map[string]any{"room": room})
	if e != nil || len(raw) == 0 {
		return "", e
	}
	var listed struct {
		Participants []struct {
			Identity string `json:"identity"`
			Tracks   []struct {
				SID    string `json:"sid"`
				Type   any    `json:"type"`
				Source any    `json:"source"`
			} `json:"tracks"`
		} `json:"participants"`
	}
	if json.Unmarshal(raw, &listed) != nil {
		return "", errors.New("call provider participants unreadable")
	}
	for _, p := range listed.Participants {
		if p.Identity != identity {
			continue
		}
		for _, track := range p.Tracks {
			// protojson: enum names, or numbers (MICROPHONE is 2).
			if (track.Source == "MICROPHONE" || track.Source == float64(2)) && track.SID != "" {
				return track.SID, nil
			}
		}
	}
	return "", nil
}

func (a *liveKitCaptionAudio) Open(ctx context.Context, request CaptionAudioRequest) (CaptionAudioStream, error) {
	track, e := a.microphoneTrack(ctx, request.Room, request.Identity)
	if e != nil {
		return nil, e
	}
	if track == "" {
		return nil, errCaptionNoTrack
	}
	secret := make([]byte, captionStreamSecret)
	if _, e := rand.Read(secret); e != nil {
		return nil, e
	}
	stream := &liveKitCaptionStream{source: a, token: hex.EncodeToString(secret), chunks: make(chan CaptionChunk, captionStreamChunks)}
	stream.ctx, stream.cancel = context.WithCancel(ctx)
	a.mu.Lock()
	a.waiting[stream.token] = stream
	a.mu.Unlock()
	raw, e := a.egress.call(ctx, "StartTrackEgress", map[string]any{"room": request.Room, "roomRecord": true},
		map[string]any{"room_name": request.Room, "track_id": track, "websocket_url": a.base + captionAudioPath + stream.token})
	var info liveKitEgressInfo
	if e == nil && (json.Unmarshal(raw, &info) != nil || info.id() == "" || len(info.id()) > 120) {
		e = errors.New("caption audio provider answer unreadable")
	}
	if e != nil {
		stream.Close()
		return nil, e
	}
	stream.mu.Lock()
	stream.egressID = info.id()
	stream.mu.Unlock()
	time.AfterFunc(captionConnectLimit, func() {
		// Never connected: end the stream, so the capture is tried again.
		a.mu.Lock()
		_, unused := a.waiting[stream.token]
		delete(a.waiting, stream.token)
		a.mu.Unlock()
		if unused {
			stream.end()
		}
	})
	return stream, nil
}

// take consumes a single-use stream address.
func (a *liveKitCaptionAudio) take(token string) *liveKitCaptionStream {
	a.mu.Lock()
	defer a.mu.Unlock()
	stream := a.waiting[token]
	delete(a.waiting, token)
	if stream == nil || stream.ctx.Err() != nil {
		return nil
	}
	stream.mu.Lock()
	defer stream.mu.Unlock()
	if stream.ended {
		return nil
	}
	stream.connected = true
	return stream
}

// captionAudioStream is the provider-facing audio input. It accepts no
// session: the single-use address is the only credential, and anything else
// is the uniform not found.
func (s *Server) captionAudioStream(w http.ResponseWriter, r *http.Request) error {
	source, ok := s.opts.CaptionAudio.(*liveKitCaptionAudio)
	if !ok {
		return missing()
	}
	stream := source.take(r.PathValue("stream"))
	if stream == nil {
		return missing()
	}
	defer stream.end()
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
	ws, e := websocket.Accept(w, r, nil)
	if e != nil {
		return nil
	}
	defer ws.CloseNow()
	ws.SetReadLimit(captionFrameLimit)
	pcm := captionResampler{factor: source.rate / captionRate, channels: source.channels}
	for {
		// The stream's context, not the request's: revoking the speaker
		// closes the socket at once.
		kind, data, e := ws.Read(stream.ctx)
		if e != nil {
			return nil
		}
		if kind != websocket.MessageBinary {
			// Mute notices; silence is handled by the clock.
			continue
		}
		samples := pcm.convert(data)
		clear(data)
		if len(samples) == 0 {
			continue
		}
		select {
		case stream.chunks <- CaptionChunk{At: time.Now().UTC().Add(-lengthOf(len(samples))), PCM: samples}:
		default:
			// The reader is behind: drop this chunk. The segmenter sees the
			// skip in time and closes the utterance there.
		}
	}
}

// captionResampler turns interleaved little-endian 16-bit PCM at
// factor*16 kHz into 16 kHz mono by averaging, carrying partial groups over
// message boundaries.
type captionResampler struct {
	factor, channels int
	rest             []byte
}

func (c *captionResampler) convert(data []byte) []int16 {
	group := c.factor * c.channels
	c.rest = append(c.rest, data...)
	n := len(c.rest) / (2 * group)
	out := make([]int16, n)
	for i := range out {
		sum := 0
		for j := range group {
			sum += int(int16(binary.LittleEndian.Uint16(c.rest[2*(i*group+j):])))
		}
		out[i] = int16(sum / group)
	}
	used := 2 * group * n
	left := copy(c.rest, c.rest[used:])
	clear(c.rest[left:])
	c.rest = c.rest[:left]
	return out
}
