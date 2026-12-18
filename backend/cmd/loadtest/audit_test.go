package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func testFleet(t *testing.T, handler http.Handler) *fleet {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	cl := NewClient(srv.URL, "c1")
	accts := []*Account{{Email: "a@x.test", ID: "u1", Token: "t"}, {Email: "b@x.test", ID: "u2", Token: "t"}}
	f := newFleet(Config{Sockets: 2, Rooms: 1, Duration: time.Minute}, cl, accts, []string{"room-1"})
	for _, s := range f.socks {
		s.live, s.everUp = true, true
	}
	return f
}

// bindEvent simulates one send: the sender marks the scheduled instant in
// flight, then the first hint of seq binds to it.
func bindEvent(f *fleet, due time.Time, seq int64) {
	rs := f.rooms[0]
	rs.mu.Lock()
	rs.inflight, rs.inflightSet = due, true
	rs.mu.Unlock()
	f.onHint(f.socks[0], "room-1", seq)
}

func TestOnHintBindsMeasuresFromScheduledInstantAndDedupes(t *testing.T) {
	f := testFleet(t, http.NotFoundHandler())
	bindEvent(f, time.Now().Add(-200*time.Millisecond), 5)
	f.onHint(f.socks[1], "room-1", 5) // second receiver reuses the binding
	f.onHint(f.socks[1], "room-1", 5) // same socket, same event: duplicate hint
	if s := f.rec["visibility_calibration"].Summarize(); s.Count != 2 || s.P50Ms < 190 {
		t.Fatalf("visibility must run from the scheduled instant (>=200 ms): %+v", s)
	}
	if f.socks[1].dups != 1 || f.rooms[0].ackedMax != 5 || len(f.rooms[0].bound) != 1 {
		t.Fatalf("dups=%d ackedMax=%d bound=%d", f.socks[1].dups, f.rooms[0].ackedMax, len(f.rooms[0].bound))
	}
	f.onHint(f.socks[0], "room-1", 99) // no send in flight: unbound
	if f.cnt.Snapshot()["unbound_hints"] != 1 {
		t.Fatal("unbound hint not counted")
	}
}

func TestAuditHintsLossAndRefetchExcuse(t *testing.T) {
	f := testFleet(t, http.NotFoundHandler())
	old := time.Now().Add(-time.Minute)
	r := f.rooms[0]
	r.bound[1] = boundRec{t0: old, at: old} // both sockets saw it
	r.bound[2] = boundRec{t0: old, at: old} // socket 1 never saw it, no refetch: lost
	r.bound[3] = boundRec{t0: old, at: old} // socket 1 never saw it, refetch signalled AFTER: excused
	r.bound[4] = boundRec{t0: old, at: time.Now().Add(-time.Second)}
	for _, s := range f.socks {
		s.seen["room-1"] = map[int64]int64{1: time.Now().UnixNano()}
	}
	f.socks[0].seen["room-1"][2], f.socks[0].seen["room-1"][3] = time.Now().UnixNano(), time.Now().UnixNano()
	f.socks[1].refetchAt["room-1"] = time.Now().Add(-30 * time.Second) // after seq 3 bound? no: bound 1 min ago, refetch 30 s ago
	f.auditHints(time.Now().Add(-auditSettle), false)
	c := f.cnt.Snapshot()
	// seq 2 and 3 are both before the refetch signal (bound 60 s ago, refetch 30 s ago): excused for socket 1.
	if c["lost_acknowledged_events"] != 0 || c["excused_by_refetch_signal"] != 2 || c["events_audited"] != 3 {
		t.Fatalf("counters %v", c)
	}
	if _, kept := r.bound[4]; !kept {
		t.Fatal("an event younger than the settle window must stay")
	}
	// A refetch signalled BEFORE the event does not excuse it.
	f.socks[1].refetchAt["room-1"] = time.Now().Add(-2 * time.Minute)
	r.bound[7] = boundRec{t0: old, at: old}
	f.socks[0].seen["room-1"][7] = time.Now().UnixNano()
	f.auditHints(time.Now().Add(-auditSettle), false)
	if f.cnt.Snapshot()["lost_acknowledged_events"] != 1 {
		t.Fatalf("a refetch before the event must not excuse it: %v", f.cnt.Snapshot())
	}
}

func TestAuditDefersWhileASocketIsDown(t *testing.T) {
	f := testFleet(t, http.NotFoundHandler())
	f.socks[1].live = false
	f.rooms[0].bound[1] = boundRec{at: time.Now().Add(-time.Minute)}
	f.auditHints(time.Now(), false)
	if len(f.rooms[0].bound) != 1 || f.cnt.Snapshot()["audit_passes_deferred_sockets_down"] != 1 {
		t.Fatal("events must be kept while a socket is down")
	}
}

func TestAuditPrunesSeen(t *testing.T) {
	f := testFleet(t, http.NotFoundHandler())
	f.socks[0].seen["room-1"] = map[int64]int64{1: time.Now().Add(-10 * time.Minute).UnixNano(), 2: time.Now().UnixNano()}
	f.auditHints(time.Now(), false)
	if len(f.socks[0].seen["room-1"]) != 1 {
		t.Fatal("old seen entries must be pruned")
	}
}

func TestVerifyRESTFindsLossHintlessAckAndDuplicates(t *testing.T) {
	f := testFleet(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"messages": []map[string]any{
			{"id": "m1", "sequence": 1, "clientMessageId": "c1"},
			{"id": "m2", "sequence": 2, "clientMessageId": "c2"},
			{"id": "m2b", "sequence": 3, "clientMessageId": "c2"}, // same clientMessageId twice
		}, "cursor": "", "hasMore": false})
	}))
	old := time.Now().Add(-time.Minute)
	r := f.rooms[0]
	r.acks["m1"] = &ackRec{seq: 1, clientID: "c1", at: old, hinted: false} // no hint, REST has it
	r.acks["m2"] = &ackRec{seq: 2, clientID: "c2", at: old, hinted: true}
	r.acks["m9"] = &ackRec{seq: 9, clientID: "c9", at: old, hinted: true} // acked but not in REST
	f.verifyREST(context.Background(), time.Now(), true)
	c := f.cnt.Snapshot()
	if c["lost_acked_messages"] != 1 || c["ack_without_hint_confirmed_by_rest"] != 1 || c["duplicate_visible_effects"] != 1 || c["unverified_acks"] != 0 || c["acks_verified_by_rest"] != 2 {
		t.Fatalf("counters %v", c)
	}
}

func TestVerifyRESTErrorLeavesAcksUnverified(t *testing.T) {
	f := testFleet(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Error(w, "x", 500) }))
	f.rooms[0].acks["m1"] = &ackRec{seq: 1, at: time.Now().Add(-time.Minute)}
	f.verifyREST(context.Background(), time.Now(), true)
	if f.cnt.Snapshot()["unverified_acks"] != 1 {
		t.Fatal("an ack that could not be verified must be reported")
	}
}

func TestAfterSubscribedFirstConnectAndCatchUp(t *testing.T) {
	f := testFleet(t, http.NotFoundHandler())
	s := f.socks[0]
	s.live, s.everUp = false, false
	f.afterSubscribed(context.Background(), s, 1, time.Now().Add(-50*time.Millisecond))
	if !s.live || f.rec["ws_connect"].Summarize().Count != 1 {
		t.Fatal("first connect must go live and be timed")
	}
	// Reconnect: the room has acknowledged event 10; the socket is at 8 and catches up.
	s.live, s.gen, s.downAt = false, 2, time.Now().Add(-time.Second)
	s.last["room-1"], s.lastAtDown["room-1"] = 8, 8
	f.rooms[0].ackedMax = 10
	f.rooms[0].bound[9], f.rooms[0].bound[10] = boundRec{}, boundRec{}
	go func() {
		time.Sleep(100 * time.Millisecond)
		s.mu.Lock()
		s.last["room-1"] = 10
		s.mu.Unlock()
	}()
	f.afterSubscribed(context.Background(), s, 2, time.Now())
	sum, c := f.rec["reconnect_catchup"].Summarize(), f.cnt.Snapshot()
	if sum.Count != 1 || sum.P50Ms < 900 || c["missed_events_replayed"] != 2 || c["reconnects"] != 1 || !s.live || !s.downAt.IsZero() {
		t.Fatalf("catch-up %+v %v", sum, c)
	}
	// A refetch signal also completes catch-up.
	s.live, s.gen, s.downAt = false, 3, time.Now()
	s.last["room-1"], s.refetched["room-1"] = 0, true
	f.afterSubscribed(context.Background(), s, 3, time.Now())
	if f.cnt.Snapshot()["reconnects"] != 2 {
		t.Fatal("refetch_required must satisfy catch-up")
	}
}

func TestFinishRecoveryMeasuresFromOutageEnd(t *testing.T) {
	f := testFleet(t, http.NotFoundHandler())
	start := time.Now().Add(-20 * time.Second)
	end := start.Add(5 * time.Second)
	f.outage.start, f.outage.end, f.outage.observed = start, end, true
	f.rec["reconnect_catchup"].Observe(9 * time.Second)
	f.catchups = []catchEvent{{at: end.Add(2 * time.Second), downAt: start}, {at: start.Add(-time.Hour)}}
	f.finishRecovery(true)
	got := f.rec["recovery"].Summarize()
	if got.Count != 1 || got.P50Ms < 1990 || got.P50Ms > 2010 || f.rec["recovery_from_disconnect"].Summarize().Count != 1 || f.cnt.Snapshot()["outage_ms"] != 5000 {
		t.Fatalf("%+v %v", got, f.cnt.Snapshot())
	}
}

func TestAnnotateRecoveryChecksOutageAgainstFiveSeconds(t *testing.T) {
	mk := func(ms int64) ScenarioResult {
		r := ScenarioResult{Counters: map[string]int64{"outage_ms": ms}, SLOs: []SLOResult{{SLO: Targets["recovery"], Met: false}}}
		annotateRecovery(&r)
		return r
	}
	if r := mk(33000); !r.SLOs[0].Informational || !strings.Contains(r.SLOs[0].Why, "33.0 s") {
		t.Fatalf("a 33 s outage must make the target informational: %+v", r.SLOs[0])
	}
	if r := mk(5000); r.SLOs[0].Informational {
		t.Fatal("a 5 s outage is the target's own condition")
	}
	r := ScenarioResult{Counters: map[string]int64{"outage_end_not_seen": 1}, SLOs: []SLOResult{{SLO: Targets["recovery"]}}}
	annotateRecovery(&r)
	if !r.SLOs[0].Informational {
		t.Fatal("unobserved outage end")
	}
}

func TestVerdict(t *testing.T) {
	met := SLOResult{Met: true}
	r := ScenarioResult{SLOs: []SLOResult{met}, Counters: map[string]int64{}}
	if verdict(&r, zeroCounters...); r.Status != "pass" {
		t.Fatal("all met, zero counters")
	}
	r = ScenarioResult{SLOs: []SLOResult{met, {Met: false}}, Counters: map[string]int64{}}
	if verdict(&r); r.Status != "fail" {
		t.Fatal("an unmet target fails")
	}
	r = ScenarioResult{SLOs: []SLOResult{met, {Met: false, Informational: true}}, Counters: map[string]int64{}}
	if verdict(&r); r.Status != "pass" {
		t.Fatal("an informational target must not fail the scenario")
	}
	for _, k := range []string{"lost_acked_messages", "unverified_acks", "sends_dropped_backlog", "duplicate_visible_effects"} {
		r = ScenarioResult{SLOs: []SLOResult{met}, Counters: map[string]int64{k: 1}}
		if verdict(&r, zeroCounters...); r.Status != "fail" {
			t.Fatalf("%s must fail the run", k)
		}
	}
}

func TestEvaluateMaxErrorRateAndQueueWaitTarget(t *testing.T) {
	slo := SLO{P95MaxMs: 100, MaxErrorRate: 0.05}
	if !Evaluate(slo, Summary{Count: 95, Errors: 5, ErrorRate: 0.05, P95Ms: 10}).Met {
		t.Fatal("error rate at the limit is allowed")
	}
	if Evaluate(slo, Summary{Count: 90, Errors: 10, ErrorRate: 0.1, P95Ms: 10}).Met {
		t.Fatal("error rate above MaxErrorRate must fail")
	}
	if Targets["send_queue_wait"].P95MaxMs != 100 {
		t.Fatal("harness validity limit")
	}
}

func TestRecorderFoldsIntoBoundedHistogram(t *testing.T) {
	r := NewRecorder()
	for i := 1; i <= exactLimit+50000; i++ {
		r.Observe(time.Duration(i%1000+1) * time.Millisecond)
	}
	if r.samples != nil || r.hist == nil {
		t.Fatal("samples must fold into the histogram")
	}
	s := r.Summarize()
	if s.Count != exactLimit+50000 || s.P50Ms < 490 || s.P50Ms > 515 || s.P99Ms < 980 || s.P99Ms > 1005 || s.MaxMs != 1000 {
		t.Fatalf("%+v", s)
	}
}

func TestCalibratedRoomMatchesHintsByEventSequence(t *testing.T) {
	f := testFleet(t, http.NotFoundHandler())
	rs := f.rooms[0]
	rs.offset, rs.offsetSet = 100, true // event seq = message seq + 100
	due := time.Now().Add(-300 * time.Millisecond)
	// Ack first, then hints: the pending scheduled instant times both sockets.
	f.registerAck(rs, SendResult{ID: "m1", Sequence: 1}, "c1", due)
	f.onHint(f.socks[0], "room-1", 101)
	f.onHint(f.socks[1], "room-1", 101)
	if len(rs.vis[101]) != 2 || rs.vis[101][0] < 290*time.Millisecond || !rs.acks["m1"].hinted {
		t.Fatalf("ack before hint: %v hinted=%v", rs.vis[101], rs.acks["m1"].hinted)
	}
	// Hints first, then the ack: arrivals are timed when the ack reveals the instant.
	f.onHint(f.socks[0], "room-1", 102)
	f.onHint(f.socks[1], "room-1", 102)
	if len(rs.vis[102]) != 0 || len(rs.early[102].at) != 2 {
		t.Fatal("early arrivals must wait for the ack")
	}
	f.registerAck(rs, SendResult{ID: "m2", Sequence: 2}, "c2", due)
	if len(rs.vis[102]) != 2 || !rs.acks["m2"].hinted || rs.ackedMax != 102 {
		t.Fatalf("hint before ack: %v", rs.vis[102])
	}
	// Samples reach the recorder only when the audit settles the events.
	for _, ev := range []int64{101, 102} {
		rs.bound[ev] = boundRec{t0: due, at: time.Now().Add(-time.Minute)}
	}
	f.auditHints(time.Now().Add(-auditSettle), false)
	if f.rec["visibility"].Summarize().Count != 4 {
		t.Fatalf("flushed samples: %+v", f.rec["visibility"].Summarize())
	}
	// An ack whose hint never arrives is a suspected loss.
	f.registerAck(rs, SendResult{ID: "m3", Sequence: 3}, "c3", due)
	if rs.acks["m3"].hinted {
		t.Fatal("no hint yet")
	}
}

func TestRecoveryCountsSocketsThatNeverDropped(t *testing.T) {
	f := testFleet(t, http.NotFoundHandler())
	end := time.Now().Add(-10 * time.Second)
	f.outage.start, f.outage.end, f.outage.observed = end.Add(-5*time.Second), end, true
	f.outageEndNs.Store(end.UnixNano())
	f.onHint(f.socks[0], "room-1", 1) // the first hint after the end of the outage
	f.socks[0].mu.Lock()
	f.socks[0].afterEnd = end.Add(3 * time.Second)
	f.socks[0].mu.Unlock()
	f.finishRecovery(true)
	got := f.rec["recovery"].Summarize()
	if got.Count != 1 || got.P50Ms < 2990 || got.P50Ms > 3010 {
		t.Fatalf("a socket that kept its connection recovers at its first post-outage hint: %+v", got)
	}
}

func TestOffsetCollisionNeverOverwritesRecalibratesAndExcludesSamples(t *testing.T) {
	f := testFleet(t, http.NotFoundHandler())
	rs := f.rooms[0]
	rs.offset, rs.offsetSet = 100, true
	due1 := time.Now().Add(-time.Second)
	f.registerAck(rs, SendResult{ID: "m1", Sequence: 1}, "c1", due1) // event 101
	f.onHint(f.socks[0], "room-1", 101)
	// A non-message event shifted the room: message 2's real event is 103, but
	// message 1 owns 101 and the stale offset maps message 1 again onto 101.
	f.registerAck(rs, SendResult{ID: "m1b", Sequence: 1}, "c1b", time.Now()) // pending/bound collision
	if rs.offsetSet || f.cnt.Snapshot()["offset_mismatches"] != 1 {
		t.Fatalf("collision must recalibrate: %v", f.cnt.Snapshot())
	}
	if rs.bound[101].t0 != due1 {
		t.Fatal("an existing t0 must never be overwritten")
	}
	if !rs.acks["m1b"].unknown || !rs.taintAll || !rs.tainted[101] {
		t.Fatal("the colliding ack is unknown and buffered samples are tainted")
	}
	rs.bound[101] = boundRec{t0: due1, at: time.Now().Add(-time.Minute)}
	f.socks[0].live, f.socks[1].live = true, true
	f.auditHints(time.Now().Add(-auditSettle), false)
	c := f.cnt.Snapshot()
	if c["latency_samples_excluded_offset"] != 1 || f.rec["visibility"].Summarize().Count != 0 {
		t.Fatalf("tainted samples must be excluded: %v", c)
	}
	// An ack arriving while recalibrating is unknown, never matched.
	f.registerAck(rs, SendResult{ID: "m3", Sequence: 3}, "c3", time.Now())
	if !rs.acks["m3"].unknown || f.cnt.Snapshot()["acks_during_recalibration"] != 1 {
		t.Fatal("ack during recalibration")
	}
}

func TestCalibrationNeedsTwoAgreeingSendsAndSurvivesLateHint(t *testing.T) {
	rs := &roomState{ackedEv: map[int64]bool{}}
	step := func(seq, bound int64, hinted bool) calResult {
		rs.lastBound = bound
		return rs.calibrationStepLocked(&ackRec{seq: seq}, hinted)
	}
	// Send 1 unhinted; its hint (event 11) arrives late and binds to send 2.
	if step(1, 0, false) != calUnhinted {
		t.Fatal("unhinted send is a warning")
	}
	if step(2, 11, true) != calPending || rs.offsetSet {
		t.Fatal("one hinted send is not enough")
	}
	// Send 3's own hint is event 13: candidate 10 disagrees with 9, so restart.
	if step(3, 13, true) != calPending || rs.offsetSet || rs.calCount != 1 {
		t.Fatalf("a late hint must not calibrate: %+v", rs)
	}
	if step(4, 14, true) != calDone || rs.offset != 10 || !rs.offsetSet {
		t.Fatalf("two agreeing sends calibrate: %+v", rs)
	}
}

func TestMappingThresholdsAndWarnings(t *testing.T) {
	r := ScenarioResult{Counters: map[string]int64{"messages_acknowledged": 1000, "unbound_hints": 6, "orphan_hints": 3}}
	applyMappingThresholds(&r)
	if r.Counters["hint_mapping_threshold_exceeded"] != 0 {
		t.Fatal("9 strays in 1000 sends is within 1%")
	}
	r = ScenarioResult{Counters: map[string]int64{"messages_acknowledged": 100, "unbound_hints": 4}}
	applyMappingThresholds(&r)
	if r.Counters["hint_mapping_threshold_exceeded"] != 1 {
		t.Fatal("4 strays in 100 sends exceeds max(3, 1%)")
	}
	r = ScenarioResult{Counters: map[string]int64{"messages_acknowledged": 100, "offset_mismatches": 3}}
	applyMappingThresholds(&r)
	if r.Counters["hint_mapping_threshold_exceeded"] != 1 {
		t.Fatal("more than 2 offset mismatches fails")
	}
	r = ScenarioResult{Counters: map[string]int64{"calibration_unhinted": 1}}
	applyMappingThresholds(&r)
	if len(r.Notes) != 1 || !strings.Contains(r.Notes[0], "WARNING") {
		t.Fatal("unhinted calibration must surface as a warning")
	}
	r.Status = ""
	r.Counters["hint_mapping_threshold_exceeded"] = 1
	verdict(&r, zeroCounters...)
	if r.Status != "fail" {
		t.Fatal("exceeded threshold fails the run")
	}
}

func TestDeferredAuditKeepsSeen(t *testing.T) {
	f := testFleet(t, http.NotFoundHandler())
	f.socks[1].live = false
	f.socks[0].seen["room-1"] = map[int64]int64{1: time.Now().Add(-10 * time.Minute).UnixNano()}
	f.auditHints(time.Now(), false)
	if len(f.socks[0].seen["room-1"]) != 1 {
		t.Fatal("seen must not be pruned while the audit is deferred")
	}
}
