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
	"strconv"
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
	rooms   map[string]*captionRoomTracks
}

func newLiveKitCaptionAudio(options Options, base string, rate, channels int) *liveKitCaptionAudio {
	provider := Options{LiveKitURL: options.LiveKitURL, LiveKitAPIKey: options.LiveKitAPIKey, LiveKitAPISecret: options.LiveKitAPISecret}
	return &liveKitCaptionAudio{provider: &Server{opts: provider}, egress: &LiveKitRecordingEgress{URL: options.LiveKitURL, APIKey: options.LiveKitAPIKey, APISecret: options.LiveKitAPISecret},
		base: base, rate: rate, channels: channels, waiting: map[string]*liveKitCaptionStream{}, rooms: map[string]*captionRoomTracks{}}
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
	fault     string
}

// Fault is why the stream ended without our doing.
func (s *liveKitCaptionStream) Fault() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.fault
}

// broke notes the first reason.
func (s *liveKitCaptionStream) broke(class string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.fault == "" && s.ctx.Err() == nil {
		s.fault = class
	}
}

// captionSocketFault is the class of a broken socket: the peer's close code, or
// that it went away without one.
func captionSocketFault(e error) string {
	switch code := websocket.CloseStatus(e); {
	case code == websocket.StatusNormalClosure || code == websocket.StatusGoingAway:
		return "closed"
	case code > 0:
		return "closed_" + strconv.Itoa(int(code))
	}
	return "connection_lost"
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

// captionRoomLook is how long one list of a room's microphones counts. All
// people of a session are opened in the same tick, and everybody without a
// microphone is looked at again every few seconds, so one answer serves them
// together.
const captionRoomLook = time.Second

// captionRoomTracks is one list: the microphone track id by identity. The
// fields are ready when done is closed.
type captionRoomTracks struct {
	done   chan struct{}
	asked  time.Time
	tracks map[string]string
	err    error
}

// microphoneTrack is the participant's live microphone track id, or "".
func (a *liveKitCaptionAudio) microphoneTrack(ctx context.Context, room, identity string) (string, error) {
	a.mu.Lock()
	list := a.rooms[room]
	if list == nil || time.Since(list.asked) > captionRoomLook {
		for name, old := range a.rooms {
			if time.Since(old.asked) > captionRoomLook {
				delete(a.rooms, name)
			}
		}
		list = &captionRoomTracks{done: make(chan struct{}), asked: time.Now()}
		a.rooms[room] = list
		// The answer is for everybody, so nobody's end stops the question.
		asking, cancel := context.WithTimeout(context.WithoutCancel(ctx), captionTickTimeout)
		go func() {
			defer cancel()
			defer close(list.done)
			list.tracks, list.err = a.microphoneTracks(asking, room)
		}()
	}
	a.mu.Unlock()
	select {
	case <-list.done:
		return list.tracks[identity], list.err
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

// microphoneTracks asks the provider for the microphones of a room.
func (a *liveKitCaptionAudio) microphoneTracks(ctx context.Context, room string) (map[string]string, error) {
	raw, e := a.provider.liveKitRoomService(ctx, "ListParticipants", map[string]any{"room": room})
	if e != nil || len(raw) == 0 {
		return nil, e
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
		return nil, errors.New("call provider participants unreadable")
	}
	out := map[string]string{}
	for _, p := range listed.Participants {
		for _, track := range p.Tracks {
			// protojson: enum names, or numbers (MICROPHONE is 2).
			if (track.Source == "MICROPHONE" || track.Source == float64(2)) && track.SID != "" && out[p.Identity] == "" {
				out[p.Identity] = track.SID
			}
		}
	}
	return out, nil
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
			stream.broke("never_connected")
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
		stream.broke("handshake")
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
			stream.broke(captionSocketFault(e))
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
