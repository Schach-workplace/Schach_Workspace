package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
)

// ---- stage audience (T043.04) ----
//
// Subscriber-only audience, separate from every other scenario: one host
// starts a stage, every other account joins as a listener at the same moment,
// and they hold their seats while reading the stage. One seat is withheld
// (the audience cap is one below the number of listeners), so every run also
// proves the cap under a concurrent join. It measures the control plane:
// joins, seats, the stage read and role changes. It moves no media; SFU egress
// for an audience is measured with LiveKit's own load tester in the lab
// (runbook, "Stage audience").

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

const stageRefreshEvery = 15 * time.Second

// stageZeroCounters must all be 0: a listener who may publish, or a seat past
// the cap, fails the run whatever the latencies.
var stageZeroCounters = []string{"listener_publish_grants", "seats_over_cap", "seats_lost"}

func runStageAudience(ctx context.Context, e *Env) ScenarioResult {
	const name = "stage_audience"
	started := time.Now()
	fail := func(step string, err error) ScenarioResult {
		return ScenarioResult{Name: name, Status: "error", Reason: step + ": " + err.Error()}
	}
	if len(e.Accts) < 3 {
		return skipped(name, "needs at least three accounts: a host and two listeners")
	}
	host, listeners := e.Accts[0], e.Accts[1:]
	cap := len(listeners) - 1
	ids := []string{}
	for _, a := range listeners {
		ids = append(ids, a.ID)
	}
	var created struct {
		ID string `json:"id"`
	}
	if _, err := e.Cl.Do(ctx, host, "POST", "/api/companies/"+e.Cl.CompanyID+"/conversations", map[string]any{"title": "loadtest " + e.RunID + " stage", "kind": "channel", "participantIds": ids}, &created); err != nil {
		return fail("create channel", err)
	}
	if _, err := e.Cl.Do(ctx, host, "POST", e.Cl.conv("/voice-room", created.ID), map[string]any{"name": "Load stage", "stage": true, "audienceCap": cap}, nil); err != nil {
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
	devices := map[string]string{}
	for _, a := range e.Accts {
		var device struct {
			ID string `json:"id"`
		}
		if _, err := e.Cl.Do(ctx, a, "POST", "/api/devices", map[string]any{"platform": "web", "name": "loadtest " + e.RunID}, &device); err != nil {
			return fail("register device", err)
		}
		devices[a.ID] = device.ID
	}
	join, refresh, read, role, cnt := NewRecorder(), NewRecorder(), NewRecorder(), NewRecorder(), NewCounters()
	enter := func(ctx context.Context, a *Account) (stageRights, time.Duration, error) {
		var grant struct {
			Token string `json:"token"`
		}
		t := time.Now()
		if _, err := e.Cl.Do(ctx, a, "POST", call+"/token", map[string]any{"deviceId": devices[a.ID], "lifecycleReports": true, "stage": true}, &grant); err != nil {
			return stageRights{}, time.Since(t), err
		}
		took := time.Since(t)
		rights, err := tokenRights(grant.Token)
		return rights, took, err
	}
	if rights, _, err := enter(ctx, host); err != nil || !rights.CanPublish {
		return fail("host joins as a speaker", fmt.Errorf("canPublish=%v %v", rights.CanPublish, err))
	}
	audit := func(rights stageRights) {
		if rights.CanPublish || len(rights.Sources) > 0 || !rights.CanSubscribe {
			cnt.Add("listener_publish_grants", 1)
		}
	}
	// Every listener joins at once.
	var wg sync.WaitGroup
	var mu sync.Mutex
	seated := []*Account{}
	gate := make(chan struct{})
	for _, a := range listeners {
		wg.Add(1)
		go func(a *Account) {
			defer wg.Done()
			<-gate
			rights, took, err := enter(ctx, a)
			var refused *apiStatusError
			if errors.As(err, &refused) && refused.Code == "stage_full" {
				cnt.Add("joins_refused_full", 1)
				return
			}
			if err != nil {
				join.Fail(classify(err))
				return
			}
			join.Observe(took)
			audit(rights)
			mu.Lock()
			seated = append(seated, a)
			mu.Unlock()
		}(a)
	}
	close(gate)
	wg.Wait()
	cnt.Add("listeners_seated", int64(len(seated)))
	if over := len(seated) - cap; over > 0 {
		cnt.Add("seats_over_cap", int64(over))
	}
	if len(seated) == 0 {
		r := ScenarioResult{Name: name, Status: "error", Reason: "no listener was seated", Metrics: map[string]Summary{"stage_join": join.Summarize()}, Counters: cnt.Snapshot()}
		return r
	}
	// The audience holds its seats: reads, and a fresh token now and then.
	runWorkers(ctx, len(seated), e.Cfg.Duration, func(ctx context.Context, w, i int) {
		a := seated[w]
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
		_, err := e.Cl.Do(ctx, a, "GET", call+"/stage", nil, &view)
		if ctx.Err() != nil {
			return
		}
		observe(read, t, err)
		if err == nil {
			if view.Stage.Audience > int64(cap) {
				cnt.Add("seats_over_cap", 1)
			}
			if !view.Stage.Me.Joined || (w != 0 && view.Stage.Me.Role != "listener") {
				cnt.Add("seats_lost", 1)
			}
		}
		if w == 0 && i%10 == 5 {
			// One person asks, is brought on stage and goes back: the role
			// change latency while an audience reads.
			for _, step := range []struct {
				who  *Account
				body map[string]any
			}{{a, map[string]any{"action": "request"}}, {host, map[string]any{"action": "approve", "userId": a.ID}}, {host, map[string]any{"action": "demote", "userId": a.ID}}} {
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
		if i > 0 && i%max(1, int(stageRefreshEvery/time.Second)) == 0 {
			rights, took, err := enter(ctx, a)
			if ctx.Err() != nil {
				return
			}
			if err != nil {
				refresh.Fail(classify(err))
			} else {
				refresh.Observe(took)
				audit(rights)
			}
		}
		sleepCtx(ctx, time.Second)
	})
	r := ScenarioResult{Name: name, DurationSec: time.Since(started).Seconds(), Counters: cnt.Snapshot(),
		Metrics: map[string]Summary{"stage_join": join.Summarize(), "stage_refresh": refresh.Summarize(), "stage_read": read.Summarize(), "stage_role_change": role.Summarize()},
		Config:  map[string]any{"listeners": len(listeners), "audienceCap": cap, "durationSec": e.Cfg.Duration.Seconds()}}
	r.Notes = append(r.Notes,
		"Control plane only: joins, seats, stage reads and role changes. No media was sent or received; subscriber egress at the media server is Pending lab.",
		"The audience is bounded by the number of accounts (one person holds one seat). The plan sets no numeric target for stage joins: the latencies are a baseline.",
		"Every listener token was audited: canPublish must be false with no sources. The cap is one below the number of listeners, who all join at once.")
	verdict(&r, stageZeroCounters...)
	for _, m := range []string{"stage_join", "stage_refresh", "stage_read", "stage_role_change"} {
		if s := r.Metrics[m]; s.Errors > 0 {
			r.Status = "fail"
			r.Notes = append(r.Notes, fmt.Sprintf("%s had %d errors: %v", m, s.Errors, s.Causes))
		}
	}
	if r.Counters["joins_refused_full"] != int64(len(listeners)-cap) {
		r.Status = "fail"
		r.Notes = append(r.Notes, fmt.Sprintf("%d joins were refused as full, want %d", r.Counters["joins_refused_full"], len(listeners)-cap))
	}
	return r
}
