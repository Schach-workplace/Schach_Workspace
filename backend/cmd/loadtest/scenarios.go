package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/url"
	"runtime"
	"strings"
	"sync"
	"time"
)

// ScenarioResult is one scenario's outcome.
type ScenarioResult struct {
	Name        string             `json:"name"`
	Status      string             `json:"status"` // pass | fail | skipped | error
	Reason      string             `json:"reason,omitempty"`
	Config      map[string]any     `json:"config,omitempty"`
	DurationSec float64            `json:"durationSec"`
	Metrics     map[string]Summary `json:"metrics,omitempty"`
	SLOs        []SLOResult        `json:"slos,omitempty"`
	Counters    map[string]int64   `json:"counters,omitempty"`
	Gateway     []map[string]any   `json:"gatewaySamples,omitempty"`
	Notes       []string           `json:"notes,omitempty"`
}

func shellName() string {
	if runtime.GOOS == "windows" {
		return "cmd"
	}
	return "sh"
}
func shellFlag() string {
	if runtime.GOOS == "windows" {
		return "/C"
	}
	return "-c"
}

func skipped(name, reason string) ScenarioResult {
	return ScenarioResult{Name: name, Status: "skipped", Reason: reason}
}

// verdict sets Status from the SLO results and the zero-loss counters.
func verdict(r *ScenarioResult, zero ...string) {
	r.Status = "pass"
	for _, s := range r.SLOs {
		if !s.Met && !s.Informational {
			r.Status = "fail"
		}
	}
	for _, k := range zero {
		if r.Counters[k] > 0 {
			r.Status = "fail"
			r.Notes = append(r.Notes, fmt.Sprintf("%s = %d (must be 0)", k, r.Counters[k]))
		}
	}
}

// Env is what every scenario shares after setup.
type Env struct {
	Cfg   Config
	Cl    *Client
	Accts []*Account
	RunID string
}

func (e *Env) newRooms(ctx context.Context, n int, tag string) ([]string, error) {
	ids := make([]string, 0, n)
	for i := 0; i < n; i++ {
		id, err := e.Cl.CreateRoom(ctx, e.Accts[0], fmt.Sprintf("loadtest %s %s %d", e.RunID, tag, i), e.Accts)
		if err != nil {
			return nil, fmt.Errorf("create room: %w", err)
		}
		ids = append(ids, id)
	}
	return ids, nil
}

func fleetResult(name string, f *fleet, started time.Time, slos []string, extra map[string]any) ScenarioResult {
	r := ScenarioResult{Name: name, DurationSec: time.Since(started).Seconds(), Metrics: map[string]Summary{}, Counters: f.cnt.Snapshot(),
		Config: map[string]any{"sockets": f.cfg.Sockets, "rooms": f.cfg.Rooms, "rate": f.cfg.Rate, "burstRate": f.cfg.BurstRate, "burstSeconds": f.cfg.BurstSeconds,
			"hotShare": f.cfg.HotShare, "reconnectPct": f.cfg.ReconnectPct, "retryPct": f.cfg.RetryPct, "durationSec": f.cfg.Duration.Seconds()}}
	for k, rec := range f.rec {
		if sm := rec.Summarize(); sm.Count > 0 || sm.Errors > 0 {
			r.Metrics[k] = sm
		}
	}
	for _, m := range slos {
		r.SLOs = append(r.SLOs, Evaluate(Targets[m], r.Metrics[m]))
	}
	f.sampleMu.Lock()
	r.Gateway = f.samples
	f.sampleMu.Unlock()
	return r
}

func runFanout(ctx context.Context, e *Env, storm bool, name string) ScenarioResult {
	started := time.Now()
	rooms, err := e.newRooms(ctx, e.Cfg.Rooms, name)
	if err != nil {
		return ScenarioResult{Name: name, Status: "error", Reason: err.Error()}
	}
	f := newFleet(e.Cfg, e.Cl, e.Accts, rooms)
	if err := f.runRealtime(ctx, realtimeOptions{storm: storm}); err != nil {
		return ScenarioResult{Name: name, Status: "error", Reason: err.Error()}
	}
	slos := []string{"send_commit", "visibility", "send_queue_wait"}
	if storm {
		slos = append(slos, "reconnect_catchup")
	}
	r := fleetResult(name, f, started, slos, nil)
	r.Notes = append(r.Notes, "Open loop: sends are scheduled at the configured rate and every latency is measured from the scheduled instant, so server stalls are not hidden. send_commit includes the queue wait; send_service is the bare POST round trip; send_queue_wait is checked against a harness-validity limit.",
		"visibility is the scheduled send instant to the hint frame on one machine clock; browser render time is not included.",
		"Loss audit: every acknowledged send is verified against the REST message list (lost_acked_messages, unverified_acks, duplicate_visible_effects); hints are checked per socket (lost_acknowledged_events). An ack with no hint in 5 s is a suspected loss and fails the run unless REST confirms the message.")
	if storm {
		r.Notes = append(r.Notes, "reconnect_catchup applies at 100 missed events; see counters.max_missed_events_per_reconnect for what was actually missed.")
	}
	applyMappingThresholds(&r)
	verdict(&r, zeroCounters...)
	return r
}

// applyMappingThresholds fails the run when hints could not be matched to
// sends reliably: more than 2 offset mismatches, or unbound plus orphan hints
// above max(3, 1% of acknowledged sends). Calibration trouble is a warning.
func applyMappingThresholds(r *ScenarioResult) {
	acked := r.Counters["messages_acknowledged"]
	stray := r.Counters["unbound_hints"] + r.Counters["orphan_hints"]
	if r.Counters["offset_mismatches"] > 2 || stray > max(3, acked/100) {
		r.Counters["hint_mapping_threshold_exceeded"] = 1
		r.Notes = append(r.Notes, fmt.Sprintf("hint mapping unreliable: offset_mismatches=%d, unbound+orphan hints=%d (limit %d)", r.Counters["offset_mismatches"], stray, max(3, acked/100)))
	}
	if r.Counters["calibration_unhinted"] > 0 {
		r.Notes = append(r.Notes, fmt.Sprintf("WARNING: %d calibration sends had no hint and were retried with the next send; check the gateway.", r.Counters["calibration_unhinted"]))
	}
	if r.Counters["offset_mismatches"] > 0 {
		r.Notes = append(r.Notes, fmt.Sprintf("WARNING: %d offset mismatches: a non-message event shifted a room's sequences; the room recalibrated and %d visibility samples were excluded.", r.Counters["offset_mismatches"], r.Counters["latency_samples_excluded_offset"]))
	}
}

// zeroCounters must all be 0 for a realtime scenario to pass.
var zeroCounters = []string{"hint_mapping_threshold_exceeded", "lost_acknowledged_events", "lost_acked_messages", "unverified_acks", "duplicate_visible_effects", "sockets_failed_to_connect", "sends_dropped_backlog"}

func runChaos(ctx context.Context, e *Env, name, cmd, tag, envName string) ScenarioResult {
	if cmd == "" {
		return skipped(name, "no chaos command configured ("+envName+")")
	}
	started := time.Now()
	rooms, err := e.newRooms(ctx, e.Cfg.Rooms, name)
	if err != nil {
		return ScenarioResult{Name: name, Status: "error", Reason: err.Error()}
	}
	f := newFleet(e.Cfg, e.Cl, e.Accts, rooms)
	if err := f.runRealtime(ctx, realtimeOptions{chaosCmd: cmd, chaosTag: tag}); err != nil {
		return ScenarioResult{Name: name, Status: "error", Reason: err.Error()}
	}
	r := fleetResult(name, f, started, []string{"recovery"}, nil)
	annotateRecovery(&r)
	r.Notes = append(r.Notes, "The send_queue_wait harness-validity limit is not applied here: during an outage the server is down by design, so queued sends wait.")
	r.Notes = append(r.Notes, "Recovery is measured from the end of the outage (the health probe sees the target reachable again; if it never saw an outage, the chaos command window is used) and also from each socket's disconnect (recovery_from_disconnect). The command is operator supplied and its output is not printed.")
	applyMappingThresholds(&r)
	verdict(&r, zeroCounters...)
	return r
}

// annotateRecovery checks the observed outage against the 5 s the recovery
// target assumes: outside 4-6 s the target is reported but informational.
func annotateRecovery(r *ScenarioResult) {
	for i := range r.SLOs {
		if r.SLOs[i].Metric != "recovery" {
			continue
		}
		ms := r.Counters["outage_ms"]
		switch {
		case r.Counters["outage_end_not_seen"] > 0:
			r.SLOs[i].Informational, r.SLOs[i].Why = true, "the end of the outage was not observed"
		case ms < 4000 || ms > 6000:
			r.SLOs[i].Informational, r.SLOs[i].Why = true, fmt.Sprintf("outage lasted %.1f s; the target assumes 5 s", float64(ms)/1000)
		}
		if r.SLOs[i].Informational {
			r.Notes = append(r.Notes, "recovery target is informational here: "+r.SLOs[i].Why)
		}
	}
}

// ---- closed-loop workers ----
// Search, notifications and upload use closed-loop workers (a new request when
// the last one finishes). Their latency is therefore best case under load and
// their rate falls when the server slows; each scenario says so in its notes.

func runWorkers(ctx context.Context, n int, d time.Duration, fn func(ctx context.Context, worker, iter int)) {
	cctx, cancel := context.WithTimeout(ctx, d)
	defer cancel()
	var wg sync.WaitGroup
	for w := 0; w < n; w++ {
		wg.Add(1)
		go func(w int) {
			defer wg.Done()
			for i := 0; cctx.Err() == nil; i++ {
				fn(cctx, w, i)
			}
		}(w)
	}
	wg.Wait()
}

func observe(rec *Recorder, start time.Time, err error) {
	if err != nil {
		rec.Fail(classify(err))
		return
	}
	rec.Observe(time.Since(start))
}

// ---- search ----

var searchTerms = []string{"loadtest", "message", "loadtest message", "room", "load"}

func runSearch(ctx context.Context, e *Env) ScenarioResult {
	const name = "search"
	started := time.Now()
	rooms, err := e.newRooms(ctx, 1, name)
	if err != nil {
		return ScenarioResult{Name: name, Status: "error", Reason: err.Error()}
	}
	for i := 0; i < e.Cfg.SearchSeed; i++ {
		if _, err := e.Cl.Send(ctx, e.Accts[i%len(e.Accts)], rooms[0], fmt.Sprintf("seed-%s-%d", e.RunID, i), fmt.Sprintf("loadtest message seed %d", i), nil); err != nil {
			return ScenarioResult{Name: name, Status: "error", Reason: "seed: " + err.Error()}
		}
	}
	time.Sleep(2 * time.Second) // allow asynchronous indexing
	rec, hits := NewRecorder(), NewCounters()
	runWorkers(ctx, e.Cfg.Workers, e.Cfg.Duration, func(ctx context.Context, w, i int) {
		q := searchTerms[(w+i)%len(searchTerms)]
		var out any
		t := time.Now()
		_, err := e.Cl.Do(ctx, e.Accts[w%len(e.Accts)], "GET", "/api/companies/"+e.Cl.CompanyID+"/communication/search?q="+url.QueryEscape(q), nil, &out)
		if ctx.Err() != nil {
			return
		}
		observe(rec, t, err)
		if err == nil {
			ids := map[string]bool{}
			collectStrings(out, "id", ids)
			if len(ids) > 0 {
				hits.Add("queries_with_results", 1)
			} else {
				hits.Add("queries_without_results", 1)
			}
		}
	})
	r := ScenarioResult{Name: name, DurationSec: time.Since(started).Seconds(), Metrics: map[string]Summary{"search": rec.Summarize()}, Counters: hits.Snapshot(),
		Config: map[string]any{"workers": e.Cfg.Workers, "seedMessages": e.Cfg.SearchSeed, "declaredCorpusMessages": e.Cfg.CorpusMsgs}}
	slo := Targets["search"]
	r.SLOs = []SLOResult{Evaluate(slo, r.Metrics["search"])}
	if e.Cfg.CorpusMsgs < 1_000_000 {
		r.Notes = append(r.Notes, fmt.Sprintf("corpus is %d messages, not the 1M the target is defined at: the search SLO is informational here (set LOADTEST_CORPUS_MESSAGES after loading a 1M corpus).", e.Cfg.CorpusMsgs))
		r.SLOs[0].Informational, r.SLOs[0].Why = true, "corpus is below the 1M messages the target is defined at"
	}
	r.Notes = append(r.Notes, "Closed loop: workers send the next query when the last returns, so offered load adapts to server speed.")
	verdict(&r)
	return r
}

// ---- notification fan-out ----

func runNotifications(ctx context.Context, e *Env) ScenarioResult {
	const name = "notifications"
	started := time.Now()
	rooms, err := e.newRooms(ctx, 1, name)
	if err != nil {
		return ScenarioResult{Name: name, Status: "error", Reason: err.Error()}
	}
	fan, send, inbox, cnt := NewRecorder(), NewRecorder(), NewRecorder(), NewCounters()
	runWorkers(ctx, e.Cfg.Workers, e.Cfg.Duration, func(ctx context.Context, w, i int) {
		sender := e.Accts[w%len(e.Accts)]
		recipient := e.Accts[(w+1)%len(e.Accts)]
		t := time.Now()
		res, err := e.Cl.Send(ctx, sender, rooms[0], fmt.Sprintf("nf-%s-%d-%d", e.RunID, w, i), fmt.Sprintf("loadtest mention %d", i), []string{recipient.ID})
		if ctx.Err() != nil {
			return
		}
		observe(send, t, err)
		if err != nil {
			return
		}
		wait := 100 * time.Millisecond // poll backoff 100 ms growing to 500 ms keeps the poll load off the figure
		for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline) && ctx.Err() == nil; {
			var out any
			q := time.Now()
			_, err := e.Cl.Do(ctx, recipient, "GET", "/api/companies/"+e.Cl.CompanyID+"/communication/inbox", nil, &out)
			if err != nil {
				inbox.Fail(classify(err))
				break
			}
			inbox.Observe(time.Since(q))
			ids := map[string]bool{}
			collectStrings(out, "messageId", ids)
			if ids[res.ID] {
				fan.Observe(time.Since(t))
				return
			}
			cnt.Add("inbox_polls", 1)
			sleepCtx(ctx, wait)
			wait = min(wait*3/2, 500*time.Millisecond)
		}
		if ctx.Err() == nil {
			fan.Fail("not_in_inbox_10s")
			cnt.Add("lost_notifications", 1)
		}
	})
	r := ScenarioResult{Name: name, DurationSec: time.Since(started).Seconds(), Counters: cnt.Snapshot(),
		Metrics: map[string]Summary{"notification_fanout": fan.Summarize(), "mention_send": send.Summarize(), "inbox_read": inbox.Summarize()},
		Config:  map[string]any{"workers": e.Cfg.Workers}}
	r.SLOs = []SLOResult{Evaluate(Targets["notification_fanout"], r.Metrics["notification_fanout"])}
	r.Notes = append(r.Notes, "fan-out is the time from the send call start until the mention appears in the recipient's inbox, polled with a 100 ms to 500 ms backoff (the poll interval adds up to 500 ms of measurement granularity at the tail, so the figure is an upper bound). Closed loop: each worker sends its next mention after the last was seen, so the load adapts to server speed. Each poll is a 100-row inbox query; counters.inbox_polls shows the poll load. Push-provider delay is out of scope (recorded separately in the lab).")
	verdict(&r, "lost_notifications")
	return r
}

// ---- upload multipart throughput ----

func runUpload(ctx context.Context, e *Env) ScenarioResult {
	const name = "upload"
	started := time.Now()
	rooms, err := e.newRooms(ctx, 1, name)
	if err != nil {
		return ScenarioResult{Name: name, Status: "error", Reason: err.Error()}
	}
	reserve, part, complete, cnt := NewRecorder(), NewRecorder(), NewRecorder(), NewCounters()
	size := e.Cfg.UploadMiB << 20
	runWorkers(ctx, min(e.Cfg.Workers, 8), e.Cfg.Duration, func(ctx context.Context, w, i int) {
		a := e.Accts[w%len(e.Accts)]
		data := make([]byte, size)
		_, _ = rand.Read(data)
		sum := sha256.Sum256(data)
		var rsv struct {
			ID    string `json:"id"`
			Media struct {
				ID string `json:"id"`
			} `json:"media"`
		}
		t := time.Now()
		_, err := e.Cl.Do(ctx, a, "POST", e.Cl.conv("/media", rooms[0]), map[string]any{"clientUploadId": fmt.Sprintf("up-%s-%d-%d", e.RunID, w, i), "fileName": fmt.Sprintf("loadtest-%d-%d.bin", w, i), "size": size, "sha256": hex.EncodeToString(sum[:])}, &rsv)
		if ctx.Err() != nil {
			return
		}
		if se, ok := err.(*apiStatusError); ok && strings.Contains(se.Message, "storage is full") {
			// A server limit working as designed, not a fault: record and back off.
			cnt.Add("reserve_blocked_media_quota", 1)
			time.Sleep(time.Second)
			return
		}
		observe(reserve, t, err)
		if err != nil {
			return
		}
		mid := rsv.ID
		if mid == "" {
			mid = rsv.Media.ID
		}
		var st struct {
			PartSize  int64 `json:"partSize"`
			PartCount int   `json:"partCount"`
		}
		if _, err := e.Cl.Do(ctx, a, "GET", e.Cl.conv("/media/"+mid+"/parts", rooms[0]), nil, &st); err != nil || st.PartSize <= 0 {
			cnt.Add("status_failures", 1)
			return
		}
		for n := 1; n <= st.PartCount; n++ {
			lo := int64(n-1) * st.PartSize
			hi := min(lo+st.PartSize, int64(size))
			ph := sha256.Sum256(data[lo:hi])
			req, _ := http.NewRequestWithContext(ctx, "PUT", e.Cl.Base+e.Cl.conv(fmt.Sprintf("/media/%s/parts/%d", mid, n), rooms[0]), bytes.NewReader(data[lo:hi]))
			req.Header.Set("X-Part-SHA256", hex.EncodeToString(ph[:]))
			req.Header.Set("Content-Type", "application/octet-stream")
			e.Cl.decorate(req, a)
			pt := time.Now()
			_, err := e.Cl.finish(req, nil)
			if ctx.Err() != nil {
				return
			}
			observe(part, pt, err)
			if err != nil {
				return
			}
			cnt.Add("bytes_uploaded", hi-lo)
		}
		ct := time.Now()
		_, err = e.Cl.Do(ctx, a, "POST", e.Cl.conv("/media/"+mid+"/complete", rooms[0]), map[string]any{}, nil)
		if ctx.Err() != nil {
			return
		}
		if se, ok := err.(*apiStatusError); ok && se.Status == 503 && se.Code == "scanner_unconfigured" {
			cnt.Add("complete_blocked_scanner_unconfigured", 1)
			// Release the reservation so its quota hold does not starve later uploads.
			actx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			_, _ = e.Cl.Do(actx, a, "POST", e.Cl.conv("/media/"+mid+"/abort", rooms[0]), map[string]any{}, nil)
			cancel()
			return
		}
		observe(complete, ct, err)
		if err == nil {
			cnt.Add("uploads_completed", 1)
		}
	})
	r := ScenarioResult{Name: name, DurationSec: time.Since(started).Seconds(), Counters: cnt.Snapshot(),
		Metrics: map[string]Summary{"upload_reserve": reserve.Summarize(), "upload_part": part.Summarize(), "upload_complete": complete.Summarize()},
		Config:  map[string]any{"workers": min(e.Cfg.Workers, 8), "uploadMiB": e.Cfg.UploadMiB}}
	if b := r.Counters["bytes_uploaded"]; r.DurationSec > 0 {
		r.Counters["throughput_kib_per_s"] = int64(float64(b) / 1024 / r.DurationSec)
	}
	r.Notes = append(r.Notes, "Closed loop: workers upload back to back, so offered load adapts to server speed.")
	r.Notes = append(r.Notes, "The plan sets no numeric upload target: these figures are a baseline only. Throughput is bytes accepted by part PUTs over scenario wall time.")
	if r.Counters["complete_blocked_scanner_unconfigured"] > 0 {
		r.Notes = append(r.Notes, "complete step blocked: no ClamAV scanner is configured on this server (CLAMAV_ADDRESS), so media stays quarantined. Reserve and part PUT were measured; complete and the scan were not (Pending lab).")
	}
	verdict(&r)
	for _, m := range []string{"upload_reserve", "upload_part", "upload_complete"} {
		if rate := r.Metrics[m].ErrorRate; rate > 0 {
			r.Status = "fail"
			r.Notes = append(r.Notes, fmt.Sprintf("%s error rate %.4f causes %v", m, rate, r.Metrics[m].Causes))
		}
	}
	return r
}

// ---- stubs wired at merge ----

func stubScenario(name string) ScenarioResult {
	switch name {
	case "call_join":
		return skipped(name, "requires T028/T036 (calls); real LiveKit/TURN setup and join p95 <=5 s, >=99% over >=200 attempts is Pending lab")
	case "meeting_fanout":
		return skipped(name, "requires T028/T036 (meetings); 25-person meeting and SFU egress measurement is Pending lab")
	}
	return skipped(name, "unknown")
}
