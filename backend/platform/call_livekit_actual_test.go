package platform

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"
)

// TestActualLiveKitWebhookContract (T006.04) checks the T007 provider
// assumptions against a real LiveKit server. It is opt-in and needs:
//   - TEST_LIVEKIT_CONFIG: JSON {URL, Key, Secret} of a private LiveKit server
//     whose webhook URL points at this listener;
//   - TEST_LIVEKIT_WEBHOOK_LISTEN: listen address for the app's webhook route;
//   - TEST_LIVEKIT_EXCHANGE_DIR: directory shared with the peer driver. The
//     test writes "join-1" and "join-2" (each holding the room name) when it
//     wants two peers to join and leave, and writes "evidence.json".
//
// Webhooks are delivered by the provider to the real app handler. Nothing in
// this test signs or fabricates a provider event.
func TestActualLiveKitWebhookContract(t *testing.T) {
	configPath := os.Getenv("TEST_LIVEKIT_CONFIG")
	listen := os.Getenv("TEST_LIVEKIT_WEBHOOK_LISTEN")
	exchange := os.Getenv("TEST_LIVEKIT_EXCHANGE_DIR")
	if configPath == "" || listen == "" || exchange == "" {
		t.Skip("opt in to a private real provider with a webhook listener")
	}
	data, e := os.ReadFile(configPath)
	if e != nil {
		t.Fatal(e)
	}
	var config struct{ URL, Key, Secret string }
	if e = json.Unmarshal(data, &config); e != nil {
		t.Fatal(e)
	}
	f := newCallFixture(t, config.URL, true)
	f.s.opts.LiveKitAPIKey, f.s.opts.LiveKitAPISecret = config.Key, config.Secret

	type delivery struct {
		Authorization string
		Body          []byte
		Status        int
	}
	deliveries := make(chan delivery, 128)
	ln, e := net.Listen("tcp", listen)
	if e != nil {
		t.Fatal(e)
	}
	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		r.Body = io.NopCloser(bytes.NewReader(body))
		recorder := httptest.NewRecorder()
		f.s.ServeHTTP(recorder, r)
		w.WriteHeader(recorder.Code)
		_, _ = w.Write(recorder.Body.Bytes())
		deliveries <- delivery{r.Header.Get("Authorization"), body, recorder.Code}
	})}
	go func() { _ = server.Serve(ln) }()
	t.Cleanup(func() { _ = server.Close() })

	type observed struct {
		Phase           int      `json:"phase"`
		Event           string   `json:"event"`
		Status          int      `json:"appStatus"`
		BearerPrefix    bool     `json:"authorizationHasBearerPrefix"`
		ClaimKeys       []string `json:"claimKeys"`
		BodyDigestMatch bool     `json:"sha256ClaimMatchesBody"`
		RoomSID         string   `json:"roomSid,omitempty"`
		CreationTime    string   `json:"roomCreationTime,omitempty"`
		CreationTimeMs  string   `json:"roomCreationTimeMs,omitempty"`
		NumParticipants string   `json:"roomNumParticipants,omitempty"`
		Participant     string   `json:"participantIdentity,omitempty"`
	}
	evidence := map[string]any{"room": f.room}
	events := []observed{}
	inspect := func(phase int, d delivery) observed {
		o := observed{Phase: phase, Status: d.Status}
		token := strings.TrimSpace(d.Authorization)
		if len(token) > 7 && strings.EqualFold(token[:7], "Bearer ") {
			o.BearerPrefix, token = true, strings.TrimSpace(token[7:])
		}
		if payload, valid := verifyHS256(token, config.Secret); valid {
			claims := map[string]any{}
			_ = json.Unmarshal(payload, &claims)
			for key := range claims {
				o.ClaimKeys = append(o.ClaimKeys, key)
			}
			sort.Strings(o.ClaimKeys)
			sum := sha256.Sum256(d.Body)
			o.BodyDigestMatch = claims["sha256"] == base64.StdEncoding.EncodeToString(sum[:])
		}
		// Raw provider JSON, read without the app's parser, so the record shows
		// the exact wire types (protojson int64 values arrive as strings).
		var raw struct {
			Event       string                     `json:"event"`
			Room        map[string]json.RawMessage `json:"room"`
			Participant map[string]json.RawMessage `json:"participant"`
		}
		_ = json.Unmarshal(d.Body, &raw)
		o.Event = raw.Event
		o.RoomSID = strings.Trim(string(raw.Room["sid"]), `"`)
		o.CreationTime = string(raw.Room["creationTime"])
		o.CreationTimeMs = string(raw.Room["creationTimeMs"])
		o.NumParticipants = string(raw.Room["numParticipants"])
		o.Participant = strings.Trim(string(raw.Participant["identity"]), `"`)
		return o
	}
	// wait collects deliveries until done reports true or the deadline passes.
	wait := func(phase int, limit time.Duration, done func([]observed) bool) []observed {
		got := []observed{}
		deadline := time.After(limit)
		for !done(got) {
			select {
			case d := <-deliveries:
				o := inspect(phase, d)
				got = append(got, o)
				events = append(events, o)
				t.Logf("phase %d webhook %s sid=%s numParticipants=%s status=%d", phase, o.Event, o.RoomSID, o.NumParticipants, o.Status)
			case <-deadline:
				t.Fatalf("phase %d: provider events incomplete after %s: %+v", phase, limit, got)
			}
		}
		return got
	}
	count := func(got []observed, kind string) int {
		n := 0
		for _, o := range got {
			if o.Event == kind {
				n++
			}
		}
		return n
	}
	finished := func(got []observed) bool { return count(got, "room_finished") > 0 }

	// Phase 1: two peers join the app's call room, then leave.
	if e := os.WriteFile(filepath.Join(exchange, "join-1"), []byte(f.room), 0o644); e != nil {
		t.Fatal(e)
	}
	occupancyWhileJoined := -1
	first := wait(1, 3*time.Minute, func(got []observed) bool {
		if occupancyWhileJoined < 0 && count(got, "participant_joined") == 2 {
			n, e := f.s.liveKitRoomOccupancy(t.Context(), f.room)
			if e != nil {
				t.Fatal("occupancy while joined", e)
			}
			occupancyWhileJoined = n
		}
		return finished(got)
	})
	evidence["occupancyWhileTwoJoined"] = occupancyWhileJoined
	afterFinish, e := f.s.liveKitRoomOccupancy(t.Context(), f.room)
	if e != nil {
		t.Fatal("occupancy of a finished room must not be an outage", e)
	}
	evidence["occupancyAfterRoomFinished"] = afterFinish
	evidence["listParticipantsFinishedRoom"] = rawListParticipants(t, f.s, f.room)
	afterFirst := f.load(t)

	// Phase 2: the same room name is re-created by a rejoin.
	if e := os.WriteFile(filepath.Join(exchange, "join-2"), []byte(f.room), 0o644); e != nil {
		t.Fatal(e)
	}
	second := wait(2, 3*time.Minute, finished)
	afterSecond := f.load(t)

	// The occupancy runner ends the call only once the real provider reports
	// the room empty after the grace.
	ended := f.occupancy(t, time.Now().UTC().Add(f.s.callEmptyGrace()+time.Minute))
	final := f.load(t)

	evidence["events"] = events
	evidence["callAfterPhase1"] = map[string]any{"providerRoomSid": afterFirst.ProviderRoomSID, "providerRoomCreatedMs": afterFirst.ProviderRoomCreatedMs, "providerGeneration": afterFirst.ProviderGeneration, "emptySinceSet": afterFirst.EmptySince != nil, "state": afterFirst.State}
	evidence["callAfterPhase2"] = map[string]any{"providerRoomSid": afterSecond.ProviderRoomSID, "providerRoomCreatedMs": afterSecond.ProviderRoomCreatedMs, "providerGeneration": afterSecond.ProviderGeneration, "emptySinceSet": afterSecond.EmptySince != nil, "state": afterSecond.State}
	evidence["occupancyRunnerEnded"] = ended
	evidence["finalState"] = final.State
	out, _ := json.MarshalIndent(evidence, "", "  ")
	if e := os.WriteFile(filepath.Join(exchange, "evidence.json"), out, 0o644); e != nil {
		t.Fatal(e)
	}

	for _, o := range events {
		if o.Status != 200 || !o.BodyDigestMatch {
			t.Errorf("provider webhook not accepted by the app: %+v", o)
		}
	}
	if occupancyWhileJoined != 2 || afterFinish != 0 {
		t.Errorf("occupancy while joined %d, after finish %d", occupancyWhileJoined, afterFinish)
	}
	lastSID := func(got []observed) string {
		sid := ""
		for _, o := range got {
			if o.RoomSID != "" {
				sid = o.RoomSID
			}
		}
		return sid
	}
	sid1, sid2 := lastSID(first), lastSID(second)
	if sid1 == "" || sid2 == "" || sid1 == sid2 {
		t.Errorf("re-created room must carry a new SID: %q then %q", sid1, sid2)
	}
	if afterFirst.ProviderRoomSID != sid1 || afterSecond.ProviderRoomSID != sid2 || afterSecond.ProviderGeneration != afterFirst.ProviderGeneration+1 ||
		afterSecond.ProviderRoomCreatedMs <= afterFirst.ProviderRoomCreatedMs {
		t.Errorf("generation tracking: phase1 %+v phase2 %+v", evidence["callAfterPhase1"], evidence["callAfterPhase2"])
	}
	if ended != 1 || final.State != "ended" {
		t.Errorf("occupancy runner must end the empty call, ended=%d state=%s", ended, final.State)
	}
}

// rawListParticipants records the provider's own answer for a room, so the
// evidence shows the wire status and Twirp code the app maps to "empty".
func rawListParticipants(t *testing.T, s *Server, room string) map[string]any {
	t.Helper()
	token, e := signCallToken(liveKitClaims{Issuer: s.opts.LiveKitAPIKey, Subject: "t006-probe", NotBefore: time.Now().Unix() - 1, Expires: time.Now().Unix() + 60, Video: map[string]any{"room": room, "roomAdmin": true}}, s.opts.LiveKitAPISecret)
	if e != nil {
		t.Fatal(e)
	}
	request, e := http.NewRequestWithContext(t.Context(), "POST", strings.TrimRight(s.opts.LiveKitURL, "/")+"/twirp/livekit.RoomService/ListParticipants", strings.NewReader(`{"room":"`+room+`"}`))
	if e != nil {
		t.Fatal(e)
	}
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("Content-Type", "application/json")
	response, e := http.DefaultClient.Do(request)
	if e != nil {
		t.Fatal(e)
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(response.Body, 4096))
	return map[string]any{"status": response.StatusCode, "body": string(body)}
}
