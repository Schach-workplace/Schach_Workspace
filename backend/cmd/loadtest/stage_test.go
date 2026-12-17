package main

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func stageToken(video map[string]any) string {
	body, _ := json.Marshal(map[string]any{"video": video})
	return "h." + base64.RawURLEncoding.EncodeToString(body) + ".s"
}

func TestTokenRights(t *testing.T) {
	r, e := tokenRights(stageToken(map[string]any{"canPublish": false, "canSubscribe": true, "canPublishSources": []string{}}))
	if e != nil || r.CanPublish || !r.CanSubscribe || len(r.Sources) != 0 {
		t.Fatalf("listener %+v %v", r, e)
	}
	// The provider allows publishing when the claim is absent.
	if r, _ := tokenRights(stageToken(map[string]any{})); !r.CanPublish {
		t.Fatal("an absent claim must count as a publish right")
	}
	if _, e := tokenRights("nope"); e == nil {
		t.Fatal("malformed token accepted")
	}
}

// stageServer is a small stage: the first account is the host, and the rest
// are seated up to the cap (plus extra, to model a broken cap).
func stageServer(t *testing.T, listenerMayPublish bool, extra int) *Env {
	t.Helper()
	var mu sync.Mutex
	cap, seats, busied := 0, map[string]bool{}, map[string]bool{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/transport/rtc") {
			ws, e := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
			if e == nil {
				_, _, _ = ws.Read(r.Context())
				_ = ws.CloseNow()
			}
			return
		}
		cookie, _ := r.Cookie("schach_session")
		who := cookie.Value
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		defer mu.Unlock()
		reply := func(v any) { _ = json.NewEncoder(w).Encode(v) }
		switch {
		case strings.HasSuffix(r.URL.Path, "/voice-room"):
			cap = int(body["audienceCap"].(float64))
			reply(map[string]any{})
		case strings.HasSuffix(r.URL.Path, "/huddle"):
			reply(map[string]any{"call": map[string]any{"id": "call"}})
		case strings.HasSuffix(r.URL.Path, "/token"):
			if who != "host" && !busied[who] { // one retry hint each
				busied[who] = true
				w.WriteHeader(503)
				reply(map[string]any{"error": map[string]any{"code": "stage_busy"}})
				return
			}
			if who != "host" && !seats[who] && len(seats) >= cap+extra {
				w.WriteHeader(409)
				reply(map[string]any{"error": map[string]any{"code": "stage_full"}})
				return
			}
			if who != "host" {
				seats[who] = true
			}
			reply(map[string]any{"token": stageToken(map[string]any{"canPublish": who == "host" || listenerMayPublish, "canSubscribe": true})})
		case strings.HasSuffix(r.URL.Path, "/stage") && r.Method == "GET":
			reply(map[string]any{"stage": map[string]any{"me": map[string]any{"joined": true, "role": "listener"}, "audience": len(seats)}})
		default:
			reply(map[string]any{"id": "id"})
		}
	}))
	t.Cleanup(srv.Close)
	accounts := []*Account{{ID: "host", Token: "host"}}
	for _, id := range []string{"a", "b", "c", "d"} {
		accounts = append(accounts, &Account{ID: id, Token: id})
	}
	return &Env{Cfg: Config{Duration: 50 * time.Millisecond}, Cl: NewClient(srv.URL, "c"), Accts: accounts, RunID: "run"}
}

func TestStageAudienceScenario(t *testing.T) {
	r := runStageAudience(t.Context(), stageServer(t, false, 0))
	if r.Status != "pass" || r.Counters["listeners_seated"] != 3 || r.Counters["joins_refused_full"] != 1 || r.Counters["busy_answers"] != 4 {
		t.Fatalf("healthy stage: %+v", r)
	}
	if notes := strings.Join(r.Notes, " "); !strings.Contains(notes, "No media was sent or received") || !strings.Contains(notes, "Pending lab") {
		t.Fatalf("the report must say what was not measured: %s", notes)
	}
	if r := runStageAudience(t.Context(), stageServer(t, true, 0)); r.Status != "fail" || r.Counters["listener_publish_grants"] == 0 {
		t.Fatalf("a listener who may publish must fail the run: %+v", r)
	}
	if r := runStageAudience(t.Context(), stageServer(t, false, 1)); r.Status != "fail" || r.Counters["seats_over_cap"] == 0 {
		t.Fatalf("a seat past the cap must fail the run: %+v", r)
	}
	few := stageServer(t, false, 0)
	few.Accts = few.Accts[:2]
	if r := runStageAudience(t.Context(), few); r.Status != "skipped" {
		t.Fatalf("too few accounts: %+v", r)
	}
}
