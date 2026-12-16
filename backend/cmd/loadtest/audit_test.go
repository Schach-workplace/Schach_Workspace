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
	if s := f.rec["visibility"].Summarize(); s.Count != 2 || s.P50Ms < 190 {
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
	if s := f.rec["visibility"].Summarize(); s.Count != 2 || s.P50Ms < 290 || !rs.acks["m1"].hinted {
		t.Fatalf("ack before hint: %+v hinted=%v", s, rs.acks["m1"].hinted)
	}
	// Hints first, then the ack: arrivals are timed when the ack reveals the instant.
	f.onHint(f.socks[0], "room-1", 102)
	f.onHint(f.socks[1], "room-1", 102)
	if f.rec["visibility"].Summarize().Count != 2 {
		t.Fatal("early arrivals must wait for the ack")
	}
	f.registerAck(rs, SendResult{ID: "m2", Sequence: 2}, "c2", due)
	if f.rec["visibility"].Summarize().Count != 4 || !rs.acks["m2"].hinted || rs.ackedMax != 102 {
		t.Fatalf("hint before ack: %+v", f.rec["visibility"].Summarize())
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
