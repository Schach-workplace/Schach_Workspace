package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// ---- stage audience (T043.04) ----
//
// Subscriber-only audience, separate from every other scenario, on the path a
// client takes: every listener asks for the running session (POST .../huddle),
// takes a join token, opens the signaling transport through the gateway to the
// media server and reports on it. All of them start at the same moment, for
// one seat less than there are listeners, and retry with jitter while the room
// is busy. They then hold their seats, read the stage as often as a client
// does, and open the transport again when it drops.
//
// No media moves: the harness speaks signaling only, so the media server drops
// each connection after its own media timeout, and the harness reports
// listen_only to hold the seat as a connected listener would. SFU egress for
// an audience is measured with LiveKit's own load tester in the lab (runbook,
// "Stage audience").

// stageRights is what a join token lets its holder publish. The harness reads
// the unverified payload: it audits what the server granted.
type stageRights struct {
	CanPublish   bool
	CanSubscribe bool
	Sources      []string
}

func tokenRights(token string) (stageRights, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return stageRights{}, errors.New("not a join token")
	}
	raw, e := base64.RawURLEncoding.DecodeString(parts[1])
	if e != nil {
		return stageRights{}, e
	}
	var claims struct {
		Video struct {
			// Absent means allowed at the provider.
			CanPublish   *bool    `json:"canPublish"`
			CanSubscribe *bool    `json:"canSubscribe"`
			Sources      []string `json:"canPublishSources"`
		} `json:"video"`
	}
	if e := json.Unmarshal(raw, &claims); e != nil {
		return stageRights{}, e
	}
	v := claims.Video
	return stageRights{CanPublish: v.CanPublish == nil || *v.CanPublish, CanSubscribe: v.CanSubscribe == nil || *v.CanSubscribe, Sources: v.Sources}, nil
}

const (
	// stageReadEvery is the clients' poll interval (STAGE_REFRESH_MS).
	stageReadEvery = 10 * time.Second
	stageBusyTries = 8
)

// stageZeroCounters must all be 0: a listener who may publish, a seat past the
// cap, a seat lost while held, or an unrelated request that timed out fails
// the run whatever the latencies.
var stageZeroCounters = []string{"listener_publish_grants", "seats_over_cap", "seats_lost", "unrelated_requests_failed"}

// stageListener is one person's client.
type stageListener struct {
	e       *Env
	a       *Account
	call    string
	room    string
	device  string
	cnt     *Counters
	connect *Recorder

	reservation, grant string
	seq                int64
	ws                 *websocket.Conn
}

type stageGrant struct {
	Token       string `json:"token"`
	GrantID     string `json:"grantId"`
	Participant struct {
		ReservationID string `json:"reservationId"`
	} `json:"participant"`
}

// retry repeats a request while the server says the room is busy, as the
// clients do (retryWhileBusy).
func (l *stageListener) retry(ctx context.Context, request func() error) error {
	for attempt := 1; ; attempt++ {
		err := request()
		var refused *apiStatusError
		if err == nil || attempt >= stageBusyTries || !errors.As(err, &refused) || (refused.Code != "stage_busy" && refused.Code != "call_busy") {
			return err
		}
		l.cnt.Add("busy_answers", 1)
		sleepCtx(ctx, 250*time.Millisecond+time.Duration(rand.Float64()*float64(min(8000, 500<<attempt)))*time.Millisecond)
	}
}

func (l *stageListener) token(ctx context.Context) (stageRights, string, error) {
	body := map[string]any{"deviceId": l.device, "lifecycleReports": true, "stage": true}
	if l.grant != "" {
		body["rejoinOf"] = l.grant
	}
	var grant stageGrant
	if err := l.retry(ctx, func() error {
		_, err := l.e.Cl.Do(ctx, l.a, "POST", l.call+"/token", body, &grant)
		return err
	}); err != nil {
		return stageRights{}, "", err
	}
	if grant.Participant.ReservationID != l.reservation {
		l.reservation, l.seq = grant.Participant.ReservationID, 0
	}
	l.grant = grant.GrantID
	rights, err := tokenRights(grant.Token)
	return rights, grant.Token, err
}

// open dials the signaling transport through the app's gateway.
func (l *stageListener) open(ctx context.Context, token string) error {
	dctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	started := time.Now()
	ws, response, err := websocket.Dial(dctx, "ws"+strings.TrimPrefix(l.e.Cl.Base, "http")+l.call+"/transport/rtc?auto_subscribe=1&protocol=9&sdk=go&version=2.0.0&access_token="+url.QueryEscape(token),
		&websocket.DialOptions{HTTPHeader: http.Header{"Origin": {l.e.Cl.Base}}})
	if err != nil {
		if response != nil {
			err = &apiStatusError{Status: response.StatusCode}
		}
		l.connect.Fail(classify(err))
		return err
	}
	l.connect.Observe(time.Since(started))
	ws.SetReadLimit(1 << 20)
	l.ws = ws
	return nil
}

// report sends the listener's connected state, which holds the seat.
func (l *stageListener) report(ctx context.Context, event, reason string) error {
	l.seq++
	_, err := l.e.Cl.Do(ctx, l.a, "POST", l.call+"/participant", map[string]any{"deviceId": l.device, "reservationId": l.reservation, "seq": l.seq, "event": event, "reason": reason}, nil)
	return err
}

// hold keeps the transport open until ctx ends, and rejoins when it drops.
func (l *stageListener) hold(ctx context.Context, audit func(stageRights)) {
	for ctx.Err() == nil {
		for l.ws != nil {
			if _, _, err := l.ws.Read(ctx); err != nil {
				_ = l.ws.CloseNow()
				l.ws = nil
			}
		}
		if ctx.Err() != nil {
			return
		}
		l.cnt.Add("transports_dropped", 1)
		sleepCtx(ctx, time.Duration(rand.Intn(1000))*time.Millisecond)
		rights, token, err := l.token(ctx)
		if err == nil {
			audit(rights)
			err = l.open(ctx, token)
		}
		if err != nil && ctx.Err() == nil {
			l.cnt.Add("rejoins_failed", 1)
			sleepCtx(ctx, time.Second)
		}
	}
}

func runStageAudience(ctx context.Context, e *Env) ScenarioResult {
	const name = "stage_audience"
	started := time.Now()
	fail := func(step string, err error) ScenarioResult {
		return ScenarioResult{Name: name, Status: "error", Reason: step + ": " + err.Error()}
	}
	if len(e.Accts) < 3 {
		return skipped(name, "needs at least three accounts: a host and two listeners")
	}
	host, people := e.Accts[0], e.Accts[1:]
	seats := len(people) - 1
	ids := []string{}
	for _, a := range people {
		ids = append(ids, a.ID)
	}
	var created struct {
		ID string `json:"id"`
	}
	if _, err := e.Cl.Do(ctx, host, "POST", "/api/companies/"+e.Cl.CompanyID+"/conversations", map[string]any{"title": "loadtest " + e.RunID + " stage", "kind": "channel", "participantIds": ids}, &created); err != nil {
		return fail("create channel", err)
	}
	if _, err := e.Cl.Do(ctx, host, "POST", e.Cl.conv("/voice-room", created.ID), map[string]any{"name": "Load stage", "stage": true, "audienceCap": seats}, nil); err != nil {
		return fail("create stage", err)
	}
	var session struct {
		Call struct {
			ID string `json:"id"`
		} `json:"call"`
	}
	if _, err := e.Cl.Do(ctx, host, "POST", e.Cl.conv("/huddle", created.ID), map[string]any{"stage": true}, &session); err != nil {
		return fail("start stage", err)
	}
	call := "/api/companies/" + e.Cl.CompanyID + "/calls/" + session.Call.ID
	// The session always ends with the run, also after an error.
	defer func() {
		end, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer cancel()
		_, _ = e.Cl.Do(end, host, "POST", call+"/end", map[string]any{"expectedVersion": 1}, nil)
	}()
	join, connect, read, role, unrelated, cnt := NewRecorder(), NewRecorder(), NewRecorder(), NewRecorder(), NewRecorder(), NewCounters()
	clients := []*stageListener{}
	for _, a := range e.Accts {
		var device struct {
			ID string `json:"id"`
		}
		if _, err := e.Cl.Do(ctx, a, "POST", "/api/devices", map[string]any{"platform": "web", "name": "loadtest " + e.RunID}, &device); err != nil {
			return fail("register device", err)
		}
		clients = append(clients, &stageListener{e: e, a: a, call: call, room: created.ID, device: device.ID, cnt: cnt, connect: connect})
	}
	audit := func(rights stageRights) {
		if rights.CanPublish || len(rights.Sources) > 0 || !rights.CanSubscribe {
			cnt.Add("listener_publish_grants", 1)
		}
	}
	held, stop := context.WithCancel(ctx)
	defer stop()
	rights, token, err := clients[0].token(ctx)
	if err == nil && !rights.CanPublish {
		err = errors.New("the host may not publish")
	}
	if err == nil {
		err = clients[0].open(ctx, token)
	}
	if err == nil {
		err = clients[0].report(ctx, "media_active", "listen_only")
	}
	if err != nil {
		return fail("host joins as a speaker", err)
	}
	var background sync.WaitGroup
	background.Add(1)
	go func() { defer background.Done(); clients[0].hold(held, func(stageRights) {}) }()
	// Somebody elsewhere in the app, all through the run.
	background.Add(1)
	go func() {
		defer background.Done()
		for held.Err() == nil {
			rctx, cancel := context.WithTimeout(held, 5*time.Second)
			t := time.Now()
			_, err := e.Cl.Do(rctx, host, "GET", "/api/companies/"+e.Cl.CompanyID+"/communication/inbox", nil, nil)
			cancel()
			if held.Err() != nil {
				return
			}
			observe(unrelated, t, err)
			if err != nil {
				cnt.Add("unrelated_requests_failed", 1)
			}
			sleepCtx(held, 100*time.Millisecond)
		}
	}()
	// Every listener joins at once.
	var wg sync.WaitGroup
	var mu sync.Mutex
	seated := []*stageListener{}
	gate := make(chan struct{})
	for _, l := range clients[1:] {
		wg.Add(1)
		go func(l *stageListener) {
			defer wg.Done()
			<-gate
			t := time.Now()
			err := l.retry(ctx, func() error {
				_, err := e.Cl.Do(ctx, l.a, "POST", e.Cl.conv("/huddle", l.room), map[string]any{"stage": true}, nil)
				return err
			})
			var rights stageRights
			var token string
			if err == nil {
				rights, token, err = l.token(ctx)
			}
			var refused *apiStatusError
			if errors.As(err, &refused) && refused.Code == "stage_full" {
				cnt.Add("joins_refused_full", 1)
				return
			}
			if err == nil {
				audit(rights)
				err = l.open(ctx, token)
			}
			if err == nil {
				err = l.report(ctx, "media_active", "listen_only")
			}
			if err != nil {
				join.Fail(classify(err))
				return
			}
			join.Observe(time.Since(t))
			mu.Lock()
			seated = append(seated, l)
			mu.Unlock()
		}(l)
	}
	close(gate)
	wg.Wait()
	cnt.Add("listeners_seated", int64(len(seated)))
	if over := len(seated) - seats; over > 0 {
		cnt.Add("seats_over_cap", int64(over))
	}
	if len(seated) > 0 {
		for _, l := range seated {
			background.Add(1)
			go func(l *stageListener) { defer background.Done(); l.hold(held, audit) }(l)
		}
		runWorkers(ctx, len(seated), e.Cfg.Duration, func(ctx context.Context, w, i int) {
			l := seated[w]
			if i == 0 { // the clients' polls are not aligned
				sleepCtx(ctx, time.Duration(rand.Int63n(int64(min(stageReadEvery, e.Cfg.Duration/2)))))
			}
			var view struct {
				Stage struct {
					Me struct {
						Joined bool   `json:"joined"`
						Role   string `json:"role"`
					} `json:"me"`
					Audience int64 `json:"audience"`
				} `json:"stage"`
			}
			t := time.Now()
			_, err := e.Cl.Do(ctx, l.a, "GET", call+"/stage", nil, &view)
			if ctx.Err() != nil {
				return
			}
			observe(read, t, err)
			if err == nil {
				if view.Stage.Audience > int64(seats) {
					cnt.Add("seats_over_cap", 1)
				}
				if !view.Stage.Me.Joined || (w != 0 && view.Stage.Me.Role != "listener") {
					cnt.Add("seats_lost", 1)
				}
			}
			if w == 0 {
				// One person asks, is brought on stage and goes back: the role
				// change latency while an audience reads.
				for _, step := range []struct {
					who  *Account
					body map[string]any
				}{{l.a, map[string]any{"action": "request"}}, {host, map[string]any{"action": "approve", "userId": l.a.ID}}, {host, map[string]any{"action": "demote", "userId": l.a.ID}}} {
					t := time.Now()
					_, err := e.Cl.Do(ctx, step.who, "POST", call+"/stage", step.body, nil)
					if ctx.Err() != nil {
						return
					}
					observe(role, t, err)
					if err != nil {
						break
					}
				}
			}
			sleepCtx(ctx, stageReadEvery)
		})
	}
	stop()
	background.Wait()
	r := ScenarioResult{Name: name, DurationSec: time.Since(started).Seconds(), Counters: cnt.Snapshot(),
		Metrics: map[string]Summary{"stage_join": join.Summarize(), "stage_connect": connect.Summarize(), "stage_read": read.Summarize(), "stage_role_change": role.Summarize(), "unrelated_request": unrelated.Summarize()},
		Config:  map[string]any{"listeners": len(people), "audienceCap": seats, "durationSec": e.Cfg.Duration.Seconds()}}
	r.Notes = append(r.Notes,
		"stage_join runs from the moment everybody presses Join until the signaling transport is open through the gateway and reported, retries included. The last request of a run may be cut off.",
		"Control plane and signaling only. No media was sent or received; subscriber egress at the media server is Pending lab. The harness reports listen_only so that seats are held as a connected listener's are, and the media server drops each transport after its own media timeout (transports_dropped).",
		"The audience is bounded by the number of accounts (one person holds one seat). The plan sets no numeric target for stage joins: the latencies are a baseline.",
		"Every listener token was audited: canPublish must be false with no sources. The cap is one below the number of listeners, who all join at once.")
	verdict(&r, stageZeroCounters...)
	for _, m := range []string{"stage_join", "stage_read", "stage_role_change", "unrelated_request"} {
		if s := r.Metrics[m]; s.Errors > 0 {
			r.Status = "fail"
			r.Notes = append(r.Notes, fmt.Sprintf("%s had %d errors: %v", m, s.Errors, s.Causes))
		}
	}
	if len(seated) != seats || r.Counters["joins_refused_full"] != 1 {
		r.Status = "fail"
		r.Notes = append(r.Notes, fmt.Sprintf("%d listeners seated and %d refused as full, want %d and 1", len(seated), r.Counters["joins_refused_full"], seats))
	}
	return r
}
