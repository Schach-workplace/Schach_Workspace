package platform

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const testLiveKitKey = "test"
const testLiveKitSecret = "01234567890123456789012345678901"
const liveKitWebhookPath = "/api/internal/connect/livekit/webhook"

// fakeLiveKit is a RoomService double that reports a configurable occupancy
// and records participant removals (T033).
type fakeLiveKit struct {
	server       *httptest.Server
	participants atomic.Int64
	fail         atomic.Bool
	lists        atomic.Int64
	removedMu    sync.Mutex
	removed      []string
	// identities, when set, are the people the provider lists.
	identities atomic.Pointer[[]string]
}

// removals returns the identities removed so far, in order.
func (f *fakeLiveKit) removals() []string {
	f.removedMu.Lock()
	defer f.removedMu.Unlock()
	return append([]string(nil), f.removed...)
}

func newFakeLiveKit(t *testing.T) *fakeLiveKit {
	t.Helper()
	f := &fakeLiveKit{}
	f.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
			http.Error(w, "unexpected provider call", 400)
			return
		}
		if r.URL.Path == "/twirp/livekit.RoomService/RemoveParticipant" {
			if f.fail.Load() {
				http.Error(w, "provider down", 503)
				return
			}
			var body struct {
				Room     string `json:"room"`
				Identity string `json:"identity"`
			}
			if e := json.NewDecoder(r.Body).Decode(&body); e != nil || body.Room == "" || body.Identity == "" {
				http.Error(w, "bad removal", 400)
				return
			}
			f.removedMu.Lock()
			f.removed = append(f.removed, body.Identity)
			f.removedMu.Unlock()
			_, _ = w.Write([]byte("{}"))
			return
		}
		if r.URL.Path != "/twirp/livekit.RoomService/ListParticipants" {
			http.Error(w, "unexpected provider call", 400)
			return
		}
		f.lists.Add(1)
		if f.fail.Load() {
			http.Error(w, "provider down", 503)
			return
		}
		participants := []map[string]string{}
		for i := int64(0); i < f.participants.Load(); i++ {
			participants = append(participants, map[string]string{"identity": fmt.Sprint("participant-", i)})
		}
		if named := f.identities.Load(); named != nil {
			participants = participants[:0]
			for _, identity := range *named {
				participants = append(participants, map[string]string{"identity": identity})
			}
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"participants": participants})
	}))
	t.Cleanup(f.server.Close)
	return f
}

type callFixture struct {
	s                  *Server
	cid, conv, call    string
	owner, member      string
	ownerC, memberC    *http.Cookie
	memberDevice, room string
}

func configureTestLiveKit(s *Server, url string) {
	s.opts.LiveKitURL = url
	s.opts.LiveKitAPIKey = testLiveKitKey
	s.opts.LiveKitAPISecret = testLiveKitSecret
}

// newCallFixture starts a DM call (E002: Alice calls Bob). When answered, the
// callee's grant records a provider signalling upgrade, as the gateway does.
func newCallFixture(t *testing.T, providerURL string, answered bool) callFixture {
	t.Helper()
	s, c, cid, owner, uid, mc := conversationFixture(t)
	configureTestLiveKit(s, providerURL)
	conv := newConversation(t, s, c, cid, []string{owner, uid}, "dm")
	root := "/api/companies/" + cid
	call := financeOK(t, s, "POST", root+"/conversations/"+conv+"/calls", map[string]any{"kind": "audio", "retryKey": "e002"}, c)["id"].(string)
	device := financeOK(t, s, "POST", "/api/devices", map[string]any{"platform": "web", "name": "Callee"}, mc)["id"].(string)
	financeOK(t, s, "POST", root+"/calls/"+call+"/token", map[string]any{"deviceId": device}, mc)
	if answered {
		s.db.Model(&CommunicationCallGrant{}).Where("call_id=?", call).Update("joined_at", time.Now().UTC().Add(-time.Second))
	}
	var row CommunicationCall
	s.db.First(&row, "id=?", call)
	return callFixture{s: s, cid: cid, conv: conv, call: call, owner: owner, member: uid, ownerC: c, memberC: mc, memberDevice: device, room: row.Room}
}

func (f callFixture) load(t *testing.T) CommunicationCall {
	t.Helper()
	var call CommunicationCall
	if e := f.s.db.First(&call, "id=?", f.call).Error; e != nil {
		t.Fatal(e)
	}
	return call
}

func (f callFixture) occupancy(t *testing.T, at time.Time) int {
	t.Helper()
	n, e := f.s.RunCallOccupancy(t.Context(), at)
	if e != nil {
		t.Fatal(e)
	}
	return n
}

func (f callFixture) terminalEvents(t *testing.T) int64 {
	t.Helper()
	var n int64
	f.s.db.Model(&CommunicationEvent{}).Where("conversation_id=? AND kind IN ?", f.conv, []string{"call_ended", "call_missed"}).Count(&n)
	return n
}

func signLiveKitWebhook(body []byte, key, secret string, expires time.Time) string {
	sum := sha256.Sum256(body)
	claims, _ := json.Marshal(map[string]any{"iss": key, "nbf": time.Now().Unix() - 1, "exp": expires.Unix(), "sha256": base64.StdEncoding.EncodeToString(sum[:])})
	input := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`)) + "." + base64.RawURLEncoding.EncodeToString(claims)
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(input))
	return input + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

// liveKitEvent mirrors LiveKit's protojson webhook shape: int64 fields arrive
// as JSON strings, numParticipants as a number and is omitted when zero.
func liveKitEvent(event, id, room, sid string, created int64, participants int) []byte {
	info := map[string]any{"name": room, "sid": sid, "creationTime": fmt.Sprint(created)}
	if participants > 0 {
		info["numParticipants"] = participants
	}
	payload := map[string]any{"event": event, "id": id, "createdAt": fmt.Sprint(time.Now().Unix()), "room": info}
	if strings.HasPrefix(event, "participant_") {
		payload["participant"] = map[string]any{"identity": "someone", "sid": "PA_1"}
	}
	body, _ := json.Marshal(payload)
	return body
}

func postLiveKitWebhook(s *Server, body []byte, authorization string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("POST", liveKitWebhookPath, bytes.NewReader(body))
	r.Header.Set("Content-Type", "application/webhook+json")
	if authorization != "" {
		r.Header.Set("Authorization", authorization)
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	return w
}

func deliverLiveKit(t *testing.T, s *Server, body []byte) {
	t.Helper()
	if w := postLiveKitWebhook(s, body, signLiveKitWebhook(body, testLiveKitKey, testLiveKitSecret, time.Now().Add(5*time.Minute))); w.Code != 200 {
		t.Fatalf("webhook %d %s", w.Code, w.Body.String())
	}
}

// T007.01: only provider-signed bodies are accepted, each event is stored once.
func TestLiveKitWebhookRequiresProviderSignatureAndIsIdempotent(t *testing.T) {
	s, _, _, _, _, _ := conversationFixture(t)
	body := liveKitEvent("room_started", "EV_signed", "room_unknown", "RM_1", 1000, 0)
	valid := signLiveKitWebhook(body, testLiveKitKey, testLiveKitSecret, time.Now().Add(5*time.Minute))
	if w := postLiveKitWebhook(s, body, valid); w.Code != 503 {
		t.Fatal("unconfigured provider must fail closed", w.Code)
	}
	configureTestLiveKit(s, "http://127.0.0.1:1")
	other := liveKitEvent("room_finished", "EV_signed", "room_unknown", "RM_1", 1000, 0)
	for name, auth := range map[string]string{
		"unsigned":       "",
		"wrong secret":   signLiveKitWebhook(body, testLiveKitKey, "another-secret-another-secret-xx", time.Now().Add(time.Minute)),
		"wrong issuer":   signLiveKitWebhook(body, "intruder", testLiveKitSecret, time.Now().Add(time.Minute)),
		"expired":        signLiveKitWebhook(body, testLiveKitKey, testLiveKitSecret, time.Now().Add(-2*time.Minute)),
		"body mismatch":  signLiveKitWebhook(other, testLiveKitKey, testLiveKitSecret, time.Now().Add(time.Minute)),
		"not a token":    "Bearer nonsense",
		"tampered token": valid[:len(valid)-2] + "xx",
	} {
		if w := postLiveKitWebhook(s, body, auth); w.Code != 401 {
			t.Fatalf("%s: %d %s", name, w.Code, w.Body.String())
		}
	}
	var stored int64
	s.db.Model(&CommunicationProviderEvent{}).Count(&stored)
	if stored != 0 {
		t.Fatal("rejected webhook was stored", stored)
	}
	if w := postLiveKitWebhook(s, body, valid); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := postLiveKitWebhook(s, body, "Bearer "+valid); w.Code != 200 {
		t.Fatal("redelivery", w.Code, w.Body.String())
	}
	var rows []CommunicationProviderEvent
	s.db.Find(&rows)
	if len(rows) != 1 || rows[0].Provider != "livekit" || rows[0].EventID != "EV_signed" || rows[0].ProcessedAt == nil || rows[0].Outcome != "unknown_room" {
		t.Fatalf("inbox %+v", rows)
	}
	missingID := liveKitEvent("room_started", "", "room_unknown", "RM_1", 1000, 0)
	if w := postLiveKitWebhook(s, missingID, signLiveKitWebhook(missingID, testLiveKitKey, testLiveKitSecret, time.Now().Add(time.Minute))); w.Code != 422 {
		t.Fatal("event without provider id", w.Code)
	}
}

// QA-007-01 / E002 / C04: both parties leave an answered call without End.
func TestAnsweredCallEndsOnceAfterLastLeaveGrace(t *testing.T) {
	lk := newFakeLiveKit(t)
	f := newCallFixture(t, lk.server.URL, true)
	base := time.Now().UTC().Add(time.Second)
	lk.participants.Store(2)
	if f.occupancy(t, base) != 0 || f.load(t).State != "active" || f.load(t).EmptySince != nil {
		t.Fatal("occupied call changed")
	}
	lk.participants.Store(0) // Bob leaves, then Alice leaves.
	if f.occupancy(t, base.Add(11*time.Second)) != 0 {
		t.Fatal("ended without reconnect grace")
	}
	if call := f.load(t); call.State != "active" || call.EmptySince == nil {
		t.Fatal("grace not started", call.State, call.EmptySince)
	}
	f.occupancy(t, base.Add(22*time.Second))
	f.occupancy(t, base.Add(33*time.Second))
	if f.load(t).State != "active" {
		t.Fatal("ended inside grace")
	}
	if f.occupancy(t, base.Add(44*time.Second)) != 1 {
		t.Fatal("empty answered call not ended after grace plus reconcile window")
	}
	if f.occupancy(t, base.Add(60*time.Second)) != 0 {
		t.Fatal("duplicate termination")
	}
	call := f.load(t)
	if call.State != "ended" || call.Version != 2 || call.EndedAt == "" {
		t.Fatal(call.State, call.Version, call.EndedAt)
	}
	var active, jobs int64
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=? AND active=?", f.call, true).Count(&active)
	f.s.db.Model(&CommunicationCallJob{}).Where("call_id=? AND operation=?", f.call, "DeleteRoom").Count(&jobs)
	if active != 0 || jobs != 1 {
		t.Fatal("grants or provider cleanup", active, jobs)
	}
	var events []CommunicationEvent
	f.s.db.Where("conversation_id=? AND kind IN ?", f.conv, []string{"call_ended", "call_missed"}).Find(&events)
	if len(events) != 1 || events[0].Kind != "call_ended" || events[0].CallID != f.call {
		t.Fatalf("terminal events %+v", events)
	}
	history := financeOK(t, f.s, "GET", "/api/companies/"+f.cid+"/conversations/"+f.conv+"/calls?history=1", nil, f.memberC)["calls"].([]any)
	if len(history) != 1 || history[0].(map[string]any)["state"] != "ended" || history[0].(map[string]any)["answered"] != true {
		t.Fatalf("legacy history %v", history)
	}
}

// Provider unreachable: never infer emptiness, retry after the reconcile interval.
func TestCallOccupancyKeepsCallWhenProviderUnavailable(t *testing.T) {
	lk := newFakeLiveKit(t)
	f := newCallFixture(t, lk.server.URL, true)
	base := time.Now().UTC().Add(time.Second)
	f.occupancy(t, base)
	if f.load(t).EmptySince == nil {
		t.Fatal("grace not started")
	}
	lk.fail.Store(true)
	if n, e := f.s.RunCallOccupancy(t.Context(), base.Add(31*time.Second)); e == nil || n != 0 {
		t.Fatal("provider failure must be reported", n, e)
	}
	before := lk.lists.Load()
	if n, e := f.s.RunCallOccupancy(t.Context(), base.Add(32*time.Second)); e != nil || n != 0 || lk.lists.Load() != before {
		t.Fatal("retried before the reconcile interval", n, e)
	}
	if f.load(t).State != "active" || f.terminalEvents(t) != 0 {
		t.Fatal("terminated without provider evidence")
	}
	lk.fail.Store(false)
	if f.occupancy(t, base.Add(42*time.Second)) != 1 || f.terminalEvents(t) != 1 {
		t.Fatal("recovered provider did not reconcile")
	}
}

// A rejoin inside the grace window (reconnect, refresh) keeps the call.
func TestCallOccupancyRejoinRestartsGrace(t *testing.T) {
	lk := newFakeLiveKit(t)
	f := newCallFixture(t, lk.server.URL, true)
	base := time.Now().UTC().Add(time.Second)
	f.occupancy(t, base)
	f.s.db.Model(&CommunicationCallGrant{}).Where("call_id=?", f.call).Update("joined_at", base.Add(5*time.Second))
	if f.occupancy(t, base.Add(31*time.Second)) != 0 || f.load(t).State != "active" {
		t.Fatal("rejoined participant was ended with the old grace")
	}
	lk.participants.Store(1)
	f.occupancy(t, base.Add(42*time.Second))
	if call := f.load(t); call.State != "active" || call.EmptySince != nil {
		t.Fatal("occupied call kept grace", call.State, call.EmptySince)
	}
}

// Unanswered calls belong to the missed-call sweeper, never to last-leave.
func TestCallOccupancyLeavesUnansweredCallsToMissedSweeper(t *testing.T) {
	lk := newFakeLiveKit(t)
	f := newCallFixture(t, lk.server.URL, false)
	base := time.Now().UTC().Add(time.Second)
	for _, at := range []time.Duration{0, 15 * time.Second, 50 * time.Second} {
		if f.occupancy(t, base.Add(at)) != 0 {
			t.Fatal("unanswered call ended by occupancy")
		}
	}
	if lk.lists.Load() != 0 || f.load(t).State != "active" {
		t.Fatal("unanswered call reconciled", lk.lists.Load())
	}
}

// C04: the creator leaves last without End; the provider webhook starts grace.
func TestParticipantLeftWebhookStartsLastLeaveGrace(t *testing.T) {
	lk := newFakeLiveKit(t)
	f := newCallFixture(t, lk.server.URL, true)
	lk.participants.Store(1)
	f.occupancy(t, time.Now().UTC())
	deliverLiveKit(t, f.s, liveKitEvent("room_started", "EV_a", f.room, "RM_1", 1000, 0))
	deliverLiveKit(t, f.s, liveKitEvent("participant_left", "EV_b", f.room, "RM_1", 1000, 1))
	if f.load(t).EmptySince != nil {
		t.Fatal("grace started while occupied")
	}
	deliverLiveKit(t, f.s, liveKitEvent("participant_left", "EV_c", f.room, "RM_1", 1000, 0))
	call := f.load(t)
	if call.EmptySince == nil || call.OccupancyCheckedAt != nil || call.ProviderRoomSID != "RM_1" || call.ProviderGeneration != 1 || call.Version != 1 {
		t.Fatalf("webhook state %+v", call)
	}
	lk.participants.Store(0)
	base := time.Now().UTC().Add(time.Second)
	if f.occupancy(t, base) != 0 {
		t.Fatal("ended before grace")
	}
	if f.occupancy(t, base.Add(31*time.Second)) != 1 || f.terminalEvents(t) != 1 {
		t.Fatal("last leave not reconciled")
	}
	deliverLiveKit(t, f.s, liveKitEvent("room_finished", "EV_d", f.room, "RM_1", 1000, 0))
	if f.terminalEvents(t) != 1 || f.load(t).Version != 2 {
		t.Fatal("late provider event changed a terminal call")
	}
}

// QA-007-02: an old room instance's room_finished, redelivered or late, must
// not end or alter the newer generation.
func TestStaleRoomFinishedCannotAlterNewGeneration(t *testing.T) {
	lk := newFakeLiveKit(t)
	f := newCallFixture(t, lk.server.URL, true)
	oldFinished := liveKitEvent("room_finished", "EV_3", f.room, "RM_old", 1000, 0)
	deliverLiveKit(t, f.s, liveKitEvent("room_started", "EV_1", f.room, "RM_old", 1000, 0))
	deliverLiveKit(t, f.s, liveKitEvent("participant_joined", "EV_2", f.room, "RM_old", 1000, 1))
	deliverLiveKit(t, f.s, oldFinished)
	if f.load(t).EmptySince == nil {
		t.Fatal("current room_finished did not start grace")
	}
	deliverLiveKit(t, f.s, liveKitEvent("room_started", "EV_4", f.room, "RM_new", 2000, 0))
	deliverLiveKit(t, f.s, liveKitEvent("participant_joined", "EV_5", f.room, "RM_new", 2000, 1))
	call := f.load(t)
	if call.ProviderRoomSID != "RM_new" || call.ProviderGeneration != 2 || call.EmptySince != nil {
		t.Fatalf("new generation not tracked %+v", call)
	}
	deliverLiveKit(t, f.s, oldFinished) // duplicate delivery
	deliverLiveKit(t, f.s, liveKitEvent("room_finished", "EV_6", f.room, "RM_old", 1000, 0))
	deliverLiveKit(t, f.s, liveKitEvent("participant_joined", "EV_7", f.room, "RM_old", 1000, 1))
	call = f.load(t)
	if call.State != "active" || call.ProviderRoomSID != "RM_new" || call.ProviderGeneration != 2 || call.EmptySince != nil || call.Version != 1 {
		t.Fatalf("stale event altered new generation %+v", call)
	}
	var stale CommunicationProviderEvent
	f.s.db.First(&stale, "event_id=?", "EV_6")
	if stale.Outcome != "stale_generation" || stale.CallID != f.call {
		t.Fatalf("stale outcome %+v", stale)
	}
	var stored int64
	f.s.db.Model(&CommunicationProviderEvent{}).Count(&stored)
	if stored != 7 {
		t.Fatal("inbox rows", stored)
	}
	lk.participants.Store(1)
	base := time.Now().UTC().Add(time.Second)
	f.occupancy(t, base)
	f.occupancy(t, base.Add(45*time.Second))
	if f.load(t).State != "active" || f.terminalEvents(t) != 0 {
		t.Fatal("new generation ended")
	}
}
